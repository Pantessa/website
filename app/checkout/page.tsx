import type { Metadata } from 'next'
import Link from 'next/link'
import Footer from '@/components/Footer'
import SpineLink from '@/components/SpineLink'
import { pageMeta } from '@/lib/page-meta'
import { CHECKOUT_CARD } from '@/lib/og-defaults'
import { SITE_URL } from '@/lib/site-url'
import { stockSourcesOn } from '@/lib/checkout/spec'
import { STORE_DASHBOARD_PATH, STORE_START_PATH } from '@/lib/checkout/start-path'
import CopyButton from './CopyButton'
import {
  CHECKOUT_AI_PROMPT,
  CHECKOUT_BUILDERS,
  CHECKOUT_CURL,
  CHECKOUT_DESCRIPTION,
  CHECKOUT_DESCRIPTION_STOCKS,
  CHECKOUT_SERVICE_TYPE,
  CHECKOUT_SERVICE_TYPE_STOCKS,
  CHECKOUT_EXAMPLE,
  CHECKOUT_FACTS,
  CHECKOUT_FACTS_STOCKS,
  CHECKOUT_FAQ,
  CHECKOUT_FAQ_RECEIVE_STOCKS,
  CHECKOUT_FAQ_STOCK,
  CHECKOUT_FITS,
  CHECKOUT_FLOW,
  CHECKOUT_HERO,
  CHECKOUT_INSTALL_PATH,
  CHECKOUT_KEYS,
  CHECKOUT_MOCK,
  CHECKOUT_NPM,
  CHECKOUT_NPM_NOTE,
  CHECKOUT_ONE_LINE,
  CHECKOUT_PATH,
  CHECKOUT_REVERSE,
  CHECKOUT_RULES,
  CHECKOUT_SDK,
  CHECKOUT_SHARES_STEPS,
  CHECKOUT_SOURCES,
  CHECKOUT_STOCK_OFF,
  CHECKOUT_STOCK_SOURCE,
  CHECKOUT_STOCKS_GUIDE,
  CHECKOUT_STORY,
  CHECKOUT_TITLE,
  CHECKOUT_TITLE_STOCKS,
} from './copy'
import { SNIPPET_CURL_READ, SNIPPET_EXPRESS, SNIPPET_NEXT_PAY, SNIPPET_NEXT_THANKS, SNIPPET_NEXT_WEBHOOK, SNIPPET_VERIFY } from './snippets'
import './front.css'

// /checkout: Pantessa Checkout, for a stranger with a site to take payments on (2026-12-19). The reference at
// /docs/checkout says every field and number; this page says what Checkout is, shows the pay page and the live
// example, and gets a developer or their coding assistant from nothing to a first order. Server component: every
// word, the prompt and the snippets are in the HTML, so a crawler or a model reads the whole page.
//
// Tokenized stocks are named as a way to pay only while this server has them on (lib/checkout/spec stockSourcesOn):
// the title, the headline, the example rows, the source row and the stock question all follow that one switch, so
// the page cannot say more than the pay page does.

export const dynamic = 'force-dynamic'

export function generateMetadata(): Metadata {
  const stocks = stockSourcesOn()
  return pageMeta({ path: CHECKOUT_PATH, title: stocks ? CHECKOUT_TITLE_STOCKS : CHECKOUT_TITLE, description: stocks ? CHECKOUT_DESCRIPTION_STOCKS : CHECKOUT_DESCRIPTION, images: CHECKOUT_CARD })
}

const URL = `${SITE_URL}${CHECKOUT_PATH}`

const SOURCE_MARKS: readonly string[][] = [['/tokens/USDC.svg'], ['/tokens/ETH.svg', '/tokens/USDC.svg', '/tokens/USDT.svg']]
const STOCK_MARKS = ['/tokens/stocks/AAPL.svg', '/tokens/stocks/TSLA.svg', '/tokens/stocks/NVDA.svg']
/** The marks on the example's second button, as the apartment's own site draws them. */
const BUTTON_MARKS = ['/tokens/USDC.svg', ...STOCK_MARKS]

function jsonLd(stocks: boolean, faq: readonly { q: string; a: string }[]) {
  const description = stocks ? CHECKOUT_DESCRIPTION_STOCKS : CHECKOUT_DESCRIPTION
  return JSON.stringify([
    {
      '@context': 'https://schema.org',
      '@type': 'WebAPI',
      name: 'Pantessa Checkout',
      description,
      url: URL,
      documentation: `${SITE_URL}/docs/checkout`,
      termsOfService: `${SITE_URL}/docs/terms`,
      provider: { '@type': 'Organization', name: 'Pantessa', url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Service',
      name: 'Pantessa Checkout',
      serviceType: stocks ? CHECKOUT_SERVICE_TYPE_STOCKS : CHECKOUT_SERVICE_TYPE,
      description,
      url: URL,
      provider: { '@type': 'Organization', name: 'Pantessa', url: SITE_URL },
      audience: { '@type': 'Audience', audienceType: 'Holiday rental hosts, online stores, developers and AI coding agents' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: 'Add Pantessa Checkout to a site',
      step: CHECKOUT_KEYS.map((k, i) => ({ '@type': 'HowToStep', position: i + 1, name: k.title, text: k.body })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ]).replace(/</g, '\\u003c')
}

function Mark({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- small local marks, nothing to optimize
  return <img src={src} alt="" width={30} height={30} loading="lazy" decoding="async" />
}

function Code({ text, wrap, copy = 'Copy', hot, line }: { text: string; wrap?: boolean; copy?: string; hot?: boolean; line?: boolean }) {
  return (
    <div className={`pco-code${wrap ? ' pco-code--wrap' : ''}${hot ? ' pco-code--hot' : ''}${line ? ' pco-code--line pco-code--wrap' : ''}`}>
      <CopyButton text={text} label={copy} />
      <pre>{text}</pre>
    </div>
  )
}

export default function CheckoutPage() {
  const stocks = stockSourcesOn()
  const sources = stocks ? [...CHECKOUT_SOURCES, CHECKOUT_STOCK_SOURCE] : CHECKOUT_SOURCES
  const rows = CHECKOUT_MOCK.rows.filter((r) => stocks || !r.stock)
  // While stocks are on, the stock question leads and "What does the store receive?" says shares can arrive too.
  const faq = stocks ? [CHECKOUT_FAQ_STOCK, CHECKOUT_FAQ_RECEIVE_STOCKS, ...CHECKOUT_FAQ.slice(1)] : CHECKOUT_FAQ
  const facts = stocks ? CHECKOUT_FACTS_STOCKS : CHECKOUT_FACTS

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(stocks, faq) }} />
      <main className="x-main">
        <div className="pco" data-checkout-front data-stock-sources={stocks ? '1' : '0'}>
          {/* ── the claim, beside the pay page it leads to ── */}
          <section className="pco-hero">
            <div>
              <span className="pco-label pco-label--hot">{CHECKOUT_HERO.eyebrow}</span>
              <h1 className="pco-h1">{stocks ? CHECKOUT_HERO.h1Stocks : CHECKOUT_HERO.h1}</h1>
              <p className="pco-sub">{stocks ? CHECKOUT_HERO.subStocks : CHECKOUT_HERO.sub}</p>
              <div className="pco-hero__doors">
                {/* The one button the home page has too: it opens a store (lib/checkout/start-path). */}
                <Link className="pco-btn pco-btn--solid" href={STORE_START_PATH} prefetch={false} data-journey="Checkout: open a store">
                  {CHECKOUT_STORY.go}
                </Link>
                <a className="pco-btn pco-btn--ghost" href="#install" data-journey="Checkout: integrate">
                  Add it to your site
                </a>
              </div>
              <p className="pco-hero__fine">{CHECKOUT_HERO.fine}</p>
            </div>
            <figure className="pco-mock" data-checkout-mock>
              <div className="pco-mock__card">
                <div className="pco-mock__head">
                  <div>
                    <p className="pco-mock__shop">{CHECKOUT_MOCK.shop}</p>
                    <p className="pco-mock__what">{CHECKOUT_MOCK.what}</p>
                  </div>
                  <p className="pco-mock__amount">{CHECKOUT_MOCK.amount}</p>
                </div>
                <p className="pco-mock__ways">{rows.length} ways to pay from this wallet</p>
                <ul className="pco-mock__rows">
                  {rows.map((r) => (
                    <li className="pco-mock__row" key={r.name} data-picked={r.picked ? '1' : undefined} data-stock={r.stock ? '1' : undefined}>
                      <Mark src={r.logo} />
                      <div>
                        <p className="pco-mock__name">{r.name}</p>
                        <p className="pco-mock__meta">{r.meta}</p>
                      </div>
                      <span className="pco-mock__tick" aria-hidden />
                    </li>
                  ))}
                </ul>
                <div className="pco-mock__pay" aria-hidden>
                  Pay {CHECKOUT_MOCK.amount}
                </div>
              </div>
              <figcaption>{CHECKOUT_MOCK.caption}</figcaption>
            </figure>
          </section>

          <div className="pco-facts">
            {facts.map(([lead, rest]) => (
              <p className="pco-fact" key={lead}>
                <strong>{lead}</strong>
                <span>{rest}</span>
              </p>
            ))}
          </div>

          {/* ── how one payment moves ── */}
          <section className="pco-sec" id="how">
            <div className="pco-sec__head">
              <span className="pco-label">01 · HOW A PAYMENT MOVES</span>
              <h2 className="pco-h2">One order, one pay page, one webhook.</h2>
              <p className="pco-lede">The shape is the hosted card checkout you already know: make a session, redirect, wait for the webhook. The money goes from the buyer&rsquo;s wallet to yours and never stops at Pantessa.</p>
            </div>
            <ol className="pco-flow">
              {CHECKOUT_FLOW.map((s, i) => (
                <li key={s.title}>
                  <p className="pco-flow__n">
                    <b>{i + 1}</b>
                    <span className="pco-flow__who">{s.who}</span>
                  </p>
                  <p className="pco-flow__title">{s.title}</p>
                  <p className="pco-flow__text">{s.body}</p>
                </li>
              ))}
            </ol>
          </section>

          {/* ── reverse onboarding: pay from what you hold ── */}
          <section className="pco-sec" id="pay-from">
            <div className="pco-split">
              <div>
                <span className="pco-label">02 · {CHECKOUT_REVERSE.label}</span>
                <h2 className="pco-h2">{CHECKOUT_REVERSE.h2}</h2>
                <p className="pco-lede">{CHECKOUT_REVERSE.lede}</p>
                <dl className="pco-sources">
                  {sources.map(([name, text], i) => {
                    const stock = i >= CHECKOUT_SOURCES.length
                    return (
                      <div className="pco-source" key={name} data-stock={stock ? '1' : undefined}>
                        <span className="pco-source__marks" aria-hidden>
                          {(stock ? STOCK_MARKS : SOURCE_MARKS[i]).map((m) => (
                            <Mark src={m} key={m} />
                          ))}
                        </span>
                        <div>
                          <dt>{name}</dt>
                          <dd>{text}</dd>
                        </div>
                      </div>
                    )
                  })}
                </dl>
                {stocks ? (
                  <p className="pco-fine" data-stocks-guide-link>
                    {CHECKOUT_SHARES_STEPS}{' '}
                    <Link href={CHECKOUT_STOCKS_GUIDE.href} data-journey="Checkout: stocks guide">
                      {CHECKOUT_STOCKS_GUIDE.link}
                    </Link>
                  </p>
                ) : (
                  <p className="pco-fine">{CHECKOUT_STOCK_OFF}</p>
                )}
              </div>
              <ul className="pco-points">
                {CHECKOUT_REVERSE.points.map(([lead, rest]) => (
                  <li key={lead}>
                    <strong>{lead}</strong>
                    <span>{rest}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* ── where it fits ── */}
          <section className="pco-sec" id="fits">
            <div className="pco-sec__head">
              <span className="pco-label">03 · WHERE IT FITS</span>
              <h2 className="pco-h2">Any flow that ends in a payment.</h2>
            </div>
            <div className="pco-fits">
              {CHECKOUT_FITS.map((f) => (
                <article className="pco-fit" key={f.title}>
                  <span className="pco-label">{f.tag}</span>
                  <h3 className="pco-h3">{f.title}</h3>
                  <p>{f.body}</p>
                </article>
              ))}
            </div>
          </section>

          {/* ── the live example ── */}
          <section className="pco-sec" id="example">
            <div className="pco-sec__head">
              <span className="pco-label">04 · {CHECKOUT_EXAMPLE.label}</span>
              <h2 className="pco-h2">{stocks ? CHECKOUT_EXAMPLE.h2Stocks : CHECKOUT_EXAMPLE.h2}</h2>
              <p className="pco-lede">{CHECKOUT_EXAMPLE.lede}</p>
            </div>
            <div className="pco-live">
              <ol className="pco-live__steps">
                {CHECKOUT_EXAMPLE.steps.map(([title, body]) => (
                  <li key={title}>
                    <div>
                      <strong>{title}</strong>
                      <span>{body}</span>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="pco-live__shot">
                <p className="pco-live__total">
                  <span>Total</span>
                  <b>{CHECKOUT_MOCK.amount}</b>
                </p>
                <div className="pco-live__btn pco-live__btn--card" aria-hidden>
                  Reserve · {CHECKOUT_MOCK.amount}
                </div>
                <div className="pco-live__btn pco-live__btn--pay" aria-hidden>
                  <span className="pco-live__marks">
                    {(stocks ? BUTTON_MARKS : BUTTON_MARKS.slice(0, 1)).map((m) => (
                      <Mark src={m} key={m} />
                    ))}
                  </span>
                  {stocks ? 'Pay with USDC or stocks' : 'Pay with USDC'}
                </div>
                <p className="pco-live__site">
                  The two buttons as they sit on{' '}
                  <a href={CHECKOUT_EXAMPLE.href} target="_blank" rel="noopener noreferrer" data-journey="Checkout: open the example site">
                    {CHECKOUT_EXAMPLE.site}
                  </a>
                  . The amount is an example.
                </p>
              </div>
            </div>
            <p className="pco-fine">{CHECKOUT_EXAMPLE.fine}</p>
          </section>

          {/* ── install ── */}
          <section className="pco-sec" id="install">
            <div className="pco-sec__head">
              <span className="pco-label">05 · GET STARTED</span>
              <h2 className="pco-h2">Get your keys, then let your AI builder wire it.</h2>
              <p className="pco-lede">Four steps on Pantessa, then one line for the coding assistant you already use. There is nothing to install on your pages.</p>
            </div>
            <ol className="pco-keys">
              {CHECKOUT_KEYS.map((k, i) => (
                <li key={k.title}>
                  <span className="pco-keys__n">STEP {i + 1}</span>
                  <strong>{k.title}</strong>
                  <p>{k.body}</p>
                  {k.href === STORE_DASHBOARD_PATH && k.link ? (
                    // A store door is a plain link: signed out, the dashboard passes it to the start page.
                    <Link className="pco-link" href={STORE_DASHBOARD_PATH} prefetch={false}>
                      {k.link}
                    </Link>
                  ) : k.href && k.link ? (
                    <SpineLink className="pco-link" href={k.href}>
                      {k.link}
                    </SpineLink>
                  ) : null}
                </li>
              ))}
            </ol>

            <div className="pco-install" id="with-ai">
              <span className="pco-label pco-label--hot">INSTALL WITH AI</span>
              <h3 className="pco-h2">One line, in whichever builder you use.</h3>
              <p className="pco-lede">
                The line points the assistant at <a className="pco-link" href={CHECKOUT_INSTALL_PATH}>{CHECKOUT_INSTALL_PATH}</a>, which carries the whole instruction and sends it on to the reference, so it works from the
                real API and not from memory.
              </p>
              <div className="pco-install__one">
                <Code text={CHECKOUT_ONE_LINE} copy="Copy line" hot line />
              </div>
              <div className="pco-builders">
                {CHECKOUT_BUILDERS.map((b) => (
                  <article className="pco-builder" key={b.where}>
                    <span className="pco-label">{b.where}</span>
                    <h4 className="pco-builder__tools">{b.tools}</h4>
                    <p>{b.how}</p>
                    {b.code ? <code>{b.code}</code> : null}
                  </article>
                ))}
              </div>
            </div>

            <div className="pco-ways3">
              <div id="full-prompt">
                <h3 className="pco-h3">The full prompt</h3>
                <p className="pco-lede">The same text the install file serves. Paste it whole into a chat that cannot open links.</p>
                <div data-checkout-prompt>
                  <Code text={CHECKOUT_AI_PROMPT} wrap copy="Copy prompt" />
                </div>
              </div>
              <div id="with-link">
                <h3 className="pco-h3">No code: a pay link</h3>
                <p className="pco-lede">
                  Make a pay link on <Link className="pco-link" href="/dashboard/checkout" prefetch={false}>Checkout settings</Link> and send its address to anyone, by message, email or a button on your
                  page. It carries a fixed price, or asks your own server for the price each time it is opened. It leads to the same pay page, and the same webhook tells you it was paid.
                </p>
              </div>
              <div id="with-http">
                <h3 className="pco-h3">By hand, with plain HTTP</h3>
                <p className="pco-lede">Any language that can send a request and check an HMAC can use Checkout. A webhook is a request Pantessa&rsquo;s server sends to yours when an order is paid. Three pieces: make the order, check the webhook on the raw body, read the order on your thank-you page.</p>
                <Code text={CHECKOUT_CURL} />
                <Code text={SNIPPET_CURL_READ} />
                <p className="pco-lede">The webhook check, with nothing to install. Run it on the raw body, before anything parses it:</p>
                <Code text={SNIPPET_VERIFY} />
              </div>
              <div id="with-next">
                <h3 className="pco-h3">Next.js</h3>
                <p className="pco-lede">Three files in the App Router: the order, the webhook, the thank-you page.</p>
                <Code text={SNIPPET_NEXT_PAY} />
                <Code text={SNIPPET_NEXT_WEBHOOK} />
                <Code text={SNIPPET_NEXT_THANKS} />
              </div>
              <div id="with-express">
                <h3 className="pco-h3">Express</h3>
                <p className="pco-lede">One file. The webhook route comes before <code>express.json()</code>, so it sees the raw body.</p>
                <Code text={SNIPPET_EXPRESS} />
              </div>
              <div id="with-npm">
                <h3 className="pco-h3">With the npm package</h3>
                <p className="pco-lede">{CHECKOUT_NPM_NOTE}</p>
                <Code text={CHECKOUT_NPM} />
                <Code text={CHECKOUT_SDK} />
              </div>
              <p className="pco-fine">
                Every field, status, limit and the webhook&rsquo;s exact signature are in <Link href="/docs/checkout">the reference</Link>.
              </p>
            </div>
          </section>

          {/* ── what the design rules out ── */}
          <section className="pco-sec" id="safety">
            <div className="pco-sec__head">
              <span className="pco-label">06 · WHAT CANNOT HAPPEN</span>
              <h2 className="pco-h2">Built so the money has one place to go.</h2>
            </div>
            <ul className="pco-rules">
              {CHECKOUT_RULES.map(([lead, rest]) => (
                <li key={lead}>
                  <div>
                    <strong>{lead}</strong>
                    <span>{rest}</span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="pco-fine">
              The code that enforces each line is public. <Link href="/docs/for-agents">What you can check for yourself</Link> lists where to read it.
            </p>
          </section>

          {/* ── questions ── */}
          <section className="pco-sec" id="questions">
            <div className="pco-sec__head">
              <span className="pco-label">07 · QUESTIONS</span>
              <h2 className="pco-h2">Before you wire it.</h2>
            </div>
            <div className="pco-faq">
              {faq.map((f, i) => (
                <details key={f.q} open={i === 0}>
                  <summary>{f.q}</summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* ── the close and the doors out ── */}
          <section className="pco-close">
            <h2 className="pco-h2">Take your first order today.</h2>
            <div className="pco-hero__doors" style={{ marginTop: 0 }}>
              <Link className="pco-btn pco-btn--solid" href="/dashboard/checkout" prefetch={false} data-journey="Checkout: settings">
                Create your store
              </Link>
              <Link className="pco-btn pco-btn--ghost" href="/docs/checkout" data-journey="Checkout: read the reference">
                Read the reference
              </Link>
            </div>
          </section>
          <nav className="pco-doors" aria-label="More on Checkout">
            <Link className="pco-door" href="/docs/checkout" data-journey="Checkout: reference">
              <span className="pco-label">REFERENCE</span>
              <span className="pco-door__title">Every field and status</span>
            </Link>
            <a className="pco-door" href={CHECKOUT_INSTALL_PATH} data-journey="Checkout: install file">
              <span className="pco-label">FOR YOUR ASSISTANT</span>
              <span className="pco-door__title">The install file</span>
            </a>
            <Link className="pco-door" href="/docs/for-agents" data-journey="Checkout: for agents">
              <span className="pco-label">SAFETY</span>
              <span className="pco-door__title">What you can check</span>
            </Link>
            <a className="pco-door" href="https://www.npmjs.com/package/pantessa" target="_blank" rel="noopener noreferrer" data-journey="Checkout: SDK on npm">
              <span className="pco-label">SDK</span>
              <span className="pco-door__title">pantessa on npm</span>
            </a>
          </nav>
        </div>
      </main>
      <Footer />
    </>
  )
}
