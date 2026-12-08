// FLOW — "where this symbol's money lives across dapps" (VIZ lane). Server
// only. Each source is its own read with its own timeout; a failed read is a
// labelled gap (usd: null + gap), never a zero. Cached 60s per symbol.

import type { FlowResponse, FlowSource } from '@/components/markets/viz/FlowPanel'
import { FLOW_READERS_LIVE } from '@/lib/viz/flow-readers'
import { chartPairFor, isLookOnlyPair, resolveChartPair } from '@/lib/charts'
import { marketSections } from '@/lib/markets'

export type { FlowResponse, FlowSource }

export const FLOW_TTL_MS = 60_000
/** The cache never grows past this: oldest entry evicted (the index is ~240 symbols). */
export const FLOW_CACHE_MAX = 512

const cache = new Map<string, { at: number; body: FlowResponse }>()

let indexSet: Set<string> | null = null
/** True for a symbol the Markets index lists (resolved through the chart resolver). */
export function isIndexSymbol(symbol: string): boolean {
  indexSet ??= new Set(marketSections().flatMap((s) => s.rows.map((r) => r.symbol)))
  const pair = chartPairFor(symbol)
  return !!pair && indexSet.has(pair.symbol)
}

/**
 * True for a symbol whose page draws "Where the money lives": anything the
 * chart resolver lists that is not a look-only index. Wider than the Markets
 * index on purpose. The route used to ask isIndexSymbol, and the index holds
 * only the featured rows: every perp twin (`TTWOPERP`), every builder market
 * (`GOLD`, `SP500`) and the newer spot listings (`TOSHI`) have a page and are
 * not on it, so their panel answered "Couldn't read the venues" behind a retry
 * that could never work (seen on production 2026-12-08). A stranger's string
 * still reaches no reader: it has to name a market a table here lists. Async
 * because a perp only the venue's live listing knows resolves after one warm
 * read (resolveChartPair: at most one per ten minutes per process).
 */
export async function isFlowSymbol(symbol: string): Promise<boolean> {
  const pair = await resolveChartPair(symbol)
  return !!pair && !isLookOnlyPair(pair)
}
const inflight = new Map<string, Promise<FlowResponse>>()

export type FlowReader = (symbol: string) => Promise<FlowSource | FlowSource[] | null>

/** A read with a deadline: a timeout is a gap in the source's own words. */
export async function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<T>((_, rej) => (t = setTimeout(() => rej(new Error(`timed out after ${ms}ms`)), ms)))])
  } finally {
    if (t) clearTimeout(t)
  }
}

export async function readFlow(symbol: string, readers: readonly { id: string; venue: string; measure: string; read: FlowReader }[] = FLOW_READERS, now = Date.now()): Promise<FlowResponse> {
  const hit = cache.get(symbol)
  if (hit && now - hit.at < FLOW_TTL_MS) return { ...hit.body, cached: true }
  const running = inflight.get(symbol)
  if (running) return running
  const p = (async () => {
    const sources = await Promise.all(
      readers.map(async (r): Promise<FlowSource[]> => {
        try {
          const out = await withDeadline(r.read(symbol), 6_000)
          if (out == null) return []
          return Array.isArray(out) ? out : [out]
        } catch (err) {
          return [{ id: r.id, venue: r.venue, measure: r.measure, usd: null, gap: `unread — ${err instanceof Error ? err.message : String(err)}`.slice(0, 80) }]
        }
      }),
    )
    const body: FlowResponse = { symbol, sources: sources.flat(), asOf: Date.now() }
    cache.set(symbol, { at: Date.now(), body })
    while (cache.size > FLOW_CACHE_MAX) cache.delete(cache.keys().next().value as string)
    return body
  })()
  inflight.set(symbol, p)
  try {
    return await p
  } finally {
    inflight.delete(symbol)
  }
}

/** The venue readers (lib/viz/flow-readers). Order = display order. */
export const FLOW_READERS: { id: string; venue: string; measure: string; read: FlowReader }[] = FLOW_READERS_LIVE
