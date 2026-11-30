import { NextResponse, type NextRequest } from 'next/server'
import { canonicalAssetSegment } from '@/lib/asset-seo-path'

// One address per asset page (squad seo, 2026-11-30): `/t/btc`, `/t/Btc` and
// `/t/ANT-PERP` answer 308 to `/t/BTC` and `/t/ANTPERP`, query kept, so a
// crawler and a shared link land on the one URL the canonical tag names.
//
// Why here and not in the page: `app/t/[symbol]/page.tsx` renders under a
// loading boundary, so by the time the page could call `permanentRedirect`
// the response has already started with a 200 (measured on production
// 2026-11-30: `/t/bitcoin` answers 200 and redirects in the browser). A
// redirect that must be a real status code has to happen before rendering.
// `next.config` redirects cannot change a path's case.
//
// It is spelling only (lib/asset-seo-path): no table is read and nothing is
// fetched, so it costs a regex per /t/ request and can never disagree with
// the page about which market an address means. The matcher keeps it off
// every other route.
export function proxy(request: NextRequest) {
  const match = /^\/t\/([^/]+)(\/.*)?$/.exec(request.nextUrl.pathname)
  if (!match) return NextResponse.next()
  const want = canonicalAssetSegment(match[1])
  if (!want) return NextResponse.next()
  const url = request.nextUrl.clone()
  url.pathname = `/t/${want}${match[2] ?? ''}`
  return NextResponse.redirect(url, 308)
}

export const config = { matcher: ['/t/:path*'] }
