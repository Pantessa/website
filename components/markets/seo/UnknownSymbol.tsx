'use client'

import { usePathname } from 'next/navigation'
import SymbolPage from '@/components/markets/shell/SymbolPage'
import { normalizeChartSymbol } from '@/lib/charts'

// The body of the /t 404 (app/t/not-found.tsx): the cockpit's own "We don't
// list X" card, search and three picks, with the address's symbol in it. A
// not-found file is handed no params, so the symbol is read off the path
// (the same on the server render and in the browser).
export default function UnknownSymbol() {
  const segment = (usePathname() ?? '').split('/')[2] ?? ''
  let raw = segment
  try {
    raw = decodeURIComponent(segment)
  } catch {
    /* spelled as it came */
  }
  // No table holds a symbol longer than twelve characters; the card prints what could be one.
  return <SymbolPage symbol={normalizeChartSymbol(raw).slice(0, 12)} />
}
