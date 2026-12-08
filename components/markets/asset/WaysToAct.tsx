'use client'

// Every way to act on this symbol, as one picture (squad asset-page, lane
// `ways`). A seat for now: it draws the route table until the lane fills it.

import RouteTable from '@/components/markets/slots/RouteTable'
import type { ChartPair } from '@/lib/charts'

export type WaysToActProps = {
  symbol: string
  pair: ChartPair
  /** The page's act door: a sentence a native parser reads. */
  onAsk: (ask: string) => void
  /** The chart's last close. */
  last?: number | null
}

export default function WaysToAct({ symbol, pair, onAsk, last }: WaysToActProps) {
  return <RouteTable symbol={symbol} pair={pair} onAsk={onAsk} last={last ?? null} />
}
