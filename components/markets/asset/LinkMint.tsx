'use client'

// "Buy $20 of <SYM>" as an intent link the visitor can share and earn on
// (squad asset-page, lane `share`). A seat for now: the lane fills it.

import type { ChartPair } from '@/lib/charts'

export type LinkMintProps = {
  symbol: string
  pair: ChartPair
  /** The chart's last close. */
  last?: number | null
}

export default function LinkMint(_props: LinkMintProps) {
  return null
}
