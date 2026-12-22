// "How it works": the second seat of the Checkout front (./CheckoutFront).
//
// It answers two questions in order. How would I use it: two ways, side by side, a pay link with no website and no
// code, or a pay button on a site (that one has a door to /checkout, where a developer's steps live). What would I
// have to do: the four steps that open a store and make a first link, each with a small drawing of that real screen
// (./StartShots). ./StartSteps shows one at a time: it plays once, rests, and every step is a press away.
//
// Under the steps, one press opens a try-it (./LinkTry): type what a payment is for and how much, and see the link
// and the page a buyer opens. It is a PREVIEW drawn in the browser and says so: nothing is saved, nothing is sent.
// Its limits are read from lib/checkout here, on the server, so the preview cannot drift from the code.
//
// A server component: every word, all four drawings and the try-it's first drawing are in the HTML. The one filled
// button opens a store (lib/checkout/start-path).

import LandingLink from '@/components/home/LandingLink'
import { TITLE_MAX } from '@/lib/checkout/link-spec'
import { MAX_ORDER_CENTS, MIN_ORDER_CENTS } from '@/lib/checkout/spec'
import { STORE_START_PATH } from '@/lib/checkout/start-path'
import type { FrontSeatProps } from './CheckoutFront'
import LinkTry from './LinkTry'
import StartSteps from './StartSteps'
import { ShotDoor, ShotLink, ShotName, ShotPayout } from './StartShots'
import { EXAMPLE_SHOP, LINK, LINK_TRY_WORDS, START, START_STEPS, linkRangeLine } from './copy-start'
import './front-start.css'
import './front-link.css'

/** A store's name is 2 to 60 characters (lib/checkout/spec merchantNameOf). */
const NAME_MAX = 60
const dollars = (cents: number) => (cents / 100).toLocaleString('en-US')

export default function FrontStart({ stocks }: FrontSeatProps) {
  const steps = START_STEPS.map((s) => ({ key: s.key, title: s.title, body: stocks && s.bodyStocks ? `${s.body} ${s.bodyStocks}` : s.body }))
  const range = linkRangeLine(dollars(MIN_ORDER_CENTS), dollars(MAX_ORDER_CENTS))
  return (
    <section className="hf-sec" id="front-start" data-front-seat="front-start" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{START.label}</p>
        <h2 className="hf-h2">{START.h2}</h2>
        <p className="hf-lede">{START.lede}</p>

        <ul className="hfs-ways" role="list">
          <li className="hfs-way hfs-way--lead">
            <p className="hf-sub hfs-way__tag mono">{START.link.tag}</p>
            <h3 className="hf-h3">{START.link.title}</h3>
            <p className="hfs-way__body">{START.link.body}</p>
            <p className="hfs-way__fits">{START.link.fits}</p>
          </li>
          <li className="hfs-way">
            <p className="hf-sub hfs-way__tag mono">{START.site.tag}</p>
            <h3 className="hf-h3">{START.site.title}</h3>
            <p className="hfs-way__body">{START.site.body}</p>
            <LandingLink href={START.site.href} prefetch={false} className="hf-door hfs-way__door" data-journey="Front: how a developer adds it">
              {START.site.door} <span aria-hidden>→</span>
            </LandingLink>
          </li>
        </ul>

        <h3 className="hf-sub hfs-head mono">{START.stepsHead}</h3>
        <StartSteps steps={steps} label={START.stepsLabel} replay={START.replay} caption={START.caption} shots={[<ShotDoor key="signin" />, <ShotName key="name" />, <ShotPayout key="payout" />, <ShotLink key="link" />]} />

        <p className="hf-go">
          <LandingLink href={STORE_START_PATH} prefetch={false} className="sk-btn" data-journey="Front: open a store">
            {START.door}
          </LandingLink>
          <span className="hf-go__note">{START.doorNote}</span>
        </p>

        {/* The try-it is in the HTML either way; closed, it costs the page one line. */}
        <details className="hfs-try">
          <summary className="hf-door hfs-try__show" data-journey="Front: try a pay link">
            {START.tryShow} <span aria-hidden>↓</span>
          </summary>
          <LinkTry words={LINK_TRY_WORDS} shop={EXAMPLE_SHOP} range={range} minCents={MIN_ORDER_CENTS} maxCents={MAX_ORDER_CENTS} titleMax={TITLE_MAX} nameMax={NAME_MAX} stocks={stocks} />
          <p className="hfl-caption">
            {LINK.caption} {stocks ? LINK.nextStocks : LINK.next}
          </p>
        </details>
      </div>
    </section>
  )
}
