import { claimCardImage, CLAIM_CARD_SIZE } from '@/lib/og-claim-card'
import { CREATOR_FEE_SPLIT, SWAP_FEE_PCT } from '@/lib/fees'
import { SCAN_NUMBERS } from './copy'

// Social card for /pricing (og:image + twitter:image via ./twitter-image.tsx).
// Before this file the page unfurled as a bare headline: its own openGraph
// block replaced the root's, and no picture rode along. The card is the
// pricing page in six rows, every figure read from lib/fees, lib/plans and
// lib/called-it/spec (through ./copy.ts). It lists the two things that have a
// meter (chat answers, scans), so it no longer says "no meters".

export const runtime = 'nodejs'
export const alt = `Pantessa pricing: looking is free, a trade costs ${SWAP_FEE_PCT}, taken inside the trade you sign.`
export const size = CLAIM_CARD_SIZE
export const contentType = 'image/png'

export default function Image() {
  return claimCardImage({
    tag: 'PRICING',
    eyebrow: ['NO SUBSCRIPTION TO LOOK'],
    line1: 'Looking is free.',
    line2: `Trading is ${SWAP_FEE_PCT}.`,
    under: ['TAKEN INSIDE THE TRADE YOU SIGN', 'YOUR WALLET SIGNS'],
    tableTitle: 'THE PRICE LIST',
    tableNote: 'NO FEE TO LOOK',
    rows: [
      { label: 'Charts, watchlists, alerts', value: '$0', strong: true },
      { label: 'A trade you sign', value: SWAP_FEE_PCT },
      { label: 'A Called it scan, every day', value: `${SCAN_NUMBERS.freePerDay} free` },
      { label: 'Chat answers, every day', value: `up to ${SCAN_NUMBERS.tasteDaily} free` },
      { label: `Plus, ${SCAN_NUMBERS.plusAnswers} more answers`, value: `$${SCAN_NUMBERS.plusUsd} / mo` },
      { label: 'Share a link, earn', value: `${Math.round(CREATOR_FEE_SPLIT * 100)}% of the fee`, strong: true },
    ],
    foot: 'ONE SPLIT, EVERY ACCOUNT',
    path: '/pricing',
  })
}
