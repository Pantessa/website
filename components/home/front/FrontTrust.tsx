// A seat of the Checkout front (./CheckoutFront): the hard part is Pantessa's. Two columns of three rows, what
// Pantessa takes on and what the design rules out; while stocks are on, a third band for the two ways a stock pays;
// then the doors to the reference. A server component with no client
// JavaScript. Words: ./copy-rest (REST_TRUST). Look: ./front-rest.css (`hfr-`).
//
// The two stock rows are drawn only while `stocks` is true (lib/checkout/spec stockSourcesOn); without them the
// section still says everything it claims. Docs are public pages, so the doors are LandingLinks (plain links).

import LandingLink from '@/components/home/LandingLink'
import type { FrontSeatProps } from './CheckoutFront'
import { REST_TRUST } from './copy-rest'
import './front-rest.css'

export default function FrontTrust({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-trust" data-front-seat="front-trust" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{REST_TRUST.label}</p>
        <h2 className="hf-h2">{REST_TRUST.h2}</h2>
        <p className="hf-lede">{REST_TRUST.lede}</p>

        <div className="hfr-cols">
          <div className="hfr-col">
            <h3 className="hf-sub hfr-col__h mono">{REST_TRUST.takesLabel}</h3>
            <ol className="hfr-list" role="list">
              {REST_TRUST.takes.map(([lead, body], i) => (
                <li key={lead}>
                  <span className="hfr-num mono" aria-hidden>{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{lead}</strong>
                    <span>{body}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="hfr-col">
            <h3 className="hf-sub hfr-col__h mono">{REST_TRUST.rulesLabel}</h3>
            <ul className="hfr-list" role="list">
              {REST_TRUST.rules.map(([lead, body]) => (
                <li key={lead}>
                  <span className="hfr-tick" aria-hidden />
                  <div>
                    <strong>{lead}</strong>
                    <span>{body}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Paying with stocks: drawn only while the server lists them. The numbers carry on from the first column. */}
        {stocks ? (
          <div className="hfr-col hfr-col--stocks">
            <h3 className="hf-sub hfr-col__h mono">{REST_TRUST.stocksLabel}</h3>
            <ol className="hfr-list hfr-list--pair" role="list" start={REST_TRUST.takes.length + 1}>
              {REST_TRUST.takesStocks.map(([lead, body], i) => (
                <li key={lead}>
                  <span className="hfr-num mono" aria-hidden>{String(REST_TRUST.takes.length + i + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{lead}</strong>
                    <span>{body}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        <p className="hf-doors">
          <LandingLink href={REST_TRUST.docs.href} className="hf-door" prefetch={false} data-journey="Front: trust reference">
            {REST_TRUST.docs.label} <span aria-hidden>→</span>
          </LandingLink>
          <LandingLink href={REST_TRUST.agents.href} className="hf-door hf-door--quiet" prefetch={false} data-journey="Front: trust for agents">
            {REST_TRUST.agents.label} <span aria-hidden>→</span>
          </LandingLink>
        </p>
      </div>
    </section>
  )
}
