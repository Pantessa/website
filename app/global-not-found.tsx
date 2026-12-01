import type { Metadata } from 'next'
import { headers } from 'next/headers'
import RootLayout from './layout'
import NotFound from './not-found'
import UnlistedSymbol from '@/components/markets/seo/UnlistedSymbol'
import { UNLISTED_HEADER, unlistedFromHeader } from '@/lib/asset-unlisted'

export { viewport } from './layout'

// The 404 for an address no route matches (squad seo fix2, 2026-12-01;
// next.config `experimental.globalNotFound`). It is the site's own 404
// (app/not-found.tsx) inside the root layout, as before, with one addition:
// an asset address nothing lists. proxy.ts rewrites `/t/ZZZZNOTREAL` to an
// address no route matches and hands the symbol over in a request header
// (lib/asset-unlisted), so this page says "We don't list ZZZZNOTREAL." on the
// server, under the site's theme, with a 404.
//
// Why this file and not app/not-found.tsx: Next renders the root not-found
// into EVERY route's tree, so reading the request there made all 62 static
// pages dynamic (/, /story and the rest lost their CDN cache). This page is
// rendered only for an unmatched address. A notFound() thrown by a page
// still renders app/not-found.tsx, unchanged and static.

async function unlisted(): Promise<{ symbol: string | null } | null> {
  return unlistedFromHeader((await headers()).get(UNLISTED_HEADER))
}

export async function generateMetadata(): Promise<Metadata> {
  const u = await unlisted()
  if (!u) return { title: 'Page not found · Pantessa', robots: { index: false, follow: false } }
  return { title: u.symbol ? `${u.symbol} is not listed | Pantessa` : 'Not found | Pantessa', robots: { index: false, follow: true } }
}

export default async function GlobalNotFound() {
  const u = await unlisted()
  return <RootLayout>{u ? <UnlistedSymbol symbol={u.symbol} /> : <NotFound />}</RootLayout>
}
