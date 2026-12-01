// ─────────────────────────────────────────────────────────────────────────
//  Native transfer layer — the deterministic, guardrailed path from "send
//  1 USDC on arbitrum to 0x…" to a SIGNABLE artifact. ERC-20 and native
//  ETH, on the first-class registry chains. The riskiest primitive in the
//  whole layer (value leaves to an ARBITRARY recipient, irreversibly), so
//  everything is pinned:
//    · parse: lib/transfer-grammar, the pure whole-sentence send reader
//      (client-safe, so the origin fences ask the same reader). Every name
//      it exports is re-exported here; callers are unchanged.
//    · amounts: a token amount, "all"/"max", a FRACTION of the live balance,
//      or a DOLLAR-SIZED send, resolved at BUILD time (a job step re-sizes at
//      sign time). A dollar send of a non-stable token sizes only for ETH
//      and registry-pinned tokens whose pool price agrees within 5% with the
//      markets' independent spot price (dollarSizePrice); otherwise a named
//      problem asking for a token amount. Always rounded DOWN.
//    · calldata is locally encoded, then re-decoded by an independent
//      guard: transfer(to, amount) on the exact token, recipient and amount
//      exactly as resolved. Native sends pin value === atoms, empty data.
//    · balance is read live before offering — never a send the wallet
//      can't fund.
//    · the venue-neutral policy gate runs at TRANSFER_POLICY_HOST. It is
//      deliberately NOT in NATIVE_VENUE_HOSTS: an arbitrary-recipient send
//      is exactly what a curated allowlist should get to gate; the
//      SpendPolicyFix card offers the allow when a curated account blocks.
//  Used by chat (single ask → SendTxButton), the Wallet panel form and the
//  jobs runner ('native-transfer' steps in "swap … then send …" chains).
// ─────────────────────────────────────────────────────────────────────────

import { decodeFunctionData, encodeFunctionData, erc20Abi, formatUnits, isAddress, parseUnits } from 'viem'
import { normalize } from 'viem/ens'
import { chainById, publicClientFor, gasIsStable, STABLE_GAS_RESERVE } from '@/lib/chains'
import { resolveToken, tokenDecimals, tokenLabel } from '@/lib/cow'
import { ensureTokenList } from '@/lib/token-list'
import { usdPerToken, type UsdProbe } from '@/lib/usd-probe'
import { readQuotes } from '@/lib/quotes'
import { buildReport, policyCheck, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { getActiveGrant, recordLedger, spentTodayUsd, toPolicy } from '@/lib/grant-store'
import type { EvmTxRequest } from '@/lib/transaction-layer'
import { canonicalNumber, usdToAtoms, type TransferSegment } from '@/lib/transfer-grammar'

export {
  canonicalNumber,
  normalizeSendText,
  parseMultiSendSegments,
  parseTransferSegment,
  sendAmountPhrase,
  sendReaderClaims,
  transferChainChips,
  transferResume,
  usdToAtoms,
  type TransferChip,
  type TransferSegment,
} from '@/lib/transfer-grammar'

/** Spend-attribution host for native sends. NOT always-allowed on purpose —
 *  see the header. Labeled in lib/venue-hosts so the fix-it UI reads well. */
export const TRANSFER_POLICY_HOST = 'transfer.yeetful.com'

export interface TransferBuilt {
  summary: string
  guardrails: GuardrailReport
  blocked: boolean
  refusal?: string
  tx: EvmTxRequest
  note: string
}

/** Resolve an ENS name (mainnet, including dotted subnames such as
 *  nate.base.eth through the resolver's offchain lookup) or pass a 0x
 *  address through. */
async function resolveRecipient(to: string): Promise<`0x${string}` | null> {
  if (/^0x[0-9a-fA-F]{40}$/.test(to)) return isAddress(to, { strict: true }) || to.slice(2) === to.slice(2).toLowerCase() || to.slice(2) === to.slice(2).toUpperCase() ? (to as `0x${string}`) : null
  if (/\.eth$/i.test(to)) {
    const client = publicClientFor(1)
    if (!client) return null
    try {
      return (await client.getEnsAddress({ name: normalize(to) })) ?? null
    } catch {
      return null
    }
  }
  return null
}

const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
/** An ENS name as it RESOLVED (normalized: "vitaIik.eth" shows as
 *  "vitaiik.eth"), never as typed, beside its address. */
export const shownName = (name: string) => {
  try {
    return normalize(name)
  } catch {
    return name
  }
}
const usdFmt = (n: number) => (n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toPrecision(4))

/** Gas kept back by an all-ETH send, per chain (mainnet gas is real money;
 *  L2/Orbit floors are cents). Scale mirrors lib/lifi-bridge's
 *  ORIGIN_MIN_GAS_ETH signing floors. A fraction of ETH is taken of the
 *  balance minus the same reserve. */
const ALL_SEND_GAS_RESERVE_ETH: Record<number, number> = { 1: 0.002, 8453: 0.0002, 42161: 0.0002, 10: 0.0002, 4663: 0.0002 }

/** The pinned registry tokens a dollar-sized send may size, keyed by their
 *  lib/chains `chain.tokens` key, and the market symbol whose spot price
 *  (lib/quotes, the markets pages' own reader: Coinbase / Hyperliquid) is
 *  the independent check on the pool price. A key missing here is not
 *  eligible: stETH-family and other wrappers do not trade at the
 *  underlying's price, so they never borrow its quote. */
export const DOLLAR_REFERENCE_SYMBOL: Readonly<Record<string, string>> = {
  ETH: 'ETH', WETH: 'ETH', WBTC: 'BTC', CIRBTC: 'BTC', BTC: 'BTC', CBETH: 'CBETH', ARB: 'ARB', OP: 'OP',
}
/** How far apart the pool and the reference may be (5%). */
export const DOLLAR_SIZE_MAX_DISAGREE = 0.05

export interface DollarPriceSources {
  /** The chain's pool price for the token (lib/usd-probe usdPerToken). */
  pool: () => Promise<UsdProbe | null>
  /** An independent spot price for a market symbol, or null. */
  reference: (symbol: string) => Promise<{ usd: number; via: string } | null>
}

/**
 * The price a DOLLAR-sized send of a non-stable token is sized at, or the
 * named problem (review M2, 2026-12-01). A pool price alone is not enough:
 * anyone can open a pool in an empty fee tier at any price, and "$5 of X"
 * would then size thousands of X. So a dollar send sizes only when
 *   (a) the token is native ETH or a token the chain registry pins, with a
 *       known market symbol, AND
 *   (b) the pool price and that symbol's independent spot price agree
 *       within 5%.
 * It then sizes at the HIGHER of the two, so the amount is never worth more
 * than asked by either. Pure: both price reads are injected.
 */
export async function dollarSizePrice(
  args: { label: string; native: boolean; pinnedKey: string | null; chainName: string; amountUsd: string },
  sources: DollarPriceSources,
): Promise<{ usd: number; via: string } | { problem: string }> {
  const ask = `Say a token amount instead, like “send <amount> ${args.label} on ${args.chainName} to …”.`
  const refSymbol = args.native ? 'ETH' : args.pinnedKey ? DOLLAR_REFERENCE_SYMBOL[args.pinnedKey.toUpperCase()] : undefined
  if (!refSymbol) {
    return {
      problem: `I size dollar sends only for ETH and the main tokens Pantessa pins on ${args.chainName}. ${args.label} isn't one of them, and its price could come from a single pool anyone can set up, so I won't turn $${args.amountUsd} into a ${args.label} amount. ${ask}`,
    }
  }
  const [pool, ref] = await Promise.all([sources.pool().catch(() => null), sources.reference(refSymbol).catch(() => null)])
  if (!pool || !(pool.usd > 0)) return { problem: `I couldn't read a live ${args.label} price on ${args.chainName} just now, so I can't size $${args.amountUsd} of it. ${ask}` }
  if (!ref || !(ref.usd > 0)) return { problem: `I couldn't check the ${args.label} price against a second source just now, so I can't size $${args.amountUsd} of it. ${ask}` }
  const gap = Math.abs(pool.usd - ref.usd) / ref.usd
  if (gap > DOLLAR_SIZE_MAX_DISAGREE) {
    return {
      problem: `Two prices for ${args.label} disagree: $${usdFmt(pool.usd)} (${pool.via}) and $${usdFmt(ref.usd)} (${ref.via}), ${(gap * 100).toFixed(1)}% apart. I won't size $${args.amountUsd} from either. ${ask}`,
    }
  }
  const usd = Math.max(pool.usd, ref.usd)
  return { usd, via: `${pool.via}, checked against ${ref.via}` }
}

/** The markets pages' spot reader as a reference source: lib/quotes
 *  (Coinbase / Hyperliquid / Robinhood, cached 15s). A quote older than 15
 *  minutes is no reference. */
async function marketReference(symbol: string): Promise<{ usd: number; via: string } | null> {
  const { quotes } = await readQuotes([symbol])
  const q = quotes[symbol]
  if (!q || !(q.last > 0) || Date.now() - q.asOf > 15 * 60_000) return null
  return { usd: q.last, via: `${q.feed} ${symbol}/USD` }
}

/** Build a guarded fungible transfer for the USER to sign. */
export async function buildTransferArtifact(params: TransferSegment, from: string): Promise<TransferBuilt | { problem: string }> {
  const chain = chainById(params.chainId)
  const client = publicClientFor(params.chainId)
  if (!chain || !client) return { problem: `No RPC client configured for chain ${params.chainId}.` }

  // The amount mode, validated before anything is read: a sentinel without
  // its field, or a number that isn't a plain decimal, is refused.
  const mode: 'units' | 'all' | 'fraction' | 'usd' =
    params.amountHuman === 'all' ? 'all' : params.amountHuman === 'fraction' ? 'fraction' : params.amountHuman === 'usd' ? 'usd' : 'units'
  if (mode === 'units' && !/^\d+(?:\.\d+)?$/.test(params.amountHuman)) return { problem: `I couldn't read “${params.amountHuman}” as an amount — refusing to guess.` }
  if (mode === 'fraction' && !(Number.isInteger(params.fractionBps) && (params.fractionBps as number) > 0 && (params.fractionBps as number) < 10000)) {
    return { problem: 'That share of your balance is not one I can size. Say a percent between 0 and 100, like "50% of my ETH".' }
  }
  if (mode === 'usd' && !(typeof params.amountUsd === 'string' && /^\d+(?:\.\d+)?$/.test(params.amountUsd) && Number(params.amountUsd) > 0)) {
    return { problem: 'I couldn’t read that dollar amount. Say it like "$2.50 worth of ETH".' }
  }

  // EIP-55: a mixed-case address with a wrong checksum is a typo, named
  // (the reader names it too; this covers every other caller).
  if (/^0x[0-9a-fA-F]{40}$/.test(params.to)) {
    const hex = params.to.slice(2)
    if (hex !== hex.toLowerCase() && hex !== hex.toUpperCase() && !isAddress(params.to, { strict: true })) {
      return { problem: 'That address’s checksum doesn’t match, so a letter is off somewhere. I built nothing. Copy it again from the source.' }
    }
  }
  const to = await resolveRecipient(params.to)
  if (!to) return { problem: `I couldn't resolve “${shownName(params.to)}” to an address — give me a 0x address (or a registered ENS name).` }
  if (to.toLowerCase() === from.toLowerCase()) return { problem: 'That recipient is your own wallet — nothing to send.' }
  if (/^0x0{40}$/.test(to)) return { problem: 'That is the zero address — sending there burns the tokens. Refusing.' }

  const native = params.token.toUpperCase() === 'ETH'
  const wantAll = mode === 'all'
  // A stable-gas chain (Arc) has no ETH at all — "send 1 ETH on arc" would
  // move native USDC under the wrong name. Refuse by name; the stable send
  // below is the real one.
  if (native && gasIsStable(chain)) {
    return { problem: `${params.chainName} has no ETH: its gas token is ${chain.nativeSymbol}. Name ${chain.nativeSymbol} instead of ETH to send on ${params.chainName}.` }
  }

  let decimals: number
  let label: string
  let balance: bigint
  let addr: string | null = null
  if (native) {
    decimals = 18
    label = 'ETH'
    balance = await client.getBalance({ address: from as `0x${string}` })
  } else {
    await ensureTokenList(params.chainId).catch(() => {}) // dynamic symbols (AAPL/UNI/…) resolve from the official list
    addr = resolveToken(params.token, params.chainId)
    if (!addr) return { problem: `I don't know the token "${params.token.toUpperCase()}" on ${params.chainName} — I only send tokens I can resolve to a pinned contract.` }
    const knownDec = tokenDecimals(params.token, params.chainId)
    const readDec =
      knownDec ?? (await client.readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }).catch(() => null))
    if (readDec == null) return { problem: `I couldn't read the decimals of ${params.token.toUpperCase()} on ${params.chainName} — refusing to guess an amount.` }
    decimals = Number(readDec)
    label = tokenLabel(params.token, params.chainId)
    balance = (await client
      .readContract({ address: addr as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [from as `0x${string}`] })
      .catch(() => null)) as bigint | null ?? BigInt(-1)
    if (balance < BigInt(0)) return { problem: `I couldn't read your ${label} balance on ${params.chainName} — not offering a send I can't verify.` }
  }

  // The gas a whole-balance or share-of-balance send keeps back: ETH on an
  // ETH-gas chain, the gas stable on a stable-gas chain (Arc), else nothing.
  const stableGasToken = !native && gasIsStable(chain) && addr?.toLowerCase() === chain.tokens[chain.nativeSymbol]?.address.toLowerCase()
  const reserve = native
    ? parseUnits(String(ALL_SEND_GAS_RESERVE_ETH[params.chainId] ?? 0.0002), 18)
    : stableGasToken
      ? parseUnits(String(STABLE_GAS_RESERVE), decimals)
      : BigInt(0)
  const reserveWords = native ? `~${ALL_SEND_GAS_RESERVE_ETH[params.chainId] ?? 0.0002} ETH gas reserve` : `~${STABLE_GAS_RESERVE} ${label} gas reserve`

  // One pool price read, used for dollar sizing (with its independent
  // check) AND the policy value.
  const probe = await usdPerToken(params.chainId, native ? 'ETH' : params.token).catch(() => null)
  const stableUnit = !native && addr != null && chain.stables[addr.toLowerCase()] !== undefined

  let atoms: bigint
  let sizing = ''
  if (mode === 'all' || mode === 'fraction') {
    if (balance <= BigInt(0)) return { problem: `You don't hold any ${label} on ${params.chainName} — nothing to send.` }
    const spendable = balance - reserve
    if (spendable <= BigInt(0)) {
      return {
        problem: `Your ${formatUnits(balance, decimals)} ${label} on ${params.chainName} doesn't clear the ${reserveWords} ${mode === 'all' ? 'an all-send' : 'a share-of-balance send'} keeps back${stableGasToken ? ` (${label} pays for gas there)` : ''} — nothing to send.`,
      }
    }
    atoms = mode === 'all' ? spendable : (spendable * BigInt(params.fractionBps as number)) / BigInt(10000)
    if (mode === 'fraction') sizing = ` (${(params.fractionBps as number) / 100}% of your balance${reserve > BigInt(0) ? ' after the gas reserve' : ''})`
  } else if (mode === 'usd' && stableUnit) {
    // A dollar of a registry stable is one unit of it: face value, as before.
    const frac = (params.amountUsd as string).split('.')[1] ?? ''
    if (frac.length > decimals) return { problem: `${label} has ${decimals} decimals, and $${params.amountUsd} is finer than that. Refusing to round it for you.` }
    atoms = parseUnits(params.amountUsd as string, decimals)
  } else if (mode === 'usd') {
    const pinnedKey = native ? 'ETH' : Object.entries(chain.tokens).find(([, t]) => t.address.toLowerCase() === (addr as string).toLowerCase())?.[0] ?? null
    const price = await dollarSizePrice(
      { label, native, pinnedKey, chainName: params.chainName, amountUsd: params.amountUsd as string },
      { pool: async () => probe, reference: marketReference },
    )
    if ('problem' in price) return { problem: price.problem }
    const sized = usdToAtoms(params.amountUsd as string, price.usd, decimals)
    if (sized === null) return { problem: `$${params.amountUsd} of ${label} rounds to nothing at $${usdFmt(price.usd)} per ${label}. Send a larger amount.` }
    atoms = sized
    sizing = ` (sized from $${params.amountUsd} at $${usdFmt(price.usd)} per ${label}, ${price.via}, read just now, rounded down)`
  } else {
    const frac = params.amountHuman.split('.')[1] ?? ''
    if (frac.length > decimals) return { problem: `${label} has ${decimals} decimals, and ${params.amountHuman} is finer than that. Refusing to round it for you.` }
    atoms = parseUnits(params.amountHuman, decimals)
  }
  if (atoms <= BigInt(0)) return { problem: 'The amount must be greater than zero.' }

  let tx: EvmTxRequest
  if (native) {
    tx = { to, data: '0x', value: atoms.toString(), chainId: params.chainId, action: 'transfer' }
  } else {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, atoms] })
    tx = { to: addr as `0x${string}`, data, value: '0', chainId: params.chainId, action: 'transfer' }
  }
  // Every note below quotes the RESOLVED amount — an 'all', share or dollar
  // send is pinned to the exact atoms just computed, and the user sees that
  // number (and how it was sized) before signing.
  const amountShown = mode === 'units' ? canonicalNumber(params.amountHuman) : formatUnits(atoms, decimals)
  const allSuffix = wantAll ? ` (your full balance${reserve > BigInt(0) && atoms < balance ? ', minus the gas reserve' : ''})` : sizing

  // Live-balance check — never offer a send the wallet can't fund.
  const balanceCheck: GuardrailCheck = {
    id: 'balance',
    level: 'block',
    ok: balance >= atoms,
    note:
      balance >= atoms
        ? `Live balance verified: ${formatUnits(balance, decimals)} ${label} on ${params.chainName} covers the send.`
        : `Your wallet holds ${formatUnits(balance, decimals)} ${label} on ${params.chainName} — fewer than the ${amountShown} asked.`,
  }

  // Independent calldata pin — re-decode what was just encoded; an opaque or
  // drifted payload is refused, never offered.
  const pinCheck: GuardrailCheck = await (async () => {
    if (native) {
      const ok = tx.to.toLowerCase() === to.toLowerCase() && tx.data === '0x' && BigInt(tx.value ?? '0') === atoms
      return { id: 'transfer-guard', level: 'block' as const, ok, note: ok ? `Native send pinned: ${amountShown} ETH${allSuffix} to ${to}, no calldata.` : 'The built native send does not match the ask — refusing.' }
    }
    try {
      const dec = decodeFunctionData({ abi: erc20Abi, data: tx.data as `0x${string}` })
      const [decTo, decAmt] = dec.args as [string, bigint]
      const ok = dec.functionName === 'transfer' && decTo.toLowerCase() === to.toLowerCase() && decAmt === atoms && tx.to.toLowerCase() === (addr as string).toLowerCase() && tx.value === '0'
      return {
        id: 'transfer-guard',
        level: 'block' as const,
        ok,
        note: ok
          ? `Calldata decoded and verified: transfer(${to}, ${amountShown} ${label}${allSuffix}) on the pinned ${label} contract — nothing else.`
          : 'The built calldata does not match the asked recipient/amount — refusing.',
      }
    } catch {
      return { id: 'transfer-guard', level: 'block' as const, ok: false, note: 'Could not decode the transfer calldata — refusing to offer an opaque transaction.' }
    }
  })()

  const leaveCheck: GuardrailCheck = {
    id: 'recipient',
    level: 'warn',
    ok: true,
    note: `${amountShown} ${label}${allSuffix} LEAVES your wallet to ${to}${params.to.toLowerCase() !== to.toLowerCase() ? ` (${shownName(params.to)})` : ''} — transfers are irreversible.`,
  }

  // Value for the policy gate + money-moved, recomputed from the RESOLVED
  // atoms. Fail-soft null: the policy check then decides (unpriceable +
  // policy on = refused, never bypassed).
  const valueUsd = probe ? Number((Number(formatUnits(atoms, decimals)) * probe.usd).toFixed(2)) : null

  const grant = await getActiveGrant(from.toLowerCase())
  const policy = grant ? toPolicy(grant) : null
  const { check: polCheck, violation } = policyCheck(valueUsd, policy, grant ? await spentTodayUsd(grant.id) : 0, TRANSFER_POLICY_HOST)
  if (violation && grant) {
    await recordLedger({
      grantId: grant.id,
      orgId: grant.orgId ?? undefined,
      host: TRANSFER_POLICY_HOST,
      serviceName: 'Native transfer',
      amountUsd: 0,
      ok: false,
      note: `blocked: ${violation} (token send)`,
    }).catch(() => {})
  }

  const guardrails = buildReport(valueUsd, [balanceCheck, pinCheck, leaveCheck, polCheck], violation ? { violation, valueUsd, host: TRANSFER_POLICY_HOST } : null)
  const blocked = !guardrails.ok
  return {
    summary: `Send ${amountShown} ${label}${allSuffix} to ${shortAddr(to)} on ${params.chainName}.`,
    guardrails,
    blocked,
    ...(blocked ? { refusal: guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note).join(' ') } : {}),
    tx,
    note: valueUsd != null ? `Worth ~$${valueUsd.toLocaleString()} (${probe?.via}).` : 'No live price found for this token — value untracked.',
  }
}
