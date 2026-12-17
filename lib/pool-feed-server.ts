// The chart's POOL FEED, the server half: find the pool on chain, read its
// candles from the data host, and keep both for a while. The rules are in
// lib/pool-feed (pure, pinned); this file is the reads.
//
// The data host is GeckoTerminal's public API: no key, and about ten calls a
// minute for the whole server. Everything here is built around that budget:
//  · a window (the newest bars of one pool on one frame) is one call and is
//    kept WINDOW_TTL_MS; an older page is one call and is kept PAGE_TTL_MS
//  · calls leave one at a time, CALL_GAP_MS apart (lib/pool-host: the lane
//    is shared with the Robinhood Chain coins' reads)
//  · when the host refuses, the last good window is served for up to
//    STALE_MAX_MS and says so (`stale`); after that the read fails, and the
//    chart goes back to the venue's candles
// The route in front of this (app/api/charts/pool) also lets the CDN keep an
// answer, so many viewers of one pool cost one read.

import { erc20Abi, parseAbi, type Address } from 'viem'
import { chainById, primaryStable, publicClientFor } from './chains'
import { chartPairFor, type Candle, type ChartPair, type ChartTf } from './charts'
import { POOL_FEE_TIERS, POOL_HOST_FRAME, POOL_NETWORK, candlesFromPoolRows, pickPool, poolChainById, poolFeedChain, poolHasTf, type PoolCandidate, type PoolInfo } from './pool-feed'
import { poolHostGet } from './pool-host'
import { readQuotes } from './quotes'
import { ROBINHOOD_COIN_CHAIN_ID, ROBINHOOD_COIN_NETWORK, robinhoodCoinByPool } from './robinhood-coins'
import { SPOT_CHAINS } from './symbol-venues'
import { dynamicTokenBySymbol, ensureTokenList } from './token-list'
import { UNI_V3_FACTORY } from './viz/flow-readers'

const FACTORY_ABI = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const ZERO = '0x0000000000000000000000000000000000000000'

const POOL_TTL_MS = 10 * 60_000
const POOL_MISS_TTL_MS = 60_000
const WINDOW_TTL_MS = 45_000
const STALE_MAX_MS = 10 * 60_000
const PAGE_TTL_MS = 30 * 60_000
/** Bars one window read asks for: the chart's window and its warm-up. */
export const POOL_WINDOW_BARS = 380
/** Bars one older page asks for (the host's most). */
export const POOL_PAGE_BARS = 1000

interface TokenOn {
  address: Address
  decimals: number
  symbol: string
}

/** The coin's token on a chain, by the same rule the venue map quotes with (app/api/markets/routes). */
async function tokenOn(sym: string, chainId: number): Promise<TokenOn | null> {
  const chain = chainById(chainId)
  if (!chain) return null
  if (sym === 'ETH') return { address: chain.wrappedNative, decimals: 18, symbol: 'WETH' }
  const pinned = chain.tokens[sym]
  if (pinned) return { address: pinned.address, decimals: pinned.decimals, symbol: sym }
  await ensureTokenList(chainId).catch(() => undefined)
  for (const c of sym === 'BTC' ? ['CBBTC', 'WBTC'] : [sym]) {
    const t = dynamicTokenBySymbol(c, chainId)
    if (t && /^0x[0-9a-fA-F]{40}$/.test(t.address)) return { address: t.address as Address, decimals: t.decimals, symbol: c === 'CBBTC' ? 'cbBTC' : c }
  }
  return null
}

export interface ResolvedPool {
  pair: ChartPair
  info: PoolInfo
  /** The coin's token in the pool: the side the candles are priced for. */
  token: Address
}

const poolCache = new Map<string, { at: number; pool: ResolvedPool | null }>()
const poolInflight = new Map<string, Promise<ResolvedPool | null>>()

async function findPool(pair: ChartPair, chainId: number): Promise<ResolvedPool | null> {
  const factory = UNI_V3_FACTORY[chainId]
  const chain = chainById(chainId)
  const client = publicClientFor(chainId)
  const stable = primaryStable(chainId)
  if (!factory || !chain || !client || !stable || !POOL_NETWORK[chainId]) return null
  const token = await tokenOn(pair.symbol, chainId)
  if (!token) return null
  const lower = token.address.toLowerCase()
  const quotes: { symbol: string; address: Address; decimals: number; usd: number | null }[] = []
  if (stable.address.toLowerCase() !== lower) quotes.push({ symbol: stable.symbol, address: stable.address, decimals: stable.decimals, usd: 1 })
  if (chain.wrappedNative.toLowerCase() !== lower) {
    // Wrapped ETH is valued at the tape's ETH price. No price, no WETH pools: they cannot be ranked.
    const eth = await readQuotes(['ETH']).then((r) => r.quotes.ETH?.last ?? null, () => null)
    if (eth && eth > 0) quotes.push({ symbol: 'WETH', address: chain.wrappedNative, decimals: 18, usd: eth })
  }
  const cands: PoolCandidate[] = []
  await Promise.all(
    quotes.flatMap((q) =>
      POOL_FEE_TIERS.map(async (fee) => {
        const address = await client.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'getPool', args: [token.address, q.address, fee] })
        if (!address || address === ZERO) return
        const held = await client.readContract({ address: q.address, abi: erc20Abi, functionName: 'balanceOf', args: [address] })
        cands.push({ address, fee, quote: q.symbol, quoteUsd: (Number(held) / 10 ** q.decimals) * (q.usd ?? 0) })
      }),
    ),
  )
  const best = pickPool(cands)
  if (!best) return null
  const chainName = SPOT_CHAINS.find((c) => c.id === chainId)?.name ?? chain.name
  return {
    pair,
    token: token.address,
    info: { chainId, chain: chainName, address: best.address, fee: best.fee, base: token.symbol, quote: best.quote, quoteUsd: Math.round(best.quoteUsd) },
  }
}

/**
 * The pool a symbol's feed draws, or null when it has none. `chainId` asks
 * for one of the chains a limit can rest on; without it, the coin's own.
 * Throws when the chain could not be read (retryable).
 */
export async function resolvePool(symbolRaw: string, chainId?: number | null): Promise<ResolvedPool | null> {
  const pair = chartPairFor(symbolRaw)
  if (!pair) return null
  const home = poolFeedChain(pair.symbol)
  if (!home) return null
  const chain = chainId == null ? home : poolChainById(chainId)
  if (!chain) return null
  const key = `${pair.symbol}:${chain.id}`
  const hit = poolCache.get(key)
  if (hit && Date.now() - hit.at < (hit.pool ? POOL_TTL_MS : POOL_MISS_TTL_MS)) return hit.pool
  const running = poolInflight.get(key)
  if (running) return running
  const p = findPool(pair, chain.id)
    .then((pool) => {
      poolCache.set(key, { at: Date.now(), pool })
      return pool
    })
    .catch((err) => {
      // The chain did not answer: the pool known a moment ago still stands.
      if (hit?.pool) return hit.pool
      throw err
    })
    .finally(() => poolInflight.delete(key))
  poolInflight.set(key, p)
  return p
}

// ── The data host ───────────────────────────────────────────────────────────

async function hostRows(pool: ResolvedPool, tf: ChartTf, limit: number, before?: number): Promise<unknown> {
  const frame = POOL_HOST_FRAME[tf]
  // A Robinhood Chain coin's pinned pool (coinPoolOf) is the one pool outside the limit chains.
  const net = POOL_NETWORK[pool.info.chainId] ?? (pool.info.chainId === ROBINHOOD_COIN_CHAIN_ID && robinhoodCoinByPool(pool.info.address) ? ROBINHOOD_COIN_NETWORK : undefined)
  if (!frame || !net) throw new Error('no such frame')
  const q = new URLSearchParams({ aggregate: String(frame.aggregate), limit: String(limit), currency: 'usd', token: pool.token.toLowerCase() })
  if (before !== undefined) q.set('before_timestamp', String(before))
  const body = (await poolHostGet(`/networks/${net}/pools/${pool.info.address.toLowerCase()}/ohlcv/${frame.timeframe}?${q}`)) as { data?: { attributes?: { ohlcv_list?: unknown } } }
  return body?.data?.attributes?.ohlcv_list
}

/**
 * The pinned pool of a pool-charted Robinhood Chain coin (lib/robinhood-coins),
 * in the shape the window and page readers below take, or null when the pair
 * is not one. Nothing is looked up: the token and the pool are the registry's
 * own addresses, so a look-alike token wearing the ticker can never be drawn.
 */
export function coinPoolOf(pair: ChartPair): ResolvedPool | null {
  const coin = pair.source === 'rhcoin' ? robinhoodCoinByPool(pair.pair) : null
  if (!coin || coin.symbol !== pair.symbol) return null
  return {
    pair,
    token: coin.token as Address,
    info: { chainId: ROBINHOOD_COIN_CHAIN_ID, chain: 'Robinhood Chain', address: coin.pool, fee: 0, base: coin.symbol, quote: coin.quote, quoteUsd: coin.measuredUsd },
  }
}

export interface PoolWindow {
  candles: Candle[]
  stale: boolean
}

const windowCache = new Map<string, { at: number; candles: Candle[] }>()
const windowInflight = new Map<string, Promise<Candle[]>>()

/** The newest POOL_WINDOW_BARS bars of a pool on a frame, ascending. Throws when there is nothing to serve. */
export async function loadPoolWindow(pool: ResolvedPool, tf: ChartTf): Promise<PoolWindow> {
  if (!poolHasTf(tf)) throw new Error('no such frame')
  const key = `${pool.info.chainId}:${pool.info.address}:${tf}`
  const hit = windowCache.get(key)
  if (hit && Date.now() - hit.at < WINDOW_TTL_MS) return { candles: hit.candles, stale: false }
  let running = windowInflight.get(key)
  if (!running) {
    running = hostRows(pool, tf, POOL_WINDOW_BARS)
      .then((rows) => {
        const candles = candlesFromPoolRows(rows)
        windowCache.set(key, { at: Date.now(), candles })
        return candles
      })
      .finally(() => windowInflight.delete(key))
    windowInflight.set(key, running)
  }
  try {
    return { candles: await running, stale: false }
  } catch (err) {
    if (hit && Date.now() - hit.at < STALE_MAX_MS) return { candles: hit.candles, stale: true }
    throw err
  }
}

export interface PoolPage {
  older: Candle[]
  exhausted: boolean
}

const pageCache = new Map<string, { at: number; page: PoolPage }>()

/** The bars of a pool that opened strictly before `before` (unix seconds), the newest POOL_PAGE_BARS of them. */
export async function loadPoolBefore(pool: ResolvedPool, tf: ChartTf, before: number): Promise<PoolPage> {
  if (!poolHasTf(tf)) throw new Error('no such frame')
  const frame = POOL_HOST_FRAME[tf]
  // Asked on the bar grid, so two viewers a second apart share one answer.
  const cursor = Math.ceil(before / frame.seconds) * frame.seconds
  const key = `${pool.info.chainId}:${pool.info.address}:${tf}:${cursor}`
  const hit = pageCache.get(key)
  let page = hit && Date.now() - hit.at < PAGE_TTL_MS ? hit.page : null
  if (!page) {
    const older = candlesFromPoolRows(await hostRows(pool, tf, POOL_PAGE_BARS, cursor), cursor)
    page = { older, exhausted: older.length === 0 }
    if (pageCache.size > 400) pageCache.clear()
    pageCache.set(key, { at: Date.now(), page })
  }
  const older = page.older.filter((c) => c.t < before)
  return { older, exhausted: older.length === 0 }
}
