// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontBridge({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-bridge" data-front-seat="front-bridge" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">THE MARKET</p>
        <h2 className="hf-h2">The same engine runs a live market.</h2>
      </div>
    </section>
  )
}
