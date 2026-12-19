// ─────────────────────────────────────────────────────────────────────────
//  ASSET SEO — what a /t/<symbol> page says about its market in plain text
//  (squad seo, 2026-11-30): the facts under the cockpit, the short Q&A, the
//  related markets and the page's JSON-LD.
//
//  Pure and client-safe: no fetch, no clock of its own (the caller passes
//  `now`). The live numbers (last price, funding) are lib/asset-seo-live's.
//
//  Honesty rules, the same ones lib/markets-seo keeps:
//    · every sentence is built from data this repo already holds — the chart
//      resolver (lib/charts), the venue map (lib/symbol-venues), the fee
//      constants (lib/fees), the listing snapshot (lib/robinhood-tickers) and
//      copy other pages already print (lib/markets-copy, lib/macro). Nothing
//      here says what a company does or what a coin is for: we do not hold
//      that, so we do not write it;
//    · a stock token is never called a share, and nothing says who may buy
//      it beyond the regional note the product already carries;
//    · a price printed while the stock market is shut is the extended-hours
//      tape's, never "the stock's price"; "24/7" is said of the token's
//      trading, never of the chart or its feed (that feed prints on weekdays);
//    · funding is a payment between traders, never a yield; a venue's
//      maximum leverage is the venue's limit, never a suggestion;
//    · the FAQPage JSON-LD is the visible Q&A and nothing else.
// ─────────────────────────────────────────────────────────────────────────

import {
  CHART_FEED_LABELS,
  CHART_INDEXES,
  builderDexOfPair,
  chartPairFor,
  chartableSymbols,
  isChartOnlyPair,
  pairTicker,
  stockTwinOf,
  tfsForSource,
  type ChartFeed,
  type ChartPair,
  type ChartUnit,
} from '@/lib/charts'
import { fmtUsdShort } from '@/lib/derivs'
import { HL_BUILDER_FEE_TENTH_BPS, SWAP_FEE_PCT, feePctLabel } from '@/lib/fees'
import { HL_BUILDER_DEXES } from '@/lib/hl-dex'
import { coinLookRefusal, coinNoActLine, coinSourceLine, robinhoodCoinFor } from '@/lib/robinhood-coins'
import { LOOK_ONLY_SOURCE_LINE, fmtIndexValue, lookOnlyBasis, lookOnlyNear, lookOnlyNoActLine, lookOnlySpoken, macroChangeOf } from '@/lib/macro'
import { fmtReadChange } from '@/lib/read'
import { FEATURED, marketSections } from '@/lib/markets'
import { HONEST_RISKS, REGIONAL_NOTE } from '@/lib/markets-copy'
import { commonNameOf, symbolName, type SymbolSeo } from '@/lib/markets-seo'
import { SITE_URL } from '@/lib/site-url'
import { VENUE_NAME, venueChainLabel, venuesFor } from '@/lib/symbol-venues'
import { tokenHome } from '@/lib/token-home'

export type AssetFamily = 'spot' | 'stock' | 'perp' | 'index'

export function assetFamilyOf(pair: ChartPair): AssetFamily {
  return pair.source === 'robinhood' ? 'stock' : pair.source === 'hyperliquid' ? 'perp' : pair.source === 'index' ? 'index' : 'spot'
}

/** Hyperliquid's builder fee as user copy ("0.10%"), or null when it is switched off. */
export const PERP_FEE_PCT: string | null = HL_BUILDER_FEE_TENTH_BPS > 0 ? feePctLabel(HL_BUILDER_FEE_TENTH_BPS / 10) : null

// ── Numbers as text ─────────────────────────────────────────────────────────

/** A live price's digits — lib/markets-quotes fmtLivePrice's ladder, restated
 *  because that module is a client module and this text is drawn on the
 *  server (pinned equal). */
export function fmtAssetPrice(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 10_000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (n >= 1) return n.toFixed(4)
  if (n >= 0.01) return n.toFixed(5)
  return n.toPrecision(3)
}

/** "14:05 UTC, 30 Nov 2026" — the stamp every live number on the page wears. */
export function fmtAssetStamp(ms: number): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return `${time} UTC, ${day}`
}

const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

// ── The facts ───────────────────────────────────────────────────────────────

export type AssetFactId = 'market' | 'hours' | 'where' | 'funding' | 'feed' | 'act' | 'fee' | 'note'

export interface AssetFactRow {
  id: AssetFactId
  label: string
  text: string
}

export interface AssetFacts {
  family: AssetFamily
  symbol: string
  /** The ticker a reader sees (a perp twin is called by its share). */
  ticker: string
  name: string
  /** What the block calls the market: "NVIDIA (NVDA)", "NVDA perp", "VIRTUAL". */
  subject: string
  /** Can an order be built on this market here? (False for an index and a chart-only builder market.) */
  canOrder: boolean
  rows: AssetFactRow[]
  faq: { q: string; a: string }[]
  /** The other instrument on the same share, when there is one. */
  twin: { kind: 'perp' | 'stock'; symbol: string; label: string; note: string } | null
  /** An index's nearest listed things (lib/macro lookOnlyNear). */
  near: { symbol: string; as: string }[]
}

const ACT_OPEN = 'Looking is free and needs no account.'
/** What the product already says about a thin pool (lib/markets-copy HONEST_RISKS), found by its title so a reordered list cannot swap the sentence. */
const THIN_LIQUIDITY = HONEST_RISKS.find((r) => /liquidity is thin/i.test(r.title))?.body ?? ''
const ACT_CLOSE = 'Pantessa never holds your money.'

/** The tape a stock page's chart and price line read, as the page names it.
 *  Robinhood's tape prints on weekdays only, roughly 08:00 to 24:00 UTC
 *  (lib/quotes RH_WIDE_WINDOW, measured): it is NOT a 24/7 feed. The TOKEN
 *  trades around the clock; the feed does not, and the page says both. */
export const STOCK_TAPE = 'Robinhood’s extended-hours tape'

/** The stock market's regular hours, fixed words. No open/closed verdict:
 *  holidays and early closes are not modelled, and a verdict printed in server
 *  HTML can be shown by a search snippet days later (review S2). */
export function stockHoursLine(): string {
  return `Regular US stock market hours are 9:30 to 16:00 ET on weekdays, except market holidays. The chart’s feed, ${STOCK_TAPE}, prints on weekdays only, before and after those hours too. When it is quiet (overnight, on weekends) the price on this page is its last print: it can differ from the last exchange close and it does not predict the next open.`
}

export function assetFacts(pair: ChartPair, opts: { perpTwin?: string | null; now?: Date } = {}): AssetFacts {
  const family = assetFamilyOf(pair)
  const symbol = pair.symbol
  const ticker = pairTicker(pair)
  const name = symbolName(symbol)
  const named = name !== symbol && name !== ticker
  // The name people say, where the listed one hides it (SPCX: "SpaceX").
  const common = commonNameOf(ticker)
  const known = common ? `, known as ${common}` : ''
  const frames = `Frames: ${tfsForSource(pair.source).map((t) => t.label).join(', ')}.`
  const rows: AssetFactRow[] = []
  const faq: { q: string; a: string }[] = []
  let twin: AssetFacts['twin'] = null
  let near: AssetFacts['near'] = []
  let canOrder = true
  let subject: string

  if (family === 'stock') {
    subject = `${name} (${symbol})`
    rows.push({ id: 'market', label: 'Market', text: `${symbol} (${name}${known}) is listed on Robinhood Chain as a stock token. The token trades around the clock. It is a token, not a share.` })
    rows.push({ id: 'hours', label: 'Hours', text: stockHoursLine() })
    rows.push({ id: 'where', label: 'Trades on', text: 'Robinhood Chain. Buys and sells fill at market against an on-chain pool and settle in USDG; there is no resting order book.' })
    rows.push({ id: 'feed', label: 'Chart feed', text: `${STOCK_TAPE} (market data, weekdays only), the print the on-chain token tracks. If that feed is down the chart reads Yahoo Finance and says so. ${frames}` })
    rows.push({ id: 'act', label: 'To act', text: `${ACT_OPEN} To buy or sell, connect a wallet. Pantessa builds the swap and checks it, and your wallet signs. ${ACT_CLOSE}` })
    rows.push({ id: 'fee', label: 'Fee', text: `Pantessa’s fee on a swap is ${SWAP_FEE_PCT}, shown before you sign.` })
    rows.push({ id: 'note', label: 'Know this', text: `${REGIONAL_NOTE} On-chain stock liquidity is thin. ${THIN_LIQUIDITY}`.trim() })
    if (opts.perpTwin) twin = { kind: 'perp', symbol: opts.perpTwin, label: `${symbol} perp`, note: 'A separate market on Hyperliquid: a contract with margin in USDC, long or short. It is not this token.' }
    faq.push({
      q: `How do I buy ${common ?? name} (${symbol}) stock tokens on Pantessa?`,
      a: `Open this page, connect a wallet and press Buy. Pantessa builds the swap on Robinhood Chain and checks it, and your wallet signs. The swap settles in USDG, and the fee is shown before you sign. ${REGIONAL_NOTE}`,
    })
    faq.push({ q: `Is the ${symbol} token the same as a share of ${name}?`, a: `No. ${symbol} here is a token on Robinhood Chain. It is not the share, and outside regular market hours its price can differ from the last exchange close.` })
    faq.push({ q: `Who can buy ${symbol} stock tokens?`, a: REGIONAL_NOTE })
    faq.push({ q: `Does the ${symbol} chart move on weekends?`, a: `No. The feed this chart reads, ${STOCK_TAPE}, prints on weekdays only. The token can trade on-chain at any hour; on a weekend the price here is the last weekday print. It is not an exchange close and it does not predict the next open.` })
  } else if (family === 'perp') {
    const dex = builderDexOfPair(pair)
    const dexLabel = dex ? (HL_BUILDER_DEXES[dex]?.label ?? dex) : null
    const stock = stockTwinOf(pair)
    canOrder = !isChartOnlyPair(pair)
    subject = `${ticker} perp`
    rows.push({
      id: 'market',
      label: 'Market',
      text: `${ticker} perp is a perpetual contract on Hyperliquid${dexLabel ? `’s ${dexLabel} builder dex` : ''} that follows the price of ${named ? `${name} (${ticker})${known}` : ticker}. It has no expiry, and margin is in USDC.${stock ? ` It is a contract, not a share and not the ${stock} stock token.` : ''}`,
    })
    rows.push({ id: 'where', label: 'Trades on', text: canOrder ? 'Hyperliquid, around the clock. Long and short build from the chart or the order ticket.' : 'Hyperliquid, around the clock. The chart is live; Pantessa places no orders on this market yet.' })
    rows.push({ id: 'funding', label: 'Funding', text: 'A payment between longs and shorts, settled every hour on Hyperliquid. When it is positive, longs pay shorts; when it is negative, shorts pay longs. It changes, and it is not a yield.' })
    rows.push({ id: 'feed', label: 'Chart feed', text: `Hyperliquid’s own perp candles. ${frames}` })
    rows.push({ id: 'act', label: 'To act', text: canOrder ? `${ACT_OPEN} To open a position, connect a wallet. Pantessa builds the order and checks it, and your wallet signs. ${ACT_CLOSE}` : `${ACT_OPEN} The chart, the drawing tools and the alerts work here.` })
    if (canOrder && PERP_FEE_PCT) rows.push({ id: 'fee', label: 'Fee', text: `A perp order pays a Hyperliquid builder fee of up to ${PERP_FEE_PCT} of the fill, a rate you approve once.` })
    if (stock) twin = { kind: 'stock', symbol: stock, label: `${stock} stock token`, note: 'A separate market on Robinhood Chain: a token you hold, with no leverage. It is not this contract.' }
    if (canOrder) {
      faq.push({
        q: `How do I go long or short ${named ? `${common ?? name} (${ticker})` : ticker} on Pantessa?`,
        a: `Open this page, connect a wallet and press Long or Short. Pantessa builds the ${ticker} perp order on Hyperliquid and checks it, and your wallet signs. Margin is in USDC. The position is a contract that follows the price, not ${stock ? 'a share' : 'the asset'}, and it can be liquidated.`,
      })
    }
    faq.push({ q: `Is the ${ticker} perp the same as owning ${stock ? `${name} stock` : ticker}?`, a: `No. A perp is a contract on Hyperliquid that follows a price. You hold a position backed by margin, not the asset, and a position can be liquidated.` })
    faq.push({ q: `What is funding on the ${ticker} perp?`, a: 'A payment between longs and shorts, settled every hour. Positive funding means longs pay shorts; negative means shorts pay longs. It is a cost or a receipt that changes hour to hour, not a yield.' })
    if (canOrder && PERP_FEE_PCT) faq.push({ q: `What does a perp order on ${ticker} cost on Pantessa?`, a: `A Hyperliquid builder fee of up to ${PERP_FEE_PCT} of the fill, a rate you approve once. Hyperliquid’s own fees and funding are the venue’s.` })
  } else if (family === 'index') {
    canOrder = false
    subject = `${name} (${symbol})`
    near = lookOnlyNear(symbol).map((n) => ({ symbol: n.symbol, as: n.as }))
    rows.push({ id: 'market', label: 'Market', text: `${name} (${symbol}) is an index. It is here to read: nothing on Pantessa trades an index.` })
    rows.push({ id: 'feed', label: 'Chart feed', text: `${LOOK_ONLY_SOURCE_LINE} ${frames}` })
    rows.push({ id: 'act', label: 'To use', text: `${ACT_OPEN} The chart, the drawing tools and the alerts work on an index like on any other page. There is no order ticket.` })
    faq.push({ q: `Can I trade ${lookOnlySpoken(symbol)} on Pantessa?`, a: `No. ${lookOnlyNoActLine(symbol)}` })
    faq.push({ q: `Is the ${symbol} chart live?`, a: 'No. It is index data, delayed up to 15 minutes, and it closes when its exchange does.' })
  } else if (pair.source === 'rhcoin') {
    // A pool-charted Robinhood Chain coin (lib/robinhood-coins): a coin's page
    // in every number, and no order anywhere. The words say whose price it is
    // and that Pantessa builds no trade for it.
    const coin = robinhoodCoinFor(symbol)
    canOrder = false
    subject = named ? `${name} (${symbol})` : symbol
    rows.push({ id: 'market', label: 'Market', text: `${named ? `${name} (${symbol})` : symbol} is a coin on Robinhood Chain. It trades around the clock in its own on-chain pool. It is not a stock token.` })
    rows.push({ id: 'where', label: 'Trades on', text: `Robinhood Chain, in an on-chain pool. ${coinNoActLine(symbol)}` })
    rows.push({ id: 'feed', label: 'Chart feed', text: `${coin ? coinSourceLine(coin) : `${symbol}’s own pool on Robinhood Chain.`} The chart is polled, not streamed. ${frames}` })
    rows.push({ id: 'act', label: 'To use', text: `${ACT_OPEN} The chart, the drawing tools, the alerts and the watchlist work here. There is no order ticket.` })
    rows.push({ id: 'note', label: 'Know this', text: `Other tokens on Robinhood Chain wear the same ticker. This page reads one pool, pinned by its contract address${coin ? ` (token ${coin.token})` : ''}. The pool is small, so one trade can move the price a long way.` })
    faq.push({ q: `Can I buy ${symbol} on Pantessa?`, a: `No. ${coinLookRefusal(symbol)}` })
    faq.push({ q: `Where does the ${symbol} price on this page come from?`, a: `${coin ? coinSourceLine(coin) : `From ${symbol}’s own pool on Robinhood Chain.`} The chart and the header read the same pool.` })
    faq.push({ q: `Is ${symbol} a stock token?`, a: `No. ${symbol} is a coin on Robinhood Chain, not a tokenized share, and it has no market hours.` })
  } else {
    subject = named ? `${name} (${symbol})` : symbol
    // The venue map without a wallet or a price: `last: 1` only switches the limit and stake rows on; the asks are not read.
    const routes = venuesFor(symbol, pair, { last: 1 })
    const chainsOf = (kind: string) => [...new Set(routes.filter((r) => r.kind === kind).map((r) => venueChainLabel(r.chainId)))]
    const spot = chainsOf('spot')
    const limit = chainsOf('limit')
    const perp = routes.some((r) => r.kind === 'perp')
    const lend = routes.some((r) => r.kind === 'lend')
    const stake = routes.some((r) => r.kind === 'stake')
    const home = tokenHome(symbol)
    canOrder = routes.length > 0
    const where: string[] = []
    if (spot.length) where.push(`Swaps build on ${VENUE_NAME.uniswap} on ${listWords(spot)}.`)
    if (limit.length) where.push(`Limit orders rest on ${VENUE_NAME.cow} on ${listWords(limit)}.`)
    if (!spot.length && home) where.push(`${symbol} lives on ${home}, so Pantessa builds no spot swap for it.`)
    if (perp) where.push(`Long and short build on ${VENUE_NAME.hyperliquid} perps.`)
    if (lend) where.push(`Supply and borrow build on ${VENUE_NAME.aave}.`)
    if (stake) where.push(`Staking builds on ${VENUE_NAME.lido}.`)
    if (!canOrder) where.push(`Pantessa builds no order on ${symbol} yet. The chart, the drawing tools and the alerts work.`)
    rows.push({ id: 'market', label: 'Market', text: `This page charts ${named ? `${name} (${symbol})` : symbol} against the US dollar, around the clock.` })
    rows.push({ id: 'where', label: 'Trades on', text: where.join(' ') })
    rows.push({ id: 'feed', label: 'Chart feed', text: `Coinbase spot, the ${pair.pair} market. ${frames}` })
    rows.push({ id: 'act', label: 'To act', text: canOrder ? `${ACT_OPEN} To act, connect a wallet. Pantessa builds the trade and checks it, and your wallet signs. ${ACT_CLOSE}` : ACT_OPEN })
    const fees: string[] = []
    if (spot.length || limit.length) fees.push(`Pantessa’s fee on a swap is ${SWAP_FEE_PCT}, shown before you sign.`)
    if (perp && PERP_FEE_PCT) fees.push(`A perp order pays a Hyperliquid builder fee of up to ${PERP_FEE_PCT} of the fill, a rate you approve once.`)
    if (fees.length) rows.push({ id: 'fee', label: 'Fee', text: fees.join(' ') })
    faq.push({ q: `Where does the ${symbol} price on this page come from?`, a: `From Coinbase’s ${pair.pair} spot market. The chart and the header read the same feed.` })
    faq.push({ q: `Do I need an account to see the ${symbol} chart?`, a: 'No. Looking is free and needs no account. A wallet is needed only to act, and it signs every transaction itself.' })
    if (fees.length) faq.push({ q: `What does it cost to trade ${symbol} on Pantessa?`, a: fees.join(' ') })
  }
  return { family, symbol, ticker, name, subject, canOrder, rows, faq, twin, near }
}

// ── The live line ───────────────────────────────────────────────────────────

/** What a change is measured from: a coin's and a perp's last 24 hours, a
 *  stock's previous close, an index's last close (or its last session, once
 *  it has shut). */
export type ChangeBasis = '24h' | 'prev-close' | 'index-open' | 'index-closed'

/** The page's live numbers (lib/asset-seo-live reads them; this module only words them). */
export interface AssetLive {
  /** Unix ms the numbers were read (a quote's own stamp when it has one). */
  at: number
  /** Unix ms the server asked the feed. Reads are held for minutes (lib/asset-seo-live SEO_LIVE_TTL_MS), so this can be well before the render: anything that shows the number without a time judges its freshness by this. */
  readAt: number
  last: number
  unit: ChartUnit
  /** The change in percent. Null when the feed states none. */
  chgPct: number | null
  /** The absolute change in the pair's own unit (a yield: percentage points). */
  chg: number | null
  basis: ChangeBasis
  /** Which upstream answered: 'coinbase', 'robinhood', 'yahoo', 'hyperliquid', 'index'. */
  feed: string
  /** Perps only. */
  perp: { fundingHr: number | null; oiUsd: number | null; maxLeverage: number | null } | null
}

export interface AssetLiveText {
  /** "BTC price", "NVDA last on the extended-hours tape", "HYPE perp mark price". */
  lead: string
  /** "$97,123" · "4.837%" · "27,495.25". */
  value: string
  /** "up 1.24% in the last 24 hours" · "−1.8 bp since the last close" · '' when the feed states no change. */
  change: string
  /** Whose number it is: "Coinbase", "Robinhood", "index data (delayed up to 15 minutes)". */
  source: string
  /** A perp's funding, open interest and the venue's leverage limit as sentences; null for anything else, or when none was read. */
  perp: string | null
  at: number
  /** "14:05 UTC, 30 Nov 2026". */
  stamp: string
}

const BASIS_WORDS: Readonly<Record<'24h' | 'prev-close', string>> = { '24h': 'in the last 24 hours', 'prev-close': 'from the previous close' }

/** The live numbers as the words the page prints. Pure: the same input always reads the same. */
export function assetLiveText(pair: ChartPair, live: AssetLive): AssetLiveText {
  const family = assetFamilyOf(pair)
  const ticker = pairTicker(pair)
  const index = family === 'index'
  const value = index ? fmtIndexValue(pair, live.last) : `${live.unit === 'usd' ? '$' : ''}${fmtAssetPrice(live.last)}`
  let change = ''
  if (index) {
    const moved = live.chg !== null && live.chgPct !== null ? macroChangeOf({ unit: live.unit }, { chg: live.chg, chgPct: live.chgPct }) : null
    if (moved !== null) change = `${fmtReadChange({ unit: live.unit }, moved)} ${lookOnlyBasis(live.basis === 'index-closed' ? 'closed' : 'open')}`
  } else if (live.chgPct !== null && (live.basis === '24h' || live.basis === 'prev-close')) {
    const a = Math.abs(live.chgPct).toFixed(2)
    change = `${a === '0.00' ? 'unchanged' : `${live.chgPct > 0 ? 'up' : 'down'} ${a}%`} ${BASIS_WORDS[live.basis]}`
  }
  // A stock whose extended-hours tape did not answer is quoted from the fallback feed, and that number is a regular-session price.
  const standIn = family === 'stock' && live.feed !== 'robinhood'
  const lead = index ? `${pair.symbol} last value` : family === 'perp' ? `${ticker} perp mark price` : family === 'stock' ? (standIn ? `${pair.symbol} last regular-session price` : `${pair.symbol} last on the extended-hours tape`) : `${pair.symbol} price`
  const source = index ? 'index data (delayed up to 15 minutes)' : (CHART_FEED_LABELS[live.feed as ChartFeed] ?? live.feed)
  const perp: string[] = []
  if (live.perp) {
    if (live.perp.fundingHr !== null) {
      // The venue states and settles funding by the hour (metaAndAssetCtxs `funding`), so the page prints the hourly rate as read. Not × 8: lib/derivs fundingLine words an 8-hour rate, which this line beside "settled every hour" would contradict.
      const f = live.perp.fundingHr
      const who = f > 0 ? ', longs pay shorts' : f < 0 ? ', shorts pay longs' : ''
      perp.push(`Funding: ${f >= 0 ? '+' : '−'}${Math.abs(f * 100).toFixed(4)}% per hour${who}.`)
    }
    if (live.perp.oiUsd !== null && live.perp.oiUsd > 0) perp.push(`Open interest: ${fmtUsdShort(live.perp.oiUsd)}.`)
    if (live.perp.maxLeverage !== null) perp.push(`The venue’s maximum leverage on this market is ${live.perp.maxLeverage}x. That is the venue’s limit, not a suggestion.`)
  }
  return { lead, value, change, source, perp: perp.length ? perp.join(' ') : null, at: live.at, stamp: fmtAssetStamp(live.at) }
}

// ── Related markets ─────────────────────────────────────────────────────────
// Every asset page links to 8–12 others with a plain <a href>, so the pages
// link to each other and a crawler that lands on one can walk the family.
// Two kinds of link, on purpose:
//   · the household names of the family (lib/markets FEATURED) — what a
//     reader is most likely to want next;
//   · the next few symbols AFTER this one in the family's own list, as a
//     ring — so every page in a family, however obscure, is linked from the
//     five before it. Without the ring the featured names would collect
//     every link and a ticker like AAOI none.

export interface RelatedLink {
  symbol: string
  href: string
  name: string
  /** The ticker as a reader sees it, with "perp" where the link is a share's perp twin. */
  ticker: string
}

export interface RelatedGroup {
  id: 'twin' | 'family' | 'near' | 'other'
  label: string
  links: RelatedLink[]
}

const FAMILY_LABEL: Readonly<Record<AssetFamily, string>> = {
  stock: 'Stock tokens on Robinhood Chain',
  spot: 'Crypto',
  perp: 'Perps on Hyperliquid',
  index: 'Indexes',
}

export const RELATED_MIN = 8
export const RELATED_MAX = 12
const RING = 5
const LEAD = 3

let familyMemo: Record<AssetFamily, string[]> | null = null
/** Each family's symbols in the order its board lists them, then anything else the resolver charts cold. Static: the live perp table is not read. */
export function assetFamilies(): Record<AssetFamily, string[]> {
  if (familyMemo) return familyMemo
  const [equities, crypto, perps] = marketSections()
  const out: Record<AssetFamily, string[]> = {
    stock: equities.rows.map((r) => r.symbol),
    spot: crypto.rows.map((r) => r.symbol),
    perp: perps.rows.map((r) => r.symbol),
    index: CHART_INDEXES.map((ix) => ix.symbol),
  }
  const seen = new Set(Object.values(out).flat())
  for (const s of chartableSymbols()) {
    if (seen.has(s)) continue
    const pair = chartPairFor(s)
    if (!pair) continue
    out[assetFamilyOf(pair)].push(s)
    seen.add(s)
  }
  familyMemo = out
  return out
}

function linkTo(symbol: string): RelatedLink | null {
  const pair = chartPairFor(symbol)
  if (!pair) return null
  const twin = stockTwinOf(pair)
  return { symbol: pair.symbol, href: `/t/${pair.symbol}`, name: symbolName(pair.symbol), ticker: twin ? `${twin} perp` : pair.symbol }
}

/** The `n` symbols after `symbol` in `list`, wrapping; the first `n` when the symbol is not in the list. */
function ringAfter(list: readonly string[], symbol: string, n: number): string[] {
  const i = list.indexOf(symbol)
  const out: string[] = []
  for (let k = 1; k <= list.length && out.length < n; k++) {
    const s = list[(i + k + list.length) % list.length]
    if (s !== symbol) out.push(s)
  }
  return out
}

export function relatedMarkets(pair: ChartPair, opts: { perpTwin?: string | null } = {}): RelatedGroup[] {
  const family = assetFamilyOf(pair)
  const families = assetFamilies()
  const taken = new Set<string>([pair.symbol])
  const take = (symbols: readonly string[], max: number): RelatedLink[] => {
    const out: RelatedLink[] = []
    for (const s of symbols) {
      if (out.length >= max) break
      const link = linkTo(s)
      if (!link || taken.has(link.symbol)) continue
      taken.add(link.symbol)
      out.push(link)
    }
    return out
  }
  const groups: RelatedGroup[] = []

  // The same share, the other way: a stock's perp, a perp's stock.
  const twinSymbol = family === 'stock' ? (opts.perpTwin ?? null) : stockTwinOf(pair)
  if (twinSymbol) {
    const twin = take([twinSymbol], 1)
    if (twin.length) groups.push({ id: 'twin', label: family === 'stock' ? 'The same share as a perp' : 'The same share as a stock token', links: twin })
  }
  // An index's nearest listed things (lib/macro).
  if (family === 'index') {
    const near = take(lookOnlyNear(pair.symbol).map((n) => n.symbol), 2)
    if (near.length) groups.push({ id: 'near', label: 'Closest things listed here', links: near })
  }

  const lead: Readonly<Record<AssetFamily, readonly string[]>> = { stock: FEATURED.equities, spot: FEATURED.crypto, perp: FEATURED.perps, index: [] }
  const own = [...take(lead[family], LEAD), ...take(ringAfter(families[family], pair.symbol, RING + LEAD + 1), RING)]
  if (own.length) groups.push({ id: 'family', label: FAMILY_LABEL[family], links: own })

  // A few doors into the other families.
  const others: Readonly<Record<AssetFamily, readonly string[]>> = {
    stock: ['NDX', 'VIX', 'BTC'],
    spot: [FEATURED.perps[0], FEATURED.perps[1], FEATURED.equities[0], FEATURED.equities[2]],
    perp: ['BTC', 'ETH', FEATURED.equities[2]],
    index: [...FEATURED.equities.slice(0, 3), 'BTC'],
  }
  const have = groups.reduce((n, g) => n + g.links.length, 0)
  const other = take(others[family], Math.max(0, RELATED_MAX - have))
  if (other.length) groups.push({ id: 'other', label: 'Other markets', links: other })
  return groups
}

export function relatedCount(groups: readonly RelatedGroup[]): number {
  return groups.reduce((n, g) => n + g.links.length, 0)
}

// ── JSON-LD ─────────────────────────────────────────────────────────────────

/**
 * The page's one JSON-LD script: lib/markets-seo's Dataset + BreadcrumbList
 * (unchanged), a WebPage, and a FAQPage holding exactly the Q&A the block
 * prints. `modifiedAt` is when the page's live numbers were read; with none
 * read, the WebPage states no date rather than "now".
 */
export function assetJsonLd(seo: SymbolSeo, facts: AssetFacts | null, opts: { modifiedAt?: number | null } = {}): string {
  if (!seo.pair) return seo.jsonLd
  const page: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${seo.canonical}#webpage`,
    url: seo.canonical,
    name: seo.title,
    description: seo.description,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: 'Pantessa', url: SITE_URL },
    about: { '@type': 'Thing', name: facts?.subject ?? `${seo.name} (${seo.symbol})` },
    primaryImageOfPage: { '@type': 'ImageObject', url: `${seo.canonical}/opengraph-image` },
  }
  if (opts.modifiedAt && Number.isFinite(opts.modifiedAt)) page.dateModified = new Date(opts.modifiedAt).toISOString()
  const nodes: Record<string, unknown>[] = [page, ...seo.ld]
  if (facts?.faq.length) {
    nodes.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: facts.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    })
  }
  // `<` escaped: the string is written into a script tag.
  return JSON.stringify(nodes).replace(/</g, '\\u003c')
}
