// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontStart({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-start" data-front-seat="front-start" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">GET STARTED</p>
        <h2 className="hf-h2">Open an account.</h2>
      </div>
    </section>
  )
}
