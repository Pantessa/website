// Token charts: which tokens have a live candle source, and where the candles
// come from. Pure + client-safe — the same resolver decides (a) whether a
// surface shows the uniform chart button at all and (b) which upstream the
// /api/charts/candles proxy is allowed to hit. Fail-closed: a symbol outside
// the map gets NO button and the API refuses it, so a dead pair never renders
// an empty chart.
//
// Sources are keyless public market data:
//   coinbase    — Coinbase Exchange spot candles (USD products, majors)
//   hyperliquid — HL perp candleSnapshot (venue already in our allowlist).
//                 The perp set is the venue's LIVE universe (lib/hl-universe,
//                 main book + the xyz dex, cached 10 min) over a static
//                 fallback — any perp a visitor picks on /live or the deck
//                 charts, quotes and alerts (2026-10-13; ZK / AZTEC / PURR /
//                 GRIFFAIN / kPEPE used to have no pair at all). Cold, the
//                 table is the static set: server entry points call
//                 resolveChartPair (miss → warm → retry) and the /t page
//                 hands its client shell the live list (primeHlUniverse).
//                 A stock with an xyz perp has BOTH (2026-11-19, the
//                 Anthropic listing): `/t/ANT` is the stock token and
//                 `/t/ANTPERP` (typed `/t/ANT-PERP`) the perp on the same
//                 share — one symbol, one source, so every reader that
//                 resolves by symbol stays right. See PERP_TWIN_SUFFIX.
//   robinhood   — Robinhood's own market-data historicals for the tokenized
//                 equities on Robinhood Chain (24/7 bounds — the same
//                 round-the-clock tape the on-chain stock tokens track; the
//                 proxy falls back to Yahoo Finance's chart feed when the
//                 primary is down, and says so in `feed`). Landed 2026-09-10;
//                 the ticker set is the static lib/robinhood-tickers snapshot
//                 minus the two listings the feed has no quote for.
//   index       — LOOK-ONLY index data (2026-11-09): the 10-year yield, the
//                 VIX, the dollar index, the Nasdaq 100, the Dow and the
//                 Russell 2000, read from the same chart host the stock
//                 fallback uses. Delayed, closed with its exchange, and no
//                 venue here trades it: an index pair offers NO side on any
//                 surface (isLookOnlyPair — lib/trade-asks, lib/symbol-venues
//                 and the chip gate all read it). The table below is static,
//                 so an index page resolves cold and is indexed.
//   rhcoin      — LOOK-ONLY Robinhood Chain coins with no perp (2026-12-17,
//                 lib/robinhood-coins: HOOKR, TENDIES, STONKBROKER): candles
//                 are the coin's own pinned pool, read from the pool feed's
//                 data host under its call budget (lib/pool-feed-server).
//                 Polled: no ten-second frame, no live tail. Pantessa builds
//                 no trade for them, so like an index they offer NO side
//                 (isLookOnlyPair). Resolved LAST, after Coinbase, the
//                 indexes, Hyperliquid and the stocks, so a row can never
//                 take a market's page; the table is static, so the page
//                 resolves cold.

export type ChartSource = 'coinbase' | 'hyperliquid' | 'robinhood' | 'index' | 'rhcoin'

/** Which upstream actually served a series — the honest eyebrow on the chart
 *  (a stock chart says "Yahoo Finance" while Robinhood's feed is down, never
 *  "Robinhood"). Coinbase and Hyperliquid have no fallback: feed === source. */
export type ChartFeed = ChartSource | 'yahoo' | 'uniswap'

export const CHART_FEED_LABELS: Record<ChartFeed, string> = {
  coinbase: 'Coinbase',
  hyperliquid: 'Hyperliquid',
  robinhood: 'Robinhood',
  index: 'Index data',
  rhcoin: COIN_LOOK_VENUE,
  yahoo: 'Yahoo Finance',
  // The chart's pool feed (lib/pool-feed): one Uniswap v3 pool's own trades.
  uniswap: 'Uniswap v3',
}

import { ROBINHOOD_COIN_PERPS, ROBINHOOD_TICKER_SET } from '@/lib/robinhood-tickers'
import { COIN_LOOK_VENUE, ROBINHOOD_COINS, coinLookRefusal, robinhoodCoinFor } from '@/lib/robinhood-coins'
import { hlPerpUniverseCached, hlPerpUniverseFresh, hlUniverses, primeHlUniverse, type HlDex } from '@/lib/hl-universe'
import { HL_PERP_TWIN_MAX, HL_PERP_TWIN_SUFFIX, hlDexOf, hlTickerOf, isOrderableHlCoin } from '@/lib/hl-dex'

export type ChartTf = '10s' | '1m' | '15m' | '1h' | '4h' | '1d'

export const CHART_TFS: { key: ChartTf; label: string }[] = [
  { key: '10s', label: '10s' },
  { key: '1m', label: '1m' },
  { key: '15m', label: '15m' },
  { key: '1h', label: '1H' },
  { key: '4h', label: '4H' },
  { key: '1d', label: '1D' },
]

/** A PRINT frame: bars built from the stream's executions (lib/chart-live),
 *  not from a venue's candles — no venue serves it, the relay backfills it. */
export const PRINT_TFS: readonly ChartTf[] = ['10s']
export function isPrintTf(tf: ChartTf): boolean {
  return PRINT_TFS.includes(tf)
}

/** The frames a venue's candles serve (everything but the print frames). */
export const VENUE_TFS: { key: ChartTf; label: string }[] = CHART_TFS.filter((t) => !isPrintTf(t.key))

/** The frames a source can draw: a tokenized stock's tape (Robinhood's
 *  5-minute historicals, Yahoo behind it) has no minute bar and no prints,
 *  so 1s and 1m are a coin's and a perp's (2026-10-13, the live tail). An
 *  index is delayed data with no prints: the same four frames as a stock. */
export function tfsForSource(source: ChartSource | null | undefined): { key: ChartTf; label: string }[] {
  // A pool-charted coin: every venue frame, the minute included, and no print frame (a pool is polled).
  if (source === 'rhcoin') return VENUE_TFS
  return source === 'robinhood' || source === 'index' ? CHART_TFS.filter((t) => t.key !== '1m' && !isPrintTf(t.key)) : CHART_TFS
}

/** Does this source draw this frame? (A stock or an index asked for 1m or a print frame does not.) */
export function sourceHasTf(source: ChartSource | null | undefined, tf: ChartTf): boolean {
  return tfsForSource(source).some((t) => t.key === tf)
}

/** The frames the Technicals gauge reads: venue candles only. */
export function technicalsTfs(source: ChartSource | null | undefined): { key: ChartTf; label: string }[] {
  return tfsForSource(source).filter((t) => !isPrintTf(t.key))
}

/** The frame a token chart opens on: the day (Nate, 2026-09-16). The chart
 *  engine and the Technicals tab both read it, so the candles and the gauge
 *  open on the same frame. The landing's rehearsal still asks for 1H. */
export const DEFAULT_CHART_TF: ChartTf = '1d'

export interface ChartPair {
  /** Canonical charted symbol (aliases collapse: WETH → ETH). */
  symbol: string
  source: ChartSource
  /** Upstream product id — Coinbase product ('ETH-USD') or HL coin ('HYPE'). */
  pair: string
  /** Human pair label ('ETH / USD'). */
  label: string
}

export interface Candle {
  /** Unix seconds, candle open time. */
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

/** Coinbase Exchange USD spot products we chart. */
const COINBASE_USD = new Set([
  'ETH', 'BTC', 'SOL', 'DOGE', 'XRP', 'ADA', 'AVAX', 'DOT', 'ATOM', 'NEAR',
  'LINK', 'UNI', 'AAVE', 'LDO', 'CRV', 'COMP', 'MKR', 'SNX', 'MORPHO',
  'ARB', 'OP', 'POL', 'SUI', 'APT', 'INJ', 'TIA', 'FIL', 'ONDO', 'ENA',
  'PEPE', 'SHIB', 'WLD', 'JTO', 'JUP', 'AERO', 'EIGEN',
  // Base-native and newer listings (probed on Coinbase Exchange 2026-10-13,
  // Nate looking up VIRTUAL): every one answers /products/<SYM>-USD.
  'VIRTUAL', 'DEGEN', 'ZRO', 'WELL', 'TOSHI', 'KAITO', 'CLANKER', 'SPX', 'STRK', 'PENDLE', 'PYTH', 'W', 'ZEC', 'SEI',
])

/** Wrapped/staked forms that chart as their underlying USD pair. */
const COINBASE_ALIASES: Record<string, string> = {
  WETH: 'ETH',
  WBTC: 'BTC',
  CBBTC: 'BTC',
  MATIC: 'POL',
}

/** HL perp listings we chart when Coinbase has no USD product — the STATIC
 *  FALLBACK (and the only perps the free-text scanners read bare, see
 *  isMoneyAssetWord / parseChartAsk). The live table below extends it with
 *  every listed perp once a universe read has landed. */
const HYPERLIQUID_PERPS = new Set(['HYPE', 'SYRUP', 'FARTCOIN', 'BRETT', 'AIXBT'])

/** Main-book perps the Perps board lists by name (lib/markets PERP_ORDER,
 *  2026-11-25): the venue's most traded listings with no Coinbase product
 *  here, read off its 24h volume that day. They resolve on a COLD table, so
 *  the board draws the same rows on a fresh server and in a browser. They are NOT in HYPERLIQUID_PERPS on purpose: the free-text
 *  scanners still read them only when typed as a ticker (isLiveOnlyHlPair
 *  stays true), because "pump", "trump", "lit" and "mon" are prose, and
 *  chartableSymbols (the sitemap index) stays the static set. BNB is left
 *  out: the rail composes a spot "Buy $10 of BNB" no venue here builds. */
const HYPERLIQUID_BOARD_PERPS = new Set([
  'XMR', 'VVV', 'LIT', 'MON', 'PUMP', 'XPL', 'TRUMP', 'PAXG', 'TAO',
  'TRX', 'ETHFI', 'PURR', 'LTC', 'WLFI', 'XLM', 'ASTER',
  // 2026-12-17: the Robinhood Chain coins whose perp is the same asset
  // (lib/robinhood-tickers ROBINHOOD_COIN_PERPS). Named here so /t/PONS
  // resolves on a cold table, like every other row the board lists.
  'PONS', 'CASHCAT',
])

// ── Look-only indexes ──────────────────────────────────────────────────────
// Nate, 2026-11-09: "our system is lacking view of many other stocks and
// indexes like the US10Y". An index is not a token and nothing here trades
// it, so it gets the full chart and NO order control: /t/US10Y, /t/VIX,
// /t/DXY, /t/NDX, /t/DJI, /t/RUT. The data is the chart host the stock
// candles already fall back to (lib/candles-server fetchIndex) — unofficial,
// delayed up to 15 minutes, and said to be on the page.
//
// The page symbol is ours (US10Y, the way a trader types it); `host` is the
// data host's own symbol and never reaches a visitor. `aliases` are other
// spellings that land on the same page, already normalized (letters and
// digits: "^TNX" → TNX, "DX-Y.NYB" → DXYNYB). Pinned (scripts/macro-pins):
// no symbol or alias is a Coinbase product, a static perp or a Robinhood
// Chain listing, so the table can never take a tradable market's page.

/** How a charted value prints: dollars, a bare level (an index, an FX rate),
 *  or a yield in percent (whose change is stated in basis points). */
export type ChartUnit = 'usd' | 'level' | 'yield'

export interface ChartIndex {
  /** The page's symbol (`/t/US10Y`). */
  symbol: string
  /** The data host's symbol for it. Server-side only by use; never shown. */
  host: string
  /** The name the header and the board print. */
  name: string
  unit: ChartUnit
  aliases: readonly string[]
}

export const CHART_INDEXES: readonly ChartIndex[] = [
  { symbol: 'US10Y', host: '^TNX', name: 'US 10-year Treasury yield', unit: 'yield', aliases: ['TNX', '10Y', 'US10'] },
  { symbol: 'VIX', host: '^VIX', name: 'VIX volatility index', unit: 'level', aliases: [] },
  { symbol: 'DXY', host: 'DX-Y.NYB', name: 'US dollar index', unit: 'level', aliases: ['DXYNYB'] },
  { symbol: 'NDX', host: '^NDX', name: 'Nasdaq 100', unit: 'level', aliases: ['NASDAQ100', 'NAS100', 'US100'] },
  { symbol: 'DJI', host: '^DJI', name: 'Dow Jones Industrial Average', unit: 'level', aliases: ['DJIA', 'DOW', 'US30'] },
  { symbol: 'RUT', host: '^RUT', name: 'Russell 2000', unit: 'level', aliases: ['RUSSELL2000', 'US2000', 'RTY'] },
]

/** Every name an index answers to (its symbol and its aliases) → its row. */
const INDEX_BY_NAME: ReadonlyMap<string, ChartIndex> = new Map(CHART_INDEXES.flatMap((ix) => [ix.symbol, ...ix.aliases].map((n) => [n, ix] as const)))

/** The index a symbol or an alias names ("tnx" → the US10Y row), or null. */
export function chartIndexFor(symbolRaw: string): ChartIndex | null {
  return INDEX_BY_NAME.get(normalizeChartSymbol(symbolRaw)) ?? null
}

/** The page symbol of the index a data-host symbol belongs to ("^TNX" → US10Y), or null. */
export function indexSymbolForHost(host: string): string | null {
  return CHART_INDEXES.find((ix) => ix.host === host)?.symbol ?? null
}

/** A source that is here to READ (see isLookOnlyPair), for a reader that holds only the source. */
export function isLookOnlySource(source: ChartSource | null | undefined): boolean {
  return source === 'index' || source === 'rhcoin'
}

/**
 * A pair that is here to READ: index data no venue on this app trades, or a
 * Robinhood Chain coin Pantessa builds no trade for (lib/robinhood-coins). The
 * chart, its frames, its drawing tools and its alerts work; no surface may
 * offer a side on it — no chip, no ticket, no suggested order, no venue row
 * (lib/trade-asks sidesFor / execSidesFor, lib/symbol-venues venuesFor and
 * the chip gate lib/trade-venue-gate all read this). Null → false.
 *
 * The two kinds share the gate and nothing else: an index is delayed data in
 * its own unit that closes with its exchange (isIndexPair), a coin is a
 * dollar price that trades round the clock (isChainCoinPair). A surface that
 * SPEAKS asks which one it has.
 */
export function isLookOnlyPair(pair: ChartPair | null | undefined): boolean {
  return !!pair && isLookOnlySource(pair.source)
}

/** A look-only INDEX (US10Y, VIX…): delayed data, its own unit, its exchange's hours. */
export function isIndexPair(pair: ChartPair | null | undefined): boolean {
  return !!pair && pair.source === 'index'
}

/** A look-only Robinhood Chain COIN charted from its own pool (lib/robinhood-coins). */
export function isChainCoinPair(pair: ChartPair | null | undefined): boolean {
  return !!pair && pair.source === 'rhcoin'
}

/** Is this market on Robinhood Chain (its icon wears the chain's mark)? A
 *  stock token and a pool-charted coin are; a coin that charts as its perp is not. */
export function onRobinhoodChain(source: ChartSource | null | undefined): boolean {
  return source === 'robinhood' || source === 'rhcoin'
}

/** Does this symbol (or alias) name a look-only pair? Static — an index and a
 *  registry coin resolve the same on a cold table and a warm one. */
export function isLookOnlySymbol(symbolRaw: string): boolean {
  const norm = normalizeChartSymbol(symbolRaw)
  return INDEX_BY_NAME.has(norm) || chartPairFor(norm)?.source === 'rhcoin'
}

/** The one sentence every surface gives for an order on a look-only pair: the
 *  chip gate, the venue map, the empty ticket, a chart level. An index is
 *  named by its page symbol ("tnx" → US10Y); a coin gets the coin's sentence. */
export function lookOnlyRefusal(symbolRaw: string): string {
  const norm = normalizeChartSymbol(symbolRaw)
  if (chartPairFor(norm)?.source === 'rhcoin') return coinLookRefusal(norm)
  const sym = INDEX_BY_NAME.get(norm)?.symbol ?? symbolRaw.toUpperCase()
  return `${sym} is an index: the chart is here to read, and nothing listed here places an order on it.`
}

/** Hyperliquid builder markets quoted as a bare level, not a dollar price:
 *  an index (the S&P 500 in points) and the FX rates (dollars per euro, yen
 *  per dollar). Read only for a builder-market pair, so a main-book coin
 *  that ever wore one of these names keeps its dollar sign. */
const HIP3_LEVEL_SYMBOLS: ReadonlySet<string> = new Set(['SP500', 'EUR', 'JPY'])

/** How a pair's value prints (the header, the tab title, the boards). */
export function chartUnitOf(pair: ChartPair | null | undefined): ChartUnit {
  if (!pair) return 'usd'
  if (pair.source === 'index') return INDEX_BY_NAME.get(pair.symbol)?.unit ?? 'level'
  if (isHip3Pair(pair) && HIP3_LEVEL_SYMBOLS.has(pair.symbol)) return 'level'
  return 'usd'
}

// ── The live Hyperliquid pair table ────────────────────────────────────────
// Canonical chart symbol → the venue's own coin spelling, derived from the
// cached universes (lib/hl-universe): 'ZK' → 'ZK', 'KPEPE' → 'kPEPE' (the
// venue's k-prefixed thousand-lots keep their case on the wire — candleSnapshot
// and metaAndAssetCtxs key on it), 'GOLD' → 'xyz:GOLD' (an xyz-dex perp whose
// ticker is not a Robinhood-Chain stock). PURE on its inputs so the harness
// pins the rules without a venue:
//   · Coinbase first — a coin Coinbase lists keeps its Coinbase pair
//     (chartPairFor checks it before this table; the table skips it too).
//   · Robinhood keeps its stocks — an xyz:NVDA perp never turns /t/NVDA into
//     a perp chart, and a feedless listing (SATS) stays chartless rather than
//     charting the venue's same-named coin. (A Robinhood Chain COIN whose
//     main-book perp is the same asset does chart as that perp: PONS,
//     CASHCAT, named in ROBINHOOD_COIN_PERPS.) The xyz perp on a CHARTED stock
//     gets its own symbol instead, the ticker + PERP (`NVDAPERP` →
//     `xyz:NVDA`): the perp twin. Only the xyz dex names equities by their
//     own ticker, so a main-book coin never grows one (SATS the coin is not
//     SATS the listing), and a twin never takes a name something else holds.
//   · stables never chart; the xyz index product (`:XYZ100`) is not a market
//     (lib/tape pickTapeMarkets drops it the same way); delisted rows are not
//     passed in (lib/hl-universe splits listed from delisted).
//   · the main book wins a ticker collision with the xyz dex;
//   · an index keeps its name: a venue perp called VIX or DOW never takes
//     /t/VIX or the DOW alias (chartPairFor answers the index before this
//     table, and the table skips the name so the two can never disagree);
//   · a registry coin keeps its name too (lib/robinhood-coins): a perp the
//     venue lists later under HOOKR is not presumed to be the coin (the PONS
//     rule: a coin charts as a perp only after the two prices were compared,
//     by naming it in ROBINHOOD_COIN_PERPS and taking it out of the registry).
//     Skipping it here is also what keeps the page the same cold and warm.
export function hlChartTableFrom(main: Iterable<string>, xyz: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>()
  const take = (coin: string, ticker: string) => {
    const norm = normalizeChartSymbol(ticker)
    if (!norm || norm.length > 12 || STABLES.has(norm)) return
    const symbol = COINBASE_ALIASES[norm] ?? norm
    // The whole Robinhood-Chain listing set, feedless names included: SATS on
    // Robinhood Chain is not the venue's SATS perp — a ticker that names a
    // stock token never charts as a perp wearing the stock's name.
    // The one way through: a Robinhood Chain COIN whose main-book perp is the
    // same asset (ROBINHOOD_COIN_PERPS: PONS, CASHCAT). Main book only: a
    // builder dex's market of that name is not the coin's perp.
    const coinPerp = ROBINHOOD_COIN_PERPS.has(symbol) && !coin.includes(':')
    if (COINBASE_USD.has(symbol) || (ROBINHOOD_TICKER_SET.has(symbol) && !coinPerp) || INDEX_BY_NAME.has(symbol) || robinhoodCoinFor(symbol) || out.has(symbol)) return
    out.set(symbol, coin)
  }
  for (const coin of main) {
    if (typeof coin !== 'string' || !coin || coin.includes(':')) continue
    take(coin, coin)
  }
  for (const coin of xyz) {
    if (typeof coin !== 'string') continue
    const i = coin.indexOf(':')
    if (i <= 0) continue
    const ticker = coin.slice(i + 1)
    if (!ticker || /^XYZ100$/i.test(ticker)) continue
    take(coin, ticker)
    const stock = normalizeChartSymbol(ticker)
    if (!isChartedStock(stock)) continue
    const twin = `${stock}${PERP_TWIN_SUFFIX}`
    if (twin.length > HL_PERP_TWIN_MAX || COINBASE_USD.has(twin) || ROBINHOOD_TICKER_SET.has(twin) || INDEX_BY_NAME.has(twin) || out.has(twin)) continue
    out.set(twin, coin)
  }
  return out
}

// ── The perp twin ──────────────────────────────────────────────────────────
// A share can be reached two ways here: the stock token on Robinhood Chain
// (you hold it, no leverage) and the perp on Hyperliquid's xyz dex (long or
// short, margin in USDC). They are different instruments with different
// tapes, so each is its OWN chart symbol: the stock keeps the ticker (`ANT`),
// the perp is the ticker + PERP (`ANTPERP`; `/t/ANT-PERP` normalizes to it).
// The search lists both and each page links to the other. A header, a label
// and a search row call both by the share's ticker (pairTicker). A SENTENCE
// keeps the pair's own symbol: "Long $25 of ANTPERP on Hyperliquid" means the
// xyz perp and nothing else, where a bare ticker is the main book's coin
// first (lib/hl-dex, "The perp twin's spelling").
export const PERP_TWIN_SUFFIX = HL_PERP_TWIN_SUFFIX

/** The stock a perp-twin symbol stands beside (`ANTPERP` on `xyz:ANT` → `ANT`), or null. */
function twinStockOf(symbol: string, coin: string): string | null {
  if (!symbol.endsWith(PERP_TWIN_SUFFIX) || !coin.includes(':')) return null
  const stock = symbol.slice(0, -PERP_TWIN_SUFFIX.length)
  return stock && normalizeChartSymbol(hlTickerOf(coin)) === stock && isChartedStock(stock) ? stock : null
}

/** For a perp-twin pair, the stock symbol it sits beside (`ANT`); null for every other pair. */
export function stockTwinOf(pair: ChartPair | null | undefined): string | null {
  return pair && pair.source === 'hyperliquid' ? twinStockOf(pair.symbol, pair.pair) : null
}

/** Is this pair the perp twin of a charted stock? */
export function isPerpTwinPair(pair: ChartPair | null | undefined): boolean {
  return stockTwinOf(pair) !== null
}

/** For a stock symbol, its perp twin's symbol (`ANT` → `ANTPERP`) when the
 *  venue lists one; null otherwise, and null while the live table is cold. */
export function perpTwinOf(symbolRaw: string): string | null {
  const stock = normalizeChartSymbol(symbolRaw)
  if (!isChartedStock(stock)) return null
  const twin = `${stock}${PERP_TWIN_SUFFIX}`
  const coin = liveHlTable().get(twin)
  return coin && twinStockOf(twin, coin) === stock ? twin : null
}

/** The ticker a person READS for a pair (a header, a label, a search row):
 *  the pair's symbol, except a perp twin, which is called by its share
 *  (`ANTPERP` → `ANT`). Never for a sentence — that keeps pair.symbol. */
export function pairTicker(pair: ChartPair): string {
  return stockTwinOf(pair) ?? pair.symbol
}

/** The live table, rebuilt only when a universe read lands (identity-keyed
 *  on the cached universes, so a sync lookup costs a Map get). Empty while
 *  cold — chartPairFor then answers from the static set alone. */
let liveTableMemo: { main: unknown; xyz: unknown; table: Map<string, string> } | null = null
/** The server's handoff for a live-only perp page: an inline script the
 *  browser runs at PARSE time (app/t/[symbol]/page.tsx), before any bundle
 *  hydrates — so the first client lookup, wherever it sits in the tree (the
 *  ask-door pill at the root reads the path's symbol before the page
 *  renders), already holds the venue's listing. Read once, then dropped. */
declare global {
  // eslint-disable-next-line no-var
  var __pantessaHlPerps: { main?: unknown; xyz?: unknown } | undefined
}
export const HL_PERPS_HANDOFF_GLOBAL = '__pantessaHlPerps'
function takeHandoff(): void {
  const g = globalThis.__pantessaHlPerps
  if (!g) return
  globalThis.__pantessaHlPerps = undefined
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  primeHlPerps({ main: list(g.main), xyz: list(g.xyz) })
}
function liveHlTable(): Map<string, string> {
  if (!hlPerpUniverseCached('main')) takeHandoff()
  const main = hlPerpUniverseCached('main')
  const xyz = hlPerpUniverseCached('xyz')
  if (!liveTableMemo || liveTableMemo.main !== main || liveTableMemo.xyz !== xyz) {
    liveTableMemo = { main, xyz, table: hlChartTableFrom(main?.listed ?? [], xyz?.listed ?? []) }
  }
  return liveTableMemo.table
}

/** The venue coin a canonical symbol charts as on Hyperliquid, or null: the
 *  static set first (its coin IS the symbol), then the live table. */
function hlPerpCoinFor(symbol: string): string | null {
  if (HYPERLIQUID_PERPS.has(symbol) || HYPERLIQUID_BOARD_PERPS.has(symbol)) return symbol
  return liveHlTable().get(symbol) ?? null
}

/** A perp that charts ONLY through the live table (not the static set).
 *  The free-text scanners (parseChartAsk, chartSymbolsIn) read these only
 *  when clearly typed as a ticker — the venue lists ME, AI, IP, OM, MOVE,
 *  GOAT, BABY, PUMP…, and "move my eth" is not a MOVE chart. */
export function isLiveOnlyHlPair(pair: ChartPair | null | undefined): boolean {
  return !!pair && pair.source === 'hyperliquid' && !HYPERLIQUID_PERPS.has(pair.symbol)
}

/** A pair that resolves ONLY through the venue's live listing: not the static
 *  perp set and not the board's names, so the same symbol answers null on a
 *  cold table. A reader that renders before the page's handoff (the root-level
 *  ask pill) must draw the same thing either way on its first render, and
 *  asks this to know when the table's warmth could change its words. */
export function needsLiveHlTable(pair: ChartPair | null | undefined): boolean {
  return !!pair && pair.source === 'hyperliquid' && !HYPERLIQUID_PERPS.has(pair.symbol) && !HYPERLIQUID_BOARD_PERPS.has(pair.symbol)
}

/**
 * A perp whose market is on a builder-deployed (HIP-3) dex — `/t/SP500`
 * charts `xyz:SP500`, `/t/GOLD` `xyz:GOLD`. Null / a spot pair / a main-book
 * perp → false. Being one says WHERE the market trades, not whether an order
 * builds there: isChartOnlyPair is that question.
 */
export function isHip3Pair(pair: ChartPair | null | undefined): boolean {
  return !!pair && pair.source === 'hyperliquid' && pair.pair.includes(':')
}

/**
 * A builder-dex perp the ORDER layer does not build on: the chart, the quote
 * and the alerts are live, and no surface may offer an order.
 *
 * Until 2026-11-09 that was every builder-dex pair — the order layer read the
 * main book only and answered "SP500 isn't a Hyperliquid perp". It now builds
 * on the dexes in lib/hl-dex HL_BUILDER_DEXES (`xyz`: asset ids, collateral,
 * margin modes and the fee path measured against the venue, and an order of
 * ours filled there), so a pair is chart-only exactly when its dex is NOT in
 * that registry. Adding a dex to the chart table therefore never grows a
 * button on its own: the registry is the gate.
 */
export function isChartOnlyPair(pair: ChartPair | null | undefined): boolean {
  return isHip3Pair(pair) && !isOrderableHlCoin(pair!.pair)
}

/** The builder dex a pair trades on (`xyz`), or null for anything else. */
export function builderDexOfPair(pair: ChartPair | null | undefined): string | null {
  return isHip3Pair(pair) ? hlDexOf(pair!.pair) : null
}

/** Has a live universe read landed in this process (the table is more than
 *  the static set)? Sync. */
export function hlPerpsWarm(): boolean {
  return hlPerpUniverseCached('main') !== null
}

/**
 * Warm the live table: one `meta` read per dex (cached 10 min, inflight
 * shared, a failure retried after a minute and NEVER thrown — the static set
 * holds). Resolves once both dexes have answered or failed; true when at
 * least the main book is held.
 */
export async function warmHlPerps(): Promise<boolean> {
  const { main } = await hlUniverses()
  return main !== null
}

/**
 * chartPairFor with the live table warmed on a miss — for SERVER entry
 * points that may run on a cold process (the candles proxy, readQuotes, the
 * /t page, the venue map): a symbol the static table does not know is
 * refused only after the venue's universe has been read (once per 10 min).
 * A hit, a stable or a fresh table never costs a read.
 */
export async function resolveChartPair(symbolRaw: string): Promise<ChartPair | null> {
  const direct = chartPairFor(symbolRaw)
  if (direct) return direct
  const norm = normalizeChartSymbol(symbolRaw)
  if (!norm || norm.length > 12 || STABLES.has(norm)) return null
  if (hlPerpUniverseFresh('main') && hlPerpUniverseFresh('xyz')) return null
  await warmHlPerps()
  return chartPairFor(symbolRaw)
}

/** The listed perp names the live table was built from — what a server
 *  render hands its client shell so the browser's table matches before its
 *  first paint (SymbolPage → primeHlPerps). Null while cold. */
export function liveHlPerpNames(): { main: string[]; xyz: string[] } | null {
  const main = hlPerpUniverseCached('main')
  if (!main) return null
  const xyz = hlPerpUniverseCached('xyz')
  return { main: [...main.listed], xyz: xyz ? [...xyz.listed] : [] }
}

/** Prime the live table from names already in hand (the server's handoff,
 *  or a universe another reader just fetched). Idempotent; a payload too
 *  small to be the venue is ignored (lib/hl-universe primeHlUniverse). */
export function primeHlPerps(names: { main: readonly string[]; xyz?: readonly string[] }): void {
  const rows = (list: readonly string[]) => list.map((name) => ({ name }))
  if (names.main.length) primeHlUniverse('main' satisfies HlDex, rows(names.main))
  if (names.xyz?.length) primeHlUniverse('xyz' satisfies HlDex, rows(names.xyz))
}

/** Listed on Robinhood Chain but with NO quote on Robinhood's market-data
 *  feed (probed 2026-09-10 across all 201 listings: a batch historicals call
 *  returns an empty instrument for exactly these two; PONS joined the list
 *  by 2026-10-13 — `missing_instruments` on Robinhood, "No data found" on
 *  Yahoo, a CoinGecko-imaged token, not an equity). They are never a charted
 *  STOCK. SATS stays chartless by name; PONS and CASHCAT are coins and chart
 *  as their Hyperliquid perp since 2026-12-17 (ROBINHOOD_COIN_PERPS). */
const ROBINHOOD_FEEDLESS = new Set(['CASHCAT', 'SATS', 'PONS'])

/** A tokenized equity we hold a candle feed for. Coins are checked FIRST in
 *  chartPairFor (nothing lists AAPL as a coin, and a ticker that collides
 *  with a Coinbase product would chart the coin — pinned in the harness). */
export function isChartedStock(symbolRaw: string): boolean {
  const sym = normalizeChartSymbol(symbolRaw)
  return ROBINHOOD_TICKER_SET.has(sym) && !ROBINHOOD_FEEDLESS.has(sym)
}

/** Stables chart flat by construction — deliberately chartless. */
const STABLES = new Set(['USDC', 'USDT', 'DAI', 'USDG', 'GHO', 'USDE', 'PYUSD', 'USDS', 'USDBC'])

export function normalizeChartSymbol(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Resolve a token symbol to its candle source, or null (no chart button,
 *  no API pass-through). Aliases collapse first, stables refuse early;
 *  Coinbase, then the look-only indexes (static — an index resolves the same
 *  cold and warm), then Hyperliquid (static set, then the live table), then
 *  the Robinhood-Chain stocks, then the pool-charted Robinhood Chain coins. Sync — see resolveChartPair for the server
 *  path that warms the live table on a miss. */
export function chartPairFor(symbolRaw: string): ChartPair | null {
  const norm = normalizeChartSymbol(symbolRaw)
  if (!norm || norm.length > 12 || STABLES.has(norm)) return null
  const symbol = COINBASE_ALIASES[norm] ?? norm
  if (COINBASE_USD.has(symbol)) {
    return { symbol, source: 'coinbase', pair: `${symbol}-USD`, label: `${symbol} / USD` }
  }
  const index = INDEX_BY_NAME.get(symbol)
  if (index) {
    // No "/ USD": an index is a level (or a yield), not a price in dollars.
    return { symbol: index.symbol, source: 'index', pair: index.host, label: index.name }
  }
  const coin = hlPerpCoinFor(symbol)
  if (coin) {
    // A perp twin's label names the share (`ANT / USD`); the feed name beside it says which tape.
    return { symbol, source: 'hyperliquid', pair: coin, label: `${twinStockOf(symbol, coin) ?? symbol} / USD` }
  }
  if (isChartedStock(symbol)) {
    return { symbol, source: 'robinhood', pair: symbol, label: `${symbol} / USD` }
  }
  // Last: a Robinhood Chain coin charted from its own pinned pool. `pair` is
  // the pool as the data host keys it; never a visitor's string.
  const chainCoin = robinhoodCoinFor(symbol)
  if (chainCoin) {
    return { symbol, source: 'rhcoin', pair: chainCoin.pool, label: `${symbol} / USD` }
  }
  return null
}

/** Percent move from the candle nearest 24h ago to the latest close.
 *  Null until the series spans enough history to say something honest. */
export function changePct24h(candles: Candle[], nowSec = Math.floor(Date.now() / 1000)): number | null {
  if (candles.length < 2) return null
  const last = candles[candles.length - 1]
  const cutoff = nowSec - 24 * 3600
  let base: Candle | null = null
  for (const c of candles) {
    if (c.t <= cutoff) base = c
    else break
  }
  if (!base) base = candles[0]
  if (!(base.c > 0)) return null
  return ((last.c - base.c) / base.c) * 100
}

/** Group fine candles into coarser buckets (Coinbase has no native 4h). */
export function aggregateCandles(candles: Candle[], bucketSec: number): Candle[] {
  const out = new Map<number, Candle>()
  for (const c of candles) {
    const t = Math.floor(c.t / bucketSec) * bucketSec
    const cur = out.get(t)
    if (!cur) {
      out.set(t, { t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })
    } else {
      cur.h = Math.max(cur.h, c.h)
      cur.l = Math.min(cur.l, c.l)
      cur.c = c.c
      cur.v += c.v
    }
  }
  return [...out.values()].sort((a, b) => a.t - b.t)
}

// ── Chart asks ──────────────────────────────────────────────────────────────
// "Show me the ETH chart" / "pull up bitcoin candles" / "chart HYPE" are a
// READ, and the product already owns the artifact (ChartOverlay) — but the
// phrasing fell past every native gate to the planner, which holds no candle
// feed and answered with prose. The voice door (2026-09-09) made that gap
// loud: a spoken "show me the ETH charts" must POP the chart, not narrate it.
// The parser is shared by the client intercept (instant, no turn burned) and
// the route's native gate (API / embed consumers get an honest artifact reply).
//
// Fail-closed by construction: a chart WORD is required, a money verb refuses
// (the action layers own "buy $50 of ETH and show the chart"), and the symbol
// still has to clear chartPairFor — a named-but-chartless token comes back
// with `pair: null` so the reply can say why, never guess a feed.

export interface ChartAsk {
  /** What the user named, upper-cased (the canonical symbol when charted). */
  symbol: string
  /** The candle source, or null when the token is named but chartless. */
  pair: ChartPair | null
}

const CHART_WORD_RE = /\b(?:charts?|candles?|candlesticks?|price\s+(?:chart|graph|action|history)|graph)\b/i
/** Asks that DO something with money belong to the action layers, chart word or not. */
const CHART_ACTION_VERB_RE = /\b(?:buy|sell|swap|send|transfer|stake|unstake|supply|withdraw|borrow|repay|bridge|deposit|dca|long|short|protect|tile|rebalance|mint|list)\b/i

/** Spoken/typed token names → the charted symbol (speech never says "ETH"). */
const CHART_NAMES: Record<string, string> = {
  ETHEREUM: 'ETH', ETHER: 'ETH', BITCOIN: 'BTC', SOLANA: 'SOL', DOGECOIN: 'DOGE',
  RIPPLE: 'XRP', CARDANO: 'ADA', AVALANCHE: 'AVAX', POLKADOT: 'DOT', COSMOS: 'ATOM',
  CHAINLINK: 'LINK', UNISWAP: 'UNI', LIDO: 'LDO', CURVE: 'CRV', COMPOUND: 'COMP',
  MAKER: 'MKR', SYNTHETIX: 'SNX', ARBITRUM: 'ARB', OPTIMISM: 'OP', POLYGON: 'POL',
  MATIC: 'POL', APTOS: 'APT', INJECTIVE: 'INJ', CELESTIA: 'TIA', FILECOIN: 'FIL',
  ETHENA: 'ENA', SHIBA: 'SHIB', WORLDCOIN: 'WLD', JUPITER: 'JUP', AERODROME: 'AERO',
  EIGENLAYER: 'EIGEN', HYPERLIQUID: 'HYPE',
}

/** Company names → the Robinhood Chain ticker (speech says "apple", not
 *  "AAPL"). Curated household names only; every target must clear
 *  isChartedStock (harness-pinned) so a name never points at a dead chart. */
const CHART_STOCK_NAMES: Record<string, string> = {
  APPLE: 'AAPL', TESLA: 'TSLA', NVIDIA: 'NVDA', MICROSOFT: 'MSFT', AMAZON: 'AMZN',
  GOOGLE: 'GOOGL', ALPHABET: 'GOOGL', FACEBOOK: 'META', NETFLIX: 'NFLX', COINBASE: 'COIN',
  PALANTIR: 'PLTR', INTEL: 'INTC', ORACLE: 'ORCL', SALESFORCE: 'CRM', ADOBE: 'ADBE',
  BROADCOM: 'AVGO', SHOPIFY: 'SHOP', ROBLOX: 'RBLX', REDDIT: 'RDDT', RIVIAN: 'RIVN',
  SPACEX: 'SPCX', MICROSTRATEGY: 'MSTR', STRATEGY: 'MSTR', CIRCLE: 'CRCL', FIGMA: 'FIG',
  WEBULL: 'BULL', NASDAQ: 'QQQ', SP500: 'SPY', SPX: 'SPY', BOEING: 'BA', FORD: 'F',
  PFIZER: 'PFE', MODERNA: 'MRNA', LILLY: 'LLY', SNOWFLAKE: 'SNOW', DATADOG: 'DDOG',
  CLOUDFLARE: 'NET', CROWDSTRIKE: 'CRWD', SNAPCHAT: 'SNAP', ZOOM: 'ZM', TSMC: 'TSM',
  QUALCOMM: 'QCOM', MICRON: 'MU', CISCO: 'CSCO', GAMESTOP: 'GME', ALIBABA: 'BABA',
  ROCKETLAB: 'RKLB', EXXON: 'XOM', GOLD: 'GLD', SILVER: 'SLV', OIL: 'USO', NOKIA: 'NOK',
  COSTCO: 'COST', LULULEMON: 'LULU', UNITEDHEALTH: 'UNH', WORKDAY: 'WDAY', ATLASSIAN: 'TEAM',
  SERVICENOW: 'NOW', FORTINET: 'FTNT', ARISTA: 'ANET', MONGODB: 'MDB', CARVANA: 'CVNA',
  NUBANK: 'NU', RIGETTI: 'RGTI', CEREBRAS: 'CBRS', CARNIVAL: 'CCL', DELL: 'DELL', IBM: 'IBM',
  ANTHROPIC: 'ANT', DISNEY: 'DIS', VISA: 'V', PAYPAL: 'PYPL', UBER: 'UBER', MCDONALDS: 'MCD',
  JPMORGAN: 'JPM',
}

/** A household name → the ticker it charts ("apple" → AAPL, "bitcoin" →
 *  BTC), or null. The /t/<symbol> page redirects a named URL onto the
 *  ticker's page (pre-gtm 2026-10-06: /t/apple rendered "APPLE is not
 *  listed" beside a chart module that knew the name), and the money-shape
 *  gate counts a name as evidence of an asset. */
export function chartSymbolByName(raw: string): string | null {
  const norm = normalizeChartSymbol(raw)
  if (!norm) return null
  const sym = CHART_NAMES[norm] ?? CHART_STOCK_NAMES[norm]
  return sym && chartPairFor(sym) ? sym : null
}

/** Does this one word name an asset a stranger could mean money by? A coin
 *  we chart (BTC, SOL, DOGE, HYPE…), a household name (apple, bitcoin), or a
 *  stock ticker of four+ letters that is not also an English word. Short or
 *  word-shaped stock tickers ("on", "run", "now", "snap") are prose until a
 *  sentence sizes them — the English-word fence below is the same one the
 *  chart-ask parser uses. Pure; lib/ask-failure-shape reads it. */
export function isMoneyAssetWord(word: string): boolean {
  const norm = normalizeChartSymbol(word)
  if (!norm || norm.length < 3 || norm.length > 12) return false
  if (CHART_NAMES[norm] || CHART_STOCK_NAMES[norm]) return true
  const sym = COINBASE_ALIASES[norm] ?? norm
  // The STATIC perp set only, never the live table: a single word has no
  // sentence to tell "move" from MOVE or "pump" from PUMP, and a sized ask
  // ("buy $20 of AZTEC") is money-shaped by its verb + amount already.
  if (COINBASE_USD.has(sym) || HYPERLIQUID_PERPS.has(sym)) return true
  return norm.length >= 4 && !ENGLISH_WORD_TICKERS.has(norm) && isChartedStock(norm)
}

/** Stock tickers that are also ordinary English words. Typed in lowercase
 *  inside a sentence they are prose ("show me the cost chart" is not a
 *  Costco ask); they chart only as "$COST", "COST", or by company name.
 *  Every ticker of three letters or fewer (ON, F, NOW, NET, RUN…) takes the
 *  same rule by length. */
const ENGLISH_WORD_TICKERS = new Set([
  'COST', 'PATH', 'SNAP', 'COIN', 'BULL', 'DRAM', 'LITE', 'NASA', 'POET', 'TEAM', 'HIMS',
  'LULU', 'ONTO', 'DELL', 'OUST', 'PENG', 'LUNR', 'JOBY', 'WULF',
])

/** An index symbol that is also an ordinary English word ("stuck in a rut"):
 *  it charts only when clearly typed as a ticker ("RUT", "$RUT") or reached
 *  through its name ("russell 2000" — folded below). */
const INDEX_ENGLISH_WORDS = new Set(['RUT'])

/** How people say an index: "the 10 year", "dollar index", "nasdaq 100",
 *  "dow jones", "russell 2000". Folded onto the page symbol before the word
 *  split (the S&P fold's idiom), so a chart ask in plain words opens the
 *  index's chart. "nasdaq" and "s&p" alone still mean the FUNDS (QQQ, SPY):
 *  those are the things a visitor can buy. */
const INDEX_PHRASES: readonly [RegExp, string][] = [
  [/\b(?:u\.?s\.?\s+)?(?:10|ten)[\s-]*(?:year|yr)\b(?:\s+(?:treasury|treasuries|note|bond|yields?))*/gi, ' US10Y '],
  [/\b(?:u\.?s\.?\s+)?dollar\s+index\b/gi, ' DXY '],
  [/\bnasdaq[\s-]*100\b/gi, ' NDX '],
  [/\bdow\s+jones(?:\s+industrial(?:\s+average)?)?\b/gi, ' DJI '],
  [/\brussell(?:[\s-]*2000)?\b/gi, ' RUT '],
  [/\bvolatility\s+index\b/gi, ' VIX '],
]
function foldIndexPhrases(text: string): string {
  let out = text
  for (const [re, sym] of INDEX_PHRASES) out = out.replace(re, sym)
  return out
}

/** Did the user CLEARLY type this word as a ticker? "$COIN" or "COIN" in an
 *  otherwise-lowercase sentence, yes; "coin" (a stopword) or "ON" inside a
 *  caps-lock message, no. */
function typedAsTicker(word: string, message: string): boolean {
  if (word.startsWith('$')) return true
  const bare = word.replace(/^\$/, '')
  return bare === bare.toUpperCase() && /[a-z]/.test(message)
}

/** Words that sit around a chart ask and must never be read as a ticker. */
const CHART_STOPWORDS = new Set([
  'SHOW', 'ME', 'THE', 'A', 'AN', 'MY', 'LIVE', 'PRICE', 'CHART', 'CHARTS', 'CANDLE', 'CANDLES',
  'CANDLESTICK', 'CANDLESTICKS', 'GRAPH', 'ACTION', 'HISTORY', 'FOR', 'OF', 'ON', 'IN', 'TO', 'UP',
  'PULL', 'OPEN', 'BRING', 'DISPLAY', 'SEE', 'VIEW', 'GIVE', 'GET', 'LET', 'LETS', 'LOOK', 'AT',
  'CAN', 'I', 'YOU', 'PLEASE', 'WANT', 'WOULD', 'LIKE', 'AND', 'WHAT', 'WHATS', 'IS', 'DOING',
  'HOW', 'TODAY', 'NOW', 'RIGHT', 'THIS', 'THAT', 'IT', 'ITS', 'WITH', 'USD', 'DOLLARS', 'TOKEN',
  'COIN', 'PLEASE', 'HEY', 'OK', 'OKAY', 'PANTESSA', 'YEETFUL', 'POP', 'LAST', 'WEEK', 'DAY', 'HOUR',
  'MINUTE', 'MONTH', 'YEAR', 'ALL', 'SOME', 'ANY', 'JUST', 'ALSO', 'THEN', 'THERE', 'HERE', 'ARE',
  'OVER', 'FROM', 'ABOUT', 'DO', 'DOES', 'HAVE', 'HAS', 'GOT', 'GO', 'GOING', 'WERE', 'WAS', 'BE',
])

/**
 * Parse a chart ask. null when the message isn't one (no chart word, or it
 * carries a money verb, or no token is named). With a chart word + a named
 * token: `{ symbol, pair }` — `pair` null when we hold no feed for it.
 */
export function parseChartAsk(message: string): ChartAsk | null {
  const text = message.trim()
  if (!text || text.length > 200 || !CHART_WORD_RE.test(text)) return null
  if (CHART_ACTION_VERB_RE.test(text)) return null
  // Tokens: "$ETH", "ETH", "eth's", "bitcoin". Possessive + punctuation dropped.
  // "S&P 500" would split into "S" + "P" (P is a listed ticker) — fold the
  // index name onto its ETF before the split.
  const words = foldIndexPhrases(text.replace(/\bS\s*&\s*P(?:\s*500)?\b/gi, ' SPY '))
    .replace(/['’]s\b/gi, '')
    .split(/[^A-Za-z0-9$]+/)
    .filter(Boolean)
  let named: string | null = null
  for (const w of words) {
    const raw = w.replace(/^\$/, '').toUpperCase()
    if (!raw) continue
    // A listed equity beats the stopword list only when it was clearly
    // typed as a ticker ("$COIN", "COIN") — "chart on base" must never pop
    // ON Semiconductor, and "show me the coin chart" stays a non-ask.
    const ticker = typedAsTicker(w, text) && isChartedStock(raw)
    if (!ticker && CHART_STOPWORDS.has(raw)) continue
    const byName = CHART_NAMES[raw] ?? CHART_STOCK_NAMES[raw]
    const sym = byName ?? raw
    let pair = chartPairFor(sym)
    // A stock reached by a lowercase bare ticker must be unmistakably a
    // ticker: four+ letters and not an English word ("aapl", "nvda" — yes;
    // "cost", "on", "now" — no).
    if (pair?.source === 'robinhood' && !byName && !ticker && (raw.length < 4 || ENGLISH_WORD_TICKERS.has(raw))) continue
    // An index whose symbol is an English word ("rut") is prose unless it
    // was typed as a ticker — the fold above writes the name in capitals.
    if (pair?.source === 'index' && INDEX_ENGLISH_WORDS.has(raw) && !typedAsTicker(w, text)) continue
    // A perp only the live table knows (AI, MOVE, GOAT, PUMP…) must be
    // typed as a ticker ("$AI", or AI in a lowercase sentence) — a bare
    // lowercase word reads as it did before the table existed: no feed for
    // it (the chartless answer still names the word), never a MOVE chart.
    if (isLiveOnlyHlPair(pair) && !byName && !typedAsTicker(w, text)) pair = null
    // A pool-charted Robinhood Chain coin takes the same rule: "tendies" in a
    // sentence is slang, "$TENDIES" or TENDIES is the coin.
    if (pair?.source === 'rhcoin' && !typedAsTicker(w, text)) pair = null
    if (pair) return { symbol: pair.symbol, pair }
    // Remember the first ticker-shaped word so a chartless ask can name it.
    if (!named && /^[A-Z][A-Z0-9]{1,11}$/.test(sym) && /[A-Z]/.test(sym)) named = sym
  }
  return named ? { symbol: named, pair: null } : null
}

// ── MARKETS/MSG ──────────────────────────────────────────────────────────
/** Every symbol chartPairFor accepts STATICALLY, in canonical form (aliases
 *  collapsed, stables + feedless listings excluded): coins, then the static
 *  perps, then the charted Robinhood-Chain stocks, then the look-only
 *  indexes. The sitemap's /t/<sym> set reads THIS, so a symbol is indexed
 *  iff it charts on a cold process — the live perp table (hundreds of venue
 *  listings that come and go) charts on demand and is deliberately NOT
 *  indexed. */
export function chartableSymbols(): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (s: string) => {
    const pair = chartPairFor(s)
    if (pair && pair.symbol === s && !seen.has(s)) {
      seen.add(s)
      out.push(s)
    }
  }
  for (const s of COINBASE_USD) push(s)
  for (const s of HYPERLIQUID_PERPS) push(s)
  // Stocks only: a Robinhood Chain coin that charts as its perp (PONS) is a
  // board perp, and those chart on demand without being indexed.
  for (const s of [...ROBINHOOD_TICKER_SET].sort()) if (isChartedStock(s)) push(s)
  for (const ix of CHART_INDEXES) push(ix.symbol)
  // NOT the pool-charted Robinhood Chain coins (lib/robinhood-coins), on
  // purpose: like the board perps they chart on demand and are not indexed.
  // A pool this thin can go quiet, and its row is taken out by hand; a page
  // the sitemap promised should not be the one that goes dark. Pinned.
  return out
}

/** The pool-charted Robinhood Chain coins, in table order: charted cold, and
 *  deliberately outside chartableSymbols (the sitemap). The boards and the
 *  search list them by name. */
export function chainCoinSymbols(): string[] {
  return ROBINHOOD_COINS.map((c) => c.symbol).filter((s) => chartPairFor(s)?.source === 'rhcoin')
}

/** Chain and venue names that double as chart names or tickers ("on
 *  arbitrum" is not ARB, "supply USDC to aave" is not AAVE, "stake on lido"
 *  is not LDO). After a place preposition they name WHERE, so there they
 *  count as a token only when clearly typed as one ("$AAVE", or AAVE in a
 *  lowercase sentence); "buy $5 of aave" still names the token. */
const PLACE_PREPOSITIONS = new Set(['on', 'to', 'with', 'via', 'at', 'from', 'into', 'using', 'through', 'onto'])
const TRADE_PLACE_WORDS = new Set([
  'ETHEREUM', 'ARBITRUM', 'OPTIMISM', 'POLYGON', 'HYPERLIQUID', 'UNISWAP', 'LIDO', 'CURVE',
  'COMPOUND', 'AAVE', 'MORPHO', 'AERODROME', 'JUPITER', 'OP', 'ARB', 'UNI',
])

/**
 * Every CHARTED symbol a sentence names, in order, with the word index it sat
 * at — the same word rules as parseChartAsk (tickers vs English words, names →
 * tickers), minus the chart-word gate, plus a chain/venue fence. Used to tag a
 * trade's fills with the symbols it moved (lib/fill-symbols.ts). Stables and
 * unknown tokens never appear.
 */
export function chartSymbolsIn(text: string): { symbol: string; at: number }[] {
  const words = text
    .slice(0, 400)
    .replace(/\bS\s*&\s*P(?:\s*500)?\b/gi, ' SPY ')
    .replace(/['’]s\b/gi, '')
    .split(/[^A-Za-z0-9$]+/)
    .filter(Boolean)
  const out: { symbol: string; at: number }[] = []
  words.forEach((w, at) => {
    const raw = w.replace(/^\$/, '').toUpperCase()
    if (!raw) return
    const typed = typedAsTicker(w, text)
    const ticker = typed && isChartedStock(raw)
    if (!ticker && CHART_STOPWORDS.has(raw)) return
    if (TRADE_PLACE_WORDS.has(raw) && !typed && at > 0 && PLACE_PREPOSITIONS.has(words[at - 1].toLowerCase())) return
    const byName = CHART_NAMES[raw] ?? CHART_STOCK_NAMES[raw]
    const pair = chartPairFor(byName ?? raw)
    if (!pair) return
    if (pair.source === 'robinhood' && !byName && !ticker && (raw.length < 4 || ENGLISH_WORD_TICKERS.has(raw))) return
    if (isLiveOnlyHlPair(pair) && !byName && !typed) return
    // A trade never moves an index: nothing here fills one ("buy SPY when the
    // VIX is over 20" moved SPY). Nor a pool-charted coin: Pantessa builds no trade for one.
    if (isLookOnlySource(pair.source)) return
    out.push({ symbol: pair.symbol, at })
  })
  return out
}
