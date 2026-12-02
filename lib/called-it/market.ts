// THE one door for a market (review R5, R2a, R20; squad called-it, lane FIX).
//
// Every door that keys or stores a symbol (readRecord, the scan, the add, the
// handles list) turns what a caller typed into the spelling the symbol page
// itself canonicalizes to, or a named refusal. Strict characters first
// (letters and digits only, 1 to 12: `B.T.C`, `BTC-`, `^BTC` and `$BTC` are
// refused, never collapsed), then the house resolver the symbol page uses
// (lib/charts resolveChartPair, which collapses WBTC and CBBTC to BTC), then
// the page's own name redirect (`apple` → AAPL). What the resolver answers is
// the one key: six spellings are one record, never six paid scans.
import { chartSymbolByName, resolveChartPair, type ChartPair } from '@/lib/charts'
import { JUDGE_DAYS, MIN_HISTORY_CANDLES } from './spec'

/** What a caller may type for a market: letters and digits, 1 to 12 (the resolver's own ceiling). */
export const MARKET_RE = /^[A-Za-z0-9]{1,12}$/

export type MarketDoor =
  | { ok: true; symbol: string }
  | { ok: false; http: 400 | 404 | 503; reason: string; next: { label: string; href: string }[] }

export type ResolveFn = (symbol: string) => Promise<Pick<ChartPair, 'symbol'> | null>

const MARKETS = [{ label: 'Markets', href: '/' }]

/** Typed → the canonical symbol, or a named refusal. Never throws. */
export async function marketFor(raw: unknown, opts: { resolve?: ResolveFn; byName?: (s: string) => string | null } = {}): Promise<MarketDoor> {
  const typed = typeof raw === 'string' ? raw.trim() : ''
  if (!MARKET_RE.test(typed)) return { ok: false, http: 400, reason: 'Name a market by its ticker: letters and numbers only, like BTC or AAPL.', next: MARKETS }
  const resolve = opts.resolve ?? resolveChartPair
  const byName = opts.byName ?? chartSymbolByName
  const upper = typed.toUpperCase()
  let pair: Pick<ChartPair, 'symbol'> | null
  try {
    pair = await resolve(upper)
    if (!pair) {
      const named = byName(upper)
      pair = named ? await resolve(named) : null
    }
  } catch {
    return { ok: false, http: 503, reason: 'The market list did not answer. Try again in a moment.', next: MARKETS }
  }
  if (!pair || !MARKET_RE.test(pair.symbol)) return { ok: false, http: 404, reason: `${upper} has no chart here, so there is nothing to pin a post to.`, next: MARKETS }
  return { ok: true, symbol: pair.symbol.toUpperCase() }
}

// ── Enough price history to judge a call (squad scan-gtm, 2026-12-01) ─────
//
// A call is judged on the daily close JUDGE_DAYS after it, and a post from
// before a market's first candle cannot be pinned at all. So a market with N
// daily candles can judge N - JUDGE_DAYS days of posts: at 7 candles (a
// market listed last week) a scan spends the visitor's one free scan, and
// the house's X credits, on a record where every call reads "too early to
// say". The door says so BEFORE a scan row opens: nothing is read from X,
// nothing is spent, no scan is counted. Pasting one post still works.

/**
 * The fewest daily candles a market needs before a scan may be spent on it: two judge windows, so at least a month
 * of posts can be both pinned and judged. One number, one place: lib/called-it/spec carries it, and the record reads
 * the same rule (spec historyTooThin).
 */
export { MIN_HISTORY_CANDLES }

export type HistoryDoor =
  | { ok: true; candles: number }
  | { ok: false; http: 422 | 503; reason: string; next: { label: string; href: string }[]; candles: number | null }

/** The refusal for a market with `count` daily candles, or null when that is enough. Pure; pinned. */
export function thinHistory(symbol: string, count: number, floor: number = MIN_HISTORY_CANDLES): { reason: string; next: { label: string; href: string }[] } | null {
  if (count >= floor) return null
  const days = `${count} day${count === 1 ? '' : 's'}`
  return {
    reason: `${symbol} has only ${days} of price history here. A call is judged on the close ${JUDGE_DAYS} days after it, so a scan could judge almost nothing yet. Nothing was spent, and this was not counted as your scan. It opens once ${symbol} has ${floor} days of history.`,
    next: [{ label: `Open the ${symbol} chart`, href: `/t/${encodeURIComponent(symbol)}` }],
  }
}

/** How many daily candles the house's own chart has for a symbol; null when the feed did not answer. */
async function dailyCandleCount(symbol: string): Promise<number | null> {
  // Imported here, not at the top: the market door is read by pins and pages that never need the candle loader.
  const { loadCandleSeries } = await import('@/lib/candles-server')
  const loaded = await loadCandleSeries(symbol, '1d', { deep: true })
  return loaded ? loaded.series.candles.length : null
}

/**
 * May a scan be spent on this market? Enough daily candles to judge a call → ok. Too few → a named refusal (422).
 * The chart did not answer → a named refusal too (503): the record could not be drawn either, so the scan waits
 * rather than spend on something that cannot be shown. Never throws.
 */
export async function historyFor(symbol: string, opts: { count?: (symbol: string) => Promise<number | null>; floor?: number } = {}): Promise<HistoryDoor> {
  let count: number | null
  try {
    count = await (opts.count ?? dailyCandleCount)(symbol)
  } catch {
    count = null
  }
  if (count === null || !Number.isFinite(count) || count <= 0) {
    return { ok: false, http: 503, candles: null, reason: `The chart for ${symbol} did not answer, so the scan did not start. Try again in a moment. Nothing was spent.`, next: [{ label: `Open the ${symbol} chart`, href: `/t/${encodeURIComponent(symbol)}` }] }
  }
  const thin = thinHistory(symbol, count, opts.floor)
  return thin ? { ok: false, http: 422, candles: count, ...thin } : { ok: true, candles: count }
}
