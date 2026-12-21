// The picture of one payment, start to paid (the hero's animation). Empty until its lane fills it; the props stay.

import type { FrontSeatProps } from './CheckoutFront'

export default function FrontFlow({ stocks }: FrontSeatProps) {
  return <div data-front-flow data-stocks={stocks ? 'on' : 'off'} />
}
