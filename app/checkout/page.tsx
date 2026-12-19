import type { Metadata } from 'next'
import Link from 'next/link'
import Footer from '@/components/Footer'
import SpineLink from '@/components/SpineLink'
import { pageMeta } from '@/lib/page-meta'
import { SITE_CARD } from '@/lib/og-defaults'
import { SITE_URL } from '@/lib/site-url'
import { stockSourcesOn } from '@/lib/checkout/spec'
import {
  CHECKOUT_AI_PROMPT,
  CHECKOUT_CURL,
  CHECKOUT_DESCRIPTION,
  CHECKOUT_EXAMPLE,
  CHECKOUT_FAQ,
  CHECKOUT_FLOW,
  CHECKOUT_HERO,
  CHECKOUT_KEYS,
  CHECKOUT_NPM,
  CHECKOUT_PATH,
  CHECKOUT_RULES,
  CHECKOUT_SDK,
  CHECKOUT_SOURCES,
  CHECKOUT_STOCK_OFF,
  CHECKOUT_STOCK_SOURCE,
  CHECKOUT_TITLE,
} from './copy'
// The front-door sheet /desk already ships (prefix `agd`): the same hero,
// sections, code blocks, rules and doors. Nothing new is styled here.
import '../desk/desk.css'

// /checkout — Pantessa Checkout, for a stranger with a site to take payments on
// (2026-12-19). The reference at /docs/checkout says every field and number;
// this page says what Checkout is in one screen, shows the first integration,
// and gives the three ways to wire it: hand a prompt to a coding assistant,
// the npm package, or plain HTTP. Server component: every word, the prompt and
// the snippets are in the HTML, so a crawler or a model reads the whole page.
//
// Tokenized stocks are named as a way to pay only while this server has them
// on (lib/checkout/spec stockSourcesOn), so the page cannot say more than the
// pay page does.

export const dynamic = 'force-dynamic'

export const metadata: Metadata = pageMeta({ path: CHECKOUT_PATH, title: CHECKOUT_TITLE, description: CHECKOUT_DESCRIPTION, images: SITE_CARD })

const URL = `${SITE_URL}${CHECKOUT_PATH}`

const JSON_LD = JSON.stringify([
  {
    '@context': 'https://schema.org',
    '@type': 'WebAPI',
    name: 'Pantessa Checkout',
    description: CHECKOUT_DESCRIPTION,
    url: URL,
    documentation: `${SITE_URL}/docs/checkout`,
    provider: { '@type': 'Organization', name: 'Pantessa', url: SITE_URL },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'Take a USDC payment with Pantessa Checkout',
    step: CHECKOUT_KEYS.map((k, i) => ({ '@type': 'HowToStep', position: i + 1, name: k.title, text: k.body })),
  },
  {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: CHECKOUT_FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  },
]).replace(/</g, '\\u003c')

export default function CheckoutPage() {
  const stocks = stockSourcesOn()
  const sources = stocks ? [...CHECKOUT_SOURCES, CHECKOUT_STOCK_SOURCE] : CHECKOUT_SOURCES

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON_LD }} />
      <main className="x-main">
        <div className="agd" data-checkout-front data-stock-sources={stocks ? '1' : '0'}>
          {/* ── the claim ── */}
          <section className="agd-sec" style={{ marginTop: 0 }}>
            <div className="agd-sec__head">
              <span className="agd-label">{CHECKOUT_HERO.eyebrow}</span>
              <h1 className="agd-h1">{CHECKOUT_HERO.h1}</h1>
              <p className="agd-sub" style={{ maxWidth: '68ch' }}>
                {CHECKOUT_HERO.sub}
              </p>
              <div className="agd-hero__doors">
                <a className="agd-btn agd-btn--solid" href="#integrate" data-journey="Checkout: integrate">
                  Add it to your site
                </a>
                <Link className="agd-btn agd-btn--ghost" href="/docs/checkout" data-journey="Checkout: read the reference">
                  Read the reference
                </Link>
              </div>
            </div>
          </section>

          {/* ── how one payment moves ── */}
          <section className="agd-sec" id="how">
            <div className="agd-sec__head">
              <span className="agd-label">01 · HOW A PAYMENT MOVES</span>
              <h2 className="agd-h2">One order, one signature, one webhook.</h2>
              <p className="agd-lede">The shape is the hosted card checkout you already know: make a session, redirect, wait for the webhook. The money is USDC and it never stops at Pantessa.</p>
            </div>
            <ol className="agd-steps" style={{ maxWidth: 900 }}>
              {CHECKOUT_FLOW.map((s, i) => (
                <li className="agd-step" key={s.title}>
                  <span className="agd-step__n mono">{i + 1}</span>
                  <div className="agd-step__body">
                    <div className="agd-step__top">
                      <span className="agd-step__who mono">{s.who}</span>
                    </div>
                    <p className="agd-step__title">{s.title}</p>
                    <p className="agd-step__text">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {/* ── what a buyer can pay from ── */}
          <section className="agd-sec" id="pay-from">
            <div className="agd-sec__head">
              <span className="agd-label">02 · WHAT A BUYER CAN PAY FROM</span>
              <h2 className="agd-h2">They pay from what they hold. You receive USDC.</h2>
              <p className="agd-lede">
                A buyer short of USDC on Base ticks what else they hold. Each holding is converted into USDC on Base in the buyer&rsquo;s own wallet, never yours and never Pantessa&rsquo;s, and then the buyer signs
                the same one payment. If a conversion stops halfway, the buyer still holds their money.
              </p>
            </div>
            <dl className="agd-builds" style={{ gridTemplateColumns: `repeat(${sources.length}, minmax(0, 1fr))` }}>
              {sources.map(([name, text]) => (
                <div className="agd-build" key={name}>
                  <dt>{name}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            {!stocks && <p className="agd-fine">{CHECKOUT_STOCK_OFF}</p>}
          </section>

          {/* ── the first integration ── */}
          <section className="agd-sec" id="example">
            <div className="agd-sec__head">
              <span className="agd-label">03 · {CHECKOUT_EXAMPLE.label}</span>
              <h2 className="agd-h2">{CHECKOUT_EXAMPLE.h2}</h2>
              <p className="agd-lede">{CHECKOUT_EXAMPLE.lede}</p>
            </div>
            <ol className="agd-steps" style={{ maxWidth: 900 }}>
              {CHECKOUT_EXAMPLE.steps.map(([title, body], i) => (
                <li className="agd-step" key={title}>
                  <span className="agd-step__n mono">{i + 1}</span>
                  <div className="agd-step__body">
                    <p className="agd-step__title">{title}</p>
                    <p className="agd-step__text">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="agd-fine">{CHECKOUT_EXAMPLE.fine}</p>
          </section>

          {/* ── integrate ── */}
          <section className="agd-sec" id="integrate">
            <div className="agd-sec__head">
              <span className="agd-label">04 · ADD IT TO YOUR SITE</span>
              <h2 className="agd-h2">Get your key, then pick one of three ways.</h2>
            </div>
            <ol className="agd-steps" style={{ maxWidth: 900 }}>
              {CHECKOUT_KEYS.map((k, i) => (
                <li className="agd-step" key={k.title}>
                  <span className="agd-step__n mono">{i + 1}</span>
                  <div className="agd-step__body">
                    <p className="agd-step__title">{k.title}</p>
                    <p className="agd-step__text">
                      {k.body}{' '}
                      {k.href && k.link ? (
                        <SpineLink className="agd-link" href={k.href}>
                          {k.link}
                        </SpineLink>
                      ) : null}
                    </p>
                  </div>
                </li>
              ))}
            </ol>

            <div style={{ maxWidth: 900, marginTop: 48 }}>
              <h3 className="agd-lane__title" id="with-ai">
                With an AI coding assistant
              </h3>
              <p className="agd-lede">Paste this into Claude Code, Cursor, ChatGPT or any assistant that can edit your project. It points the assistant at the reference, so it works from the real API and not from memory.</p>
              <pre className="agd-code mono" style={{ marginTop: 16, whiteSpace: 'pre-wrap' }} data-checkout-prompt>
                {CHECKOUT_AI_PROMPT}
              </pre>

              <h3 className="agd-lane__title" id="with-npm" style={{ marginTop: 48 }}>
                With the npm package
              </h3>
              <p className="agd-lede">
                The <code className="mono">pantessa</code> package has a typed client and a webhook check under <code className="mono">pantessa/checkout</code>. It needs version 1.2.0 or later.
              </p>
              <pre className="agd-code mono" style={{ marginTop: 16 }}>
                {CHECKOUT_NPM}
              </pre>
              <pre className="agd-code mono" style={{ marginTop: 12 }}>
                {CHECKOUT_SDK}
              </pre>

              <h3 className="agd-lane__title" id="with-http" style={{ marginTop: 48 }}>
                With plain HTTP
              </h3>
              <p className="agd-lede">Any language that can send a request and check an HMAC can use Checkout. This is the whole call that makes an order.</p>
              <pre className="agd-code mono" style={{ marginTop: 16 }}>
                {CHECKOUT_CURL}
              </pre>
              <p className="agd-fine">
                Every field, status, limit and the webhook&rsquo;s exact signature are in <Link href="/docs/checkout">the reference</Link>.
              </p>
            </div>
          </section>

          {/* ── what the design rules out ── */}
          <section className="agd-sec" id="safety">
            <div className="agd-sec__head">
              <span className="agd-label">05 · WHAT CANNOT HAPPEN</span>
              <h2 className="agd-h2">Built so the money has one place to go.</h2>
            </div>
            <ul className="agd-rules">
              {CHECKOUT_RULES.map(([lead, rest]) => (
                <li key={lead}>
                  <strong>{lead}</strong> {rest}
                </li>
              ))}
            </ul>
            <p className="agd-fine">
              The code that enforces each line is public. <Link href="/docs/for-agents">What you can check for yourself</Link> lists where to read it.
            </p>
          </section>

          {/* ── questions ── */}
          <section className="agd-sec" id="questions">
            <div className="agd-sec__head">
              <span className="agd-label">06 · QUESTIONS</span>
              <h2 className="agd-h2">Before you wire it.</h2>
            </div>
            <dl className="agd-builds" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
              {CHECKOUT_FAQ.map((f) => (
                <div className="agd-build" key={f.q}>
                  <dt>{f.q}</dt>
                  <dd>{f.a}</dd>
                </div>
              ))}
            </dl>
          </section>

          {/* ── the doors out ── */}
          <section className="agd-doors">
            <Link className="agd-door" href="/docs/checkout" data-journey="Checkout: reference">
              <span className="agd-label">REFERENCE</span>
              <span className="agd-door__title">Every field and status</span>
            </Link>
            <SpineLink className="agd-door" href="/dashboard/checkout" data-journey="Checkout: settings">
              <span className="agd-label">SET UP</span>
              <span className="agd-door__title">Create your merchant</span>
            </SpineLink>
            <Link className="agd-door" href="/docs/for-agents" data-journey="Checkout: for agents">
              <span className="agd-label">SAFETY</span>
              <span className="agd-door__title">What you can check</span>
            </Link>
            <a className="agd-door" href="https://www.npmjs.com/package/pantessa" target="_blank" rel="noopener noreferrer" data-journey="Checkout: SDK on npm">
              <span className="agd-label">SDK</span>
              <span className="agd-door__title">pantessa on npm</span>
            </a>
          </section>
        </div>
      </main>
      <Footer />
    </>
  )
}
