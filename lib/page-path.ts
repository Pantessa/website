'use client'

// The page's pathname, the same on the server and in the browser.
//
// On Vercel the home page is cached (ISR, `revalidate = 60`) and re-rendered
// in the background under the route's internal name: `usePathname()` answers
// `/index` on the server, and the page's own flight data says so
// (`"c":["","index"]`). The browser hydrates the same HTML at `/`. Every
// pathname test then disagrees: the server drew the brochure nav and the ask
// pill (`isMarketsPath('/index')` is false), the browser drew neither, React
// threw #418 and discarded the whole server render on every load of `/`
// (measured on production 2026-12-08; a local `next start` renders `/`, so no
// local gate could see it).
//
// So nothing in the app reads Next's hook directly: it reads this one, which
// answers `/` for `/index`. No route here is named `/index`. The harness pins
// that this file is the only importer of `usePathname` from next/navigation.

import { usePathname as useNextPathname } from 'next/navigation'

/** `/index` (the home route's internal name on the server) is `/`. PURE. */
export function normalizePagePath<T extends string | null>(pathname: T): T {
  return (pathname === '/index' ? '/' : pathname) as T
}

/** Next's `usePathname`, with the home route read as `/` on the server too. */
export function usePathname(): ReturnType<typeof useNextPathname> {
  return normalizePagePath(useNextPathname())
}
