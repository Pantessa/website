// The hero seat of the Checkout front (./CheckoutFront): the page's one h1, the doors, and the picture of a payment
// (./FrontFlow). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'
import FrontFlow from './FrontFlow'

export default function FrontHero({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec hf-sec--hero" id="front-hero" data-front-seat="front-hero" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">PANTESSA CHECKOUT</p>
        <h1 className="hf-h1">{stocks ? 'Accept stocks and USDC on your site.' : 'Accept USDC on your site.'}</h1>
        <FrontFlow stocks={stocks} />
      </div>
    </section>
  )
}
