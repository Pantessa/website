import type { ReactNode } from 'react'
import AppSpine from '@/components/AppSpine'
import { FRAME_ATTR, SCROLL_ATTR } from '@/lib/phone-shell'
import '@/components/called/called-record.css'

// /x INSIDE THE APP (2026-12-10, Nate: "put our X page, remove the top bar
// and make it so it's like inside the app"). Every Called it page (the door,
// an account, a record, the leaderboard) stands beside the app's spine the
// way /markets does: the brochure nav returns null on these paths
// (components/Navigation → isCalledPath) and the spine's X seat lights by
// path. Same frame contract as MarketsShell (app/native-shell.css): the
// wrapper is the phone frame, the column beside the spine is its ONE
// scroller, and the pages keep their own <main> and footer inside it.
export default function CalledLayout({ children }: { children: ReactNode }) {
  const frame = { [FRAME_ATTR]: '' }
  const scroll = { [SCROLL_ATTR]: '' }
  return (
    <div className="mkt-shell xshell" {...frame}>
      <AppSpine surface="markets" />
      <div className="xshell__frame" {...scroll}>
        {children}
      </div>
    </div>
  )
}
