// A seat of the Checkout front (./CheckoutFront): where Checkout fits. Four fits as cards, then the live example.
// A server component with no client JavaScript. Words: ./copy-rest (REST_FITS). Look: ./front-rest.css (`hfr-`).
//
// Shopify and Airbnb are named in plain text with their limits, never with a logo of theirs. The live example is
// named and linked, with no figures about it. Nothing here is about paying with stocks, so it reads the same in
// both states.

import type { FrontSeatProps } from './CheckoutFront'
import { REST_FITS } from './copy-rest'
import './front-rest.css'

export default function FrontFits({ stocks }: FrontSeatProps) {
  const ex = REST_FITS.example
  return (
    <section className="hf-sec" id="front-fits" data-front-seat="front-fits" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{REST_FITS.label}</p>
        <h2 className="hf-h2">{REST_FITS.h2}</h2>
        <p className="hf-lede">{REST_FITS.lede}</p>

        <ul className="hfr-fits" role="list">
          {REST_FITS.cards.map((f) => (
            <li className="hfr-fit" key={f.tag}>
              <p className="hf-sub mono">{f.tag}</p>
              <h3 className="hf-h3 hfr-h3">{f.title}</h3>
              <p className="hfr-body">{f.body}</p>
            </li>
          ))}
        </ul>

        <div className="hfr-example sk-card">
          <div className="hfr-example__text">
            <p className="hf-sub hfr-tag--live mono">{ex.label}</p>
            <h3 className="hf-h3 hfr-h3">{ex.title}</h3>
            <p className="hfr-body">{ex.body}</p>
          </div>
          <div className="hfr-example__side">
            <a className="hf-door" href={ex.href} target="_blank" rel="noopener" data-journey="Front: open the example site">
              {ex.door} <span aria-hidden>↗</span>
            </a>
            <p className="hfr-fine">{ex.fine}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
