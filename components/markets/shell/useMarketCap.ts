'use client'

// The symbol header's market cap (lib/market-cap): one supply read per symbol,
// taken once the chart has a live last, then supply × the live last on every
// tick. Null for a stock, an index, a coin CoinGecko does not know, or until
// the read lands; the header never waits on it.

import { useEffect, useRef, useState } from 'react'
import type { ChartPair } from '@/lib/charts'
import { marketCapEligible, marketCapOf } from '@/lib/market-cap'

export function useMarketCap(pair: ChartPair | null, last: number | null | undefined): number | null {
  const [supply, setSupply] = useState<number | null>(null)
  const symbol = pair && marketCapEligible(pair) ? pair.symbol : null
  const hasLast = typeof last === 'number' && last > 0
  const lastRef = useRef(last)
  useEffect(() => {
    lastRef.current = last
  })
  useEffect(() => {
    setSupply(null)
    if (!symbol || !hasLast) return
    let alive = true
    void (async () => {
      try {
        const res = await fetch(`/api/markets/supply?symbol=${encodeURIComponent(symbol)}&last=${lastRef.current}`)
        if (!res.ok) return
        const body = (await res.json()) as { supply?: number | null }
        if (alive && typeof body.supply === 'number') setSupply(body.supply)
      } catch {
        /* the cap simply stays out */
      }
    })()
    return () => {
      alive = false
    }
  }, [symbol, hasLast])
  return symbol ? marketCapOf(supply, last) : null
}
