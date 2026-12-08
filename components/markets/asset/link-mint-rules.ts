// The link mint's rules: pure, no React (squad asset-page, lane share).
//
// An intent link is a sentence with an address: "Buy $20 of BTC" at
// /i/<slug>. Anyone signed in can make one, and making one is free: the mint
// is one row (app/api/intent-links), no transaction and no signature beyond
// the sign-in itself. What its maker earns is a rule in lib/fees, and every
// figure in the copy is read from there, never typed.
//
// Which markets get the offer: only one a SWAP can buy. A link pays its maker
// on swaps; a perp order does not pay a maker today, so a market that trades
// here only as a perp (a Hyperliquid chart, a coin whose home is not an EVM
// chain) gets no offer, and neither does a look-only index. The sentence is
// the header strip's own (lib/trade-asks execAsks): the chip is the contract.

import type { ChartPair } from '@/lib/charts'
import { CREATOR_FEE_SPLIT, LINK_FEE_PCT } from '@/lib/fees'
import { execAsks } from '@/lib/trade-asks'

/** The sizes the link offers, in whole dollars: the order ticket's own presets. */
export const LINK_SIZES = [10, 25, 50, 100] as const

/** The size a link starts on when the page has none of its own (the ticket's default). */
export const LINK_DEFAULT_USD = 25

/** The most a link's size follows the page's ticket to: a link is a small trade to pass on. */
export const LINK_MAX_USD = 10_000

/** The buy a link can carry for this market: a spot or stock swap, never a perp. Null = no offer. */
export function linkAskFor(pair: ChartPair | null | undefined, usd: number): string | null {
  if (!pair) return null
  const buy = execAsks(pair, { usd }).find((a) => a.side === 'buy' && (a.kind === 'spot' || a.kind === 'stock'))
  return buy?.ask ?? null
}

/** A dollar size a link can wear: whole, at least $1, capped. */
export function linkUsdOf(usd: number | null | undefined): number | null {
  if (usd == null || !Number.isFinite(usd) || usd < 1) return null
  return Math.min(LINK_MAX_USD, Math.max(1, Math.round(usd)))
}

/** The segmented choice: the presets, with the page's own size among them when it is not one. */
export function linkSizesFor(usd: number): number[] {
  const out: number[] = [...LINK_SIZES]
  if (!out.includes(usd)) out.push(usd)
  return out.sort((a, b) => a - b)
}

/** The maker's share in words: "half" while the split is a half. */
export const LINK_MAKER_SHARE = CREATOR_FEE_SPLIT === 0.5 ? 'half' : `${Math.round(CREATOR_FEE_SPLIT * 100)}%`

/** THE earn sentence: the rule, never an outcome. A link pays on swaps. */
export const LINK_EARN_LINE = `On a swap made through your link the fee is ${LINK_FEE_PCT}, and ${LINK_MAKER_SHARE} of it is yours.`

/** What making one costs. */
export const LINK_FREE_LINE = 'Making a link is free.'

/** What the friend does with it. */
export const LINK_OPEN_LINE = 'Whoever opens it connects a wallet and signs. Nothing moves without their signature.'

// ── A visitor's own link, remembered on this browser ─────────────────────
// So a second visit shows the link instead of the offer, with no request.
// Keyed by the signed-in address: one browser, two accounts, two sets.

export const LINK_MEMO_KEY = 'pantessa.linkMint.v1'

type Memo = Record<string, Record<string, string>>

const askKey = (ask: string) => ask.trim().toLowerCase()

export function readLinkMemo(raw: string | null, address: string | null): Record<string, string> {
  if (!raw || !address) return {}
  try {
    const all = JSON.parse(raw) as Memo
    const mine = all?.[address.toLowerCase()]
    if (!mine || typeof mine !== 'object') return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(mine)) if (typeof v === 'string' && /^[a-z0-9][a-z0-9-]{2,14}[a-z0-9]$/.test(v)) out[k] = v
    return out
  } catch {
    return {}
  }
}

export function writeLinkMemo(raw: string | null, address: string, ask: string, slug: string): string {
  let all: Memo = {}
  try {
    all = (raw ? (JSON.parse(raw) as Memo) : {}) ?? {}
  } catch {
    all = {}
  }
  const who = address.toLowerCase()
  const mine = { ...(all[who] ?? {}), [askKey(ask)]: slug }
  // A browser keeps the last 40 it made: a memo, not the record (the studio is the record).
  const kept = Object.fromEntries(Object.entries(mine).slice(-40))
  return JSON.stringify({ ...all, [who]: kept })
}

/** Forget one link (it was retired). */
export function dropLinkMemo(raw: string | null, address: string, slug: string): string {
  let all: Memo = {}
  try {
    all = (raw ? (JSON.parse(raw) as Memo) : {}) ?? {}
  } catch {
    all = {}
  }
  const who = address.toLowerCase()
  return JSON.stringify({ ...all, [who]: Object.fromEntries(Object.entries(all[who] ?? {}).filter(([, v]) => v !== slug)) })
}

export const memoSlugFor = (memo: Record<string, string>, ask: string | null): string | null => (ask ? (memo[askKey(ask)] ?? null) : null)

/** A link the visitor already has that IS this plain sentence: same ask, no end date, cap, list or redirect. */
export function plainLinkFor(
  links: Array<{ slug: string; ask: string; expiresAt: string | null; maxSigns: number | null; allowCount: number; redirectUrl: string | null }> | null | undefined,
  ask: string,
): string | null {
  const hit = (links ?? []).find((l) => askKey(l.ask) === askKey(ask) && !l.expiresAt && l.maxSigns == null && !l.allowCount && !l.redirectUrl)
  return hit?.slug ?? null
}
