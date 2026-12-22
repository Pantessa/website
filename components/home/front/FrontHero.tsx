// The hero seat of the Checkout front (./CheckoutFront): the label, the page's ONE h1, one sentence, the one button
// and what it asks of you, what a buyer can pay with, a quiet way down to the market, and beside them (under them
// on a phone) the picture of one payment (./FrontFlow).
//
// A server component: every word is in the HTML. The button opens a store: it goes to the start page
// (lib/checkout/start-path), a public page, so it is a plain link for everyone. The quiet door is an anchor on
// this page. `stocks` chooses the headline, the sentence and the marks; nothing else here names a stock.

import LandingLink from '@/components/home/LandingLink'
import { STORE_START_PATH } from '@/lib/checkout/start-path'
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
          <p className="hf-lede hfh__lede">{stocks ? HERO_COPY.ledeStocks : HERO_COPY.lede}</p>
          <div className="hfh__doors">
            <LandingLink href={STORE_START_PATH} prefetch={false} className="sk-btn hfh__go" data-journey="Front hero: start">
              {HERO_COPY.go}
            </LandingLink>
            <a href="#front-start" className="hf-door hfh__how" data-journey="Front hero: how">
              {HERO_COPY.how} <span aria-hidden>↓</span>
            </a>
          </div>
          <p className="hfh__note">{HERO_COPY.goNote}</p>
          {/* What a buyer can pay with: the marks are decoration, the sentence beside them says the same thing. */}
          <p className="hfh__pay">
            <span className="hfh__paylabel mono">{HERO_COPY.payLabel}</span>
            <span className="hfh__marks" aria-hidden>
              {pay.marks.map((src) => (
                <img key={src} src={src} alt="" width={40} height={40} className="hfh__mark" loading="eager" decoding="async" />
              ))}
            </span>
            <span className="hfh__paytext">{pay.text}</span>
          </p>
        </div>
        <FrontFlow stocks={stocks} />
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
