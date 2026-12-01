import { NextResponse, type NextRequest } from 'next/server'
import { canonicalAssetSegment } from '@/lib/asset-seo-path'
import { UNLISTED_HEADER, UNLISTED_REWRITE_PATH, unlistedSymbol } from '@/lib/asset-unlisted'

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
// The spelling is a regex (lib/asset-seo-path) and reads no table.
//
// A symbol nothing lists answers 404 from here too (squad seo fix2,
// 2026-12-01; lib/asset-unlisted has the rule and why the layout could not
// do it): the address is rewritten to one no route matches, so Next renders
// app/global-not-found.tsx (the site's 404 inside the root layout) on the
// server, themed, with a 404 status; the symbol rides in a request header.
// That part reads the chart tables, and for a symbol the static tables do not
// hold, the venue's live perp listing (one read per ten minutes per process). A sub-path
// (`/t/BTC/opengraph-image`) is never decided here. The matcher keeps all of
// it off every other route.
export async function proxy(request: NextRequest) {
  const match = /^\/t\/([^/]+)(\/.*)?$/.exec(request.nextUrl.pathname)
  if (!match) return NextResponse.next()
  const want = canonicalAssetSegment(match[1])
  if (want) {
    const url = request.nextUrl.clone()
    url.pathname = `/t/${want}${match[2] ?? ''}`
    return NextResponse.redirect(url, 308)
  }
  if (match[2]) return NextResponse.next()
  const unlisted = await unlistedSymbol(match[1])
  if (!unlisted) return NextResponse.next()
  const headers = new Headers(request.headers)
  headers.set(UNLISTED_HEADER, unlisted.symbol ?? '*')
  return NextResponse.rewrite(new URL(UNLISTED_REWRITE_PATH, request.url), { request: { headers } })
}

export const config = { matcher: ['/t/:path*'] }
