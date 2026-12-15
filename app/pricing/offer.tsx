'use client'

// What a visitor from a Called it scan limit sees FIRST on /pricing (squad
// scan-gtm, lane pricing, 2026-12-01): what one more scan costs, the two ways
// to get answers with the scans each buys, the button, how to pay and where
// checkout returns. Every word comes from ./copy.ts, every number from the
// code's constants. The handle and the market were read from the validated
// way back on the server.

import { embeddedEnabled } from '@/lib/embedded-wallet'
import { scanOfferCopy } from './copy'
import { useCheckout } from './checkout'
import PayWithUsdc from '@/components/PayWithUsdc'

export default function ScanOffer({ back, backHref, handle, symbol, usdcOpen = false, usdcChain = 'Base', usdtChain = null }: { back: string; backHref: string; handle: string; symbol: string; usdcOpen?: boolean; usdcChain?: string; usdtChain?: string | null }) {
  const c = scanOfferCopy({ handle, symbol }, { emailAndGoogle: embeddedEnabled })
  // The plan cards below own the resume after sign-in: one island resumes, so a purchase can never start twice.
  const { note, buyButton } = useCheckout(back)
  return (
    <aside className="pricing__offer" data-pricing-offer aria-labelledby="pricing-offer-title">
      <span className="pricing__eyebrow mono">{c.eyebrow}</span>
      <h2 className="pricing__offertitle" id="pricing-offer-title">
        {c.title}
      </h2>
      <p className="pricing__offerlede">{c.free}</p>
      <p className="pricing__offerlede">{c.answer}</p>
      <div className="pricing__offerways">
        <article className="pricing__offerway pricing__offerway--lead">
          <span className="pricing__waytag mono">{c.packTag}</span>
          <h3 className="pricing__wayname">{c.packName}</h3>
          <p className="pricing__waybody">{c.packBody}</p>
          {buyButton({ kind: 'pack' }, c.packButton, true)}
          <PayWithUsdc open={usdcOpen} chainName={usdcChain} usdtChain={usdtChain} backHref={backHref} backLabel={`Go back to @${handle} on ${symbol}`} />
        </article>
        <article className="pricing__offerway">
          <span className="pricing__waytag mono">{c.plusTag}</span>
          <h3 className="pricing__wayname">{c.plusName}</h3>
          <p className="pricing__waybody">{c.plusBody}</p>
          {buyButton({ kind: 'plan', plan: 'plus', interval: 'month' }, c.plusButton, false)}
        </article>
      </div>
      {note && <p className="pricing__note mono">{note}</p>}
      <ul className="pricing__offerfine">
        {c.compare ? <li>{c.compare}</li> : null}
        <li>{c.pay}</li>
        <li>{c.after}</li>
      </ul>
      <a className="pricing__backlink" href={backHref} data-pricing-back>
        {c.backLink}
      </a>
    </aside>
  )
}
