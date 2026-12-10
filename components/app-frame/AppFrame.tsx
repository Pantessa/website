import type { ReactNode } from 'react'
import AppSpine from '@/components/AppSpine'
import { FRAME_ATTR, SCROLL_ATTR } from '@/lib/phone-shell'

// THE APP FRAME FOR A READING PAGE (2026-12-10, Nate: /x first, then "same
// always app mode for docs … add the left side bar so it's easy to get back
// and remove the header", and the blog with it). The spine stands beside the
// page the way it stands beside /markets (MarketsShell), and the brochure nav
// returns null on these paths (components/Navigation). Same phone-frame
// contract (app/native-shell.css): this wrapper is the frame, the column
// beside the spine is its ONE scroller, the spine's bar is the last row.
// The page keeps its own layout, <main> and footer inside the column. Each
// seat lights by path (AppSpine), so `surface` stays 'markets' for the gate:
// every page that mounts this is public (lib/app-entry isPublicAppPath).
export default function AppFrame({ children }: { children: ReactNode }) {
  const frame = { [FRAME_ATTR]: '' }
  const scroll = { [SCROLL_ATTR]: '' }
  return (
    <div className="mkt-shell appframe" {...frame}>
      <AppSpine surface="markets" />
      <div className="appframe__col" {...scroll}>
        {children}
      </div>
    </div>
  )
}
