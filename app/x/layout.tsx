import type { ReactNode } from 'react'
import MarketsFrame from '@/components/app-frame/MarketsFrame'
import '@/components/called/called-record.css'

// /x INSIDE THE APP (2026-12-10): every Called it page stands beside the
// spine; the X seat lights by path. Since the same day it rides the markets
// frame (components/app-frame/MarketsFrame): a guest gets the home's top bar
// (search and Sign in), someone in the app the markets layout (search bar on
// top, watchlist on the right).
export default function CalledLayout({ children }: { children: ReactNode }) {
  return <MarketsFrame>{children}</MarketsFrame>
}
