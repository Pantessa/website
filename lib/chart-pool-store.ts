'use client'

// Which pool the chart on this page is drawn from, for the parts of the page
// that are not the chart (the order ticket's "fills on" line says what the
// chart is). The chart writes it; anything may read it. Null means the
// venue's own candles.

import { useSyncExternalStore } from 'react'
import type { PoolInfo } from './pool-feed'

const pools = new Map<string, PoolInfo>()
const listeners = new Set<() => void>()

/** The chart for `symbol` is now drawn from this pool (null: from its venue). */
export function setChartPool(symbol: string, pool: PoolInfo | null): void {
  const key = symbol.toUpperCase()
  if ((pools.get(key) ?? null) === pool) return
  if (pool) pools.set(key, pool)
  else pools.delete(key)
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The pool the chart for `symbol` is drawn from, or null. */
export function useChartPool(symbol: string): PoolInfo | null {
  const key = symbol.toUpperCase()
  return useSyncExternalStore(
    subscribe,
    () => pools.get(key) ?? null,
    () => null,
  )
}
