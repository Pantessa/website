// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontTrust({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-trust" data-front-seat="front-trust" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">THE HARD PART</p>
        <h2 className="hf-h2">We do the conversion and the checks.</h2>
      </div>
    </section>
  )
}
