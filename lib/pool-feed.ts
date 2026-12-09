// The chart's POOL FEED, the pure half: which coins have one, which pool is
// picked, how the upstream's rows become candles, and the words that name it.
// Pinned by scripts/pool-feed-pins.ts.
//
// Why it exists. A limit order rests on CoW Swap on one chain and fills when
// the market ON THAT CHAIN reaches its price. The chart's own candles are a
// venue's (Coinbase, Hyperliquid): a different market, usually a few tenths
// of a percent away, sometimes more on a wick. A trader who places limits
// from highs and lows wants the highs and lows of the market the order fills
// on. So the chart can draw one Uniswap v3 pool on the chain the chart's
// limit rests on, in place of the venue's candles, with every drawing kept.
//
// Rules:
//  · The chain is the one the chart's limit sentences name (lib/chart-actions
//    chartLimitChain): the coin's own chain, or Base when that chain has no
//    CoW book. A coin the home table does not list has no pool feed.
//  · The pool is read from Uniswap's own factory, never from a search by
//    ticker: the token's address against the chain's dollar stable and
//    against wrapped ETH, every fee tier, and the pool holding the most of
//    its quote side wins. A pool under POOL_MIN_QUOTE_USD is not drawn: a
//    thin pool's candles are one wallet's trades, not a market.
//  · The candles are the pool's own trades, priced in dollars by the data
//    host (GeckoTerminal). A bar with no trade is absent, not invented.
//  · A pool has no ten-second frame (that frame is built from a venue's
//    prints) and no live tail: it is polled.

import { CHART_LIMIT_CHAINS, chartLimitChain } from './chart-actions'
import { chartPairFor, isHip3Pair, type Candle, type ChartTf } from './charts'

/** The feed key a pool series carries (lib/charts ChartFeed). */
export const POOL_FEED = 'uniswap' as const

/** The data host's name for each chain a pool feed can sit on. */
export const POOL_NETWORK: Readonly<Record<number, string>> = { 8453: 'base', 1: 'eth', 42161: 'arbitrum' }

/** Uniswap v3's fee tiers, in hundredths of a basis point. */
export const POOL_FEE_TIERS = [100, 500, 3000, 10000] as const

/** A pool holding less than this on its quote side is not drawn. */
export const POOL_MIN_QUOTE_USD = 50_000

/** The frames a pool serves: every venue frame. The print frame (10s) is a venue's. */
export const POOL_TFS: readonly ChartTf[] = ['1m', '15m', '1h', '4h', '1d']

/** How the data host names each frame. */
export const POOL_HOST_FRAME: Readonly<Record<string, { timeframe: 'minute' | 'hour' | 'day'; aggregate: number; seconds: number }>> = {
  '1m': { timeframe: 'minute', aggregate: 1, seconds: 60 },
  '15m': { timeframe: 'minute', aggregate: 15, seconds: 900 },
  '1h': { timeframe: 'hour', aggregate: 1, seconds: 3600 },
  '4h': { timeframe: 'hour', aggregate: 4, seconds: 14_400 },
  '1d': { timeframe: 'day', aggregate: 1, seconds: 86_400 },
}

export function poolHasTf(tf: ChartTf): boolean {
  return POOL_TFS.includes(tf)
}

/** How often the browser re-reads a pool's window. The server keeps a read
 *  for about as long, so asking faster would only be answered from memory. */
export const POOL_POLL_MS = 45_000

export interface PoolChain {
  id: number
  word: string
}

/**
 * The chain a coin's pool feed sits on, or null when it has none: the chain
 * the chart's limit sentences name. A stock, an index, a perp-only market and
 * a coin the home table does not list have none.
 */
export function poolFeedChain(symbol: string): PoolChain | null {
  const pair = chartPairFor(symbol)
  if (!pair || isHip3Pair(pair)) return null
  if (pair.source !== 'coinbase' && pair.source !== 'hyperliquid') return null
  return chartLimitChain(pair.symbol, 'buy')
}

/** A chain the pool feed can be asked for by id (the chains a limit can rest on). */
export function poolChainById(id: number | null | undefined): PoolChain | null {
  return CHART_LIMIT_CHAINS.find((c) => c.id === id) ?? null
}

export interface PoolInfo {
  chainId: number
  /** The chain's name as the site writes it ("Ethereum"). */
  chain: string
  /** The pool contract. */
  address: string
  /** Fee tier, hundredths of a basis point (3000 = 0.3%). */
  fee: number
  /** The coin's token on that chain, by its own symbol ("UNI", "cbBTC", "WETH"). */
  base: string
  /** The other side ("USDC", "WETH"). */
  quote: string
  /** Dollars of the quote side the pool held when it was picked. */
  quoteUsd: number
}

export interface PoolCandidate {
  address: string
  fee: number
  quote: string
  quoteUsd: number
}

/** The pool a feed draws: the one holding the most of its quote side, if it clears the floor. */
export function pickPool(cands: readonly PoolCandidate[], floorUsd: number = POOL_MIN_QUOTE_USD): PoolCandidate | null {
  let best: PoolCandidate | null = null
  for (const c of cands) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(c.address) || /^0x0{40}$/.test(c.address)) continue
    if (!Number.isFinite(c.quoteUsd) || c.quoteUsd < floorUsd) continue
    if (!best || c.quoteUsd > best.quoteUsd) best = c
  }
  return best
}

/** 3000 → "0.3%". */
export function poolFeeWords(fee: number): string {
  return `${parseFloat((fee / 10_000).toFixed(4))}%`
}

/** "UNI/WETH 0.3%" */
export function poolPairWords(p: Pick<PoolInfo, 'base' | 'quote' | 'fee'>): string {
  return `${p.base}/${p.quote} ${poolFeeWords(p.fee)}`
}

/** The footer's name for the feed: "Uniswap v3 · UNI/WETH 0.3% · Ethereum". */
export function poolFeedWords(p: Pick<PoolInfo, 'base' | 'quote' | 'fee' | 'chain'>): string {
  return `Uniswap v3 · ${poolPairWords(p)} · ${p.chain}`
}

/**
 * The data host's rows → candles. A row is `[open time (s), o, h, l, c,
 * volume in dollars]`, newest first. Out: ascending, one bar per open time,
 * every price finite and above zero, the high and low holding the open and
 * close. `before` keeps only bars that opened strictly before it. Volume is
 * turned into the coin's own units at the bar's typical price, the unit a
 * venue's candles carry: an estimate, good for the volume pane's shape.
 */
export function candlesFromPoolRows(rows: unknown, before?: number): Candle[] {
  if (!Array.isArray(rows)) return []
  const byTime = new Map<number, Candle>()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue
    const [t, o, h, l, c, vUsd] = row.map(Number)
    if (!Number.isInteger(t) || t <= 0) continue
    if (before !== undefined && !(t < before)) continue
    if (![o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) continue
    const hi = Math.max(o, h, l, c)
    const lo = Math.min(o, h, l, c)
    const typical = (hi + lo + c) / 3
    const v = Number.isFinite(vUsd) && vUsd > 0 ? vUsd / typical : 0
    byTime.set(t, { t, o, h: hi, l: lo, c, v })
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t)
}

/** The body /api/charts/pool answers with, beside the candle keys every chart read carries. */
export interface PoolFeedBody {
  pool?: PoolInfo | null
  /** The read is older than the server likes to serve (the data host refused a fresh one). */
  stale?: boolean
}

/** The address a pool's page on the chain's explorer lives at is not ours to
 *  build here; the data host's page for the pool is. */
export function poolHostUrl(p: Pick<PoolInfo, 'chainId' | 'address'>): string | null {
  const net = POOL_NETWORK[p.chainId]
  return net ? `https://www.geckoterminal.com/${net}/pools/${p.address.toLowerCase()}` : null
}
