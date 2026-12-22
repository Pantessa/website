// "Make a pay link": the fourth seat of the Checkout front (./CheckoutFront).
//
// A try-it. The visitor types what a payment is for and how much, and sees the link as their dashboard would list it
// and the page a buyer would open (./LinkTry). It is a PREVIEW drawn in the browser, and says so: nothing is saved,
// nothing is sent, no link is made. The door goes to the dashboard, where a real one is made.
//
// It shows only what a real link has (lib/checkout/link-spec, the dashboard's link form, components/checkout/
// OpenPayLink): a title, a fixed amount in dollars or euros or none, one payment or many. The limits are read from
// lib/checkout here, on the server, and handed down, so the preview cannot drift from the code. The drawn page's
// sentences are the real page's own (components/checkout/link/words), and it names stocks among the ways to pay only
// when the server lists them (`stocks`).
//
// A server component: the heading, the facts and the door are in the HTML, and so is the try-it's first drawing.

import LandingLink from '@/components/home/LandingLink'
import { TITLE_MAX } from '@/lib/checkout/link-spec'
import { MAX_ORDER_CENTS, MIN_ORDER_CENTS } from '@/lib/checkout/spec'
import type { FrontSeatProps } from './CheckoutFront'
import LinkTry from './LinkTry'
import { EXAMPLE_SHOP, LINK, LINK_FACTS, LINK_TRY_WORDS, linkRangeLine } from './copy-start'
import './front-link.css'

/** A merchant's name is 2 to 60 characters (lib/checkout/spec merchantNameOf). */
const NAME_MAX = 60
const dollars = (cents: number) => (cents / 100).toLocaleString('en-US')

export default function FrontLink({ stocks }: FrontSeatProps) {
  const range = linkRangeLine(dollars(MIN_ORDER_CENTS), dollars(MAX_ORDER_CENTS))
  return (
    <section className="hf-sec" id="front-link" data-front-seat="front-link" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{LINK.label}</p>
        <h2 className="hf-h2">{LINK.h2}</h2>
        <p className="hf-lede">{LINK.lede}</p>
        <LinkTry words={LINK_TRY_WORDS} shop={EXAMPLE_SHOP} range={range} minCents={MIN_ORDER_CENTS} maxCents={MAX_ORDER_CENTS} titleMax={TITLE_MAX} nameMax={NAME_MAX} stocks={stocks} />
        <p className="hfl-caption">
          {LINK.caption} {stocks ? LINK.nextStocks : LINK.next}
        </p>
        <dl className="hfl-facts">
          {LINK_FACTS.map(([t, d]) => (
            <div key={t} className="hfl-fact">
              <dt>{t}</dt>
              <dd>{d.replace('{range}', range)}</dd>
            </div>
          ))}
        </dl>
        <p className="hf-go">
          <LandingLink href="/dashboard/checkout" prefetch={false} className="sk-btn" data-journey="Front: make a real link">
            {LINK.door}
          </LandingLink>
          <span className="hf-go__note">{LINK.doorNote}</span>
        </p>
      </div>
    </section>
  )
}
