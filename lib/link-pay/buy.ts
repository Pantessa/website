// lib/link-pay/buy.ts — which intent links get the "ways to pay" list, and what such a link buys (2026-12-18).
//
// Checkout's pay page lists every way a connected wallet can pay an order (lib/checkout/funding). A link landing gets
// the same list for ONE kind of link first: a dollar buy that settles on Base, the whole ask and nothing else, as in
// "Buy $50 of ETH on Base". What the list plans toward is read HERE, from the link's STORED ask: the dollars, the
// token bought, the chain. The page sends none of it.
//
// The buy is paid in USDC on Base (the job's `dollar-buy` step sells the chain's own dollar token: lib/jobs), so the
// plan's target is the same one Checkout has, and its last step is the buy written in ONE canonical form by this
// file, never the link's own words: a creator's phrasing cannot put anything into the sentence a wallet runs.
//
// A link is a stranger's content. One that routes value to somebody else (lib/content-origin outboundToThirdParty,
// or the row's mint-time stamp) gets no plan at all, whatever it parses as.
//
// Pure and client-safe.
import { chainByKey } from '@/lib/chains'
import { outboundToThirdParty } from '@/lib/content-origin'
import { MIN_LEG_USD, type PlanEnd } from '@/lib/checkout/funding'

/** Anchored on the WHOLE ask: a sentence that merely contains a dollar buy is some other ask. */
const LINK_BUY_RE = /^\s*buy\s+\$(\d{1,6}(?:\.\d{1,2})?)(?:\s+worth)?\s+of\s+\$?([A-Za-z]{2,12})\s+on\s+base\s*[.!]?\s*$/i

export const LINK_BUY_MIN_USD = 1
export const LINK_BUY_MAX_USD = 10_000
/** The buy itself: an approval and the swap, about a minute. */
export const LINK_BUY_COST = { signatures: 2, minutes: 1 } as const
/**
 * Dollars of ETH sent to Base first when the wallet holds none there: the buy is a transaction the wallet sends, so
 * it needs gas where it lands. The smallest bridge leg the planner writes; what is not spent stays in the wallet.
 */
export const LINK_GAS_LEG_USD = MIN_LEG_USD.bridge
/** Under this many dollars of ETH on Base the wallet cannot send the buy (lib/crypto-pay/fund-ask GAS_RESERVE_USD.base). */
export const LINK_HOME_GAS_USD = 0.3

export interface LinkBuy {
  usd: number
  /** The token bought, upper case, one the registry lists on Base. */
  token: string
  chainKey: 'base'
  chainName: 'Base'
  /** "Buy $50 of ETH on Base": the plan's last segment and the words the page leads with. */
  segment: string
}

/** The tokens a dollar never buys from this list: the dollar token itself. */
const NOT_BOUGHT = new Set(['USDC', 'USDBC'])

function parseOne(ask: string): LinkBuy | null {
  if (typeof ask !== 'string' || ask.length > 120) return null
  const m = ask.match(LINK_BUY_RE)
  if (!m) return null
  const usd = Number(m[1])
  const token = m[2].toUpperCase()
  if (!Number.isFinite(usd) || usd < LINK_BUY_MIN_USD || usd > LINK_BUY_MAX_USD) return null
  // The registry's own token on Base, or it is not planned for: a job must never end in a buy nothing can build.
  if (NOT_BOUGHT.has(token) || !chainByKey('base')?.tokens[token]) return null
  return { usd, token, chainKey: 'base', chainName: 'Base', segment: `Buy $${String(usd)} of ${token} on Base` }
}

export interface LinkBuyRow {
  ask: string
  variants?: readonly string[] | null
  outboundThirdParty?: boolean | null
}

/**
 * What this link buys, or null when it is not the one kind the list serves. Every phrasing the link may show (its
 * ask and its A/B variants) must read as the SAME buy, and none may be outbound: the plan does not depend on which
 * phrasing a visit drew, so the request need not say.
 */
export function linkBuyOf(row: LinkBuyRow): LinkBuy | null {
  if (row.outboundThirdParty) return null
  const phrasings = [row.ask, ...(row.variants ?? [])]
  let buy: LinkBuy | null = null
  for (const p of phrasings) {
    if (outboundToThirdParty(p).outbound) return null
    const one = parseOne(p)
    if (!one) return null
    if (buy && buy.segment !== one.segment) return null
    buy = one
  }
  return buy
}

/** A holding of the token being bought is never sold to buy it (ETH and WETH are one asset here). */
export function sameAsset(a: string, b: string): boolean {
  const n = (s: string) => (s.toUpperCase() === 'WETH' ? 'ETH' : s.toUpperCase())
  return n(a) === n(b)
}

/** The plan's last step for this buy. `homeGasUsd` is set by the server when the wallet is short of gas on Base. */
export function linkBuyEnd(buy: LinkBuy, homeGasUsd = 0): PlanEnd {
  return { segment: buy.segment, ...LINK_BUY_COST, ...(homeGasUsd > 0 ? { homeGasUsd } : {}) }
}

/** The parts of the server's answer the landing reads to decide whether the list is worth showing. */
export interface WaysVerdictInput {
  available?: boolean
  amountUsdc?: string
  coverable?: boolean
  sources?: readonly { kind: string; unavailable?: string }[]
  plan?: { heldUsd: number }
}

/**
 * Does the list add anything for this wallet? The first answer decides; null (unread) means no. When it does not,
 * the landing runs exactly as it did before the list existed.
 */
export function waysWorthShowing(a: WaysVerdictInput | null): boolean {
  if (!a || a.available === false || !a.sources || !a.plan) return false
  const usable = a.sources.filter((s) => s.kind !== 'direct' && !s.unavailable)
  const heldCovers = a.plan.heldUsd >= Number(a.amountUsdc ?? Infinity)
  // USDC on Base is the only way: the landing's own run is that way already.
  if (heldCovers) return usable.length > 0
  // Nothing here can cover it: the chat's funding plan says what it sees, and it reads holdings this list does not.
  return usable.length > 0 && a.coverable !== false
}
