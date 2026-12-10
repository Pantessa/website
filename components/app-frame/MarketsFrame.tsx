import type { ReactNode } from 'react'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import MarketsSide from '@/components/markets/shell/MarketsSide'
import WatchlistSlot from '@/components/markets/shell/WatchlistSlot'
import { SymbolSearchTrigger } from '@/components/markets/search/SymbolSearch'
import AppUserSync from '@/components/app-frame/AppUserSync'
import { APP_USER_BOOTSTRAP } from '@/lib/app-user-posture'
import { SPLASH } from '@/lib/markets-copy'
import './markets-frame.css'

// THE MARKETS FRAME FOR A READING PAGE (2026-12-10, Nate on /x: "add the
// search, sign in bar we have on logout mode on home. and when logged in …
// show them like they are logged in on markets with full search on top and
// watchlist and things on right"). The page rides the same grid as /markets
// (MarketsShell + MarketsSide), with its own content where the boards go:
//
//   - a GUEST (no `data-app-user`, lib/app-user-posture) sees the home's top
//     bar across the page: the eyebrow on the left, the one search field and
//     Sign in on the right. No rail, the page full width.
//   - SOMEONE IN THE APP sees /markets: the full search bar over the page,
//     the strip (search, bell, account) and the watchlist docked on the right.
//
// Both are in the HTML; ./markets-frame.css picks one. The page keeps its own
// <main> and footer inside the column, so the column is a div.
export default function MarketsFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: APP_USER_BOOTSTRAP }} />
      <AppUserSync />
      <MarketsShell frameClass="mkt-frame--page">
        <div className="mkt-frame__main mkt-frame__main--page">
          <div className="mkt-frame__bar mkt-frame__bar--page">
            <SymbolSearchTrigger variant="bar" />
          </div>
          {children}
        </div>
        <MarketsSide
          label="Your watchlist"
          lead={
            <p className="mkt-page-eyebrow mono">
              <b>{SPLASH.eyebrow[0]}</b> <span>{SPLASH.eyebrow[1]}</span>
            </p>
          }
        >
          <WatchlistSlot />
        </MarketsSide>
      </MarketsShell>
    </>
  )
}
