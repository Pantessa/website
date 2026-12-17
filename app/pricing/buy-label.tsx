// A buy button's label on the pack card: "Buy $10", then the mark of how it is paid (a card, USDC, USDT).
// The mark is a picture, so the words it stands for ("by card", "in USDC") stay in the label for a screen reader,
// off screen. The price is one string, so the served page reads "Buy $10" unbroken.

import type { ReactNode } from 'react'

export function BuyLabel({ usd, how, children }: { usd: number; how: string; children: ReactNode }) {
  return (
    <>
      <span>
        {`Buy $${usd}`}
        <span className="sr-only">{` ${how}`}</span>
      </span>
      <span className="pricing__paymark" aria-hidden="true">
        {children}
      </span>
    </>
  )
}

/** A token's mark from the vendored set in /public/tokens. */
export function TokenMark({ symbol }: { symbol: 'USDC' | 'USDT' }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/tokens/${symbol}.svg`} alt="" width={22} height={22} />
}
