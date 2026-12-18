// Robinhood Chain coins with NO Hyperliquid perp: chart-only markets drawn
// from each coin's own on-chain pool (2026-12-17). Pure and client-safe:
// lib/charts reads this table to resolve `/t/HOOKR`, and the server half
// (lib/robinhood-coins-server) reads the pinned pool from the data host.
// Pinned by scripts/robinhood-coins-pins.ts.
//
// What a row is. A coin on Robinhood Chain (chain id 4663) that is not a
// stock token and has no perp anywhere this app trades. PONS and CASHCAT are
// NOT here: the venue lists a perp for each at the coin's own price, so they
// chart and trade as that perp (lib/robinhood-tickers ROBINHOOD_COIN_PERPS).
//
// Rules, each learned from the chain itself:
//  · A coin is NEVER found by ticker. The data host's volume ranking for
//    this chain is full of look-alike tokens (a dozen named PONS, CASHCAT,
//    AI) with no liquidity, made the same day. Every row pins the token AND
//    the pool by contract address, and the server checks that the pool's
//    base token is the pinned token before it believes a price.
//  · The token address is CoinGecko's own for the coin
//    (https://tokens.coingecko.com/robinhood/all.json); the pool is the
//    deepest one the data host lists for that token, and it must hold at
//    least lib/pool-feed POOL_MIN_QUOTE_USD ($50k) the day it is pinned.
//  · A ticker that is an English word, or that anything else here already
//    charts, stays out (see LEFT OUT below).
//  · LOOK-ONLY. The page is a chart, a quote, alerts, a watchlist row,
//    search and Called it. Pantessa builds NO trade for these coins: the
//    4663 swap builder is single-pool against USDG and guarded by a stock
//    tape these coins do not have (lib/stock-tape). lib/charts
//    isLookOnlyPair is true for every row, so no surface offers a side.
//  · Polled, never streamed: a pool has no ten-second frame and no live
//    tail (lib/pool-feed says the same of its pools).
//
// Adding a coin: re-measure the same day (token address from CoinGecko's
// list, deepest pool and its reserve from the data host), add the row, run
// `npx tsx scripts/robinhood-coins-pins.ts`, and re-run the swap probe the
// PR that added this file describes: a new chart must not open a swap.
//
// LEFT OUT on 2026-12-17, and why:
//   PORKU        its $2.4M pool had no trade in 24 hours (39 daily bars ever): nothing to chart
//   HMM, BUN, CHUMP, PRIORS   English words: a sentence that says "hmm" is not a ticker
//   ZZZ          typed as prose, and the thinnest pool measured ($160k)
//   AI, AMD, AMC, APE, UP     tickers something else here already answers, or English words

/** Robinhood Chain's id. */
export const ROBINHOOD_COIN_CHAIN_ID = 4663
/** The data host's (GeckoTerminal's) name for the chain. */
export const ROBINHOOD_COIN_NETWORK = 'robinhood'

export interface RobinhoodCoin {
  /** The page's symbol (`/t/HOOKR`). */
  symbol: string
  /** The coin's own name. */
  name: string
  /** The token contract on Robinhood Chain, lower case. */
  token: string
  /** The pinned pool as the data host keys it, lower case: a 20-byte
   *  address for a v3 pool, a 32-byte pool id for a v4-style pool. */
  pool: string
  /** The other side of the pool. */
  quote: 'WETH' | 'USDG'
  /** The pool's DEX, as the data host names it. */
  dex: string
  /** Dollars the pool held the day the row was pinned (the data host's reserve). */
  measuredUsd: number
  /** The day it was measured. */
  measured: string
}

export const ROBINHOOD_COINS: readonly RobinhoodCoin[] = [
  {
    symbol: 'HOOKR',
    name: 'Hookr.fun',
    token: '0x18e674231a58c239dc7daedcffe15ec3a24cff5c',
    pool: '0x590dcb6a87828bf688b48089a62239b693378f1fb64d2286e6a399ed8c005fdf',
    quote: 'WETH',
    dex: 'Uniswap Pools.trade',
    measuredUsd: 445_000,
    measured: '2026-12-17',
  },
  {
    symbol: 'TENDIES',
    name: 'TENDIES',
    token: '0x45242320dbb855eea8fd36804c6487e10e97fcf9',
    pool: '0x237609918f330add285b8bc5f8f2922283d1c4c5',
    quote: 'WETH',
    dex: 'Uniswap v3',
    measuredUsd: 257_000,
    measured: '2026-12-17',
  },
  {
    symbol: 'STONKBROKER',
    name: 'StonkBroker',
    token: '0xe934e36a439c94017b64a3fece66af12099abf50',
    pool: '0xd33c8fd38b06e989cdbd4dffdefab71c4bdd415b24964c8d69e38ff35b068f92',
    quote: 'WETH',
    dex: 'Uniswap v4',
    measuredUsd: 1_108_000,
    measured: '2026-12-17',
  },
]

const BY_SYMBOL: ReadonlyMap<string, RobinhoodCoin> = new Map(ROBINHOOD_COINS.map((c) => [c.symbol, c]))
const BY_POOL: ReadonlyMap<string, RobinhoodCoin> = new Map(ROBINHOOD_COINS.map((c) => [c.pool, c]))

/** Every registry symbol, in table order. */
export const ROBINHOOD_COIN_SYMBOLS: readonly string[] = ROBINHOOD_COINS.map((c) => c.symbol)

/** The row a symbol names (already normalized: capitals and digits), or null. */
export function robinhoodCoinFor(symbol: string): RobinhoodCoin | null {
  return BY_SYMBOL.get(symbol) ?? null
}

/** The row a pinned pool belongs to, or null. */
export function robinhoodCoinByPool(pool: string): RobinhoodCoin | null {
  return BY_POOL.get(pool.toLowerCase()) ?? null
}

/** [symbol, name] for the search and the name maps. */
export const ROBINHOOD_COIN_NAMES: ReadonlyArray<readonly [string, string]> = ROBINHOOD_COINS.map((c) => [c.symbol, c.name] as const)

// ── The words ───────────────────────────────────────────────────────────────
// A coin is not an index: every look-only sentence has a coin version, and
// each one says the same thing: Pantessa does not build a trade for it.

/** The venue chip beside the symbol, and the chart's feed name. */
export const COIN_LOOK_VENUE = 'Robinhood Chain pool'

/** Whose number it is, one sentence. */
export function coinSourceLine(coin: Pick<RobinhoodCoin, 'symbol' | 'quote' | 'dex'>): string {
  return `The price is the ${coin.symbol}/${coin.quote} pool's own trades on Robinhood Chain (${coin.dex}), read from GeckoTerminal about once a minute.`
}

/** The one sentence every surface gives for an order on one of these coins. */
export function coinLookRefusal(symbol: string): string {
  return `${symbol} is a coin on Robinhood Chain: the chart is here to read, and Pantessa does not build a trade for it.`
}

/** What the page says where an order ticket would be. */
export function coinNoActLine(symbol: string): string {
  return `Pantessa does not build a trade for ${symbol}. The chart, alerts and the watchlist work.`
}

/** Why a level on the chart carries no order. */
export const COIN_LEVEL_NOTE = 'A level here is a note or an alert: Pantessa does not build a trade for this coin.'

/** The header's session words. */
export const COIN_SESSION_LINE = 'Trades 24/7 on Robinhood Chain · chart only here'

/** Where the data host shows the pinned pool. */
export function coinPoolUrl(coin: Pick<RobinhoodCoin, 'pool'>): string {
  return `https://www.geckoterminal.com/${ROBINHOOD_COIN_NETWORK}/pools/${coin.pool}`
}
