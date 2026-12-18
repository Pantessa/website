'use client'

// The ways to pay for a link's buy, on the link's landing (lib/link-pay, 2026-12-18).
//
// A link that is a dollar buy on Base ("Buy $50 of ETH on Base") shows a connected wallet the same list Checkout's
// pay page shows (components/checkout/WaysToPay): what the link buys, then one row per holding that can pay for it.
// The SERVER reads the link's stored ask and the wallet (POST /api/intent-links/<slug>/ways); this sends the wallet's
// address and which rows are picked, nothing else.
//
// The list never stands between a visitor and the link. When it has nothing to add (the wallet could not be read,
// the link is not this kind, USDC on Base is the only way, or nothing the wallet holds can cover the buy) it calls
// `onSkip` and the landing runs exactly as it always has: the chat's own funding plan (lib/funding-plan) then says
// what it sees, and it reads holdings this list does not.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import WaysToPay, { type WaysAnswer, type WaysWords } from '@/components/checkout/WaysToPay'
import { waysWorthShowing } from '@/lib/link-pay/buy'

/** How long the first read may take before the landing stops waiting for it. */
const FIRST_READ_MS = 12_000

const BUY_WORDS: WaysWords = {
  reading: 'Reading what this wallet can pay with...',
  failed: 'The ways to pay could not be read just now. Nothing was sold.',
  nothingHead: 'less than this buy needs.',
  nothingTail: 'Nothing was sold.',
  directCost: (s) => `${s.signatures ?? 2} signatures, about ${s.minutes ?? 1} min`,
  lastStep: (a) => a.final ?? 'The buy this link asks for',
  thing: 'this buy',
  sumTail: '',
  startLabel: 'Convert and buy',
  shortTail: 'Pick more, or add USDC on Base. Nothing was sold.',
  startFailed: 'The conversion could not be started. Nothing was sold.',
}

export default function LinkWays({
  slug,
  payer,
  onDirect,
  onAsk,
  onSkip,
  ctaClassName,
  ctaStyle,
}: {
  slug: string
  payer: `0x${string}`
  /** USDC on Base is the way picked: run the link as it is. */
  onDirect: () => void
  /** Another way was started: the server's sentence, to run in the link's own runtime. */
  onAsk: (ask: string) => void
  /** The list has nothing to add: run the link the usual way. */
  onSkip: () => void
  ctaClassName: string
  ctaStyle?: CSSProperties
}) {
  const [first, setFirst] = useState<WaysAnswer | null>(null)
  const decided = useRef(false)
  const skip = useRef(onSkip)
  skip.current = onSkip

  useEffect(() => {
    const t = setTimeout(() => {
      if (decided.current) return
      decided.current = true
      skip.current()
    }, FIRST_READ_MS)
    return () => clearTimeout(t)
  }, [])

  const hear = (a: WaysAnswer | null) => {
    if (decided.current) return
    decided.current = true
    if (waysWorthShowing(a)) setFirst(a)
    else skip.current()
  }

  return (
    <div className="ilink-ways w-full max-w-md text-left" data-link-ways={first ? 'list' : 'reading'}>
      {first && (
        <p className="mono text-[12px] text-[color:var(--muted)]" data-link-buy>
          {first.final}. Paid in USDC on Base, from this wallet.
          {first.gas ? ` This wallet holds no ETH on ${first.gas.chain} for gas, so about $${first.gas.usd.toFixed(2)} of ETH is sent there first, from a holding on another chain.` : ''}
        </p>
      )}
      <WaysToPay endpoint={`/api/intent-links/${slug}/ways`} payer={payer} words={BUY_WORDS} onAsk={onAsk} onAnswer={hear} startClassName={`${ctaClassName} cko__pay`}>
        {first ? (
          <button type="button" className={`${ctaClassName} cko__pay`} style={ctaStyle} data-link-ways-direct onClick={onDirect}>
            Buy with USDC on Base
          </button>
        ) : null}
      </WaysToPay>
    </div>
  )
}
