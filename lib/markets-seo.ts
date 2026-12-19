// ─────────────────────────────────────────────────────────────────────────
//  MARKETS SEO — titles, descriptions, canonicals, JSON-LD and the OG-card
//  candle drawing for every /t/<symbol> page, plus the same pattern for
//  /lists/<slug> (WATCH renders the page; the meta comes from here so the
//  two families read as one).
//
//  Honesty rules baked in:
//    · a page exists for every symbol chartPairFor accepts and NO other —
//      the sitemap, the OG allowlist and the title all read the same gate;
//    · the JSON-LD is a Dataset (the page IS a live OHLC series from a named
//      feed) + a BreadcrumbList. NOT FinancialProduct: Pantessa is not the
//      issuer of AAPL or ETH, and claiming an offer we don't make is exactly
//      the kind of structured lie that gets a domain flagged;
//    · a stock title calls the TOKEN 24/7 (it trades around the clock; the
//      chart's feed prints on weekdays only, so "24/7" never describes the
//      chart) and the description names Robinhood Chain;
//    · a look-only index (US10Y, VIX… lib/charts) is titled as a chart and
//      described as delayed data nothing here trades. It gets the breadcrumb
//      and NO Dataset: the series is someone else's index, read through an
//      unofficial host — not ours to publish as a dataset.
//  Server-safe and client-safe (pure; no fetch, no env beyond SITE_URL).
// ─────────────────────────────────────────────────────────────────────────

import { chartPairFor, isChartOnlyPair, normalizeChartSymbol, pairTicker, type Candle, type ChartPair, type ChartSource } from '@/lib/charts'
import { macroName } from '@/lib/macro'
import { ROBINHOOD_TICKER_NAMES, perpTwinCompany } from '@/lib/robinhood-tickers'
import { COIN_NAMES, FEATURED, MARKETS_HREF, marketSections, symbolStanding, type MarketSectionId } from '@/lib/markets'
import { SITE_URL } from '@/lib/site-url'
import { TAPE_FOOTNOTE } from '@/lib/markets-copy'

// Coin names are lib/markets COIN_NAMES: the name in the <title> is the name
// the page's H1 prints (this file kept its own map until 2026-11-30, and the
// title said "Ether" over an H1 that said "Ethereum").

/** The words every asset title ends on. Short on purpose: the name and the
 *  ticker lead, and a title has about 60 characters before a result page
 *  cuts it. */
export const ASSET_TITLE_BRAND = 'Pantessa'
/** A result page shows about this much of a title, and of a description. */
export const ASSET_TITLE_MAX = 60
export const ASSET_DESCRIPTION_MAX = 155

/** The first candidate that fits; the last one when none does (candidates run from the fullest to the shortest). */
function firstThatFits(candidates: readonly string[], max: number): string {
  return candidates.find((c) => c.length <= max) ?? candidates[candidates.length - 1]
}

// ── Hubs ────────────────────────────────────────────────────────────────────
// A family's list page, the middle step of the breadcrumb (Markets → Stocks →
// NVDA). The routes are being built (squad seo, round 2); until they answer,
// ASSET_HUBS_LIVE stays false and every asset page's trail is Markets → SYM.
// Flip the one constant when /stocks and /perps are merged: the visible trail
// and the BreadcrumbList read it together, so neither can name a page that
// does not exist.
export const ASSET_HUBS_LIVE = true
export const ASSET_HUB_PATHS: Readonly<Record<ChartSource, string>> = {
  robinhood: '/stocks',
  hyperliquid: '/perps',
  coinbase: MARKETS_HREF,
  index: MARKETS_HREF,
  // A pool-charted Robinhood Chain coin is not a stock: no stock hub, the markets home.
  rhcoin: MARKETS_HREF,
}
/** The hub's name in the trail: the word the hub page's own breadcrumb uses (app/stocks, app/perps). */
const ASSET_HUB_NAMES: Readonly<Record<ChartSource, string>> = {
  robinhood: 'Stocks',
  hyperliquid: 'Perps',
  coinbase: 'Markets',
  index: 'Markets',
  rhcoin: 'Markets',
}
/** The hub an asset page sits under, or null while the hubs are not live (or the family's hub IS the markets index). */
export function assetHubFor(pair: ChartPair | null | undefined, live: boolean = ASSET_HUBS_LIVE): { name: string; path: string; url: string } | null {
  if (!live || !pair) return null
  const path = ASSET_HUB_PATHS[pair.source]
  if (path === MARKETS_HREF) return null
  return { name: ASSET_HUB_NAMES[pair.source], path, url: `${SITE_URL}${path}` }
}

/** The index's absolute URL for the breadcrumb trail — `/` since the front
 *  door flipped (lib/markets MARKETS_HREF), trailing slash trimmed so it reads
 *  as the same URL the WebSite JSON-LD and the canonical name. */
const MARKETS_URL = new URL(MARKETS_HREF, SITE_URL).href.replace(/\/$/, '')

/** Human name for a charted symbol: the issuer's company name for stocks,
 *  the coin's name for crypto, the symbol itself when we have no name. */
export function symbolName(symbol: string): string {
  const s = normalizeChartSymbol(symbol)
  return ROBINHOOD_TICKER_NAMES[s] ?? COIN_NAMES[s] ?? macroName(s) ?? perpTwinCompany(s) ?? s
}

/** The name people say when it is not the listed one. Robinhood lists SPCX
 *  as "Space Exploration Technologies Corp"; nobody searches for that. Keyed
 *  by the STOCK ticker (a perp twin is read by its share). Curated: add a row
 *  only where the listed name hides the everyday one. */
export const COMMON_NAMES: Readonly<Record<string, string>> = { SPCX: 'SpaceX' }

export function commonNameOf(ticker: string): string | null {
  return COMMON_NAMES[normalizeChartSymbol(ticker)] ?? null
}

export interface SymbolSeo {
  /** Canonical symbol (aliases collapsed; WETH → ETH). */
  symbol: string
  pair: ChartPair | null
  name: string
  title: string
  description: string
  canonical: string
  ogAlt: string
  /** Serialized JSON-LD (Dataset + BreadcrumbList) — chartless symbols get breadcrumbs only. */
  jsonLd: string
  /** The same nodes, unserialized: lib/asset-seo adds the WebPage and the
   *  visible Q&A to them for the page's one script tag. */
  ld: Record<string, unknown>[]
  /** The breadcrumb trail as the page prints it (the JSON-LD's own list, in order). */
  trail: { name: string; url: string }[]
}

const FEED_LINE: Record<ChartPair['source'], string> = {
  robinhood: 'Robinhood’s extended-hours market-data tape (weekdays) — the print the on-chain token tracks',
  coinbase: 'Coinbase spot',
  hyperliquid: 'Hyperliquid perps',
  index: 'delayed index data',
  rhcoin: 'the coin’s own pool on Robinhood Chain (read from GeckoTerminal)',
}

/** `opts.hubs` overrides ASSET_HUBS_LIVE (the pins read the trail both ways; pages pass nothing). */
export function symbolPageSeo(symbolRaw: string, opts: { hubs?: boolean } = {}): SymbolSeo {
  const norm = normalizeChartSymbol(symbolRaw)
  const pair = chartPairFor(norm)
  const symbol = pair?.symbol ?? norm
  const name = symbolName(symbol)
  const canonical = `${SITE_URL}/t/${symbol}`

  let title: string
  let description: string
  if (!pair && symbolStanding(symbol) === 'unknown') {
    title = `${symbol || 'Symbol'} is not listed | Pantessa Markets`
    description = `Nothing on Pantessa Markets trades as ${symbol || 'that ticker'}. Search stocks, coins and perps by ticker or name.`
  } else if (!pair) {
    title = `${symbol || 'Token'} — Pantessa Markets`
    description = `No live chart for ${symbol || 'this token'} yet. You can still trade it from one sentence in chat — guarded, signed only by your wallet.`
  } else if (pair.source === 'index') {
    // An index is titled as a chart: no "price", no "live", no "trade" (the data is delayed and nothing here fills it).
    title = `${symbol} chart — ${name} | Pantessa Markets`
    description = firstThatFits(
      [
        `${name} (${symbol}) on a full chart with drawing tools and alerts. Index data, delayed up to 15 minutes. It is here to read: nothing here trades an index.`,
        `${name} (${symbol}) on a full chart. Index data, delayed up to 15 minutes. It is here to read: nothing here trades an index.`,
        `${symbol} on a full chart. Index data, delayed up to 15 minutes. It is here to read: nothing here trades an index.`,
      ],
      ASSET_DESCRIPTION_MAX,
    )
  } else if (pair.source === 'rhcoin') {
    // A pool-charted Robinhood Chain coin: titled as a price chart, and never
    // with "trade": Pantessa builds no trade for it, and the page says so.
    const lead = name !== symbol ? `${name} (${symbol})` : symbol
    title = firstThatFits([`${lead} price chart on Robinhood Chain | ${ASSET_TITLE_BRAND}`, `${lead} price chart on Robinhood Chain`, `${symbol} price chart | ${ASSET_TITLE_BRAND}`], ASSET_TITLE_MAX)
    description = firstThatFits(
      [
        `${lead}, a coin on Robinhood Chain: price chart from its own on-chain pool, drawing tools and free alerts. Here to read: Pantessa builds no trade for it.`,
        `${lead}, a coin on Robinhood Chain: price chart from its own pool and free alerts. Here to read: Pantessa builds no trade for it.`,
        `${symbol}, a coin on Robinhood Chain: price chart and free alerts. Here to read: Pantessa builds no trade for it.`,
      ],
      ASSET_DESCRIPTION_MAX,
    )
  } else if (pair.source === 'robinhood') {
    // A stock token: the name and the ticker lead, then what it is ("stock
    // token", never "stock" alone: the token is not the share), price, chart.
    // "24/7" is said of the TOKEN ("24/7 stock token", "trades 24/7"), never
    // of the chart: the chart's feed prints on weekdays only (review S1/M2).
    // The everyday name leads where the listed one hides it ("SpaceX (SPCX)").
    const lead = `${commonNameOf(symbol) ?? name} (${symbol})`
    title = firstThatFits(
      [
        `${lead} 24/7 stock token: price chart | ${ASSET_TITLE_BRAND}`,
        `${lead} 24/7 stock token: price chart`,
        `${lead} 24/7 stock token chart`,
        `${symbol} 24/7 stock token: price chart | ${ASSET_TITLE_BRAND}`,
      ],
      ASSET_TITLE_MAX,
    )
    description = firstThatFits(
      [
        `${lead} stock token on Robinhood Chain, which trades 24/7: price chart and free alerts. Buy or sell from the chart; your wallet signs. Access is regional.`,
        `${lead} stock token on Robinhood Chain, which trades 24/7: price chart. Buy or sell from the chart; your wallet signs. Access is regional.`,
        `${lead} stock token on Robinhood Chain: price chart and free alerts. Buy or sell from the chart; your wallet signs. Access is regional.`,
        `${symbol} stock token on Robinhood Chain: price chart and free alerts. Buy or sell from the chart; your wallet signs. Access is regional.`,
      ],
      ASSET_DESCRIPTION_MAX,
    )
  } else if (pair.source === 'hyperliquid') {
    // A perp leads with "<TICKER> perp", the words a perp is searched by. A
    // stock's perp twin (`ANTPERP`) is called by its share: "ANT perp".
    const tk = pairTicker(pair)
    const named = name !== tk && name !== symbol && name !== 'Hyperliquid'
    // The everyday name where the listed one hides it ("SPCX perp: SpaceX …").
    const said = commonNameOf(tk) ?? name
    title = firstThatFits(
      [
        ...(named ? [`${tk} perp: ${said} live price chart on Hyperliquid | ${ASSET_TITLE_BRAND}`, `${tk} perp: ${said} price chart on Hyperliquid`] : []),
        `${tk} perp: live price chart on Hyperliquid | ${ASSET_TITLE_BRAND}`,
      ],
      ASSET_TITLE_MAX,
    )
    const lead = named ? `${said} (${tk}) perp` : `${tk} perp`
    // A builder market the order layer does not build on is a chart to read (lib/charts isChartOnlyPair).
    const act = isChartOnlyPair(pair) ? 'The chart is live; Pantessa places no orders on this market yet.' : 'Go long or short from the chart; your wallet signs.'
    description = firstThatFits(
      [`Live ${lead} price chart from Hyperliquid, with free alerts and drawing tools. ${act}`, `Live ${lead} price chart from Hyperliquid. ${act}`, `Live ${tk} perp price chart from Hyperliquid. ${act}`],
      ASSET_DESCRIPTION_MAX,
    )
  } else {
    const lead = name !== symbol ? `${name} (${symbol})` : symbol
    title = firstThatFits([`${lead} price and live chart | ${ASSET_TITLE_BRAND}`, `${lead} price and live chart`, `${symbol} price and live chart | ${ASSET_TITLE_BRAND}`], ASSET_TITLE_MAX)
    description = firstThatFits(
      [
        `Live ${lead} price chart from Coinbase spot, with free alerts and drawing tools. Act from the chart: Pantessa builds the trade and your wallet signs.`,
        `Live ${lead} price chart from Coinbase spot, with free alerts. Act from the chart: Pantessa builds the trade and your wallet signs.`,
        `Live ${lead} price chart from Coinbase spot. Act from the chart: Pantessa builds the trade and your wallet signs.`,
        `Live ${symbol} price chart from Coinbase spot. Act from the chart: Pantessa builds the trade and your wallet signs.`,
      ],
      ASSET_DESCRIPTION_MAX,
    )
  }

  // The trail: Markets → (the family's hub, once it is live) → the symbol.
  const hub = assetHubFor(pair, opts.hubs ?? ASSET_HUBS_LIVE)
  const trail = [{ name: 'Markets', url: MARKETS_URL }, ...(hub ? [{ name: hub.name, url: hub.url }] : []), { name: symbol, url: canonical }]
  const crumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
  }
  // The frames the feed serves (lib/charts tfsForSource): a stock's tape starts at 15 minutes, a coin's and a perp's at the 10-second print frame.
  const frames = pair?.source === 'robinhood' ? '15-minute to daily' : pair?.source === 'rhcoin' ? '1-minute to daily' : '10-second to daily'
  const dataset = pair && pair.source !== 'index'
    ? {
        '@context': 'https://schema.org',
        '@type': 'Dataset',
        name: `${symbol} / USD candles`,
        description: `Live OHLCV candles for ${name} (${symbol}) from ${FEED_LINE[pair.source]}, ${frames}. ${TAPE_FOOTNOTE}.`,
        url: canonical,
        keywords: [symbol, name, 'live chart', ...(pair.source === 'robinhood' ? ['stock token', 'Robinhood Chain'] : pair.source === 'rhcoin' ? ['coin', 'Robinhood Chain'] : pair.source === 'hyperliquid' ? ['perpetual', 'Hyperliquid'] : ['spot']), 'Pantessa Markets'],
        variableMeasured: ['open', 'high', 'low', 'close', 'volume'],
        isAccessibleForFree: true,
        creator: { '@type': 'Organization', name: 'Pantessa', url: SITE_URL },
        provider: { '@type': 'Organization', name: 'Pantessa', url: SITE_URL },
        sourceOrganization: {
          '@type': 'Organization',
          name: pair.source === 'robinhood' ? 'Robinhood' : pair.source === 'coinbase' ? 'Coinbase' : pair.source === 'rhcoin' ? 'GeckoTerminal' : 'Hyperliquid',
        },
      }
    : null
  const ld: Record<string, unknown>[] = dataset ? [dataset, crumbs] : [crumbs]
  return {
    symbol,
    pair,
    name,
    title,
    description,
    canonical,
    ogAlt: pair ? (pair.source === 'index' || pair.source === 'rhcoin' ? `${symbol} chart — ${name} on Pantessa Markets` : `${symbol} live chart — ${name} on Pantessa Markets`) : `${symbol} on Pantessa Markets`,
    jsonLd: JSON.stringify(ld),
    ld,
    trail,
  }
}

// ── /lists/<slug> — the same pattern for public watchlists (WATCH owns the
//    page; import this so list cards read as the symbol cards' sibling) ────

export interface ListSeoInput {
  slug: string
  name: string
  symbols: string[]
  /** "@nate" or a short address — shown as the curator, never a raw wallet. */
  curatorLabel?: string | null
}

export interface ListSeo {
  title: string
  description: string
  canonical: string
  ogAlt: string
  jsonLd: string
  /** Symbols we can chart / not — the honest split the page + the card show. */
  chartable: string[]
  notYet: string[]
}

export function listPageSeo(input: ListSeoInput): ListSeo {
  const chartable: string[] = []
  const notYet: string[] = []
  for (const raw of input.symbols) {
    const p = chartPairFor(raw)
    ;(p ? chartable : notYet).push(p?.symbol ?? normalizeChartSymbol(raw))
  }
  const stocks = chartable.filter((s) => chartPairFor(s)?.source === 'robinhood').length
  const canonical = `${SITE_URL}/lists/${input.slug}`
  const by = input.curatorLabel ? ` by ${input.curatorLabel}` : ''
  const title = `${input.name} — a watchlist${by} | Pantessa Markets`
  const description = `${chartable.length} symbol${chartable.length === 1 ? '' : 's'}${stocks ? `, ${stocks} tradable 24/7 on Robinhood Chain` : ''} — every one chartable, every chart the order form. Fork it free; there is no limit on lists.`
  const jsonLd = JSON.stringify([
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: input.name,
      url: canonical,
      numberOfItems: chartable.length,
      itemListElement: chartable.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s, url: `${SITE_URL}/t/${s}` })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Markets', item: MARKETS_URL },
        { '@type': 'ListItem', position: 2, name: input.name, item: canonical },
      ],
    },
  ])
  return { title, description, canonical, ogAlt: `${input.name} — a Pantessa Markets watchlist`, jsonLd, chartable, notYet }
}

// ── OG card candles — a pure SVG string (satori draws it as an <img>) ─────

export interface CandleSvgOptions {
  width: number
  height: number
  up: string
  down: string
  grid: string
  /** How many of the trailing candles to draw. */
  count?: number
}

/** Candlesticks as one SVG string. No text — the card labels the axes in
 *  its own font. Returns an empty-state grid when the series is too short. */
export function candleSvg(candles: Candle[], o: CandleSvgOptions): string {
  const pad = { l: 8, r: 8, t: 10, b: 10 }
  const w = o.width
  const h = o.height
  const rows = candles.slice(-(o.count ?? 60))
  const gridLines = [0.25, 0.5, 0.75]
    .map((f) => `<line x1="0" x2="${w}" y1="${(h * f).toFixed(1)}" y2="${(h * f).toFixed(1)}" stroke="${o.grid}" stroke-width="1"/>`)
    .join('')
  if (rows.length < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${gridLines}</svg>`
  }
  let lo = Infinity
  let hi = -Infinity
  for (const c of rows) {
    if (c.l < lo) lo = c.l
    if (c.h > hi) hi = c.h
  }
  if (!(hi > lo)) hi = lo + 1
  const span = hi - lo
  const y = (p: number) => pad.t + ((hi - p) / span) * (h - pad.t - pad.b)
  const slot = (w - pad.l - pad.r) / rows.length
  const bodyW = Math.max(2, Math.min(14, slot * 0.62))
  const parts: string[] = []
  rows.forEach((c, i) => {
    const cx = pad.l + slot * i + slot / 2
    const col = c.c >= c.o ? o.up : o.down
    const top = y(Math.max(c.o, c.c))
    const bot = y(Math.min(c.o, c.c))
    const bh = Math.max(1.5, bot - top)
    parts.push(
      `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${y(c.h).toFixed(1)}" y2="${y(c.l).toFixed(1)}" stroke="${col}" stroke-width="1.5"/>`,
      `<rect x="${(cx - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}"/>`,
    )
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${gridLines}${parts.join('')}</svg>`
}

/** Price formatting for the OG card — mirrors CandleChart's fmtPrice scale. */
export function fmtOgPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (n >= 1) return n.toFixed(2)
  if (n >= 0.01) return n.toFixed(4)
  return n.toPrecision(3)
}

// ── The site card is THE BOARD (app/opengraph-image.tsx) ──────────────────
//    Drawn for /markets since 2026-09-17; re-homed to `/` with the page when
//    the front door flipped (squad front-door, 2026-10-06). The card shows the
//    board the page shows: every market family with its household names and
//    the family's honest size (how many symbols the resolver charts there).
//    Pure: the picture reads quotes at render time, the shape is decided here
//    so the harness can pin it against the index.

export interface MarketsOgGroup {
  id: MarketSectionId
  /** Board label, upper-cased by the card. */
  label: string
  /** Where the family trades — the venue word the section blurb uses. */
  venue: string
  /** How many symbols the index lists in this family (the section's rows). */
  total: number
  /** The rows the card draws: the section's featured names, in the index's
   *  own order, capped so three families fit one 630px card. */
  symbols: string[]
}

export const MARKETS_OG_ROWS: Readonly<Record<MarketSectionId, number>> = { equities: 4, crypto: 4, perps: 3 }

const MARKETS_OG_VENUE: Readonly<Record<MarketSectionId, string>> = {
  equities: 'Robinhood Chain · 24/7',
  crypto: 'Coinbase spot',
  perps: 'Hyperliquid perps',
}

const MARKETS_OG_LABEL: Readonly<Record<MarketSectionId, string>> = {
  equities: 'Digital equities',
  crypto: 'Crypto',
  perps: 'Perps',
}

export function marketsOgBoard(): MarketsOgGroup[] {
  return marketSections().map((section) => {
    const listed = new Set(section.rows.map((r) => r.symbol))
    // Featured names that the index actually lists (a featured name the
    // resolver dropped must not draw a dead row), in FEATURED's order.
    const symbols = FEATURED[section.id].filter((s) => listed.has(s)).slice(0, MARKETS_OG_ROWS[section.id])
    return { id: section.id, label: MARKETS_OG_LABEL[section.id], venue: MARKETS_OG_VENUE[section.id], total: section.rows.length, symbols }
  })
}

/** Every symbol the card draws, for one batched quotes read. */
export function marketsOgSymbols(): string[] {
  return marketsOgBoard().flatMap((g) => g.symbols)
}
