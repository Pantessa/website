'use client'

// The X accounts scanned on this market, right under the chart (squad
// asset-page, lane `called`). A seat for now: the lane fills it.

export type ScannedStripProps = {
  symbol: string
  /** The chart is parked (a tab without it): the strip parks with it. */
  parked?: boolean
}

export default function ScannedStrip(_props: ScannedStripProps) {
  return null
}
