// One spot swap as JSON for the iPhone app (squad app-transact, wire C).
//
// POST /api/swap/build wraps the builders the chat route already uses — no
// new swap builder: buildUniswapSwap (quote, calldata, its own calldata
// guard), v3ApprovalSteps (reset? + approve in signing order),
// resolveCreatorPayout (who the link's half pays, read from the database),
// gateSignablePayload (the affordability gate) and the dry-run gate from
// POST /api/tx/refresh. Base and Uniswap v3 only, for now (decision 4).
//
// The fee tier is decided HERE: 20 bps, or 50 bps with the creator split
// only when `linkSlug` names a live (not revoked) link — resolved exactly as
// /api/chat resolves intentLinkSlug. Nothing in the body can set it.
//
// `buildAppSwap` takes test seams (`reader` for the balances, `dryRun` for
// the revert gate) so scripts/swap-build-pins.ts can pin the unblocked shape
// for a throwaway address without funding, signing or sending anything.

import { SWAP_FEE_BPS, LINK_SWAP_FEE_BPS, TREASURY_ADDRESS } from '@/lib/fees'
import { buildUniswapSwap, NoV3PoolError, UNI_DEFAULT_SLIPPAGE_BPS, v3ApprovalSteps } from '@/lib/uniswap-venue'
import { resolveCreatorPayout } from '@/lib/creator-split'
import { gateSignablePayload, type BalanceReader } from '@/lib/affordability'
import { dryRunGateBody, type DryRunGateBody } from '@/lib/dry-run-gate'
import { chainById, buysNativeEth } from '@/lib/chains'
import { resolveToken } from '@/lib/cow'
import { ensureTokenList, UnknownTokenError } from '@/lib/token-list'
import { INTENT_SLUG_RE } from '@/lib/intent-links'
import { OffTapeError, TapeUnavailableError } from '@/lib/stock-tape'
import { creatorStamp } from '@/lib/swap-exec'
import { builtTxsOf, CHAT_EXPECTATION_SLUG, type BuiltTx } from '@/lib/link-receipt-verify'

// ── Pure ───────────────────────────────────────────────────────────────────

export const APP_SWAP_CHAIN_IDS = [8453] as const
export const APP_SWAP_VENUE = 'uniswap-v3' as const
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/
/** A symbol, never an address: the app names tokens from the site's list. */
const SYMBOL_RE = /^[A-Za-z][A-Za-z0-9.]{0,19}$/
const AMOUNT_RE = /^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,18})?$/

export interface AppSwapInput {
  sellToken: string
  buyToken: string
  amountHuman: string
  chainId: number
  from: string
  linkSlug?: string
}

/** The body, checked. Only these six fields are read: anything else
 *  (a `feeBps`, a `creator`, a `recipient`) is ignored. */
export function parseAppSwapBody(body: unknown): { ok: true; input: AppSwapInput } | { ok: false; detail: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, detail: 'body must be a JSON object' }
  const b = body as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
  const sellToken = str(b.sellToken)
  const buyToken = str(b.buyToken)
  const amountHuman = str(b.amountHuman)
  const chainRaw = str(b.chainId)
  const from = str(b.from)
  if (!SYMBOL_RE.test(sellToken) || !SYMBOL_RE.test(buyToken)) return { ok: false, detail: 'sellToken and buyToken are token symbols' }
  if (sellToken.toUpperCase() === buyToken.toUpperCase()) return { ok: false, detail: 'sellToken and buyToken must differ' }
  if (!AMOUNT_RE.test(amountHuman) || !(Number(amountHuman) > 0)) return { ok: false, detail: 'amountHuman is a positive decimal string' }
  if (!/^[0-9]{1,10}$/.test(chainRaw) || !(APP_SWAP_CHAIN_IDS as readonly number[]).includes(Number(chainRaw))) return { ok: false, detail: 'chainId must be 8453 (Base)' }
  if (!ADDR_RE.test(from)) return { ok: false, detail: 'from is a 0x address' }
  let linkSlug: string | undefined
  if (b.linkSlug !== undefined && b.linkSlug !== null && b.linkSlug !== '') {
    // A malformed slug is simply no slug (the base rate), as in /api/chat.
    linkSlug = typeof b.linkSlug === 'string' && INTENT_SLUG_RE.test(b.linkSlug) ? b.linkSlug : undefined
  }
  return { ok: true, input: { sellToken, buyToken, amountHuman, chainId: Number(chainRaw), from, ...(linkSlug ? { linkSlug } : {}) } }
}

/** The static addresses a client pins at build time, per chain. */
export function swapAllowlist() {
  const chains: Record<string, unknown> = {}
  for (const id of APP_SWAP_CHAIN_IDS) {
    const c = chainById(id)
    if (!c?.uniswap) continue
    const router = c.uniswap.swapRouter02.toLowerCase()
    chains[String(id)] = {
      chainId: id,
      name: c.name,
      venue: APP_SWAP_VENUE,
      routers: { uniswapV3SwapRouter02: router },
      // SwapRouter02 pulls the sell token itself: the approve's spender is the router.
      spenders: { uniswapV3SwapRouter02: router },
      treasury: TREASURY_ADDRESS.toLowerCase(),
      wrappedNative: c.wrappedNative.toLowerCase(),
      tokens: Object.fromEntries(Object.entries(c.tokens).map(([sym, t]) => [sym, { address: t.address.toLowerCase(), decimals: t.decimals }])),
    }
  }
  return { version: 1, chains }
}

// ── Build ──────────────────────────────────────────────────────────────────

export type AppSwapStep = {
  kind: 'approve' | 'swap'
  label: string
  title: string
  tx: { to: string; data: string; value: string; chainId: number }
  validUntil?: number
}

export type AppSwapResponse = { status: 200 | 400 | 502; body: Record<string, unknown> }

/** 50 bps when `linkSlug` names a live link (exists, not revoked), else 20 —
 *  the same lookup /api/chat makes for intentLinkSlug. A lookup failure falls
 *  open to the base rate. */
export async function linkFeeTier(linkSlug: string | undefined): Promise<{ feeBps: number; liveSlug?: string }> {
  if (!linkSlug) return { feeBps: SWAP_FEE_BPS }
  try {
    const { default: prisma } = await import('@/lib/db')
    const link = await prisma.intentLink.findUnique({ where: { id: linkSlug }, select: { revoked: true } })
    if (link && !link.revoked) return { feeBps: LINK_SWAP_FEE_BPS, liveSlug: linkSlug }
  } catch {
    /* base rate */
  }
  return { feeBps: SWAP_FEE_BPS }
}

const bad = (detail: string): AppSwapResponse => ({ status: 400, body: { error: 'bad_request', detail } })
const lower = (a: string) => a.toLowerCase()

/** The structured `quote`, `fee` and `expect` of a built v3 swap: one place,
 *  so POST /api/swap/build and POST /api/tx/refresh (its re-quote) answer the
 *  same objects. `expect` is omitted when a token does not resolve on a
 *  chain with Uniswap v3 (refresh accepts other recipes). */
export function appSwapFacts(
  uni: Pick<Awaited<ReturnType<typeof buildUniswapSwap>>, 'guardrails' | 'expectedOut' | 'minimumOut' | 'creatorPaid'>,
  input: { sellToken: string; buyToken: string; amountHuman: string; chainId: number; feeBps: number },
) {
  const { chainId, feeBps } = input
  const sellSym = input.sellToken.toUpperCase()
  const buySym = input.buyToken.toUpperCase()
  const valueUsd = uni.guardrails.valueUsd
  const chain = chainById(chainId)
  const sellAddr = resolveToken(input.sellToken, chainId)
  const buyAddr = resolveToken(input.buyToken, chainId)
  return {
    quote: {
      sell: { symbol: sellSym, amount: input.amountHuman, ...(valueUsd !== null ? { usd: Math.round(valueUsd * 100) / 100 } : {}) },
      buyExpected: { symbol: buySym, amount: uni.expectedOut ?? null },
      buyMin: { symbol: buySym, amount: uni.minimumOut },
      slippageBps: UNI_DEFAULT_SLIPPAGE_BPS,
    },
    fee: {
      bps: feeBps,
      ...(valueUsd !== null ? { usd: Math.round(((valueUsd * feeBps) / 10_000) * 10_000) / 10_000 } : {}),
      ...(uni.creatorPaid ? { creator: uni.creatorPaid.address.toLowerCase(), creatorBps: uni.creatorPaid.bps } : {}),
    },
    ...(chain?.uniswap && sellAddr && buyAddr
      ? {
          expect: {
            chainId,
            router: lower(chain.uniswap.swapRouter02),
            sellTokenAddress: lower(sellAddr),
            buyTokenAddress: lower(buyAddr),
            sellIsNative: input.sellToken.trim().toUpperCase() === 'ETH',
            buyIsNative: buysNativeEth(input.buyToken, chainId),
            spender: lower(chain.uniswap.swapRouter02),
            treasury: lower(TREASURY_ADDRESS),
          },
        }
      : {}),
  }
}

/** What an answered build puts on record for receipt binding
 *  (lib/link-receipt-verify): its SWAP steps, under the link it was built for.
 *  Read off the answer itself, so a blocked, refused or failed build records
 *  nothing, and the slug is the LIVE one the fee tier was decided by (a
 *  malformed, unknown or revoked slug is the plain chat slug). Approvals are
 *  not recorded: an approve moves no money, and its calldata is the same for
 *  every build of that amount, so it must never stand for a trade. */
export function appSwapRecordOf(body: Record<string, unknown>): { slug: string; txs: BuiltTx[] } | null {
  if (body.blocked || !Array.isArray(body.steps)) return null
  const swaps = (body.steps as AppSwapStep[]).filter((s) => s.kind === 'swap')
  const txs = builtTxsOf({ txChain: { steps: swaps } })
  if (txs.length === 0) return null
  const slug = (body.refresh as { params?: { linkSlug?: string } } | undefined)?.params?.linkSlug
  return { slug: slug ?? CHAT_EXPECTATION_SLUG, txs }
}

export async function buildAppSwap(
  input: AppSwapInput,
  seams: {
    reader?: BalanceReader
    dryRun?: (tx: AppSwapStep['tx'], what: 'swap' | 'approval') => Promise<DryRunGateBody | null>
    /** The caller proved it holds `from` (a session or device token for it).
     *  Only then does a policy refusal write a "blocked" row to its ledger. */
    provenWallet?: boolean
  } = {},
): Promise<AppSwapResponse> {
  const { chainId, from } = input
  const chain = chainById(chainId)
  if (!chain?.uniswap) return bad('chainId must be 8453 (Base)')
  await ensureTokenList(chainId)
  const sellAddr = resolveToken(input.sellToken, chainId)
  const buyAddr = resolveToken(input.buyToken, chainId)
  if (!sellAddr) return bad(`unknown sellToken on ${chain.name}: ${input.sellToken}`)
  if (!buyAddr) return bad(`unknown buyToken on ${chain.name}: ${input.buyToken}`)
  if (sellAddr === buyAddr) return bad('sellToken and buyToken must differ')

  const { feeBps, liveSlug } = await linkFeeTier(input.linkSlug)
  // Who the creator's half pays: read from the link row (or the wallet's
  // first-touch referral), never from the body — the chat route's call.
  const creator = await resolveCreatorPayout({ wallet: from, linkSlug: liveSlug })

  let uni: Awaited<ReturnType<typeof buildUniswapSwap>>
  try {
    uni = await buildUniswapSwap({ sellToken: input.sellToken, buyToken: input.buyToken, amountHuman: input.amountHuman, from, chainId, feeBps, creator, recordBlocked: seams.provenWallet === true })
  } catch (err) {
    if (err instanceof UnknownTokenError) return bad(err.message)
    if (err instanceof NoV3PoolError || err instanceof OffTapeError) return { status: 200, body: { blocked: true, blockKind: 'execution', reasons: [err.message] } }
    if (err instanceof TapeUnavailableError) return { status: 200, body: { blocked: true, blockKind: 'execution', reasons: [err.message] } }
    const msg = err instanceof Error ? err.message : String(err)
    if (/amount|must differ|valid wallet/i.test(msg)) return bad(msg.slice(0, 200))
    return { status: 502, body: { error: 'upstream', detail: msg.slice(0, 200) } }
  }
  if (uni.blocked) {
    const reasons = uni.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note)
    return { status: 200, body: { blocked: true, blockKind: 'policy', reasons: reasons.length ? reasons : ['a safety check failed'], guardrails: uni.guardrails.checks } }
  }

  const sellSym = input.sellToken.toUpperCase()
  const buySym = input.buyToken.toUpperCase()
  const strip = (t: { to: string; data: string; value: string; chainId: number }) => ({ to: lower(t.to), data: t.data, value: t.value, chainId: t.chainId })
  const approvals = v3ApprovalSteps(uni, sellSym)
  const steps: AppSwapStep[] = [
    ...approvals.map((a) => ({ kind: 'approve' as const, label: a.label, title: a.title, tx: strip(a.tx) })),
    { kind: 'swap', label: 'swap', title: `Swap ${input.amountHuman} ${sellSym} → ${buySym}`, tx: strip(uni.swapTx), validUntil: uni.validUntil },
  ]

  // Affordability: the same gate every chat artifact passes. A provable
  // shortfall withholds the steps; an unreadable balance passes (the gate's
  // own rule: a failed read is never a refusal).
  const gated = await gateSignablePayload({ txChain: { summary: uni.summary, steps } } as Record<string, unknown>, from, {
    reader: seams.reader,
    ask: `swap ${input.amountHuman} ${sellSym} to ${buySym}`,
    log: (line) => console.warn('[swap/build]', line),
  })
  if (gated.verdict?.kind === 'short') {
    const v = gated.verdict
    return {
      status: 200,
      body: {
        blocked: true,
        blockKind: 'funds',
        reasons: [String(gated.payload.reply ?? 'the wallet cannot pay for this')],
        short: { chainId: v.chainId, token: v.token, symbol: v.symbol, held: v.held.toString(), needs: v.needs.toString(), gas: v.gas },
      },
    }
  }

  // Dry-run whatever can be simulated now: an approval always; the swap only
  // when no approval stands in front of it (it would revert on the missing
  // allowance until the approval mines — that one is re-quoted and
  // dry-run by POST /api/tx/refresh).
  const dryRun = seams.dryRun ?? ((tx, what) => dryRunGateBody(chainId, from, tx, what, 'app-swap-build', '[swap/build]'))
  for (const s of approvals.length ? steps.slice(0, approvals.length) : steps) {
    const g = await dryRun(s.tx, s.kind === 'approve' ? 'approval' : 'swap')
    if (g && 'blocked' in g) return { status: 200, body: { blocked: true, blockKind: g.blockKind, reasons: [g.reasons] } }
    // A `pending` on a fresh build means the node lags on an allowance we just
    // read; the step is still the right one — offer it, refresh covers the rest.
  }

  const facts = appSwapFacts(uni, { ...input, feeBps })
  return {
    status: 200,
    body: {
      summary: uni.summary,
      quote: facts.quote,
      fee: facts.fee,
      steps,
      refresh: {
        kind: 'uniswap-swap',
        stepIndex: approvals.length,
        params: {
          sellToken: input.sellToken,
          buyToken: input.buyToken,
          amountHuman: input.amountHuman,
          chainId: String(chainId),
          feeBps: String(feeBps),
          ...(liveSlug ? { linkSlug: liveSlug } : {}),
          ...creatorStamp(uni.creatorPaid),
        },
      },
      expect: facts.expect,
      guardrails: uni.guardrails.checks,
      venue: APP_SWAP_VENUE,
    },
  }
}
