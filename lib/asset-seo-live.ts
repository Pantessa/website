// ─────────────────────────────────────────────────────────────────────────
//  ASSET SEO, the live half — the numbers a /t/<symbol> page prints as TEXT
//  in its server HTML (squad seo, 2026-11-30): the last price and the day's
//  change, and for a perp the funding, the open interest and the venue's
//  maximum leverage. Server-only.
//
//  The rule (README, assets 2): a number is on the page only if the server
//  could read it NOW, quickly. Every read here is raced against a short
//  clock and fails soft to null — the page then prints no number, which is
//  better than a wrong or an old one. Every number carries the time it was
//  read (`at`), and the page prints that time beside it.
//
//  No new upstream:
//    · a coin, a stock and an index read lib/quotes readQuotes — the reader
//      behind /api/quotes, cached per symbol for 15 seconds;
//    · a perp reads Hyperliquid's `metaAndAssetCtxs` ONCE per dex per
//      PERP_TTL_MS (the call lib/quotes and lib/derivs-read already make).
//      One answer holds the mark, the day-ago price, the hourly funding, the
//      open interest and the max leverage of every market on the dex.
//      lib/derivs-read readDerivs returns the same `hl` block, but only
//      after it has also asked three other exchanges for series this page
//      does not draw, and only for the main book (a share's perp twin is on
//      the xyz dex); so the page asks the venue itself.
// ─────────────────────────────────────────────────────────────────────────

import type { AssetLive, ChangeBasis } from '@/lib/asset-seo'
import { chartUnitOf, type ChartPair } from '@/lib/charts'
import { readQuotes } from '@/lib/quotes'

/** How long the page waits on a live read before it renders without numbers. */
export const ASSET_LIVE_TIMEOUT_MS = 1_500
const PERP_TTL_MS = 30_000
const PERP_UPSTREAM_TIMEOUT_MS = 4_000

interface PerpRow {
  mark: number
  prevDay: number | null
  fundingHr: number | null
  oiUsd: number | null
  maxLeverage: number | null
}

const num = (x: unknown): number => (typeof x === 'string' || typeof x === 'number' ? Number(x) : NaN)

/** One dex's `metaAndAssetCtxs` answer as rows keyed by the venue's coin name ('HYPE', 'kPEPE', 'xyz:NVDA'). Pure — pinned on a recorded shape. */
export function perpRowsFrom(body: unknown): Map<string, PerpRow> {
  const out = new Map<string, PerpRow>()
  if (!Array.isArray(body) || body.length < 2) return out
  const universe = (body[0] as { universe?: unknown })?.universe
  const ctxs = body[1]
  if (!Array.isArray(universe) || !Array.isArray(ctxs)) return out
  universe.forEach((u, i) => {
    const row = u as { name?: unknown; maxLeverage?: unknown; isDelisted?: unknown }
    const c = ctxs[i] as Record<string, unknown> | undefined
    if (typeof row?.name !== 'string' || !c || row.isDelisted === true) return
    const mark = num(c.markPx)
    if (!(mark > 0)) return
    const prev = num(c.prevDayPx)
    const funding = num(c.funding)
    const oi = num(c.openInterest)
    const lev = num(row.maxLeverage)
    out.set(row.name, {
      mark,
      prevDay: prev > 0 ? prev : null,
      fundingHr: Number.isFinite(funding) ? funding : null,
      oiUsd: Number.isFinite(oi) && oi >= 0 ? oi * mark : null,
      maxLeverage: Number.isInteger(lev) && lev >= 1 ? lev : null,
    })
  })
  return out
}

type Dex = 'main' | string
const perpCache = new Map<Dex, { at: number; rows: Map<string, PerpRow> }>()
const perpInflight = new Map<Dex, Promise<{ at: number; rows: Map<string, PerpRow> }>>()

async function perpRows(dex: Dex): Promise<{ at: number; rows: Map<string, PerpRow> }> {
  const hit = perpCache.get(dex)
  if (hit && Date.now() - hit.at < PERP_TTL_MS) return hit
  const running = perpInflight.get(dex)
  if (running) return running
  const run = (async () => {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dex === 'main' ? { type: 'metaAndAssetCtxs' } : { type: 'metaAndAssetCtxs', dex }),
      signal: AbortSignal.timeout(PERP_UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`hyperliquid ${res.status}`)
    const rows = perpRowsFrom(await res.json())
    if (rows.size === 0) throw new Error('hyperliquid shape')
    const snap = { at: Date.now(), rows }
    perpCache.set(dex, snap)
    return snap
  })().finally(() => perpInflight.delete(dex))
  perpInflight.set(dex, run)
  return run
}

async function readPerp(pair: ChartPair): Promise<AssetLive | null> {
  const i = pair.pair.indexOf(':')
  const dex: Dex = i > 0 ? pair.pair.slice(0, i) : 'main'
  const snap = await perpRows(dex)
  const row = snap.rows.get(pair.pair)
  if (!row) return null
  const chg = row.prevDay ? row.mark - row.prevDay : null
  return {
    at: snap.at,
    last: row.mark,
    unit: chartUnitOf(pair),
    chg,
    chgPct: row.prevDay && chg !== null ? (chg / row.prevDay) * 100 : null,
    basis: '24h',
    feed: 'hyperliquid',
    perp: { fundingHr: row.fundingHr, oiUsd: row.oiUsd, maxLeverage: row.maxLeverage },
  }
}

async function readQuote(pair: ChartPair): Promise<AssetLive | null> {
  const { quotes } = await readQuotes([pair.symbol])
  const q = quotes[pair.symbol]
  if (!q || !(q.last > 0)) return null
  const basis: ChangeBasis = pair.source === 'index' ? (q.session === 'closed' ? 'index-closed' : 'index-open') : pair.source === 'robinhood' ? 'prev-close' : '24h'
  return { at: q.asOf, last: q.last, unit: chartUnitOf(pair), chg: Number.isFinite(q.chg) ? q.chg : null, chgPct: Number.isFinite(q.chgPct) ? q.chgPct : null, basis, feed: q.feed, perp: null }
}

/**
 * The page's live numbers, or null: the feed did not answer inside
 * `timeoutMs`, answered with nothing, or threw. Never throws. A read that
 * loses the race keeps running and fills the cache for the next request.
 */
export async function readAssetLive(pair: ChartPair | null | undefined, timeoutMs = ASSET_LIVE_TIMEOUT_MS): Promise<AssetLive | null> {
  if (!pair) return null
  const read = (pair.source === 'hyperliquid' ? readPerp(pair) : readQuote(pair)).catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined
  const clock = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    return await Promise.race([read, clock])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Test seam. */
export function resetAssetLiveCache(): void {
  perpCache.clear()
}
