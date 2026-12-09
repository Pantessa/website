// WHERE A LIMIT ORDER FILLS. Pure, client-safe, pinned (scripts/fills-on-pins).
//
// A trader draws a level on a Coinbase chart and rests a limit there. The
// order does not rest on Coinbase: it is a CoW order on one chain, and it
// fills when the market ON THAT CHAIN gets to the price. Nothing on the page
// said so. This file writes the one line that does:
//
//   where   the venue and the chain the order rests on, and that the chart
//           is a different market
//   pool    what the same dollars pay in the best Uniswap v3 pool on that
//           chain right now, its pool fee, and the gap from the chart
//   home    when the coin trades deepest on another chain, which one
//
// The chain is never guessed. It is read the way the chat route reads it for
// a limit sentence (app/api/chat/route.ts: a chain in the message, else the
// chain picker, else the default; no home-chain inference for a limit), and
// a chain with no CoW book gets no line at all.
//
// "Pool fee" here is the Uniswap pool's own tier (500 = 0.05%), the word
// lib/uniswap-venue uses. It is not Pantessa's fee (lib/fees).

import { CHART_FEED_LABELS, type ChartFeed } from './charts'
import { poolPairWords, type PoolInfo } from './pool-feed'
import { DEFAULT_CHAIN_ID } from './chains'
import { SPOT_CHAINS, type RoutesResponse } from './symbol-venues'
import { spotChainsFor } from './token-home'

/** A resting CoW limit sentence (lib/swap-intent LIMIT_RE / LIMIT_BUY_RE as
 *  the composers write it). */
export const isLimitAsk = (ask: string): boolean => /^limit order: (?:buy|sell) /i.test(ask)

export interface LimitRest {
  chainId: number
  /** The chain's display name ("Base"). */
  chain: string
  /** The sentence names the chain itself (the ticket and the route table do;
   *  a chart level does not). */
  named: boolean
}

/** A chain by the word a sentence or the ticket uses for it ("Base"), when a
 *  CoW order can rest there. */
export function restOnChain(word: string): LimitRest | null {
  const w = word.trim().toLowerCase()
  const c = SPOT_CHAINS.find((x) => x.word.toLowerCase() === w || x.name.toLowerCase() === w)
  return c && c.cow ? { chainId: c.id, chain: c.name, named: true } : null
}

/**
 * The chain a limit sentence rests on, or null when it is not a limit
 * sentence, names a chain this app does not know, or lands on a chain with
 * no CoW order book (no resting order exists there, so no line is written).
 */
export function limitRestChain(ask: string, pickedChainId?: number | null): LimitRest | null {
  if (!isLimitAsk(ask)) return null
  const named = /\bon\s+([A-Za-z][A-Za-z ]*?)\s*$/i.exec(ask)?.[1]
  if (named) return restOnChain(named)
  const id = pickedChainId || DEFAULT_CHAIN_ID
  const c = SPOT_CHAINS.find((x) => x.id === id)
  return c && c.cow ? { chainId: c.id, chain: c.name, named: false } : null
}

export interface PoolNow {
  chainId: number
  /** The Uniswap v3 pool fee, in hundredths of a basis point (500 = 0.05%). */
  poolFee: number
  /** What one token costs there for `sizeUsd` of the chain's stable: the
   *  pool's fee and the price impact are in the number. */
  usdPerToken: number
  sizeUsd: number
}

/** The venue map's Uniswap buy quote on one chain, as a pool. Null when the
 *  map has no quote there (the line then says where, and nothing about a pool). */
export function poolNowFrom(routes: RoutesResponse | null | undefined, chainId: number): PoolNow | null {
  const row = routes?.routes.find((r) => r.kind === 'spot' && r.venue === 'uniswap' && r.side === 'buy' && r.chainId === chainId)
  const px = row?.quote?.kind === 'price' ? row.quote.value : null
  if (!row || px == null || !(px > 0) || !row.poolFee || !(routes!.amountUsd > 0)) return null
  return { chainId, poolFee: row.poolFee, usdPerToken: px, sizeUsd: routes!.amountUsd }
}

/** 500 → "0.05%", 3000 → "0.3%", 10000 → "1%". */
export function fmtPoolFee(poolFee: number): string {
  return `${Number((poolFee / 10_000).toFixed(2))}%`
}

/** A price for a person to read (never a sentence a parser reads). */
function fmtUsdPrice(p: number): string {
  if (p >= 1000) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  if (p >= 1) return `$${p.toFixed(2)}`
  if (p >= 0.01) return `$${p.toFixed(4)}`
  return `$${p.toPrecision(3)}`
}

const fmtSize = (usd: number): string => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

/** The gap between the pool and the chart, in words. Under 0.01% reads as level. */
export function poolGapWords(poolPx: number, chartPx: number): string | null {
  if (!(poolPx > 0) || !(chartPx > 0)) return null
  const pct = ((poolPx - chartPx) / chartPx) * 100
  if (Math.abs(pct) < 0.005) return 'level with this chart'
  return `${Math.abs(pct).toFixed(2)}% ${pct > 0 ? 'over' : 'under'} this chart`
}

export interface FillsOn {
  chainId: number
  where: string
  pool: string | null
  home: string | null
  /** The whole line. */
  text: string
}

export interface FillsOnInput {
  symbol: string
  /** The feed the chart is drawing (lib/charts ChartFeed). */
  feed: ChartFeed
  rest: LimitRest
  /** The chart's last price, for the gap. */
  last: number | null
  pool: PoolNow | null
  /** Where the line sits: the ticket has its own chain row to point at. */
  seat?: 'card' | 'ticket'
  /** The chart is drawn from this pool instead of `feed` (lib/pool-feed). */
  chartPool?: Pick<PoolInfo, 'chainId' | 'chain' | 'base' | 'quote' | 'fee'> | null
}

/** What the chart is, next to where the order fills. */
function chartWords(i: FillsOnInput): string {
  const p = i.chartPool
  if (!p) return `This chart is ${CHART_FEED_LABELS[i.feed]}, a different market.`
  // The pool of the chain the order rests on is part of the market it fills
  // against. Part, not all: CoW's solvers fill from every pool on the chain.
  if (p.chainId === i.rest.chainId) return `This chart is one pool in that market: ${poolPairWords(p)} on Uniswap v3.`
  return `This chart is a Uniswap v3 pool on ${p.chain}, a different market.`
}

export function fillsOnLine(i: FillsOnInput): FillsOn {
  const sym = i.symbol.toUpperCase()
  const { chain, chainId } = i.rest
  const where = `Rests on CoW Swap on ${chain} and fills when the market on ${chain} reaches your price. ${chartWords(i)}`

  // What a buy pays on that chain's pool now, against the chart. When the
  // chart IS a pool on that chain the sentence goes: the chart shows that
  // chain's price itself, and the quote comes from the coin's pool against
  // the dollar stable, which may be a different pool from the one drawn.
  const chartIsThatMarket = !!i.chartPool && i.chartPool.chainId === chainId
  let pool: string | null = null
  if (i.pool && i.pool.chainId === chainId && !chartIsThatMarket) {
    const gap = i.last != null ? poolGapWords(i.pool.usdPerToken, i.last) : null
    pool = `A ${fmtSize(i.pool.sizeUsd)} buy on Uniswap v3 on ${chain} pays ${fmtUsdPrice(i.pool.usdPerToken)} per ${sym} now (the ${fmtPoolFee(i.pool.poolFee)} pool)${gap ? `, ${gap}` : ''}.`
  }

  // The coin's own chain (lib/token-home, hand-verified, deepest first) when
  // the order rests somewhere else and a CoW order can rest there. A coin
  // that table does not list gets no claim: its depth is not known here.
  let home: string | null = null
  const homeId = spotChainsFor(sym)?.[0]
  const homeChain = homeId ? SPOT_CHAINS.find((c) => c.id === homeId) : undefined
  if (homeChain && homeChain.cow && homeChain.id !== chainId) {
    home = `${sym} trades deepest on ${homeChain.name}. ${i.seat === 'ticket' ? `Pick ${homeChain.word} above to rest it there.` : 'The order ticket can rest it there.'}`
  }

  return { chainId, where, pool, home, text: [where, pool, home].filter(Boolean).join(' ') }
}
