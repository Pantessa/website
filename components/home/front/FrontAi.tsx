// A seat of the Checkout front (./CheckoutFront). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontAi({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-ai" data-front-seat="front-ai" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">ADD IT WITH AI</p>
        <h2 className="hf-h2">One line installs it.</h2>
      </div>
    </section>
  )
}
