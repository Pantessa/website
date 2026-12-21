// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontLink({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-link" data-front-seat="front-link" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">NO CODE</p>
        <h2 className="hf-h2">Make a pay link.</h2>
      </div>
    </section>
  )
}
