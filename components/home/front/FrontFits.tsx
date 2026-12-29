// A seat of the Checkout front (./CheckoutFront): who it is for. Three kinds of people a reader can recognise
// themselves in, as three cells. A server component with no client JavaScript. Words: ./copy-rest (REST_FITS).
// Look: ./front-rest.css (`hfr-`).
//
// No business is named and none is counted. `stocks` chooses the heading; the cells name no stock.

import type { FrontSeatProps } from './CheckoutFront'
import { REST_FITS } from './copy-rest'
import './front-rest.css'

export default function FrontFits({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-fits" data-front-seat="front-fits" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{REST_FITS.label}</p>
        <h2 className="hf-h2">{stocks ? REST_FITS.h2Stocks : REST_FITS.h2}</h2>

        <ul className="hfr-fits" role="list">
          {REST_FITS.cards.map((f) => (
            <li className="hfr-fit" key={f.tag}>
              <p className="hf-sub mono">{f.tag}</p>
              <h3 className="hf-h3 hfr-h3">{f.title}</h3>
              <p className="hfr-body">{f.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
