'use client'

// AUTO TRADES on the Hyperliquid app page (squad hyper, lane `auto`). The
// seat: the Hyperliquid section places it; this lane fills it. Keep the
// exported props.

import type { SectionDensity } from '@/lib/apps-page'

export interface AutoTradesProps {
  /** The connected wallet (the Hyperliquid account). */
  address: string
  density: SectionDensity
  /** Hand a sentence to the chat docked beside the page. */
  onAsk: (text: string, opts?: { send?: boolean }) => void
}

export default function AutoTrades(_props: AutoTradesProps) {
  return null
}
