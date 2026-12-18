// MARKETS — the shell's pure helpers (client-safe, no I/O). The /markets
// index and the /t/<symbol> frame read everything here; the chart engine,
// quotes, technicals, news and posts are other lanes' contracts
// (squad-markets-2026-09-11/README.md) and are NOT re-implemented here.
//
// Symbol identity is the existing `chartPairFor` (lib/charts.ts): a symbol
// this module lists must resolve there, or it never gets a row (pinned in
// the harness — a dead ticker must fail a gate, not render a dash forever).

import { chartPairFor, parseChartAsk, type Candle, type ChartPair, type ChartSource } from '@/lib/charts'
import { ROBINHOOD_TICKERS, ROBINHOOD_TICKER_NAMES, perpTwinCompany } from '@/lib/robinhood-tickers'
import { APP_CHAINS } from '@/lib/chains'
import { writeDepthParams, type DepthSettings } from '@/lib/depth'
import { LOOK_ONLY_VENUE, lookOnlySessionLine, macroName } from '@/lib/macro'
import { COIN_LOOK_VENUE, COIN_SESSION_LINE, robinhoodCoinFor } from '@/lib/robinhood-coins'

// ── Sections ────────────────────────────────────────────────────────────────

export type MarketSectionId = 'equities' | 'crypto' | 'perps'

export interface MarketRow {
  symbol: string
  name: string
  source: ChartSource
}

export interface MarketSection {
  id: MarketSectionId
  title: string
  /** One line under the title — the venue + what "open" means there. */
  blurb: string
  rows: MarketRow[]
}

/** Coin names for the crypto majors the resolver charts. Curated — the
 *  resolver's own name map runs the other way (speech → symbol) and is
 *  private to lib/charts on purpose. Every key must clear chartPairFor. */
export const COIN_NAMES: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  DOT: 'Polkadot',
  UNI: 'Uniswap',
  AAVE: 'Aave',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  POL: 'Polygon',
  NEAR: 'NEAR',
  ATOM: 'Cosmos',
  SUI: 'Sui',
  APT: 'Aptos',
  LDO: 'Lido',
  SPX: 'SPX6900',
  MKR: 'Maker',
  CRV: 'Curve',
  COMP: 'Compound',
  SNX: 'Synthetix',
  MORPHO: 'Morpho',
  INJ: 'Injective',
  TIA: 'Celestia',
  FIL: 'Filecoin',
  ONDO: 'Ondo',
  ENA: 'Ethena',
  PEPE: 'Pepe',
  SHIB: 'Shiba Inu',
  WLD: 'Worldcoin',
  JTO: 'Jito',
  JUP: 'Jupiter',
  AERO: 'Aerodrome',
  EIGEN: 'EigenLayer',
  HYPE: 'Hyperliquid',
  SYRUP: 'Maple',
  FARTCOIN: 'Fartcoin',
  XMR: 'Monero',
  VVV: 'Venice',
  LIT: 'Lighter',
  MON: 'Monad',
  PUMP: 'Pump.fun',
  XPL: 'Plasma',
  TRUMP: 'Official Trump',
  PAXG: 'PAX Gold',
  TAO: 'Bittensor',
  TRX: 'TRON',
  ETHFI: 'ether.fi',
  PURR: 'Purr',
  LTC: 'Litecoin',
  WLFI: 'World Liberty Financial',
  XLM: 'Stellar',
  ASTER: 'Aster',
  // Robinhood Chain coins charted as their Hyperliquid perp (2026-12-17).
  PONS: 'Pons',
  CASHCAT: 'Cash Cat',
}

/** The crypto board's order — majors first, then the DeFi names the wallet
 *  layers already act on (Aave, Lido, Morpho, Uniswap…). */
const CRYPTO_ORDER = [
  'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'SUI', 'APT', 'NEAR', 'ATOM',
  'ARB', 'OP', 'POL', 'UNI', 'AAVE', 'LDO', 'MORPHO', 'MKR', 'CRV', 'COMP', 'SNX', 'INJ', 'TIA',
  'FIL', 'ONDO', 'ENA', 'PEPE', 'SHIB', 'WLD', 'JTO', 'JUP', 'AERO', 'EIGEN',
]

/** HL-only perp listings (majors chart on Coinbase spot and are not
 *  repeated here — the row's venue chip says where the candles come from). */
const PERP_ORDER = [
  'HYPE', 'SYRUP', 'FARTCOIN',
  // 2026-11-25 (Nate: "can we show more options on the landing?"): the
  // venue's most traded listings with no spot book here, by its 24h volume
  // that day. Each is in lib/charts HYPERLIQUID_BOARD_PERPS, so it clears
  // the resolver cold.
  'XMR', 'VVV', 'LIT', 'MON', 'PUMP', 'XPL', 'TRUMP', 'PAXG', 'TAO',
  'TRX', 'ETHFI', 'PURR', 'LTC', 'WLFI', 'XLM', 'ASTER',
  // 2026-12-17 (Nate: "add the robinhood assets to track like $PONS"): the
  // Robinhood Chain coins the venue lists a perp for (lib/robinhood-tickers
  // ROBINHOOD_COIN_PERPS).
  'PONS', 'CASHCAT',
]

/** The rows a section shows, each already cleared by the resolver. A listed
 *  ticker the resolver refuses (feedless, delisted) is DROPPED, never dashed. */
function rowsFor(symbols: readonly string[], source: ChartSource, nameOf: (s: string) => string | undefined): MarketRow[] {
  const out: MarketRow[] = []
  for (const s of symbols) {
    const pair = chartPairFor(s)
    if (!pair || pair.source !== source || pair.symbol !== s) continue
    out.push({ symbol: s, name: nameOf(s) ?? s, source })
  }
  return out
}

/** Symbols a section's header strip leads with — the household names. */
export const FEATURED: Readonly<Record<MarketSectionId, readonly string[]>> = {
  equities: ['AAPL', 'TSLA', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'META', 'SPY'],
  crypto: ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LINK'],
  perps: ['HYPE', 'SYRUP', 'FARTCOIN'],
}

export function marketSections(): MarketSection[] {
  const equities = rowsFor(
    ROBINHOOD_TICKERS.map(([s]) => s),
    'robinhood',
    (s) => ROBINHOOD_TICKER_NAMES[s],
  )
  // Featured names lead the table; the rest stay A→Z under them.
  const lead = FEATURED.equities.filter((s) => equities.some((r) => r.symbol === s))
  const equitiesOrdered = [
    ...lead.map((s) => equities.find((r) => r.symbol === s)!),
    ...equities.filter((r) => !lead.includes(r.symbol)),
  ]
  return [
    {
      id: 'equities',
      title: 'Digital equities, 24/7',
      blurb: 'Tokenized stocks on Robinhood Chain. The token trades around the clock; the NYSE tape it tracks keeps its hours.',
      rows: equitiesOrdered,
    },
    {
      id: 'crypto',
      title: 'Crypto',
      blurb: 'Spot majors and the DeFi names your wallet already acts on. Coinbase candles, Uniswap and CoW fills.',
      rows: rowsFor(CRYPTO_ORDER, 'coinbase', (s) => COIN_NAMES[s]),
    },
    {
      id: 'perps',
      title: 'Perps',
      blurb: 'Hyperliquid listings with no spot book here. Long or short with a stop the Guardian watches for you.',
      rows: rowsFor(PERP_ORDER, 'hyperliquid', (s) => COIN_NAMES[s]),
    },
  ]
}

/** Display name for any charted symbol (company for stocks, the index's or
 *  the macro market's own name, coin otherwise). */
export function symbolName(symbol: string): string {
  const pair = chartPairFor(symbol)
  const sym = pair?.symbol ?? symbol.toUpperCase()
  return ROBINHOOD_TICKER_NAMES[sym] ?? COIN_NAMES[sym] ?? macroName(sym) ?? perpTwinCompany(sym) ?? robinhoodCoinFor(sym)?.name ?? sym
}

/** What /t/<symbol> can honestly say about a symbol with no chart.
 *   charted  - a candle feed exists (the normal page)
 *   listed   - no feed, but a token we know by name: a stablecoin or
 *              wrapped token in the chain registry, a Robinhood Chain
 *              listing without a tape. Tradable in chat; the page says so.
 *   unknown  - nothing we know by that name (a typo, a guess, a ticker we
 *              don't carry). The page must NOT offer "Buy NOTREAL" or
 *              promise that trading it in chat works: the chip would end in
 *              a refusal. It sends the visitor to search instead.
 *  Pure and client-safe; pinned in scripts/gtm-onboard-pins.ts. */
export type SymbolStanding = 'charted' | 'listed' | 'unknown'
const REGISTRY_SYMBOLS: ReadonlySet<string> = new Set(APP_CHAINS.flatMap((c) => Object.keys(c.tokens).map((k) => k.toUpperCase())))
export function symbolStanding(symbol: string): SymbolStanding {
  if (chartPairFor(symbol)) return 'charted'
  const sym = symbol.trim().toUpperCase()
  if (!sym) return 'unknown'
  if (ROBINHOOD_TICKER_NAMES[sym] || COIN_NAMES[sym] || REGISTRY_SYMBOLS.has(sym)) return 'listed'
  return 'unknown'
}

// ── Venue + session ─────────────────────────────────────────────────────────

/** The venue chip beside the symbol — where the token actually trades. */
export function venueLabel(pair: ChartPair | null): string {
  if (!pair) return 'Not charted yet'
  if (pair.source === 'robinhood') return 'Robinhood Chain · 24/7'
  if (pair.source === 'hyperliquid') return 'Hyperliquid perps'
  // A look-only index is not a venue: the chip says whose number it is.
  if (pair.source === 'index') return LOOK_ONLY_VENUE
  // A pool-charted Robinhood Chain coin: the chip names the pool's chain, never a venue it does not trade on.
  if (pair.source === 'rhcoin') return COIN_LOOK_VENUE
  return 'Coinbase spot'
}

export interface SessionState {
  /** What the token itself does. Stocks: on-chain 24/7. Crypto/perps: 24/7. */
  token: '24/7'
  /** The underlying tape (NYSE) for stocks; null for crypto. */
  tape: { open: boolean; reopens: string | null } | null
  /** The one-line copy the header prints. */
  line: string
}

const ET = 'America/New_York'
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Wall-clock parts in New York for an instant. */
function etParts(d: Date): { dow: number; h: number; m: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ET,
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const dow = DOW.indexOf(get('weekday'))
  // 'hour' can print "24" at midnight in some engines — fold it.
  const h = Number(get('hour')) % 24
  const m = Number(get('minute'))
  return { dow, h, m }
}

/** NYSE regular session: Mon–Fri 09:30–16:00 ET. Holidays are NOT modelled
 *  (the copy says "reopens", never a promise about a specific day's tape). */
export function nyseSession(now: Date = new Date()): { open: boolean; reopens: string | null } {
  const { dow, h, m } = etParts(now)
  const mins = h * 60 + m
  const weekday = dow >= 1 && dow <= 5
  const open = weekday && mins >= 9 * 60 + 30 && mins < 16 * 60
  if (open) return { open: true, reopens: null }
  // Next open: today at 9:30 if it's a weekday before the bell, else the
  // next weekday's 9:30.
  let nextDow = dow
  if (!(weekday && mins < 9 * 60 + 30)) {
    do {
      nextDow = (nextDow + 1) % 7
    } while (nextDow === 0 || nextDow === 6)
  }
  const dayWord = nextDow === dow ? 'today' : DOW[nextDow]
  return { open: false, reopens: `${dayWord} 9:30 ET` }
}

export function sessionState(pair: ChartPair | null, now: Date = new Date()): SessionState {
  if (pair?.source === 'robinhood') {
    const tape = nyseSession(now)
    const line = tape.open
      ? 'Token trades 24/7 on Robinhood Chain · NYSE open'
      : `Token trades 24/7 on Robinhood Chain · NYSE closed, reopens ${tape.reopens}`
    return { token: '24/7', tape, line }
  }
  if (pair?.source === 'hyperliquid') return { token: '24/7', tape: null, line: 'Perp trades 24/7 on Hyperliquid' }
  // A look-only index keeps its own exchange's hours, and each one's differ
  // (the dollar index trades nearly round the clock, the 10-year closes at
  // 14:00 Chicago), so the CLOCK says nothing here: the page reads the
  // session off the quote's own print (lib/macro lookOnlySessionLine) and
  // hands it in. With no quote yet, the neutral words and no open/closed dot.
  if (pair?.source === 'index') return { token: '24/7', tape: null, line: lookOnlySessionLine(null) }
  // A pool-charted coin trades round the clock on its chain: no exchange session, no stock copy.
  if (pair?.source === 'rhcoin') return { token: '24/7', tape: null, line: COIN_SESSION_LINE }
  if (pair) return { token: '24/7', tape: null, line: 'Spot trades 24/7' }
  return { token: '24/7', tape: null, line: 'No candle feed yet — still tradable in chat' }
}

// ── Tab strip (the #705 idiom: ?tab= mirrored via replaceState) ─────────────

export type MarketTab = 'overview' | 'news' | 'chat' | 'community' | 'technicals' | 'trade'

/** The symbol page's sections. THE COCKPIT (2026-10-13): the tab strip sits
 *  under the header, TradingView's way; the chart shows on Overview, and every
 *  other tab dives straight into its content. The order ticket lives in the
 *  right column on every tab. The Chart tab is gone (2026-10-20): it showed
 *  the same chart Overview does; an old ?tab=chart link opens on Overview.
 *  Chat (2026-12-07) is the market's open room: `?tab=chat` is its address. */
export const MARKET_TABS: { tab: MarketTab; label: string }[] = [
  { tab: 'overview', label: 'Overview' },
  { tab: 'news', label: 'News' },
  { tab: 'chat', label: 'Chat' },
  { tab: 'community', label: 'Community' },
  { tab: 'technicals', label: 'Technicals' },
  { tab: 'trade', label: 'Trade' },
]

export const DEFAULT_MARKET_TAB: MarketTab = 'overview'

export function parseMarketTab(search: string): MarketTab {
  const raw = new URLSearchParams(search).get('tab')
  return raw && MARKET_TABS.some((t) => t.tab === raw) ? (raw as MarketTab) : DEFAULT_MARKET_TAB
}

/** The URL for a tab, preserving every other param; the default tab drops
 *  the param so /t/AAPL and /t/AAPL?tab=overview are the same address. */
export function marketTabUrl(tab: MarketTab, pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  if (tab === DEFAULT_MARKET_TAB) params.delete('tab')
  else params.set('tab', tab)
  const q = params.toString()
  return q ? `${pathname}?${q}` : pathname
}

/** replaceState, not router.replace — UI state catching the URL up, not a
 *  navigation (see lib/app-tab-url for why the `null` state matters). */
export function syncMarketTab(tab: MarketTab): void {
  if (typeof window === 'undefined') return
  const { pathname, search } = window.location
  const next = marketTabUrl(tab, pathname, search)
  if (next === `${pathname}${search}`) return
  window.history.replaceState(null, '', next)
}

// ── Performance tiles (client-side from the existing candles endpoint) ─────
// The CHART lane ships lib/performance.ts; until then the Overview tab
// derives the same numbers from daily candles. Each tile is the percent
// move from the close nearest the span's start to the latest close, null
// when the series doesn't reach that far (Coinbase serves ~300 daily bars,
// so 1Y is honestly blank there).

export type PerfSpan = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y'
export const PERF_SPANS: PerfSpan[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y']

const DAY = 86_400

function spanStart(span: PerfSpan, nowSec: number): number {
  switch (span) {
    case '1W':
      return nowSec - 7 * DAY
    case '1M':
      return nowSec - 30 * DAY
    case '3M':
      return nowSec - 91 * DAY
    case '6M':
      return nowSec - 182 * DAY
    case '1Y':
      return nowSec - 365 * DAY
    case 'YTD': {
      const d = new Date(nowSec * 1000)
      return Math.floor(Date.UTC(d.getUTCFullYear(), 0, 1) / 1000)
    }
  }
}

export function performanceFromCandles(
  candles: Candle[],
  nowSec = Math.floor(Date.now() / 1000),
): Record<PerfSpan, number | null> {
  const out = {} as Record<PerfSpan, number | null>
  const sorted = [...candles].sort((a, b) => a.t - b.t)
  const last = sorted[sorted.length - 1]
  for (const span of PERF_SPANS) {
    out[span] = null
    if (!last || sorted.length < 2) continue
    const start = spanStart(span, nowSec)
    // The series must actually reach back to the span's start (one bar of
    // slack): a 1Y tile computed from a 300-bar series would be a lie.
    if (sorted[0].t > start + DAY) continue
    // Closest bar at or before the start, else the first bar after it.
    let ref: Candle | null = null
    for (const c of sorted) {
      if (c.t <= start) ref = c
      else break
    }
    if (!ref) ref = sorted.find((c) => c.t >= start) ?? null
    if (!ref || !(ref.c > 0)) continue
    out[span] = ((last.c - ref.c) / ref.c) * 100
  }
  return out
}

/** 24h range + volume from an hourly series — "key stats" on the Overview. */
export function stats24h(candles: Candle[], nowSec = Math.floor(Date.now() / 1000)): { high: number; low: number; volume: number } | null {
  const window = candles.filter((c) => c.t >= nowSec - DAY)
  if (window.length < 2) return null
  let high = -Infinity
  let low = Infinity
  let volume = 0
  for (const c of window) {
    if (c.h > high) high = c.h
    if (c.l < low) low = c.l
    volume += Number.isFinite(c.v) ? c.v : 0
  }
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null
  return { high, low, volume }
}

/** The series' LATEST SESSION — the range of the bars inside the 20 hours
 *  that end on its last bar. For a market that closes (a look-only index),
 *  "the last 24 hours" is mostly shut and blank all weekend; this is the
 *  session a reader means, whenever they look. Twenty hours holds any one
 *  exchange session (the longest here, the VIX's, runs about thirteen) and
 *  never reaches back into the session before it; a market that barely
 *  closes (the dollar index) reads as its last 20 hours. Null under two bars. */
export const SESSION_WINDOW_SEC = 20 * 3600
export function lastSessionStats(candles: Candle[]): { high: number; low: number } | null {
  if (candles.length === 0) return null
  const end = candles.reduce((m, c) => (c.t > m ? c.t : m), -Infinity)
  const window = candles.filter((c) => c.t > end - SESSION_WINDOW_SEC)
  if (window.length < 2) return null
  let high = -Infinity
  let low = Infinity
  for (const c of window) {
    if (c.h > high) high = c.h
    if (c.l < low) low = c.l
  }
  return Number.isFinite(high) && Number.isFinite(low) ? { high, low } : null
}

// ── Search + the chat/voice door ────────────────────────────────────────────

/** Resolve a typed query ("apple", "$COIN", "eth") to a charted pair, or
 *  null. Reuses the chart-ask resolver (company names, ticker rules) by
 *  phrasing the query as a chart ask — lib/charts.ts is the CHART lane's
 *  file, so its private name maps are reached through the public parser. */
export function resolveTickerQuery(query: string): ChartPair | null {
  const q = query.trim()
  if (!q || q.length > 40) return null
  const direct = chartPairFor(q)
  if (direct) return direct
  const ask = parseChartAsk(`show me the ${q} chart`)
  return ask?.pair ?? null
}

/** "open apple in markets", "markets aapl", "take me to the ETH market page"
 *  → the /t/<symbol> address. Null when it isn't a markets-navigation ask
 *  (a chart word alone stays the overlay's; a money verb stays the action
 *  layers'). Zero turns: the caller navigates. */
const MARKETS_WORD_RE = /\bmarkets?\b/i
const MARKETS_VERB_RE = /\b(?:buy|sell|swap|send|transfer|stake|unstake|supply|withdraw|borrow|repay|bridge|deposit|dca|long|short|protect|tile|rebalance|mint|list)\b/i

export function parseMarketsNavAsk(message: string): { symbol: string; href: string } | null {
  const text = message.trim()
  if (!text || text.length > 120 || !MARKETS_WORD_RE.test(text) || MARKETS_VERB_RE.test(text)) return null
  // "markets aapl" / "open apple in markets" / "aapl markets page" — strip
  // the markets words + fillers, resolve what's left as a ticker query.
  const rest = text
    .replace(MARKETS_WORD_RE, ' ')
    .replace(/\b(?:open|go\s+to|take\s+me\s+to|show\s+me|show|pull\s+up|bring\s+up|in|on|the|page|for|to|view|see|please|of)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!rest) return null
  const pair = resolveTickerQuery(rest)
  if (!pair) return null
  return { symbol: pair.symbol, href: `/t/${pair.symbol}` }
}

/**
 * The markets surface — /markets and every /t/<symbol> page (2026-09-11,
 * Nate: "add the sidebar we have in the app on the left in market and asset
 * view and remove the header nav"). On these paths the app spine is the
 * navigation, the brochure nav is gone, and the Ask door + account control
 * dock in the watchlist column. Pure — pinned; shared by Navigation (hide),
 * NavAccount (stay here after sign-in) and the shell.
 */
export function isMarketsPath(pathname: string): boolean {
  // THE FRONT DOOR (squad front-door, 2026-10-06, Nate: "skip the brochure
  // side and put the user directly on the app"): `/` IS the markets splash
  // — the index with the live pulse on top, in the app shell. /markets
  // redirects there (next.config). The brochure moved to /story.
  // The hubs (squad seo, 2026-11-30; lib/hub-seo STOCKS_HUB_PATH,
  // PERPS_HUB_PATH, literal here because lib/hub-seo imports this module):
  // the list pages ride the same frame, public like the index.
  return pathname === '/' || pathname === '/markets' || pathname.startsWith('/markets/') || pathname.startsWith('/t/') || pathname === '/live' || pathname === '/stocks' || pathname === '/perps'
}

/** Where "Markets" lives: the splash at `/` (squad front-door, 2026-10-06).
 *  Every link to the index in the product reads this — the nav tab, the
 *  footer, the phone CTA bar, the brochure's "Open Markets" doors, the 404
 *  chips, the share post, the breadcrumbs, the manifest's start_url — so
 *  the index can move once more without a grep. `/markets` itself keeps
 *  redirecting here (next.config): it is the URL already in the world. */
export const MARKETS_HREF = '/'

/** The brochure that used to be `/` — the long-form story behind the
 *  splash, reached from the claim's "What is this?" door and the footer. */
export const STORY_HREF = '/story'

// ── MK2 (2026-09-15): compare mode, the range bar, the terminal table, trending ──

/** `?vs=<symbol>` — the second symbol overlaid on the chart (MARKETS URL
 *  idiom; the engine hook is VIZ's). Only a charted symbol other than the
 *  page's own counts; anything else reads as "no compare". Pure — pinned. */
export function parseVsParam(search: string, self: string): string | null {
  const raw = new URLSearchParams(search).get('vs')
  if (!raw) return null
  const pair = chartPairFor(raw)
  if (!pair) return null
  const selfPair = chartPairFor(self)
  if (pair.symbol === (selfPair?.symbol ?? self.toUpperCase())) return null
  return pair.symbol
}

/** The URL with `?vs=` set or cleared, every other param preserved. */
export function vsUrl(vs: string | null, pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  if (vs) params.set('vs', vs)
  else params.delete('vs')
  const q = params.toString()
  return q ? `${pathname}?${q}` : pathname
}

/** `?tf=` on a symbol page: the chart's frame as a shareable address (Nate,
 *  2026-10-13: "url tabs so people can share the time slots"). The default
 *  frame drops the param. */
export function tfUrl(tf: string, defaultTf: string, pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  if (tf === defaultTf) params.delete('tf')
  else params.set('tf', tf)
  const q = params.toString()
  return q ? `${pathname}?${q}` : pathname
}

/** replaceState mirror of the chart's frame (the ?tab= idiom). */
export function syncTfParam(tf: string, defaultTf: string): void {
  if (typeof window === 'undefined') return
  const { pathname, search } = window.location
  const next = tfUrl(tf, defaultTf, pathname, search)
  if (next === `${pathname}${search}`) return
  window.history.replaceState(null, '', next)
}

/** replaceState mirror of the compare symbol (the ?tab= idiom). */
export function syncVsParam(vs: string | null): void {
  if (typeof window === 'undefined') return
  const { pathname, search } = window.location
  const next = vsUrl(vs, pathname, search)
  if (next === `${pathname}${search}`) return
  window.history.replaceState(null, '', next)
}

/** Where the last price sits in the 24h range, 0 (at the low) … 1 (at the
 *  high); null when the range is degenerate or unknown. The header's range
 *  bar reads this — a number, never a colour, so the bar is honest at both
 *  ends and a flat day (high === low) draws nothing rather than "full". */
export function rangePosition(low: number | null | undefined, high: number | null | undefined, last: number | null | undefined): number | null {
  if (low == null || high == null || last == null) return null
  if (!Number.isFinite(low) || !Number.isFinite(high) || !Number.isFinite(last)) return null
  if (!(high > low)) return null
  return Math.min(1, Math.max(0, (last - low) / (high - low)))
}

export type MarketSortKey = 'symbol' | 'last' | 'chg'
export type MarketSortDir = 'asc' | 'desc'

/** The terminal table's sort. Rows without a quote sink to the bottom on a
 *  numeric sort in either direction (a dash is never "the cheapest"); ties
 *  and the symbol sort keep the section's own order, which leads with the
 *  household names. Pure — never mutates. */
export function sortMarketRows<R extends { symbol: string }>(
  rows: readonly R[],
  quotes: Readonly<Record<string, { last: number; chgPct: number } | undefined>>,
  key: MarketSortKey,
  dir: MarketSortDir,
): R[] {
  const sign = dir === 'asc' ? 1 : -1
  const indexed = rows.map((r, i) => ({ r, i }))
  indexed.sort((a, b) => {
    if (key === 'symbol') {
      const c = a.r.symbol.localeCompare(b.r.symbol)
      return c !== 0 ? c * sign : a.i - b.i
    }
    const qa = quotes[a.r.symbol]
    const qb = quotes[b.r.symbol]
    const va = qa ? (key === 'last' ? qa.last : qa.chgPct) : null
    const vb = qb ? (key === 'last' ? qb.last : qb.chgPct) : null
    if (va == null && vb == null) return a.i - b.i
    if (va == null) return 1
    if (vb == null) return -1
    if (va === vb) return a.i - b.i
    return (va - vb) * sign
  })
  return indexed.map((x) => x.r)
}

/** Which symbols strangers ask about — counted from ask text. A prompt
 *  counts once per symbol it names ("buy $10 of AAPL then stake ETH" = one
 *  for AAPL, one for ETH); tickers are matched as whole uppercase words or
 *  `$AAPL`, company names through the resolver's own company map, so "buy
 *  some apple" lands on AAPL. Only symbols in `known` count (a stray
 *  uppercase word like "USD" never becomes a trend). Pure; the DB read that
 *  feeds it (app/markets/trending.ts) carries the internal fence. */
const TREND_STRIP_RE =
  /\b(?:buy|sell|swap|send|transfer|stake|unstake|supply|withdraw|borrow|repay|bridge|deposit|dca|long|short|protect|tile|rebalance|mint|list|convert|fund|some|my|the|a|an|of|to|for|on|with|into|in|then|and|please|me|i|want|need|show|chart|worth|usd|usdc|usdg|dollars?|bucks|weekly|daily|monthly|every|week|day|month|at|stop|loss|now|from|chain|base|ethereum|arbitrum|optimism|robinhood|\d+(?:\.\d+)?%?x?|\$\d[\d.,]*[km]?)\b/gi

export function trendingFromPrompts(prompts: readonly string[], known: readonly string[], limit = 8): { symbol: string; asks: number }[] {
  const knownSet = new Set(known)
  const counts = new Map<string, number>()
  for (const p of prompts) {
    if (!p) continue
    const hit = new Set<string>()
    for (const m of p.matchAll(/\$?\b([A-Z]{2,10})\b/g)) {
      const s = m[1]
      if (knownSet.has(s)) hit.add(s)
    }
    if (hit.size === 0) {
      // No ticker word — try the company-name route ("buy some apple" →
      // "apple" → AAPL): strip verbs, amounts and fillers, then resolve what
      // is left (one to three words) the way the search box does.
      const rest = p.replace(TREND_STRIP_RE, ' ').replace(/[^\p{L}\p{N} .&'-]/gu, ' ').replace(/\s+/g, ' ').trim()
      const words = rest.split(' ').filter(Boolean)
      if (words.length >= 1 && words.length <= 3) {
        const pair = resolveTickerQuery(rest)
        if (pair && knownSet.has(pair.symbol)) hit.add(pair.symbol)
      }
    }
    for (const s of hit) counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([symbol, asks]) => ({ symbol, asks }))
}

/** The /markets boards' view — the heat map or the terminal list —
 *  remembered per browser. */
export type MarketsView = 'map' | 'list'
export const MARKETS_VIEW_KEY = 'pantessa.markets.view'
export const DEFAULT_MARKETS_VIEW: MarketsView = 'list'
/** Below this width the map has no room to label cells; the list is the first view. */
export const MAP_DEFAULT_MIN_WIDTH = 1280
/** First-visit view: a remembered choice wins; with nothing remembered, wide
 *  screens open on the MAP (the visual TradingView doesn't have), narrow ones
 *  on the list. SSR always renders the list (`DEFAULT_MARKETS_VIEW`). */
export function defaultMarketsView(stored: string | null | undefined, viewportWidth: number): MarketsView {
  if (stored === 'map' || stored === 'list') return stored
  return viewportWidth >= MAP_DEFAULT_MIN_WIDTH ? 'map' : 'list'
}
export function parseMarketsView(raw: string | null | undefined): MarketsView {
  return raw === 'map' || raw === 'list' ? raw : DEFAULT_MARKETS_VIEW
}

// ── MK2 R2: the session strip (the clocks TradingView doesn't show) ─────────

export interface SessionStrip {
  /** NYSE regular session right now. */
  nyse: { open: boolean; label: 'NYSE OPEN' | 'NYSE CLOSED'; /** minutes until the next bell (close if open, open if closed) */ minsToBell: number; bell: 'closes' | 'opens'; reopens: string | null }
  /** Hyperliquid funding settles on the hour, every hour — minutes to the next tick. */
  hlFundingMins: number
  /** The one truth on the token side. */
  tokens: 'Tokens trade 24/7'
}

/** Minutes from `now` (ET wall clock) to the next NYSE bell: the 16:00 close
 *  while the session is open, else the next weekday's 09:30 open. Holidays
 *  are NOT modelled (same honesty as nyseSession). Pure. */
export function nyseMinutesToBell(now: Date = new Date()): { mins: number; bell: 'closes' | 'opens' } {
  const { dow, h, m } = etParts(now)
  const mins = h * 60 + m
  const weekday = dow >= 1 && dow <= 5
  const OPEN = 9 * 60 + 30
  const CLOSE = 16 * 60
  if (weekday && mins >= OPEN && mins < CLOSE) return { mins: CLOSE - mins, bell: 'closes' }
  // Days until the next weekday open (0 = later today).
  let days = 0
  let d = dow
  if (!(weekday && mins < OPEN)) {
    do {
      days++
      d = (d + 1) % 7
    } while (d === 0 || d === 6)
  }
  const toOpen = days === 0 ? OPEN - mins : days * 24 * 60 - mins + OPEN
  return { mins: toOpen, bell: 'opens' }
}

/** Minutes to the top of the next UTC hour (Hyperliquid funding tick). */
export function minutesToNextHour(now: Date = new Date()): number {
  const m = now.getUTCMinutes()
  return m === 0 ? 60 : 60 - m
}

export function sessionStripFor(now: Date = new Date()): SessionStrip {
  const tape = nyseSession(now)
  const bell = nyseMinutesToBell(now)
  return {
    nyse: { open: tape.open, label: tape.open ? 'NYSE OPEN' : 'NYSE CLOSED', minsToBell: bell.mins, bell: bell.bell, reopens: tape.reopens },
    hlFundingMins: minutesToNextHour(now),
    tokens: 'Tokens trade 24/7',
  }
}

/** "4h 12m" / "37m" / "2d 3h" — a countdown that never says "0m" for a live bell. */
export function fmtCountdown(mins: number): string {
  const m = Math.max(1, Math.round(mins))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const rem = m % 60
  if (h < 24) return rem ? `${h}h ${rem}m` : `${h}h`
  const d = Math.floor(h / 24)
  const rh = h % 24
  return rh ? `${d}d ${rh}h` : `${d}d`
}

// ── Battlefield (2026-10-06): `?view=battlefield&board=spot|perps` ──────────

/** The chart's views: the candles (what every chart opens on), the Depth
 *  chart (2026-10-13, `?view=depth`), the Tape (2026-10-20, `?view=tape`:
 *  this instrument's prints as rows, a button on each), the Heatmap (2026-11-10,
 *  `?view=heat`: a year of long/short positioning, one cell a day; it takes the
 *  Tape's seat on the switch wherever a coin has one), and the Battlefield (`?view=battlefield`,
 *  kept for its deep links — its switch button went when Depth arrived). */
export type ChartView = 'candles' | 'field' | 'depth' | 'tape' | 'heat'
export type BoardMode = 'perps' | 'spot' | 'heat'

/** `?view=battlefield` opens the chart on the Battlefield, `?view=depth` on
 *  the Depth chart; anything else is the candles (the view a chart opens on,
 *  never remembered). Pure — pinned. */
export function parseViewParam(search: string): ChartView {
  const v = new URLSearchParams(search).get('view')
  return v === 'battlefield' ? 'field' : v === 'depth' ? 'depth' : v === 'tape' ? 'tape' : v === 'heat' ? 'heat' : 'candles'
}

/** `?board=perps|spot|heat` picks the Battlefield's board; anything else is none named. */
export function parseBoardParam(search: string): BoardMode | null {
  const raw = new URLSearchParams(search).get('board')
  return raw === 'spot' || raw === 'perps' || raw === 'heat' ? raw : null
}

/** The URL with the view, the board and the Depth view's settings set or
 *  cleared, every other param preserved. The Depth keys ride only on the
 *  Depth view and spell only what is not the default (lib/depth). */
export function viewUrl(view: ChartView, board: BoardMode | null, pathname: string, search: string, depth: DepthSettings | null = null): string {
  const params = new URLSearchParams(search)
  if (view === 'field') params.set('view', 'battlefield')
  else if (view === 'depth') params.set('view', 'depth')
  else if (view === 'tape') params.set('view', 'tape')
  else if (view === 'heat') params.set('view', 'heat')
  else params.delete('view')
  if (view === 'field' && board) params.set('board', board)
  else params.delete('board')
  writeDepthParams(params, view === 'depth' ? depth : null)
  const q = params.toString()
  return q ? `${pathname}?${q}` : pathname
}

/** replaceState mirror of the view, the board and the Depth settings (the ?tab= idiom). */
export function syncViewParam(view: ChartView, board: BoardMode | null, depth: DepthSettings | null = null): void {
  if (typeof window === 'undefined') return
  const { pathname, search } = window.location
  const next = viewUrl(view, board, pathname, search, depth)
  if (next === `${pathname}${search}`) return
  window.history.replaceState(null, '', next)
}
