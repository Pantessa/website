// THE HUBS (squad seo, lane hubs, 2026-11-30): two public list pages, one per
// family a searcher asks for by name.
//   /stocks  every stock token Pantessa charts on Robinhood Chain
//   /perps   the Hyperliquid perp markets Pantessa names on its boards,
//            the stock perps (the perp twins) and the index, commodity and
//            currency perps included
// Pure: titles, descriptions, the row model and the JSON-LD. The page reads
// the rows after warming the venue's live perp table (the stock perps and the
// builder-dex markets only resolve through it); everything here is sync and
// answers from whatever the process holds, the static set when cold.
//
// Honesty fences (squad README; pinned in scripts/seo-hubs-pins.ts): the list
// is "the ones Pantessa charts", never "every token on the chain"; no figure
// on the page (no fast batched server read of prices exists); a token is
// never called a share; no availability claim for any country (the regional
// note is the site's existing REGIONAL_NOTE); no FinancialProduct / Offer
// JSON-LD; the ItemList holds exactly the visible rows.

import { chartPairFor, chartableSymbols, isChartOnlyPair, perpTwinOf, type ChartPair } from '@/lib/charts'
import { MARKETS_HREF, marketSections, symbolName, type MarketRow } from '@/lib/markets'
import { MACRO_ROWS } from '@/lib/macro'
import { ROBINHOOD_TICKER_NAMES } from '@/lib/robinhood-tickers'
import { SITE_URL } from '@/lib/site-url'

/** The two hub paths: the coordinator wires these into the sitemap and the
 *  `/t/<SYM>` breadcrumbs (lib/seo-urls, lib/markets-seo are other lanes'). */
export const STOCKS_HUB_PATH = '/stocks'
export const PERPS_HUB_PATH = '/perps'
export const HUB_PATHS: readonly string[] = [STOCKS_HUB_PATH, PERPS_HUB_PATH]

export const STOCKS_HUB_URL = `${SITE_URL}${STOCKS_HUB_PATH}`
export const PERPS_HUB_URL = `${SITE_URL}${PERPS_HUB_PATH}`

/** Robinhood's own page on what a stock token is and who may hold one. The
 *  site states no issuer or legal description of its own: it links here. */
export const ROBINHOOD_STOCK_TOKEN_DOCS = 'https://docs.robinhood.com/chain/stock-tokens'

/** Titles are the full <title> (the root layout sets no template): ≤ 60. */
export const STOCKS_HUB_TITLE = 'Stocks on Robinhood Chain: tokenized stock list | Pantessa'
export const PERPS_HUB_TITLE = 'Hyperliquid perps: crypto and stock perp charts | Pantessa'

export const STOCKS_HUB_H1 = 'Tokenized stocks on Robinhood Chain'
export const PERPS_HUB_H1 = 'Perps on Hyperliquid'

/** Descriptions name the count read from the rows (≤ 155, pinned). */
export function stocksHubDescription(count: number): string {
  return `The ${count} stock tokens Pantessa charts on Robinhood Chain, each with a live chart that runs 24/7. Look for free; act from the chart with your own wallet.`
}
export function perpsHubDescription(count: number): string {
  return `The ${count} Hyperliquid perps Pantessa charts: crypto, stock, index and commodity markets, each with a live chart. Go long or short; your wallet signs.`
}

/** The page's Metadata: self canonical, og:url, and the site card named
 *  explicitly. A page that sets its own `openGraph` loses the root's
 *  file-based card (app/opengraph-image.tsx; /leaderboard ships with none
 *  for exactly this reason), so the hub points at it by URL. */
export function hubMetadata(input: { path: string; title: string; description: string }) {
  const url = `${SITE_URL}${input.path}`
  const card = { url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: input.title }
  return {
    title: input.title,
    description: input.description,
    alternates: { canonical: url },
    openGraph: { title: input.title, description: input.description, url, type: 'website' as const, siteName: 'Pantessa', images: [card] },
    twitter: { card: 'summary_large_image' as const, title: input.title, description: input.description, images: [`${SITE_URL}/twitter-image`] },
  }
}

// ── Rows ─────────────────────────────────────────────────────────────────

export interface HubRow {
  /** The page symbol (`/t/<symbol>`). */
  symbol: string
  /** The ticker a person reads (a stock perp is called by its share). */
  ticker: string
  /** Company, coin or market name. Never empty. */
  name: string
  href: string
  /** Stocks: the perp twin's page, when the venue lists one. Perps: the stock's page. */
  twin: { symbol: string; href: string } | null
  /** A builder-dex market the order layer does not build on: chart only. */
  chartOnly: boolean
  /** The ItemList entry's name: "Apple (AAPL)", "Apple perp (AAPL)". */
  listName: string
}

export interface HubGroup {
  id: 'stocks' | 'crypto-perps' | 'stock-perps' | 'macro-perps'
  title: string
  blurb: string
  rows: HubRow[]
}

const href = (symbol: string) => `/t/${symbol}`

/** Static perps the resolver charts whose names COIN_NAMES does not carry. */
const EXTRA_PERP_NAMES: Readonly<Record<string, string>> = { BRETT: 'Brett', AIXBT: 'aixbt' }

function rowOf(m: MarketRow, pair: ChartPair | null, perp = false): HubRow {
  return { symbol: m.symbol, ticker: m.symbol, name: m.name, href: href(m.symbol), twin: null, chartOnly: isChartOnlyPair(pair), listName: listNameOf(m.name, m.symbol, perp) }
}

function listNameOf(name: string, ticker: string, perp: boolean): string {
  return `${name}${perp ? ' perp' : ''} (${ticker})`
}

/** /stocks: the board's equities section, in the board's order (household
 *  names first, then A→Z), each with its perp twin when the venue lists one. */
export function stockHubRows(): HubRow[] {
  const equities = marketSections().find((s) => s.id === 'equities')?.rows ?? []
  return equities.map((m) => {
    const twin = perpTwinOf(m.symbol)
    return { ...rowOf(m, chartPairFor(m.symbol)), twin: twin ? { symbol: twin, href: href(twin) } : null }
  })
}

/** /perps, three groups in reading order. Every row clears chartPairFor as a
 *  Hyperliquid pair at the moment it is drawn; a group with no rows is
 *  dropped (a cold table draws the crypto group alone). */
export function perpHubGroups(): HubGroup[] {
  const sections = marketSections()
  const seen = new Set<string>()
  const take = (rows: HubRow[]) => rows.filter((r) => (seen.has(r.symbol) ? false : (seen.add(r.symbol), true)))

  // Crypto: the board's Perps section, then the static perps the sitemap
  // indexes that the board leaves out (still charted, still /t pages).
  const boardPerps = sections.find((s) => s.id === 'perps')?.rows ?? []
  const staticPerps = chartableSymbols()
    .map((s) => chartPairFor(s))
    .filter((p): p is ChartPair => !!p && p.source === 'hyperliquid')
    .map((p) => ({ symbol: p.symbol, name: EXTRA_PERP_NAMES[p.symbol] ?? symbolName(p.symbol), source: p.source }) satisfies MarketRow)
  const crypto = take([...boardPerps, ...staticPerps].map((m) => rowOf(m, chartPairFor(m.symbol), true)))

  // Stock perps: the twin of every charted stock, in the stocks board's order.
  const stocks = take(
    stockHubRows()
      .filter((r) => r.twin)
      .map((r) => {
        const sym = r.twin!.symbol
        const name = ROBINHOOD_TICKER_NAMES[r.symbol] ?? r.name
        return { symbol: sym, ticker: r.symbol, name, href: href(sym), twin: { symbol: r.symbol, href: r.href }, chartOnly: isChartOnlyPair(chartPairFor(sym)), listName: listNameOf(name, r.symbol, true) }
      }),
  )

  // Index, commodity and currency perps: the Macro board's venue rows.
  const macro = take(
    MACRO_ROWS.filter((r) => r.source === 'hyperliquid')
      .map((r) => ({ r, pair: chartPairFor(r.symbol) }))
      .filter(({ r, pair }) => pair?.source === 'hyperliquid' && pair.symbol === r.symbol)
      .map(({ r, pair }) => ({ symbol: r.symbol, ticker: r.symbol, name: r.name, href: href(r.symbol), twin: null, chartOnly: isChartOnlyPair(pair), listName: listNameOf(r.name, r.symbol, true) })),
  )

  const groups: HubGroup[] = [
    { id: 'crypto-perps', title: 'Crypto perps', blurb: 'Coins with no spot book here. The chart is the venue’s own perp tape.', rows: crypto },
    { id: 'stock-perps', title: 'Stock perps', blurb: 'Perps on Hyperliquid that follow a share price. Each sits beside the stock token of the same company.', rows: stocks },
    { id: 'macro-perps', title: 'Index, commodity and currency perps', blurb: 'The S&P 500, gold, oil, the euro and others, as perps that never close.', rows: macro },
  ]
  return groups.filter((g) => g.rows.length > 0)
}

export function perpHubRows(groups: readonly HubGroup[] = perpHubGroups()): HubRow[] {
  return groups.flatMap((g) => g.rows)
}

// ── JSON-LD ──────────────────────────────────────────────────────────────

/** ItemList of exactly the visible rows (name + url) and the BreadcrumbList
 *  the page draws (Markets › Stocks). No FinancialProduct, no Offer: we do
 *  not issue these assets. */
export function hubJsonLd(input: { path: string; crumb: string; h1: string; description: string; rows: readonly HubRow[] }): string {
  const url = `${SITE_URL}${input.path}`
  const marketsUrl = new URL(MARKETS_HREF, SITE_URL).href.replace(/\/$/, '')
  return JSON.stringify([
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: input.h1,
      description: input.description,
      url,
      numberOfItems: input.rows.length,
      itemListOrder: 'https://schema.org/ItemListUnordered',
      itemListElement: input.rows.map((r, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: r.listName,
        url: `${SITE_URL}${r.href}`,
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Markets', item: marketsUrl },
        { '@type': 'ListItem', position: 2, name: input.crumb, item: url },
      ],
    },
  ]).replace(/</g, '\\u003c')
}
