// ROBINHOOD CHAIN cost basis (2026-12-01). Server only. Reads the wallet's
// whole transfer history on chain 4663 once (Alchemy's transfer index, the
// same one the recent-activity card reads) and answers what it paid for each
// stock it holds: lib/cost-basis has the rules, this file has the I/O.
// Public by address like every other wallet read here: a transfer is public
// chain data and nothing in this file spends or signs.
//
// FAIL SOFT, never half: when the index does not answer, or the wallet has
// more history than the reader walks, the answer is null and the page shows
// its holdings exactly as before, with no cost line.

import { alchemyEnabled, getTransferLegs } from '@/lib/alchemy'
import { chainById } from '@/lib/chains'
import { costBasisOf, rowBasisOf, type BasisLeg, type RowBasis } from '@/lib/cost-basis'
import { dynamicTokenBySymbol, ensureTokenList } from '@/lib/token-list'
import { loadCandleSeries } from '@/lib/candles-server'

export const ROBINHOOD_CHAIN_ID = 4663
export const BASIS_TTL_MS = 60_000
const CACHE_MAX = 256

interface Entry {
  at: number
  legs: BasisLeg[]
}
const cache = new Map<string, Entry>()
const inflight = new Map<string, Promise<BasisLeg[] | null>>()

async function legsFor(address: string): Promise<BasisLeg[] | null> {
  const key = address.toLowerCase()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < BASIS_TTL_MS) return hit.legs
  const running = inflight.get(key)
  if (running) return running
  const net = chainById(ROBINHOOD_CHAIN_ID)?.alchemyNet
  if (!net || !alchemyEnabled()) return null
  const p = getTransferLegs(net, address)
    .then(({ legs, complete }) => {
      // A history cut short would price the open position from its newest
      // buys only. Say nothing instead.
      if (!complete) return null
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string)
      cache.set(key, { at: Date.now(), legs })
      return legs
    })
    .catch(() => null)
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** ETH's daily closes, as a price-at-a-time lookup. Null when the chart
 *  feed is down: a buy paid in ETH then has no price (never a guess). */
async function ethUsdLookup(): Promise<((ts: number) => number | null) | null> {
  try {
    const loaded = await loadCandleSeries('ETH', '1d', { deep: true })
    const candles = loaded?.series.candles ?? []
    if (candles.length === 0) return null
    return (ts) => {
      // The day's bar that holds the moment; a buy older than the series has no price.
      if (ts < candles[0].t) return null
      let px: number | null = null
      for (const c of candles) {
        if (c.t > ts) break
        px = c.c
      }
      return px
    }
  } catch {
    return null
  }
}

export interface RobinhoodBasis {
  /** A holding's cost line by symbol (uppercase). */
  rowFor: (symbol: string, balance: number, priceUsd: number | null) => RowBasis | null
}

/**
 * The wallet's cost basis on Robinhood Chain, or null when it cannot be read
 * whole. A symbol is matched through the chain's own token list to its
 * CONTRACT, so a lookalike token that borrows a stock's ticker never counts
 * as that stock.
 */
export async function robinhoodBasis(address: string): Promise<RobinhoodBasis | null> {
  const chain = chainById(ROBINHOOD_CHAIN_ID)
  if (!chain) return null
  const [legs] = await Promise.all([legsFor(address), ensureTokenList(ROBINHOOD_CHAIN_ID).catch(() => undefined)])
  if (!legs) return null
  const stables = new Set(Object.keys(chain.stables).map((a) => a.toLowerCase()))
  const wrappedNative = chain.wrappedNative ? chain.wrappedNative.toLowerCase() : null
  const paidInEth = legs.some((l) => l.direction === 'out' && (l.contract === null || l.contract === wrappedNative))
  const ethUsdAt = paidInEth ? await ethUsdLookup() : null
  const basis = costBasisOf(legs, { stables, wrappedNative, ethUsdAt: ethUsdAt ?? undefined })
  return {
    rowFor: (symbol, balance, priceUsd) => {
      const token = dynamicTokenBySymbol(symbol.toUpperCase(), ROBINHOOD_CHAIN_ID)
      if (!token) return null
      const contract = token.address.toLowerCase()
      if (stables.has(contract) || contract === wrappedNative) return null
      return rowBasisOf(basis.get(contract), balance, priceUsd)
    },
  }
}
