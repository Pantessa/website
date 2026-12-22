// A seat of the Checkout front (./CheckoutFront): the money. What a store receives and what it can do with it, that
// Pantessa never holds it, and when an order counts as paid; while stocks are on, a fourth row for a store that
// wants the shares themselves. Then the section's one button, and the two doors for a developer. A server component
// with no client JavaScript. Words: ./copy-rest (REST_TRUST). Look: ./front-rest.css (`hfr-`).
//
// The stock row is drawn only while `stocks` is true (lib/checkout/spec stockSourcesOn); without it the section
// still says everything it claims. The button opens a store (lib/checkout/start-path).

import LandingLink from '@/components/home/LandingLink'
import { STORE_START_PATH } from '@/lib/checkout/start-path'
import type { FrontSeatProps } from './CheckoutFront'
import { REST_TRUST } from './copy-rest'
import './front-rest.css'

export default function FrontTrust({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-trust" data-front-seat="front-trust" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap hfr-money">
        <div className="hfr-money__head">
          <p className="hf-label mono">{REST_TRUST.label}</p>
          <h2 className="hf-h2">{REST_TRUST.h2}</h2>
        </div>

        <ul className="hfr-list hfr-money__rows" role="list">
          {REST_TRUST.rows.map(([lead, body]) => (
            <li key={lead}>
              <span className="hfr-tick" aria-hidden />
              <div>
                <strong>{lead}</strong>
                <span>{body}</span>
              </div>
            </li>
          ))}
          {/* Receiving shares as they are: drawn only while the server lists stocks. */}
          {stocks ? (
            <li className="hfr-money__stocks">
              <span className="hfr-tick" aria-hidden />
              <div>
                <strong>{REST_TRUST.rowStocks[0]}</strong>
                <span>{REST_TRUST.rowStocks[1]}</span>
              </div>
            </li>
          ) : null}
        </ul>

        <div className="hfr-money__go">
          <p className="hf-go">
            <LandingLink href={STORE_START_PATH} prefetch={false} className="sk-btn" data-journey="Front: open a store, after the money">
              {REST_TRUST.go}
            </LandingLink>
            <span className="hf-go__note">{REST_TRUST.goNote}</span>
          </p>
          <p className="hf-doors hfr-money__doors">
            <LandingLink href={REST_TRUST.dev.href} className="hf-door" prefetch={false} data-journey="Front: developer guide">
              {REST_TRUST.dev.label} <span aria-hidden>→</span>
            </LandingLink>
            <LandingLink href={REST_TRUST.docs.href} className="hf-door hf-door--quiet" prefetch={false} data-journey="Front: API reference">
              {REST_TRUST.docs.label} <span aria-hidden>→</span>
            </LandingLink>
          </p>
        </div>
      </div>
    </section>
  )
}
