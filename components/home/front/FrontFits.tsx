// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontFits({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-fits" data-front-seat="front-fits" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">WHERE IT FITS</p>
        <h2 className="hf-h2">Your own site, your own store.</h2>
      </div>
    </section>
  )
}
