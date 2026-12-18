// lib/quotes.ts — the batched last-price reader behind GET /api/quotes and
// the alerts cron (MARKETS/WATCH, 2026-09-11). Server-only. Every source is
// the keyless public feed the candle proxy already trusts (lib/charts.ts):
//
//   robinhood   — ONE batch historicals call for every stock in the request
//                 (`?symbols=A,B,C`, 24/7 bounds): last non-interpolated
//                 close vs the tape's previous_close_price, plus ONE wider
//                 read for whatever that window came back quiet for (the
//                 weekend, a holiday, a thin name) — see RH_WIDE_WINDOW.
//                 Yahoo's daily chart is the per-symbol fallback when the
//                 batch is down, and its `last` is a REGULAR-session close,
//                 which is a different number from the 24/7 tape the 4663
//                 stock tokens track (lib/stock-tape prices fills off it).
//   coinbase    — /products/<X>-USD/stats (last + 24h open), per symbol.
//   hyperliquid — ONE metaAndAssetCtxs call serves every perp (markPx vs
//                 prevDayPx), cached for the whole TTL.
//   index       — look-only index data (the 10-year yield, the VIX, the
//                 dollar index, the Nasdaq 100, the Dow, the Russell 2000):
//                 one small daily read per symbol from the chart host the
//                 stock fallback uses, cached INDEX_QUOTE_TTL_MS (the data
//                 is delayed up to 15 minutes; a minute's cache costs
//                 nothing a reader could see). The change is against the
//                 previous session's close, the session is read off the
//                 print's age (lib/index-data), and a host that does not
//                 answer serves the last good quote for a while, then omits.
//   rhcoin      — the pool-charted Robinhood Chain coins (lib/robinhood-coins):
//                 ONE call to the pool data host prices every coin in the
//                 registry (lib/robinhood-coins-server), kept a minute.
//
// Cost scales with SYMBOLS, not users: a quote is cached per symbol for
// QUOTE_TTL_MS, in-flight reads are shared, and a feed miss omits the
// symbol (never a 500 — the README contract). `readQuotes` is the injection
// seam the cron's dedup pin counts through.

import { chartPairFor, resolveChartPair, type ChartPair } from '@/lib/charts'
import { hlPerpUniverseFresh, primeHlUniverse } from '@/lib/hl-universe'
import { indexQuoteOf, type IndexChartPayload } from '@/lib/index-data'
import { COIN_QUOTE_TTL_MS, readCoinQuotes } from '@/lib/robinhood-coins-server'
import { normalizeWatchSymbol, sessionFor, type Quote } from '@/lib/watchlists'

export const QUOTE_TTL_MS = 15_000
/** An index quote is served from memory this long (delayed data). */
export const INDEX_QUOTE_TTL_MS = 60_000
/** While the index host errors, the last good quote may be this old. */
export const INDEX_QUOTE_STALE_MS = 30 * 60_000
/** After the index host fails for a symbol, it is not asked again for this
 *  long: a board polling fourteen rows must not wait on a down host. */
export const INDEX_QUOTE_BACKOFF_MS = 30_000
/** One index read may take this long (the batch a board polls waits on it). */
const INDEX_TIMEOUT_MS = 4_000
export const QUOTES_MAX_SYMBOLS = 250
/** Robinhood's batch historicals answers 400 past 75 symbols (measured
 *  2026-09-16: 75 → 200, 76 → 400). A bigger request sent in one call failed
 *  whole, and every stock on the board fell back to Yahoo's regular-session
 *  price — which the stock-swap tape check (lib/stock-tape) then compared a
 *  24/7 pool against. */
export const ROBINHOOD_BATCH_MAX = 75
const UPSTREAM_TIMEOUT_MS = 6_000
const COINBASE_CONCURRENCY = 6
const UA = 'Mozilla/5.0 (compatible; Pantessa/1.0; +https://www.pantessa.com)'

export type QuoteMap = Record<string, Quote>

interface CacheEntry {
  at: number
  quote: Quote
  /** How long this entry is fresh (an index quote keeps longer than the rest). */
  ttl: number
}

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<Quote | null>>()
/** When the index host last failed for a symbol (the backoff's clock). */
const indexFailedAt = new Map<string, number>()

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

const quoteOf = (last: number, prev: number, feed: string, pair: ChartPair, asOf = Date.now()): Quote | null => {
  if (!(last > 0) || !Number.isFinite(prev)) return null
  const chg = prev > 0 ? last - prev : 0
  return { last, chg, chgPct: prev > 0 ? (chg / prev) * 100 : 0, asOf, feed, session: sessionFor(pair.source), chartable: true }
}

// ── Coinbase ────────────────────────────────────────────────────────────────

async function fetchCoinbase(pair: ChartPair): Promise<Quote | null> {
  const res = await fetchWithTimeout(`https://api.exchange.coinbase.com/products/${pair.pair}/stats`)
  if (!res.ok) throw new Error(`coinbase ${res.status}`)
  const raw = (await res.json()) as { open?: string; last?: string }
  return quoteOf(Number(raw.last), Number(raw.open), 'coinbase', pair)
}

// ── Hyperliquid (one call, every perp) ──────────────────────────────────────

interface HlCtx {
  markPx?: string
  prevDayPx?: string
}
type HlDex = 'main' | 'xyz'
const hlSnapshots: Record<HlDex, { at: number; byCoin: Map<string, HlCtx> } | null> = { main: null, xyz: null }
const hlInflights: Record<HlDex, Promise<Map<string, HlCtx>> | null> = { main: null, xyz: null }

/** One dex's `metaAndAssetCtxs`: the contexts keyed by the venue's coin name
 *  ('HYPE', 'kPEPE', 'xyz:GOLD'). The universe half primes lib/hl-universe
 *  (the chart pair table's source), so a quotes read warms the table for
 *  free. Throws on a bad answer. */
async function hlDexContexts(dex: HlDex): Promise<Map<string, HlCtx>> {
  const res = await fetchWithTimeout('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(dex === 'main' ? { type: 'metaAndAssetCtxs' } : { type: 'metaAndAssetCtxs', dex }),
  })
  if (!res.ok) throw new Error(`hyperliquid ${res.status}`)
  const [meta, ctxs] = (await res.json()) as [{ universe?: { name: string; isDelisted?: boolean }[] }, HlCtx[]]
  const byCoin = new Map<string, HlCtx>()
  ;(meta.universe ?? []).forEach((u, i) => {
    if (ctxs?.[i]) byCoin.set(u.name, ctxs[i])
  })
  if (byCoin.size === 0) throw new Error('hyperliquid shape')
  primeHlUniverse(dex, meta.universe ?? [])
  return byCoin
}

/** A dex's contexts, cached QUOTE_TTL_MS with one inflight read shared —
 *  N main-book perps still cost ONE call, and the xyz dex is read only when
 *  an xyz pair ('xyz:GOLD') is being quoted, so the main path's venue load is
 *  exactly what it was before the dex existed here. */
async function hlContexts(dex: HlDex): Promise<Map<string, HlCtx>> {
  const snap = hlSnapshots[dex]
  if (snap && Date.now() - snap.at < QUOTE_TTL_MS) return snap.byCoin
  if (hlInflights[dex]) return hlInflights[dex]
  hlInflights[dex] = (async () => {
    const byCoin = await hlDexContexts(dex)
    hlSnapshots[dex] = { at: Date.now(), byCoin }
    return byCoin
  })().finally(() => {
    hlInflights[dex] = null
  })
  return hlInflights[dex]
}

/** The dex a pair's coin lives on: 'xyz:GOLD' → xyz, 'HYPE' / 'kPEPE' → main. */
const hlDexOf = (coin: string): HlDex => (coin.startsWith('xyz:') ? 'xyz' : 'main')

async function fetchHyperliquid(pair: ChartPair): Promise<Quote | null> {
  const ctx = (await hlContexts(hlDexOf(pair.pair))).get(pair.pair)
  if (!ctx) return null
  return quoteOf(Number(ctx.markPx), Number(ctx.prevDayPx), 'hyperliquid', pair)
}

// ── Robinhood (one batch call for every stock in the request) ───────────────

interface RhRow {
  close_price?: string
  interpolated?: boolean
  begins_at?: string
}
interface RhResult {
  symbol?: string
  previous_close_price?: string
  historicals?: RhRow[]
}

/** One `marketdata/historicals` window. */
interface RhWindow {
  interval: string
  span: string
}

/** The in-session window: 5-minute buckets over the trailing 24 hours, so the
 *  last print is at most 5 minutes old. */
export const RH_NEAR_WINDOW: RhWindow = { interval: '5minute', span: 'day' }
/** The window that survives the tape's own close. The 24-hour market prints
 *  08:00Z–23:59Z on weekdays only (measured 2026-09-21: 16 hourly buckets a
 *  day Mon–Fri, none Sat/Sun), so the trailing-24h window above goes blind
 *  from Saturday ~23:55Z until Monday 08:00Z — about 32 hours every week,
 *  and 56 around a Monday holiday, which is still inside the tape's own 96h
 *  staleness bound, so nothing reads as stale: the wrong price is simply
 *  served as current. A week of hourly buckets always holds the last
 *  print. Hourly, not 5-minute: 2,016 buckets a symbol is 26.8 MiB for a
 *  75-symbol batch against 2.26 MiB at 168 (measured), and the hour bucket's
 *  close IS the last 5-minute close inside it (AAPL 334.875 both ways,
 *  2026-09-18T23Z). `interval=day` is NOT an option — its close is the
 *  regular-session close even under `bounds=24_7` (AAPL 336.13, the same
 *  number Yahoo serves), which is the price this whole path exists to avoid. */
export const RH_WIDE_WINDOW: RhWindow = { interval: 'hour', span: 'week' }

/** What one window knows about a symbol. `last` is absent when the window
 *  holds no real print; `prev` only ever comes off RH_NEAR_WINDOW — the wider
 *  spans drop `previous_close_price` entirely (measured, 10 and 75 symbols). */
export interface RhRead {
  last?: { price: number; asOf: number }
  prev?: number
}

/** Symbols with a `previous_close_price` but no print in this window. They are
 *  the retry list: the tape has a price for them, just not inside this span. */
export function quietSymbols(reads: ReadonlyMap<string, RhRead>, asked: readonly string[]): string[] {
  return asked.filter((s) => !reads.get(s.toUpperCase())?.last)
}

/** A window's answer for a batch, keyed by ticker. Rows with no usable print
 *  still appear when the row carried a previous close. */
async function fetchRobinhoodWindow(symbols: string[], window: RhWindow): Promise<Map<string, RhRead>> {
  const out = new Map<string, RhRead>()
  if (symbols.length === 0) return out
  const res = await fetchWithTimeout(
    `https://api.robinhood.com/marketdata/historicals/?symbols=${encodeURIComponent(symbols.join(','))}&interval=${window.interval}&span=${window.span}&bounds=24_7`,
    { headers: { 'user-agent': UA, accept: 'application/json' } },
  )
  if (!res.ok) throw new Error(`robinhood ${window.interval}/${window.span} ${res.status}`)
  const raw = (await res.json()) as { results?: (RhResult | null)[] }
  if (!Array.isArray(raw.results)) throw new Error('robinhood shape')
  for (const r of raw.results) {
    if (!r?.symbol) continue
    const prev = Number(r.previous_close_price)
    const read: RhRead = Number.isFinite(prev) && prev > 0 ? { prev } : {}
    const rows = (Array.isArray(r.historicals) ? r.historicals : []).filter((h) => !h.interpolated && Number(h.close_price) > 0)
    const lastRow = rows[rows.length - 1]
    if (lastRow) {
      // The bucket's START. On RH_WIDE_WINDOW that reads up to 59 minutes
      // older than the print really is — never fresher, which is the safe
      // direction for the tape's staleness gate (lib/stock-tape).
      const asOf = lastRow.begins_at ? Date.parse(lastRow.begins_at) : Date.now()
      read.last = { price: Number(lastRow.close_price), asOf: Number.isFinite(asOf) ? asOf : Date.now() }
    }
    out.set(r.symbol.toUpperCase(), read)
  }
  return out
}

/**
 * The tape for a batch of stocks: the near window first (fresh to 5 minutes),
 * then ONE wider read for whatever came back quiet — the weekend, a holiday,
 * or a thin name that simply hasn't traded in 24 hours. The wider read carries
 * no previous close, so the change still measures against the near window's
 * `previous_close_price`; a symbol the near window never answered for keeps no
 * quote at all (the caller falls back to Yahoo) rather than showing a price
 * with a change we can't state.
 */
async function fetchRobinhoodBatch(symbols: string[]): Promise<Map<string, { last: number; prev: number; asOf: number }>> {
  const out = new Map<string, { last: number; prev: number; asOf: number }>()
  if (symbols.length === 0) return out
  const near = await fetchRobinhoodWindow(symbols, RH_NEAR_WINDOW)
  const quiet = quietSymbols(near, symbols)
  if (quiet.length > 0) {
    const wide = await fetchRobinhoodWindow(quiet, RH_WIDE_WINDOW).catch((err) => {
      console.warn(`[quotes] robinhood ${RH_WIDE_WINDOW.interval}/${RH_WIDE_WINDOW.span} down for ${quiet.length} quiet symbol(s) (${err instanceof Error ? err.message : String(err)}) — yahoo per symbol`)
      return null
    })
    if (wide)
      for (const [sym, r] of wide) {
        if (!r.last) continue
        const row = near.get(sym)
        if (row) row.last = r.last
        else near.set(sym, { last: r.last })
      }
  }
  for (const [sym, r] of near) {
    if (!r.last || !(r.prev !== undefined && r.prev > 0)) continue
    out.set(sym, { last: r.last.price, prev: r.prev, asOf: r.last.asOf })
  }
  return out
}

// ── Yahoo (per symbol, when the batch doesn't answer) ───────────────────────
//
// The previous close comes off the daily bars, never the chart meta's
// `chartPreviousClose`: that is the close before the requested RANGE. Measured
// 2026-09-16 on AAPL mid-session: range=5d gave 315.34 (Sep 9's close, so every
// Yahoo-served stock showed a five-day move as the day's), 2d gave 333.08, 1d
// gave 331.34, the right one. 1d isn't the fix either: it follows the calendar,
// so on a day the exchange is shut it reads flat (Bursa Malaysia's holiday the
// same day: previous close = last price). `previousClose` only rides intraday
// intervals.
//
// The rule: the close of the last daily bar dated before the day the price
// printed (`regularMarketTime`), on the exchange's calendar. It holds when the
// session's own bar has no close yet (Toyota on Tokyo after its close) and
// when the window carries a later day's bar. 5d, not 2d, so either of those
// can't push the prior session out of the window. Against Robinhood's daily
// closes that day, all 199 listings matched (chartPreviousClose: 7 within
// 0.1%). Robinhood's own `previous_close_price` takes an ex-dividend day's
// dividend off the prior close and Yahoo's bars don't, so on that day the two
// feeds' changes differ by the dividend (TSM, PR on 2026-09-16).

/** The chart fields the fallback quote reads (interval=1d). */
export interface YahooChartResult {
  meta?: { regularMarketPrice?: number; regularMarketTime?: number; exchangeTimezoneName?: string }
  timestamp?: number[]
  indicators?: { quote?: { close?: (number | null)[] }[] }
}

/** Unix seconds → 'YYYY-MM-DD' on the exchange's calendar. Every stock this
 *  fallback serves is a US listing, so a zone Intl doesn't know reads as New York. */
function exchangeDayOf(timeZone: string | undefined): (t: number) => string {
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || 'America/New_York' })
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'America/New_York' })
  }
  return (t) => {
    const parts = fmt.formatToParts(new Date(t * 1000))
    const part = (type: string) => parts.find((p) => p.type === type)?.value
    return `${part('year')}-${part('month')}-${part('day')}`
  }
}

/** The close of the session before the one the price printed in; null when the
 *  bars hold no earlier session. */
function previousSessionClose(result: YahooChartResult): number | null {
  const closes = result.indicators?.quote?.[0]?.close ?? []
  const bars = (result.timestamp ?? [])
    .map((t, i) => ({ t, c: closes[i] }))
    .filter((b): b is { t: number; c: number } => typeof b.c === 'number' && b.c > 0)
    .sort((a, b) => a.t - b.t)
  const printedAt = result.meta?.regularMarketTime || bars[bars.length - 1]?.t
  if (!printedAt) return null
  const dayOf = exchangeDayOf(result.meta?.exchangeTimezoneName)
  const session = dayOf(printedAt)
  const before = bars.filter((b) => dayOf(b.t) < session)
  return before.length > 0 ? before[before.length - 1].c : null
}

/** A Yahoo daily chart → the quote. Pure, so the harness pins it on measured
 *  payloads. No earlier session in the bars → no quote: a change we can't
 *  state isn't shown as flat. */
export function yahooQuoteOf(result: YahooChartResult, pair: ChartPair): Quote | null {
  const meta = result.meta
  if (!meta) return null
  const prev = previousSessionClose(result) ?? Number.NaN
  return quoteOf(Number(meta.regularMarketPrice), prev, 'yahoo', pair, meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now())
}

// ── Index data (per symbol; look-only) ──────────────────────────────────────

/** An index quote from the host's daily chart (lib/index-data has the rule).
 *  Pure on its inputs, so the pins feed it measured payloads. `chg` is in
 *  the quote's own unit — index points, or percentage points for a yield
 *  (×100 = basis points, the way a yield's move is stated) — and `chgPct`
 *  is the relative move. No earlier session in the bars → no quote: a
 *  change that cannot be stated is not shown as flat. */
export function indexQuoteFrom(result: IndexChartPayload, pair: ChartPair, nowMs = Date.now()): Quote | null {
  const q = indexQuoteOf(result, nowMs)
  if (!q || q.prev === null) return null
  const chg = q.last - q.prev
  return {
    last: q.last,
    chg,
    chgPct: (chg / q.prev) * 100,
    asOf: q.asOf,
    feed: 'index',
    session: q.live ? 'open' : 'closed',
    chartable: true,
    prevClose: q.prev,
    ...(q.dayHigh !== null && q.dayLow !== null ? { dayHigh: q.dayHigh, dayLow: q.dayLow } : {}),
  }
}

/** Exported for the harness's live pin. Throws when the host does not answer. */
export async function fetchIndexQuote(pair: ChartPair): Promise<Quote | null> {
  const res = await fetchWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair.pair)}?interval=1d&range=5d&includePrePost=false`,
    { headers: { 'user-agent': UA, accept: 'application/json' } },
    INDEX_TIMEOUT_MS,
  )
  if (!res.ok) throw new Error(`index ${res.status}`)
  const result = ((await res.json()) as { chart?: { result?: IndexChartPayload[] } }).chart?.result?.[0]
  if (!result?.meta) throw new Error('index shape')
  return indexQuoteFrom(result, pair)
}

/** Exported for the harness's live pin (Yahoo against Robinhood's daily closes). */
export async function fetchYahooQuote(pair: ChartPair): Promise<Quote | null> {
  const res = await fetchWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair.pair)}?interval=1d&range=5d`,
    { headers: { 'user-agent': UA, accept: 'application/json' } },
  )
  if (!res.ok) throw new Error(`yahoo ${res.status}`)
  const result = ((await res.json()) as { chart?: { result?: YahooChartResult[] } }).chart?.result?.[0]
  if (!result?.meta) throw new Error('yahoo shape')
  return yahooQuoteOf(result, pair)
}

// ── The batched reader ──────────────────────────────────────────────────────

/** Normalize + dedupe a request's symbols; the second list is what did not
 *  even normalize (junk) — the caller reports it, never 500s on it. */
export function cleanQuoteSymbols(raw: readonly string[]): { symbols: string[]; junk: string[] } {
  const seen = new Set<string>()
  const symbols: string[] = []
  const junk: string[] = []
  for (const r of raw) {
    const s = normalizeWatchSymbol(r)
    if (!s) {
      if (String(r).trim()) junk.push(String(r).trim().slice(0, 16))
      continue
    }
    if (seen.has(s)) continue
    seen.add(s)
    symbols.push(s)
    if (symbols.length >= QUOTES_MAX_SYMBOLS) break
  }
  return { symbols, junk }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return out
}

/** How many upstream reads the last call made — the cron reports it so the
 *  per-symbol dedup is a number in a response, not a comment. */
export interface QuoteRead {
  quotes: QuoteMap
  /** Symbols asked for that came back with no quote (chartless, or feed miss). */
  missing: string[]
  /** The subset of `missing` that names NO market: the symbol resolved to no
   *  pair while the venue's live universe was held and fresh. A board that
   *  lists a venue market by name drops the row on this (the venue delisted
   *  it) and keeps it on a plain miss (a feed did not answer this time). */
  unlisted: string[]
  /** Distinct symbols that had to be fetched (cache misses). */
  fetched: number
}

/**
 * Read quotes for a set of symbols. Cached per symbol for QUOTE_TTL_MS;
 * misses are grouped per source so N stocks cost ONE Robinhood call and N
 * perps cost ONE Hyperliquid call. A feed that fails omits its symbols.
 */
export async function readQuotes(symbolsRaw: readonly string[]): Promise<QuoteRead> {
  const { symbols } = cleanQuoteSymbols(symbolsRaw)
  const quotes: QuoteMap = {}
  const missing: string[] = []
  const unlisted: string[] = []
  const now = Date.now()
  const toFetch: { symbol: string; pair: ChartPair }[] = []
  const unresolved: string[] = []
  for (const s of symbols) {
    const hit = cache.get(s)
    if (hit && now - hit.at < hit.ttl) {
      quotes[s] = hit.quote
      continue
    }
    const pair = chartPairFor(s)
    if (!pair) {
      unresolved.push(s)
      continue
    }
    toFetch.push({ symbol: s, pair })
  }
  // A symbol the static table does not know may be a perp the venue lists
  // (the alerts sweep on a ZK pick, 2026-10-13): warm the live pair table
  // once (lib/charts resolveChartPair — cached 10 min, no read when fresh)
  // before calling it chartless.
  for (const s of unresolved) {
    const pair = await resolveChartPair(s)
    if (pair) toFetch.push({ symbol: s, pair })
    else {
      missing.push(s)
      // Unlisted, not merely unanswered: only with both universes in hand.
      if (hlPerpUniverseFresh('main') && hlPerpUniverseFresh('xyz')) unlisted.push(s)
    }
  }

  // Share in-flight reads across concurrent callers (two rails polling the
  // same symbol in the same second = one upstream read).
  const waits: Promise<void>[] = []
  const fresh: { symbol: string; pair: ChartPair }[] = []
  for (const f of toFetch) {
    const running = inflight.get(f.symbol)
    if (running) {
      waits.push(
        running.then((q) => {
          if (q) quotes[f.symbol] = q
          else missing.push(f.symbol)
        }),
      )
    } else fresh.push(f)
  }

  const stocks = fresh.filter((f) => f.pair.source === 'robinhood')
  const coins = fresh.filter((f) => f.pair.source === 'coinbase')
  const perps = fresh.filter((f) => f.pair.source === 'hyperliquid')
  const indexes = fresh.filter((f) => f.pair.source === 'index')
  const chainCoins = fresh.filter((f) => f.pair.source === 'rhcoin')

  // One batch promise per ROBINHOOD_BATCH_MAX stocks; each symbol's inflight
  // entry resolves off its own chunk, so one refused chunk falls back alone.
  const stockBatches: Promise<Map<string, { last: number; prev: number; asOf: number }> | null>[] = []
  for (let i = 0; i < stocks.length; i += ROBINHOOD_BATCH_MAX) {
    stockBatches.push(
      fetchRobinhoodBatch(stocks.slice(i, i + ROBINHOOD_BATCH_MAX).map((s) => s.pair.pair)).catch((err) => {
        console.warn(`[quotes] robinhood batch down (${err instanceof Error ? err.message : String(err)}) — yahoo per symbol`)
        return null
      }),
    )
  }

  const settle = (symbol: string, p: Promise<Quote | null>, ttl = QUOTE_TTL_MS, keep: () => boolean = () => true) => {
    const wrapped = p
      .catch(() => null)
      .then((q) => {
        // `keep` false = a stand-in (the last good quote, served while its host errors): never re-stamped as fresh.
        if (q && keep()) cache.set(symbol, { at: Date.now(), quote: q, ttl })
        return q
      })
      .finally(() => inflight.delete(symbol))
    inflight.set(symbol, wrapped)
    waits.push(
      wrapped.then((q) => {
        if (q) quotes[symbol] = q
        else missing.push(symbol)
      }),
    )
  }

  stocks.forEach((s, i) => {
    settle(
      s.symbol,
      stockBatches[Math.floor(i / ROBINHOOD_BATCH_MAX)].then(async (batch) => {
        const row = batch?.get(s.pair.pair)
        if (row) return quoteOf(row.last, row.prev, 'robinhood', s.pair, row.asOf)
        return fetchYahooQuote(s.pair)
      }),
    )
  })
  for (const p of perps) settle(p.symbol, fetchHyperliquid(p.pair))
  // Every pool-charted coin off ONE read of the data host (never a call per coin).
  if (chainCoins.length) {
    const read = readCoinQuotes()
    for (const c of chainCoins) settle(c.symbol, read.then((m) => { const row = m.get(c.symbol); return row ? quoteOf(row.last, row.prev, 'rhcoin', c.pair, row.asOf) : null }), COIN_QUOTE_TTL_MS)
  }
  // The index host is unofficial: when it errors, the last good quote stands
  // in for a while (it is delayed data either way) before the symbol is omitted.
  for (const ix of indexes) {
    const held = cache.get(ix.symbol)
    const standIn = () => (held && Date.now() - held.at < INDEX_QUOTE_STALE_MS ? held.quote : null)
    let answered = true
    const backingOff = Date.now() - (indexFailedAt.get(ix.symbol) ?? 0) < INDEX_QUOTE_BACKOFF_MS
    const read = backingOff
      ? Promise.reject(new Error('backing off'))
      : fetchIndexQuote(ix.pair).then((q) => {
          indexFailedAt.delete(ix.symbol)
          return q
        })
    settle(
      ix.symbol,
      read.catch((err) => {
        answered = false
        if (!backingOff) {
          indexFailedAt.set(ix.symbol, Date.now())
          console.warn(`[quotes] index data did not answer for ${ix.symbol} (${err instanceof Error ? err.message : String(err)})`)
        }
        return standIn()
      }),
      INDEX_QUOTE_TTL_MS,
      () => answered,
    )
  }
  // Coinbase is per-product; a bounded worker pool keeps a 40-coin list under
  // its public rate limit while still finishing inside one poll.
  const coinQueue = coins.map((c) => ({ c, resolve: null as null | ((q: Quote | null) => void) }))
  for (const item of coinQueue) {
    settle(
      item.c.symbol,
      new Promise<Quote | null>((resolve) => {
        item.resolve = resolve
      }),
    )
  }
  await Promise.all([
    mapLimit(coinQueue, COINBASE_CONCURRENCY, async (item) => {
      try {
        item.resolve?.(await fetchCoinbase(item.c.pair))
      } catch {
        item.resolve?.(null)
      }
    }),
    ...waits,
  ])
  // Preserve request order in `missing` and drop duplicates from shared waits.
  const missSet = new Set(missing)
  return { quotes, missing: symbols.filter((s) => missSet.has(s) && !quotes[s]), unlisted, fetched: fresh.length }
}

/** Test seam: wipe the cache (the cron's fixture pin runs on a cold cache). */
export function resetQuoteCache(): void {
  cache.clear()
  indexFailedAt.clear()
  hlSnapshots.main = null
  hlSnapshots.xyz = null
}
