import { NextRequest, NextResponse } from 'next/server'
import { changePct24h, chartPairFor, type ChartTf } from '@/lib/charts'
import { MAX_CANDLES, WARMUP_BARS, resolveTf } from '@/lib/candles-server'
import { warmupBefore } from '@/lib/chart-indicators'
import { POOL_FEED, poolChainById, poolFeedChain, poolHasTf } from '@/lib/pool-feed'
import { loadPoolBefore, loadPoolWindow, resolvePool, type ResolvedPool } from '@/lib/pool-feed-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The chart's pool feed: the candles of one Uniswap v3 pool on the chain a
// limit drawn on the chart rests on (lib/pool-feed has the rules). The body
// has the keys /api/charts/candles answers with, so the chart's datafeed
// reads either, plus `pool` (which pool this is) and `feed: 'uniswap'`.
//
//   ?symbol=UNI&tf=1h            the newest window (+ `warmup` with &warmup=1)
//   ?symbol=UNI&tf=1h&before=<s> one older page: `older`, `exhausted`
//   &chain=<id>                  another chain a limit can rest on; default
//                                is the coin's own
//   ?symbol=UNI&info=1           no candles: is there a pool to draw (`pool`
//                                or null). The chart asks once per symbol to
//                                decide whether to offer the switch. It reads
//                                the chain only, never the data host.
//
// A good answer may be kept by the CDN for a short while: the data host
// allows about ten calls a minute, and one pool's candles are the same for
// every viewer. A miss is never kept.

const NO_STORE = { 'cache-control': 'no-store' }
const KEEP_WINDOW = { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=90' }
const KEEP_INFO = { 'cache-control': 'public, s-maxage=600, stale-while-revalidate=3600' }
const KEEP_PAGE = { 'cache-control': 'public, s-maxage=600, stale-while-revalidate=3600' }
const BEFORE_MIN = 1_230_768_000

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const symbolRaw = p.get('symbol') ?? ''
  if (!/^[A-Za-z0-9$._-]{1,16}$/.test(symbolRaw)) return NextResponse.json({ error: 'bad symbol' }, { status: 400 })
  const tf = resolveTf(p.get('tf') ?? '1h')
  const chainRaw = p.get('chain')
  if (chainRaw !== null && !poolChainById(/^\d{1,6}$/.test(chainRaw) ? Number(chainRaw) : null)) return NextResponse.json({ error: 'bad chain' }, { status: 400 })
  const pair = chartPairFor(symbolRaw)
  const symbol = pair?.symbol ?? symbolRaw.toUpperCase()
  const miss = (error: string, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ symbol, label: pair?.label ?? null, source: pair?.source ?? null, feed: POOL_FEED, tf, candles: [], pool: null, error, ...extra }, { headers: NO_STORE })
  const info = p.get('info') === '1'
  if (!pair || !poolFeedChain(pair.symbol)) return info ? NextResponse.json({ symbol, feed: POOL_FEED, pool: null }, { headers: KEEP_INFO }) : miss('no pool feed')
  if (!info && !poolHasTf(tf)) return miss('no such frame on a pool')

  let pool: ResolvedPool | null
  try {
    pool = await resolvePool(pair.symbol, chainRaw === null ? null : Number(chainRaw))
  } catch {
    return miss('feed unavailable')
  }
  if (info) return NextResponse.json({ symbol, feed: POOL_FEED, pool: pool?.info ?? null }, { headers: KEEP_INFO })
  if (!pool) return miss('no pool')

  const beforeRaw = p.get('before')
  if (beforeRaw !== null) return olderPage(pool, tf, beforeRaw)

  try {
    const { candles: all, stale } = await loadPoolWindow(pool, tf)
    if (!all.length) return miss('no pool candles', { pool: pool.info })
    const candles = all.slice(-MAX_CANDLES)
    const warmup = p.get('warmup') === '1' ? warmupBefore(all, candles, WARMUP_BARS) : null
    return NextResponse.json(
      {
        symbol: pair.symbol,
        label: pair.label,
        source: pair.source,
        feed: POOL_FEED,
        pool: pool.info,
        tf,
        candles,
        ...(warmup?.length ? { warmup } : {}),
        last: candles[candles.length - 1].c,
        changePct24h: changePct24h(candles),
        ...(stale ? { stale: true } : {}),
        asOf: Date.now(),
      },
      { headers: stale ? NO_STORE : KEEP_WINDOW },
    )
  } catch {
    return miss('feed unavailable', { pool: pool.info })
  }
}

async function olderPage(pool: ResolvedPool, tf: ChartTf, beforeRaw: string) {
  const before = /^\d{9,10}$/.test(beforeRaw) ? Number(beforeRaw) : NaN
  if (!(before >= BEFORE_MIN && before <= Math.floor(Date.now() / 1000) + 86_400)) return NextResponse.json({ error: 'bad before' }, { status: 400 })
  const head = { symbol: pool.pair.symbol, label: pool.pair.label, source: pool.pair.source, feed: POOL_FEED, pool: pool.info, tf, before }
  try {
    const page = await loadPoolBefore(pool, tf, before)
    return NextResponse.json({ ...head, older: page.older, exhausted: page.exhausted }, { headers: KEEP_PAGE })
  } catch {
    // Retryable: no `exhausted` key, so the chart asks again later.
    return NextResponse.json({ ...head, older: [], error: 'feed unavailable' }, { headers: NO_STORE })
  }
}
