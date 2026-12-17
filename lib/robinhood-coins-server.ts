// The Robinhood Chain coins' QUOTES, server side (lib/robinhood-coins has the
// table and the rules). One call to the data host prices every coin in the
// registry: `/networks/robinhood/pools/multi/<every pinned pool>`. It leaves
// through the pool feed's own lane (lib/pool-host), is kept COIN_QUOTE_TTL_MS,
// and one read is shared by everyone asking. When the host refuses, the last
// good read stands in for up to COIN_QUOTE_STALE_MS, and a failure is
// remembered for a moment so a board polling does not become a call a poll.
//
// The candles are lib/pool-feed-server's (coinPoolOf + loadPoolWindow): the
// same host, the same lane, the same caches as the chart's pool feed.

import { poolHostGet } from './pool-host'
import { ROBINHOOD_COINS, ROBINHOOD_COIN_NETWORK, robinhoodCoinByPool } from './robinhood-coins'

export const COIN_QUOTE_TTL_MS = 60_000
export const COIN_QUOTE_STALE_MS = 10 * 60_000
export const COIN_QUOTE_BACKOFF_MS = 30_000

export interface CoinQuoteRow {
  /** Dollars per coin, the pool's own last price. */
  last: number
  /** The price 24 hours ago, from the host's 24-hour change. */
  prev: number
  /** When the read landed. */
  asOf: number
}

interface HostPool {
  attributes?: {
    address?: unknown
    base_token_price_usd?: unknown
    price_change_percentage?: { h24?: unknown }
  }
  relationships?: { base_token?: { data?: { id?: unknown } } }
}

/**
 * The host's `pools/multi` body → a quote per registry symbol. Pure, so the
 * pins feed it measured payloads. A row counts only when the pool is a pinned
 * one AND its base token is the pinned token: a pool the host re-keyed, or a
 * look-alike it answered with, prices nothing. No 24-hour change → the quote
 * still stands, flat (prev = last): a price is true without one.
 */
export function coinQuotesFrom(body: unknown, asOf = Date.now()): Map<string, CoinQuoteRow> {
  const out = new Map<string, CoinQuoteRow>()
  const rows = (body as { data?: unknown })?.data
  if (!Array.isArray(rows)) return out
  for (const row of rows as HostPool[]) {
    const a = row?.attributes
    const coin = typeof a?.address === 'string' ? robinhoodCoinByPool(a.address) : null
    if (!coin) continue
    const base = String(row.relationships?.base_token?.data?.id ?? '').toLowerCase()
    if (base !== `${ROBINHOOD_COIN_NETWORK}_${coin.token}`) continue
    const last = Number(a?.base_token_price_usd)
    if (!Number.isFinite(last) || last <= 0) continue
    const pct = Number(a?.price_change_percentage?.h24)
    const prev = Number.isFinite(pct) && pct > -100 ? last / (1 + pct / 100) : last
    out.set(coin.symbol, { last, prev, asOf })
  }
  return out
}

let held: { at: number; quotes: Map<string, CoinQuoteRow> } | null = null
let inflight: Promise<Map<string, CoinQuoteRow>> | null = null
let failedAt = 0

/** Every registry coin's quote, from ONE host call. Never throws: an empty map is "no quote right now". */
export async function readCoinQuotes(): Promise<Map<string, CoinQuoteRow>> {
  if (held && Date.now() - held.at < COIN_QUOTE_TTL_MS) return held.quotes
  const standIn = () => (held && Date.now() - held.at < COIN_QUOTE_STALE_MS ? held.quotes : new Map<string, CoinQuoteRow>())
  if (Date.now() - failedAt < COIN_QUOTE_BACKOFF_MS) return standIn()
  if (!inflight) {
    inflight = poolHostGet(`/networks/${ROBINHOOD_COIN_NETWORK}/pools/multi/${ROBINHOOD_COINS.map((c) => c.pool).join(',')}`)
      .then((body) => {
        const quotes = coinQuotesFrom(body)
        if (quotes.size === 0) throw new Error('no pinned pool in the answer')
        held = { at: Date.now(), quotes }
        failedAt = 0
        return quotes
      })
      .catch((err) => {
        failedAt = Date.now()
        console.warn(`[quotes] the pool data host did not answer for the Robinhood Chain coins: ${err instanceof Error ? err.message : String(err)}`)
        return standIn()
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}
