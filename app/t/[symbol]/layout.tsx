import { notFound } from 'next/navigation'
import { HL_PERPS_HANDOFF_GLOBAL, chartSymbolByName, isLiveOnlyHlPair, liveHlPerpNames, normalizeChartSymbol, resolveChartPair } from '@/lib/charts'
import { hlPerpUniverseFresh } from '@/lib/hl-universe'
import { symbolStanding } from '@/lib/markets'

// A real 404 for a symbol nothing lists (squad seo, 2026-11-30).
//
// `/t/ZZZZNOTREAL` used to answer 200 with a "not listed" card: a soft 404,
// one for every string anyone could type. The page cannot fix that itself:
// it renders under the loading boundary beside it, and by then the response
// has started with a 200. A layout renders BEFORE that boundary, so a
// `notFound()` here is a 404 status on the wire.
//
// It answers 404 only when it KNOWS:
//   · nothing charts under the symbol, after the venue's live perp listing
//     has been asked (resolveChartPair), and
//   · it is not a household name the page redirects (`/t/bitcoin`), and
//   · it is not a token we know without a chart (a stablecoin, a feedless
//     listing: the honest 200 + noindex page stays), and
//   · the venue's listing is actually in hand. If Hyperliquid did not
//     answer, a perp it lists would look unknown here; that request falls
//     through to the page's "not listed" card (200, noindex) and is never a
//     404 for a market that exists.
export default async function SymbolLayout({ children, params }: { children: React.ReactNode; params: Promise<{ symbol: string }> }) {
  const { symbol } = await params
  const norm = normalizeChartSymbol(symbol)
  const pair = await resolveChartPair(norm)
  if (!pair && !chartSymbolByName(norm) && symbolStanding(norm) === 'unknown') {
    // A symbol no table could hold (empty, or longer than any listing) needs no venue to refuse.
    const shapeless = !norm || norm.length > 12
    if (shapeless || (hlPerpUniverseFresh('main') && hlPerpUniverseFresh('xyz'))) notFound()
  }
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
