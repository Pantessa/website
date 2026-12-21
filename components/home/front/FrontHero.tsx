// The hero seat of the Checkout front (./CheckoutFront): the label, the page's ONE h1, one sentence, two doors,
// three facts, a quiet way down to the market, and beside them (under them on a phone) the picture of one payment (./FrontFlow).
//
// A server component: every word is in the HTML. The primary door leads into the signed-in app, so it is a
// LandingLink (the unified sign-in door for a signed-out visitor, engineering rule 6). The quiet door is an anchor
// on this page. `stocks` chooses the headline; nothing else here names a stock.

import LandingLink from '@/components/home/LandingLink'
import type { FrontSeatProps } from './CheckoutFront'
import FrontFlow from './FrontFlow'
import { HERO_COPY } from './copy-hero'
import './front-hero.css'

export default function FrontHero({ stocks }: FrontSeatProps) {
  const h1 = stocks ? HERO_COPY.h1Stocks : HERO_COPY.h1
  const pay = stocks ? HERO_COPY.payStocks : HERO_COPY.pay
  return (
    <section className="hf-sec hf-sec--hero hfh-sec" id="front-hero" data-front-seat="front-hero" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap hfh">
        <div className="hfh__text">
          <p className="hf-label mono">{HERO_COPY.label}</p>
          <h1 className="hf-h1 hfh__h1">
            {h1.before}
            <span className="hfh__lead">{h1.lead}</span>
            {h1.after}
          </h1>
          <p className="hf-lede hfh__lede">{HERO_COPY.lede}</p>
          <div className="hfh__doors">
            <LandingLink href="/dashboard/checkout" prefetch={false} className="sk-btn hfh__go" data-journey="Front hero: start">
              {HERO_COPY.go}
            </LandingLink>
            <a href="#front-start" className="hf-door hfh__how" data-journey="Front hero: how">
              {HERO_COPY.how} <span aria-hidden>↓</span>
            </a>
          </div>
          {/* What a buyer can pay with: the marks are decoration, the sentence beside them says the same thing. */}
          <p className="hfh__pay">
            <span className="hfh__paylabel mono">{HERO_COPY.payLabel}</span>
            <span className="hfh__marks" aria-hidden>
              {pay.marks.map((src) => (
                <img key={src} src={src} alt="" width={28} height={28} className="hfh__mark" loading="eager" decoding="async" />
              ))}
            </span>
            <span className="hfh__paytext">{pay.text}</span>
          </p>
        </div>
        {/* Between the doors and the facts in the HTML, so on a phone the picture comes before the fine print. */}
        <FrontFlow stocks={stocks} />
        <ul className="hfh__facts">
          {HERO_COPY.facts.map(([term, rest]) => (
            <li key={term} className="hfh__fact">
              <b>{term}</b>
              <span>{rest}</span>
            </li>
          ))}
        </ul>
        {/* The market the page has always been is under the front: one quiet way straight to it. */}
        <p className="hfh__market">
          <a href="#market" className="hf-door hf-door--quiet" data-journey="Front hero: to the market">
            {HERO_COPY.market} <span aria-hidden>↓</span>
          </a>
        </p>
      </div>
    </section>
  )
}
