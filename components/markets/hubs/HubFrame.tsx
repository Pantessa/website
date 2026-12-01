import type { ReactNode } from 'react'
import Link from 'next/link'
import Footer from '@/components/Footer'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import MarketsSide from '@/components/markets/shell/MarketsSide'
import WatchlistSlot from '@/components/markets/shell/WatchlistSlot'
import HlPerpsPrime from '@/components/markets/shell/HlPerpsPrime'
import { HL_PERPS_HANDOFF_GLOBAL, liveHlPerpNames } from '@/lib/charts'
import { MARKETS_HREF } from '@/lib/markets'
import '@/components/markets/hubs/hubs.css'

// The frame both hubs (/stocks, /perps) share: the markets shell the index
// and the symbol pages use (spine · main · the watchlist column · foot), so a
// hub reads as part of the site. Server-rendered; the rows are plain links.
//
// The venue's live perp table is handed to the browser the way `/` and
// /markets do (standing gotcha: a page listing markets only the LIVE table
// knows must hand it down, or React throws #418 on a warm server). The hub's
// own rows are server HTML and read nothing on the client, but the rail and
// the spine's chart doors call the sync resolver, so they get the same table.

export default function HubFrame({ crumb, jsonLd, children }: { crumb: string; jsonLd: string; children: ReactNode }) {
  const hlPerps = liveHlPerpNames()
  const hlHandoff = hlPerps ? `window.${HL_PERPS_HANDOFF_GLOBAL}=${JSON.stringify(hlPerps).replace(/</g, '\\u003c')}` : null
  return (
    <>
      {hlHandoff && <script dangerouslySetInnerHTML={{ __html: hlHandoff }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <HlPerpsPrime hlPerps={hlPerps}>
        <MarketsShell>
          <main className="mkt-frame__main hub" data-hub={crumb.toLowerCase()}>
            <nav className="hub__crumbs" aria-label="Breadcrumb">
              <ol>
                <li>
                  <Link href={MARKETS_HREF} prefetch={false}>Markets</Link>
                </li>
                <li aria-current="page">{crumb}</li>
              </ol>
            </nav>
            {children}
          </main>
          <MarketsSide label="Your watchlist">
            <WatchlistSlot />
          </MarketsSide>
          <div className="mkt-frame__foot">
            <Footer />
          </div>
        </MarketsShell>
      </HlPerpsPrime>
    </>
  )
}
