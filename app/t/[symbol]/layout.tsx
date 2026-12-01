import { HL_PERPS_HANDOFF_GLOBAL, isLiveOnlyHlPair, liveHlPerpNames, normalizeChartSymbol, resolveChartPair } from '@/lib/charts'

// The 404 for a symbol nothing lists is decided in proxy.ts (lib/asset-unlisted),
// before anything renders. It used to be a `notFound()` here (squad seo,
// 2026-11-30): the status was right, but a notFound() thrown outside a
// Suspense boundary fails React's server render, so Next sent its bare error
// document with no theme and no text (squad seo fix2, 2026-12-01). An address
// the proxy let through and no table charts gets the page's honest "not
// listed" card, 200 + noindex.
export default async function SymbolLayout({ children, params }: { children: React.ReactNode; params: Promise<{ symbol: string }> }) {
  const { symbol } = await params
  const norm = normalizeChartSymbol(symbol)
  const pair = await resolveChartPair(norm)
  // A perp only the venue's live table knows (ZK, GOLD, NVDAPERP…): hand the
  // listing to the browser HERE, in the shell, not from the page (review M1,
  // squad seo round 2). The page renders under loading.tsx and awaits the live
  // price (lib/asset-seo-live, up to 1.5 s on a cold cache); a handoff written
  // by the page then streams after the shell, the root-level readers (the ask
  // pill) hydrate against a cold table, and React throws #418. The layout
  // renders before that boundary and has just resolved the pair, so the table
  // is warm and the script lands in the first flush, ahead of hydration.
  // The page keeps HlPerpsPrime (soft navigation) and the stock-twin handoff
  // (read inside its own boundary, by components inside that boundary).
  const names = isLiveOnlyHlPair(pair) ? liveHlPerpNames() : null
  const handoff = names ? `window.${HL_PERPS_HANDOFF_GLOBAL}=${JSON.stringify(names).replace(/</g, '\\u003c')}` : null
  return (
    <>
      {handoff && <script data-hl-handoff="layout" dangerouslySetInnerHTML={{ __html: handoff }} />}
      {children}
    </>
  )
}
