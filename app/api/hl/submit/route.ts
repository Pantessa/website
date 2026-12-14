import { NextRequest, NextResponse } from 'next/server'
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem'
import { splitSignature } from '@/lib/hl-guardian'
import { getActiveDelegation, retireDelegation, signL1ActionWithDelegation } from '@/lib/hl-guardian-store'
import {
  fetchHlSnapshot,
  guardHlBuilderFeeApproval,
  guardHlDexTransfer,
  guardHlExecBuild,
  guardHlLeverageBuild,
  HL_NONCE_MAX_AGE_MS,
  canonicalizeHlAction,
  hlActionShape,
  hlActionTypedData,
  hlApproveBuilderFeeTypedData,
  hlShapeForKind,
  HL_ALL_COINS,
  hlCoinLabel,
  hlConsentMessage,
  hlExpectedCoinOk,
  hlSendAssetTypedData,
  HL_EXEC_POLICY_HOST,
  type HlWireAction,
  type HlWireApproveBuilderFeeAction,
  type HlWireCancelAction,
  type HlWireLeverageAction,
  type HlWireLimitOrderAction,
  type HlWireOrderAction,
  type HlWireSendAssetAction,
  type HlWireTriggerOrderAction,
} from '@/lib/hyperliquid-exec'
import { guardHlCancelBuild, guardHlLimitBuild, guardHlTriggerBuild, HL_FROZEN_CANCEL_ERROR, readHlOpenOrders } from '@/lib/hl-orders'
import { bumpAndCheckBrokerCall, clientIpFrom } from '@/lib/turn-limits'
import type { GuardrailReport } from '@/lib/tx-guardrails'
import { policyCheck } from '@/lib/tx-guardrails'
import { getActiveGrant, recordLedger, spentTodayUsd, toPolicy } from '@/lib/grant-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The Hyperliquid submit relay — the CoW-submit twin for L1 actions. The
// client sends back the EXACT action+nonce it was offered plus the wallet's
// signature over our typed data. Before anything reaches /exchange we:
//   1. re-derive the typed data from action+nonce and RECOVER the signer —
//      the signature authenticates the wallet AND pins the action bytes;
//   2. re-guard against the LIVE market (mark moved past the slippage bound
//      → refuse; stale quotes die here, not on the venue);
//   3. re-gate the wallet's spend policy + kill switch at submit time.
// No SIWE needed: the recovered signature IS the auth.
//
// TWO ways the wallet can say yes to an L1 action (orders + leverage):
//   direct    — { signature }: the wallet signed our phantom-agent typed data
//               (domain chainId 1337) itself. Works in wallets that don't
//               police the EIP-712 domain chain (Rabby, raw keys).
//   delegated — { mode: 'delegated', consentSignature }: the wallet signed
//               the personal_sign CONSENT text over the action's own hash
//               (chain-agnostic — MetaMask refuses 1337 typed data outright,
//               see lib/hyperliquid-exec), and the wallet's ACTIVE Pantessa
//               agent (the guardian delegation) signs the same bytes here.
//               No delegation → 409 { code: 'delegation-required' } and the
//               client offers the one-time "enable trading" approval.
// Both converge on the same guard + policy + venue relay below.
//
// SIX kinds of L1 action reach the venue from here, and no other shape does
// (hlActionShape is exact: an unknown key, a second order, a grouping or a
// time-in-force this layer does not build is refused before the re-guard):
//   open / close    one IOC order at the mark (guardHlExecBuild)
//   limit           one good-until-cancelled order that opens (guardHlLimitBuild)
//   stop / target   one reduce-only market trigger on the live position
//                   (guardHlTriggerBuild)
//   cancel          (asset, order id) pairs, each one the signer's own LIVE
//                   open order (guardHlCancelBuild over frontendOpenOrders)
//   leverage        updateLeverage (guardHlLeverageBuild)
//
// Two USER-SIGNED actions ride the same relay (typed data on the wallet's OWN
// chain, so every wallet signs them; never delegated): the one-time
// builder-fee cap approval, and the move of USDC from the wallet's main perp
// balance into a builder dex (a standard account keeps a separate balance per
// dex — lib/hyperliquid-exec guardHlDexTransfer pins it to the signer's own
// account, a dex we place orders on, and USDC).
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: HlWireAction | HlWireApproveBuilderFeeAction | HlWireSendAssetAction
    nonce?: number
    signature?: string
    mode?: 'direct' | 'delegated'
    consentSignature?: string
    from?: string
    isTestnet?: boolean
    expected?: { coin?: string; kind?: string; isBuy?: boolean; leverage?: number }
  }
  // Key order is part of the venue's action HASH (msgpack), and a client's
  // action has usually been through storage on the way here — Postgres jsonb
  // re-sorts object keys, so a job step's order arrives as {a,b,p,r,s,t}.
  // Put it back in the venue's schema order BEFORE anything hashes, guards or
  // relays it. See canonicalizeHlAction (lib/hyperliquid-exec).
  const action = (body.action ? canonicalizeHlAction(body.action as HlWireAction) : body.action) as
    | HlWireAction
    | HlWireApproveBuilderFeeAction
    | HlWireSendAssetAction
    | undefined
  const { nonce, from, expected } = body
  const delegated = body.mode === 'delegated'
  const isFeeApproval = (action as { type?: string } | undefined)?.type === 'approveBuilderFee'
  const isDexTransfer = (action as { type?: string } | undefined)?.type === 'sendAsset'
  // Signed by the wallet itself on its own chain — never by the agent.
  const isUserSigned = isFeeApproval || isDexTransfer
  const proof = delegated ? body.consentSignature : body.signature
  if (
    !action ||
    typeof nonce !== 'number' ||
    typeof proof !== 'string' ||
    typeof from !== 'string' ||
    (!isUserSigned && !expected?.coin) ||
    (delegated && isUserSigned)
  ) {
    return NextResponse.json(
      { error: delegated ? 'action, nonce, consentSignature, from and expected are required.' : 'action, nonce, signature, from and expected are required.' },
      { status: 400 },
    )
  }
  const signature = proof
  const isLeverage = action.type === 'updateLeverage'
  if (!isUserSigned) {
    if (isLeverage) {
      if (typeof expected?.leverage !== 'number') {
        return NextResponse.json({ error: 'expected.leverage is required for a leverage update.' }, { status: 400 })
      }
    } else if (hlShapeForKind(expected?.kind) === null) {
      return NextResponse.json({ error: 'expected.kind must be open|close|limit|stop|target|cancel.' }, { status: 400 })
    }
  }
  const isTestnet = body.isTestnet === true

  // ── One-time builder-fee cap approval — USER-SIGNED, not phantom-agent ──
  // Recovery derives the HyperliquidSignTransaction typed data from the
  // action itself (signatureChainId lives INSIDE the signed bytes, so it
  // can't be swapped after the fact), then the guard pins recipient + rate.
  if (isFeeApproval) {
    const fa = action as HlWireApproveBuilderFeeAction
    const td = hlApproveBuilderFeeTypedData(fa)
    let feeSigner: string
    try {
      feeSigner = await recoverTypedDataAddress({
        domain: td.domain as Parameters<typeof recoverTypedDataAddress>[0]['domain'],
        types: td.types,
        primaryType: td.primaryType,
        message: td.message,
        signature: signature as `0x${string}`,
      })
    } catch {
      return NextResponse.json({ error: 'Signature does not verify against this approval.' }, { status: 403 })
    }
    if (feeSigner.toLowerCase() !== from.toLowerCase()) {
      return NextResponse.json({ error: 'Signature recovers to a different wallet than `from`.' }, { status: 403 })
    }
    if (fa.nonce !== nonce || Math.abs(Date.now() - nonce) > HL_NONCE_MAX_AGE_MS) {
      return NextResponse.json({ error: 'This approval is stale — ask again for a fresh build.' }, { status: 400 })
    }
    const feeGuard = guardHlBuilderFeeApproval(fa, isTestnet)
    if (!feeGuard.ok) {
      const bad = feeGuard.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note)
      return NextResponse.json({ error: `Refused at submit: ${bad.join(' ')}` }, { status: 403 })
    }
    const feeGrant = await getActiveGrant(from.toLowerCase())
    if (feeGrant?.paused) {
      await recordLedger({ grantId: feeGrant.id, host: HL_EXEC_POLICY_HOST, amountUsd: 0, ok: false, note: 'blocked: ACCOUNT_FROZEN (hl fee approval)', orgId: feeGrant.orgId ?? undefined })
      return NextResponse.json({ error: 'Your account kill switch is ON — unpause it to trade.' }, { status: 403 })
    }
    const feeApiUrl = isTestnet ? 'https://api.hyperliquid-testnet.xyz' : 'https://api.hyperliquid.xyz'
    const feeRes = await fetch(`${feeApiUrl}/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: fa, nonce, signature: splitSignature(signature) }),
    })
    const feeVenue = (await feeRes.json().catch(() => null)) as { status?: string; response?: unknown } | null
    if (!feeRes.ok || feeVenue?.status !== 'ok') {
      const msg = typeof feeVenue?.response === 'string' ? feeVenue.response : `venue rejected the approval (HTTP ${feeRes.status})`
      return NextResponse.json({ error: msg }, { status: 502 })
    }
    // Not money moved — the cap only lets future fills carry the fee.
    if (feeGrant) {
      await recordLedger({
        grantId: feeGrant.id,
        host: HL_EXEC_POLICY_HOST,
        serviceName: 'Hyperliquid',
        amountUsd: 0,
        ok: true,
        note: `hl builder-fee cap approved: ${fa.maxFeeRate}`,
        orgId: feeGrant.orgId ?? undefined,
      }).catch(() => {})
    }
    return NextResponse.json({ status: 'builder-fee-approved', maxFeeRate: fa.maxFeeRate })
  }
  // ── Builder-dex collateral move — USER-SIGNED, the wallet's own account ──
  // Same recovery discipline as the fee approval: the typed data is derived
  // from the action (signatureChainId rides inside the signed bytes), the
  // recovered signer must be `from`, and the guard pins destination = the
  // signer, source = the main perp balance, a dex we build on, and USDC —
  // against the main balance read live. Nothing here can send funds to
  // anyone else: a foreign destination never reaches the venue.
  if (isDexTransfer) {
    const xfer = action as HlWireSendAssetAction
    const td = hlSendAssetTypedData(xfer)
    let xferSigner: string
    try {
      xferSigner = await recoverTypedDataAddress({
        domain: td.domain as Parameters<typeof recoverTypedDataAddress>[0]['domain'],
        types: td.types,
        primaryType: td.primaryType,
        message: td.message,
        signature: signature as `0x${string}`,
      })
    } catch {
      return NextResponse.json({ error: 'Signature does not verify against this transfer.' }, { status: 403 })
    }
    if (xferSigner.toLowerCase() !== from.toLowerCase()) {
      return NextResponse.json({ error: 'Signature recovers to a different wallet than `from`.' }, { status: 403 })
    }
    if (xfer.nonce !== nonce || Math.abs(Date.now() - nonce) > HL_NONCE_MAX_AGE_MS) {
      return NextResponse.json({ error: 'This transfer is stale — ask again for a fresh build.' }, { status: 400 })
    }
    const xferApiUrl = isTestnet ? 'https://api.hyperliquid-testnet.xyz' : 'https://api.hyperliquid.xyz'
    // What the main perp balance has free RIGHT NOW (unread → the venue has
    // the last word on the amount; every other field is still pinned).
    const mainFree = await fetch(`${xferApiUrl}/info`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'clearinghouseState', user: from.toLowerCase() }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ withdrawable?: string }>) : null))
      .then((j) => (j && Number.isFinite(Number(j.withdrawable)) ? Number(j.withdrawable) : null))
      .catch(() => null)
    const xferGuard = guardHlDexTransfer(xfer, { from, isTestnet, mainWithdrawableUsd: mainFree })
    if (!xferGuard.ok) {
      const bad = xferGuard.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note)
      return NextResponse.json({ error: `Refused at submit: ${bad.join(' ')}` }, { status: 403 })
    }
    const xferGrant = await getActiveGrant(from.toLowerCase())
    if (xferGrant?.paused) {
      await recordLedger({ grantId: xferGrant.id, host: HL_EXEC_POLICY_HOST, amountUsd: 0, ok: false, note: 'blocked: ACCOUNT_FROZEN (hl dex transfer)', orgId: xferGrant.orgId ?? undefined })
      return NextResponse.json({ error: 'Your account kill switch is ON — unpause it to trade.' }, { status: 403 })
    }
    const xferRes = await fetch(`${xferApiUrl}/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: xfer, nonce, signature: splitSignature(signature) }),
    })
    const xferVenue = (await xferRes.json().catch(() => null)) as { status?: string; response?: unknown } | null
    if (!xferRes.ok || xferVenue?.status !== 'ok') {
      const msg = typeof xferVenue?.response === 'string' ? xferVenue.response : `venue rejected the transfer (HTTP ${xferRes.status})`
      return NextResponse.json({ error: msg }, { status: 502 })
    }
    // Not money moved — the USDC changed ledgers inside the wallet's own account.
    if (xferGrant) {
      await recordLedger({
        grantId: xferGrant.id,
        host: HL_EXEC_POLICY_HOST,
        serviceName: 'Hyperliquid',
        amountUsd: 0,
        ok: true,
        note: `hl collateral moved: $${xfer.amount} USDC main perp balance -> ${xfer.destinationDex} dex (own account)`,
        orgId: xferGrant.orgId ?? undefined,
      }).catch(() => {})
    }
    return NextResponse.json({ status: 'dex-transfer-done', dex: xfer.destinationDex, amount: xfer.amount })
  }
  if (!expected?.coin) {
    return NextResponse.json({ error: 'expected is required.' }, { status: 400 })
  }
  // The coin is printed into the text a wallet signs: a ticker, an optional
  // builder-dex prefix, or the all-coins mark. Nothing else (no whitespace, no
  // line break, no control or zero-width character) gets that far.
  if (!hlExpectedCoinOk(expected.coin)) {
    return NextResponse.json({ error: 'expected.coin is not a market name.' }, { status: 400 })
  }
  // The SHAPE, before anything is derived from the action: it must be exactly
  // one of the shapes this layer builds. An action type we do not know (a
  // transfer, a withdrawal, a modify, a type named like an object method) is
  // refused here, cleanly, and is never hashed, never worded for a wallet and
  // never recovered against.
  const shape = hlActionShape(action)
  if (shape === null) {
    return NextResponse.json({ error: 'Refused at submit: this is not an action Pantessa builds. Nothing reached Hyperliquid.' }, { status: 403 })
  }

  // 1 — recover the signer. Direct: from OUR typed-data derivation of the
  //     action. Delegated: from OUR consent-text derivation of the same
  //     action (the text carries the action hash, so consent binds bytes),
  //     then the wallet's live delegation must exist for the agent to sign.
  const typedData = hlActionTypedData(action as HlWireAction, nonce, isTestnet)
  let signer: string
  let delegation: Awaited<ReturnType<typeof getActiveDelegation>> = null
  if (delegated) {
    const consent = hlConsentMessage({
      from,
      action: action as HlWireAction,
      nonce,
      isTestnet,
      expected: { coin: expected!.coin!, kind: expected?.kind, isBuy: expected?.isBuy, leverage: expected?.leverage },
    })
    try {
      signer = await recoverMessageAddress({ message: consent, signature: signature as `0x${string}` })
    } catch {
      return NextResponse.json({ error: 'Consent signature does not verify against this action.' }, { status: 403 })
    }
    if (signer.toLowerCase() !== from.toLowerCase()) {
      return NextResponse.json({ error: 'Consent recovers to a different wallet than `from`.' }, { status: 403 })
    }
    delegation = await getActiveDelegation(from, isTestnet)
    if (!delegation) {
      return NextResponse.json(
        { error: 'No active Pantessa agent on this Hyperliquid account — enable trading once, then retry.', code: 'delegation-required' },
        { status: 409 },
      )
    }
  } else {
    try {
      signer = await recoverTypedDataAddress({
        domain: typedData.domain as Parameters<typeof recoverTypedDataAddress>[0]['domain'],
        types: typedData.types,
        primaryType: typedData.primaryType,
        message: typedData.message,
        signature: signature as `0x${string}`,
      })
    } catch {
      return NextResponse.json({ error: 'Signature does not verify against this action.' }, { status: 403 })
    }
    if (signer.toLowerCase() !== from.toLowerCase()) {
      return NextResponse.json({ error: 'Signature recovers to a different wallet than `from`.' }, { status: 403 })
    }
  }
  // Nonce staleness: HL rejects old nonces anyway; refuse clearly first.
  if (Math.abs(Date.now() - nonce) > HL_NONCE_MAX_AGE_MS) {
    return NextResponse.json({ error: 'This build is stale (nonce >2 min old) — ask again for a fresh quote.' }, { status: 400 })
  }
  // A validly signed, fresh request costs four to seven reads of the venue's
  // metered info API below, and any throwaway key can sign one. The same
  // hourly per-IP fence the delegation route and the broker desk wear
  // (loopback exempt), after recovery so a bad signature never spends it.
  if (await bumpAndCheckBrokerCall(clientIpFrom(req.headers))) {
    return NextResponse.json({ error: 'Too many requests from this network. Try again within the hour.' }, { status: 429 })
  }

  // 2 — re-guard against the live venue. First the shape again: it must be
  //     the one its caller says it is. A resting order sent as an "open", a
  //     stop sent as a "target": refused here.
  const kind = isLeverage ? 'leverage' : (expected.kind as string)
  const wantShape = isLeverage ? 'leverage' : hlShapeForKind(expected.kind)
  if (shape !== wantShape) {
    return NextResponse.json({ error: `Refused at submit: the action is not the ${kind} it was sent as. Nothing reached Hyperliquid.` }, { status: 403 })
  }
  // The coin as the ask named it (`SP500`, `xyz:SP500`, `HYPE`): the snapshot
  // resolves it to the venue's market the same way the build did — the main
  // book first, then the builder dexes we place orders on — and the guard
  // then holds the action's asset id to THAT market's live id. (A cancel has
  // no market to price: it is held to the wallet's live open orders instead.)
  const coin = expected.coin === HL_ALL_COINS ? HL_ALL_COINS : hlCoinLabel(expected.coin)
  let snap: Awaited<ReturnType<typeof fetchHlSnapshot>> | null = null
  let guard: GuardrailReport
  if (kind === 'cancel') {
    let open
    try {
      open = (await readHlOpenOrders(from, isTestnet)).rows
    } catch (e) {
      return NextResponse.json({ error: `Hyperliquid read failed: ${(e as Error).message}` }, { status: 502 })
    }
    guard = guardHlCancelBuild(action as HlWireCancelAction, { open, coin })
  } else {
    try {
      // A stop or a target is held to the venue's MARK price (what it fires
      // on), read here as well; everything else to the book's mid.
      snap = await fetchHlSnapshot(coin, from, isTestnet, kind === 'open' || kind === 'limit' ? expected.isBuy : undefined, { venueMark: kind === 'stop' || kind === 'target' })
    } catch (e) {
      return NextResponse.json({ error: `Hyperliquid read failed: ${(e as Error).message}` }, { status: 502 })
    }
    const market = { dex: snap.dex ?? null, dexIndex: snap.dexIndex ?? null, localIndex: snap.localIndex, isTestnet }
    const live = { markPx: snap.markPx, assetIndex: snap.assetIndex, withdrawableUsd: snap.withdrawableUsd, positionSzi: snap.positionSzi, szDecimals: snap.szDecimals, ...market }
    guard = isLeverage
      ? guardHlLeverageBuild(
          { kind: 'open', coin, leverage: expected.leverage },
          action as HlWireLeverageAction,
          { assetIndex: snap.assetIndex, maxLeverage: snap.maxLeverage, marginMode: snap.marginMode, ...market },
        )
      : kind === 'limit'
        ? guardHlLimitBuild({ coin, isBuy: expected.isBuy }, action as HlWireLimitOrderAction, live)
        : kind === 'stop' || kind === 'target'
          ? guardHlTriggerBuild({ coin, kind }, action as HlWireTriggerOrderAction, { ...live, markPx: snap.venueMarkPx ?? NaN })
          : guardHlExecBuild({ kind: kind as 'open' | 'close', coin, isBuy: expected.isBuy }, action as HlWireOrderAction, live)
  }
  if (!guard.ok) {
    const bad = guard.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note)
    return NextResponse.json({ error: `Refused at submit: ${bad.join(' ')}` }, { status: 403 })
  }

  // 3 — the kill switch, at the point of submission (the spend policy was
  //     retired 2026-10-30; policyCheck refuses only frozen / revoked now).
  const grant = await getActiveGrant(from.toLowerCase())
  if (grant?.paused) {
    await recordLedger({ grantId: grant.id, host: HL_EXEC_POLICY_HOST, amountUsd: 0, ok: false, note: 'blocked: ACCOUNT_FROZEN (hl submit)', orgId: grant.orgId ?? undefined })
    // The freeze holds for a cancel too (the owner's call, unchanged). What it
    // does NOT do is reach orders already resting on the venue: say so.
    return NextResponse.json({ error: kind === 'cancel' ? HL_FROZEN_CANCEL_ERROR : 'Your account kill switch is ON — unpause it to trade.' }, { status: 403 })
  }
  if (grant) {
    const spent = await spentTodayUsd(grant.id)
    const { violation } = policyCheck(guard.valueUsd, toPolicy(grant), spent, HL_EXEC_POLICY_HOST)
    if (violation) {
      await recordLedger({ grantId: grant.id, host: HL_EXEC_POLICY_HOST, amountUsd: 0, ok: false, note: `blocked: ${violation} (hl submit)`, orgId: grant.orgId ?? undefined })
      return NextResponse.json({ error: `Refused by your account's kill switch: ${violation}.` }, { status: 403 })
    }
  }

  // The venue signature: the wallet's own, or — after consent + guard + policy
  // all passed — the delegated agent's over the SAME typed data.
  let venueSignature = signature
  if (delegation) {
    try {
      venueSignature = await signL1ActionWithDelegation(delegation, typedData)
    } catch (e) {
      return NextResponse.json({ error: `Delegated signing unavailable: ${(e as Error).message}` }, { status: 503 })
    }
  }

  // Relay to the venue.
  const apiUrl = isTestnet ? 'https://api.hyperliquid-testnet.xyz' : 'https://api.hyperliquid.xyz'
  const res = await fetch(`${apiUrl}/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, nonce, signature: splitSignature(venueSignature) }),
  })
  const venue = (await res.json().catch(() => null)) as
    | { status?: string; response?: { data?: { statuses?: unknown[] } } | string }
    | null
  if (!res.ok || venue?.status !== 'ok') {
    const msg = typeof venue?.response === 'string' ? venue.response : `venue rejected the order (HTTP ${res.status})`
    // Hyperliquid prints back the address it RECOVERED from our signature.
    // Two very different failures wear the same words:
    //   · it names OUR agent  → the approval really is gone (removed in the
    //     HL app, or expired venue-side ahead of our clock). Retire the row
    //     and hand the client the enable door.
    //   · it names ANY OTHER address → the recovery itself is wrong: the
    //     bytes we hashed are not the bytes the venue hashed. That is our
    //     bug, never the wallet's — and retiring here destroys a working
    //     agent and loops the user through "enable trading" forever, one
    //     wasted wallet signature per lap (live 2026-09-23, the key-order
    //     bug canonicalizeHlAction now closes). Keep the agent; say so.
    const unknownSigner = /does not exist|not approved|api wallet|agent/i.test(msg)
    const named = /0x[0-9a-fA-F]{40}/.exec(msg)?.[0]?.toLowerCase()
    const namesOurAgent = !named || named === delegation?.agentAddress.toLowerCase()
    if (delegation && unknownSigner && namesOurAgent) {
      await retireDelegation(delegation.id)
      return NextResponse.json({ error: `${msg} — enable trading again to mint a fresh Pantessa agent.`, code: 'delegation-required' }, { status: 409 })
    }
    if (delegation && unknownSigner && named) {
      console.warn(`[hl/submit] signature recovered to ${named}, not the approved agent ${delegation.agentAddress} — action bytes disagree with the venue`, JSON.stringify(action))
      return NextResponse.json(
        {
          error:
            'Hyperliquid did not recognize the signature on this order, so nothing was placed. Your Pantessa agent is still approved — this one is ours to fix. Ask again for a fresh build.',
        },
        { status: 502 },
      )
    }
    return NextResponse.json({ error: msg }, { status: 502 })
  }
  // Leverage set: no fill statuses — 'ok' from the venue IS the receipt.
  // Not money moved (amountUsd 0) but ledgered for the audit trail.
  if (isLeverage) {
    if (grant) {
      await recordLedger({
        grantId: grant.id,
        host: HL_EXEC_POLICY_HOST,
        serviceName: 'Hyperliquid',
        amountUsd: 0,
        ok: true,
        note: `hl leverage set: ${coin} ${expected.leverage}x ${(action as HlWireLeverageAction).isCross ? 'cross' : 'isolated'}${delegation ? ' (delegated agent)' : ''}`,
        orgId: grant.orgId ?? undefined,
      }).catch(() => {})
    }
    return NextResponse.json({ status: 'leverage-set', leverage: expected.leverage })
  }

  const statuses = (venue.response as { data?: { statuses?: unknown[] } })?.data?.statuses ?? []
  const errorOf = (st: unknown): string | null => (st && typeof st === 'object' && 'error' in st ? String((st as { error: unknown }).error) : null)
  const ledger = async (note: string) => {
    if (!grant) return
    // Nothing has traded when an order rests or is cancelled: amount 0.
    await recordLedger({ grantId: grant.id, host: HL_EXEC_POLICY_HOST, serviceName: 'Hyperliquid', amountUsd: 0, ok: true, note: `${note}${delegation ? ' (delegated agent)' : ''}`, orgId: grant.orgId ?? undefined }).catch(() => {})
  }
  const tradeUrl = (c: string) => `https://app.hyperliquid${isTestnet ? '-testnet' : ''}.xyz/trade/${c}`

  // Cancel: one status per (asset, order id), in order. "success" or an error
  // (the order filled or was cancelled between our read and the venue's).
  if (kind === 'cancel') {
    const cancels = (action as HlWireCancelAction).cancels
    const failed = cancels.map((c, i) => ({ oid: c.o, error: errorOf(statuses[i]) })).filter((f): f is { oid: number; error: string } => f.error !== null)
    const cancelled = cancels.length - failed.length
    if (cancelled === 0) return NextResponse.json({ error: failed[0]?.error ?? 'Hyperliquid cancelled nothing.' }, { status: 502 })
    await ledger(`hl cancel: ${cancelled} order${cancelled === 1 ? '' : 's'} on ${coin === HL_ALL_COINS ? 'every market' : coin}`)
    return NextResponse.json({
      status: 'cancelled',
      cancelled,
      failed,
      note: `Cancelled ${cancelled} order${cancelled === 1 ? '' : 's'}${failed.length ? `. ${failed.length} could not be cancelled: ${failed[0].error}` : ''}`,
      valueUsd: null,
      explorerUrl: coin === HL_ALL_COINS ? `https://app.hyperliquid${isTestnet ? '-testnet' : ''}.xyz/trade` : tradeUrl(coin),
    })
  }
  const status = statuses[0]
  // A limit that rests, a stop or target order: the venue answers with the
  // order id it now holds (`resting`), or says it is waiting for its trigger.
  if (kind === 'limit' || kind === 'stop' || kind === 'target') {
    const err = errorOf(status)
    if (err) return NextResponse.json({ error: err }, { status: 502 })
    const market = snap?.coin ?? coin
    const restingOid = status && typeof status === 'object' && 'resting' in status ? Number((status as { resting: { oid: number } }).resting?.oid) : null
    const filledNow = status && typeof status === 'object' && 'filled' in status ? (status as { filled: { totalSz: string; avgPx: string; oid: number } }).filled : null
    if (kind === 'limit') {
      await ledger(`hl limit ${filledNow ? 'filled' : 'resting'}: ${coin}`)
      return NextResponse.json({
        status: filledNow ? 'filled' : 'resting',
        filled: filledNow,
        oid: filledNow?.oid ?? restingOid,
        note: filledNow ? null : `Limit order resting on Hyperliquid${restingOid ? ` (order ${restingOid})` : ''}`,
        valueUsd: guard.valueUsd,
        explorerUrl: tradeUrl(market),
      })
    }
    await ledger(`hl ${kind} order placed: ${coin}`)
    return NextResponse.json({
      status: 'waiting-for-trigger',
      oid: restingOid,
      note: `${kind === 'stop' ? 'Stop' : 'Target'} order resting on Hyperliquid${restingOid ? ` (order ${restingOid})` : ''}`,
      valueUsd: null,
      explorerUrl: tradeUrl(market),
    })
  }
  if (status && typeof status === 'object' && 'error' in status) {
    return NextResponse.json({ error: String((status as { error: unknown }).error) }, { status: 502 })
  }
  const filled = status && typeof status === 'object' && 'filled' in status
    ? ((status as { filled: { totalSz: string; avgPx: string; oid: number } }).filled)
    : null

  if (grant) {
    await recordLedger({
      grantId: grant.id,
      host: HL_EXEC_POLICY_HOST,
      serviceName: 'Hyperliquid',
      amountUsd: guard.valueUsd ?? 0,
      ok: true,
      note: `hl ${expected.kind} ${filled ? 'filled' : 'placed'}: ${coin}${delegation ? ' (delegated agent)' : ''}`,
      orgId: grant.orgId ?? undefined,
    }).catch(() => {})
  }

  return NextResponse.json({
    status: filled ? 'filled' : 'unfilled',
    filled,
    valueUsd: guard.valueUsd,
    // The venue's own market name — a builder-dex market is `xyz:SP500` there.
    explorerUrl: tradeUrl(snap?.coin ?? coin),
  })
}
