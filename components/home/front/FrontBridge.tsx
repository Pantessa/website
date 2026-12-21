// A seat of the Checkout front (./CheckoutFront): the hinge from Checkout to the live market right below it
// (components/home/SplashClaim carries `id="market"`, CheckoutFront MARKET_ANCHOR). Two sentences and two doors: an anchor down, and a chart
// through SpineLink as the market's own hero does (a public page, so it stays a plain link for everyone).
// A server component with no client JavaScript. Words: ./copy-rest (REST_BRIDGE). Look: ./front-rest.css (`hfr-`).

import SpineLink from '@/components/SpineLink'
import type { FrontSeatProps } from './CheckoutFront'
import { REST_BRIDGE } from './copy-rest'
import './front-rest.css'

export default function FrontBridge({ stocks }: FrontSeatProps) {
  const symbol = stocks ? REST_BRIDGE.chartSymbol : REST_BRIDGE.chartSymbolPlain
  return (
    <section className="hf-sec hfr-bridge" id="front-bridge" data-front-seat="front-bridge" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap hfr-bridge__in">
        <div className="hfr-bridge__text">
          <p className="hf-label mono">{REST_BRIDGE.label}</p>
          <h2 className="hf-h2">{REST_BRIDGE.h2}</h2>
          <p className="hf-lede">
            {stocks ? REST_BRIDGE.bodyStocks : REST_BRIDGE.body} {REST_BRIDGE.more}
          </p>
        </div>
        <p className="hf-doors hfr-bridge__doors">
          <a href="#market" className="hf-door" data-journey="Front: bridge to market">
            {REST_BRIDGE.down} <span aria-hidden>↓</span>
          </a>
          <SpineLink href={`/t/${symbol}`} className="hf-door hf-door--quiet" prefetch={false} data-journey={`Front: bridge chart ${symbol}`}>
            {REST_BRIDGE.chartDoor} <span className="mono">{symbol}</span> <span aria-hidden>→</span>
          </SpineLink>
        </p>
      </div>
    </section>
  )
}
