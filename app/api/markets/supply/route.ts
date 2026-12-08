// GET /api/markets/supply?symbol=HYPE&last=59.27 — circulating supply for the
// symbol header's market cap (lib/market-cap). Public, no wallet. Keyless
// CoinGecko through lib/called-it/supply (cached a day per symbol); `last` is
// the chart's live price, and a coin whose CoinGecko price disagrees with it
// answers `supply: null`, so the header shows no cap rather than a wrong one.
// Never 500s: no answer is `supply: null`.
import { NextRequest, NextResponse } from 'next/server'
import { circulatingSupply } from '@/lib/called-it/supply'
import { chartPairFor } from '@/lib/charts'
import { marketCapEligible } from '@/lib/market-cap'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('symbol') ?? ''
  const last = Number(req.nextUrl.searchParams.get('last'))
  if (!/^[A-Za-z0-9]{1,15}$/.test(raw) || !(last > 0) || !Number.isFinite(last)) {
    return NextResponse.json({ error: 'symbol and a positive last are required' }, { status: 400, headers: { 'cache-control': 'no-store' } })
  }
  const pair = chartPairFor(raw)
  const symbol = pair?.symbol ?? raw.toUpperCase()
  const supply = marketCapEligible(pair) ? await circulatingSupply(symbol, last) : null
  return NextResponse.json(
    { symbol, supply, source: supply ? 'CoinGecko' : null },
    { headers: { 'cache-control': supply ? 'public, max-age=600, stale-while-revalidate=3600' : 'public, max-age=120' } },
  )
}
