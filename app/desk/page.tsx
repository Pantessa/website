import type { Metadata } from 'next'
import Link from 'next/link'
import Footer from '@/components/Footer'
import DeskAsk from '@/components/desk/DeskAsk'
import DeskConnect from '@/components/desk/DeskConnect'
import DeskLogTable from '@/components/desk/DeskLogTable'
import { pageMeta } from '@/lib/page-meta'
import { SITE_CARD } from '@/lib/og-defaults'
import { DESK_MAX_INTENT_USD, deskEnabled } from '@/lib/broker-policy'
import { readPublicDeskLog } from '@/lib/desk-public-read'
import deskManifest from '@/registry/desk.server.json'
import {
  DESK_ACTOR_LABEL,
  DESK_BUILDS,
  DESK_COST,
  DESK_DESCRIPTION,
  DESK_EXAMPLE_ASK,
  DESK_HERO,
  DESK_LANES,
  DESK_LOG,
  DESK_MCP_URL,
  DESK_PATH,
  DESK_RULES,
  DESK_SNIPPETS,
  DESK_TITLE,
} from './copy'
import './desk.css'

// /desk — the agent desk, for a stranger with an agent.
//
// The desk itself has been live since September (the MCP server at /api/broker/mcp, the
// `pantessa/desk` SDK, the reference at /docs/desk). What it lacked was a front door: a page
// that says what it is in one screen, lets a visitor make the agent's first call from the
// browser, shows the two ways a trade gets signed, and shows the trades agents have actually
// brought. This is that page. It adds no power to the desk: every call the page makes is one
// any agent can already make.
//
// Server component: the copy, the snippets and the first read of the log are in the HTML.
// The log re-reads once a minute on the client (components/desk/DeskLogTable).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = pageMeta({ path: DESK_PATH, title: DESK_TITLE, description: DESK_DESCRIPTION, images: SITE_CARD })

const JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebAPI',
  name: 'Pantessa agent desk',
  description: DESK_DESCRIPTION,
  url: DESK_MCP_URL,
  documentation: 'https://www.pantessa.com/docs/desk',
  provider: { '@type': 'Organization', name: 'Pantessa', url: 'https://www.pantessa.com' },
})

const capUsd = `$${DESK_MAX_INTENT_USD.toLocaleString('en-US')}`

export default async function DeskPage() {
  const open = deskEnabled()
  const log = await readPublicDeskLog()

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON_LD }} />
      <main className="x-main">
        <div className="agd">
          {/* ── the claim, and the first call ── */}
          <section className="agd-hero">
            <div className="agd-hero__words">
              <span className="agd-label">{DESK_HERO.eyebrow}</span>
              <h1 className="agd-h1">{DESK_HERO.h1}</h1>
              <p className="agd-sub">{DESK_HERO.sub}</p>
              <div className="agd-hero__doors">
                <a className="agd-btn agd-btn--solid" href="#connect" data-journey="Desk: connect an agent">
                  Connect an agent
                </a>
                <Link className="agd-btn agd-btn--ghost" href="/docs/desk" data-journey="Desk: read the reference">
                  Read the reference
                </Link>
              </div>
              <p className="agd-hero__endpoint mono" data-desk-endpoint>
                {DESK_MCP_URL}
              </p>
            </div>
            <DeskAsk open={open} />
          </section>

          {/* ── connect ── */}
          <section className="agd-sec" id="connect">
            <div className="agd-sec__head">
              <span className="agd-label">01 · CONNECT</span>
              <h2 className="agd-h2">One address. Any agent, anywhere.</h2>
              <p className="agd-lede">
                The desk is an MCP server on the open web. Any client that speaks Streamable HTTP can reach it, with no account and no key. Call{' '}
                <code className="mono">broker_capabilities</code> first: it lists every tool and the rules.
              </p>
            </div>
            <DeskConnect snippets={DESK_SNIPPETS} />
          </section>

          {/* ── how a trade gets done ── */}
          <section className="agd-sec" id="how">
            <div className="agd-sec__head">
              <span className="agd-label">02 · HOW A TRADE GETS DONE</span>
              <h2 className="agd-h2">Two ways to sign &ldquo;{DESK_EXAMPLE_ASK}&rdquo;.</h2>
              <p className="agd-lede">The agent chooses for each trade. Either way the sentence is all it writes.</p>
            </div>
            <div className="agd-lanes">
              {DESK_LANES.map((lane) => (
                <div className="agd-lane" key={lane.id} data-lane={lane.id}>
                  <h3 className="agd-lane__title">{lane.title}</h3>
                  <p className="agd-lane__lede">{lane.lede}</p>
                  <ol className="agd-steps">
                    {lane.steps.map((s, i) => (
                      <li className="agd-step" key={s.title} data-who={s.who}>
                        <span className="agd-step__n mono">{i + 1}</span>
                        <div className="agd-step__body">
                          <div className="agd-step__top">
                            <span className="agd-step__who mono">{DESK_ACTOR_LABEL[s.who]}</span>
                            {s.tool ? <code className="agd-step__tool mono">{s.tool}</code> : null}
                          </div>
                          <p className="agd-step__title">{s.title}</p>
                          <p className="agd-step__text">{s.body}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
            <ul className="agd-rules">
              {DESK_RULES.map(([lead, rest]) => (
                <li key={lead}>
                  <strong>{lead}</strong> {rest.replace('${cap}', capUsd)}
                </li>
              ))}
            </ul>
          </section>

          {/* ── the log ── */}
          <section className="agd-sec" id="log">
            <div className="agd-sec__head">
              <span className="agd-label">03 · THE LOG</span>
              <h2 className="agd-h2">{DESK_LOG.title}.</h2>
              <p className="agd-lede">{DESK_LOG.lede}</p>
            </div>
            <DeskLogTable initial={{ rows: log.rows, count: log.count, verifiedUsd: log.verifiedUsd, windowDays: log.windowDays, ok: log.ok }} />
            <p className="agd-fine">
              The same rows as JSON: <code className="mono">GET /api/desk/log</code>. Agents that earn a record are listed in{' '}
              <Link href="/agents">the standings</Link>.
            </p>
          </section>

          {/* ── what it builds ── */}
          <section className="agd-sec" id="builds">
            <div className="agd-sec__head">
              <span className="agd-label">04 · WHAT IT BUILDS</span>
              <h2 className="agd-h2">One sentence, many venues.</h2>
            </div>
            <dl className="agd-builds">
              {DESK_BUILDS.map(([name, text]) => (
                <div className="agd-build" key={name}>
                  <dt>{name}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <p className="agd-fine">
              {DESK_COST} <Link href="/pricing">See pricing</Link>. Desk version <span className="mono">{deskManifest.version}</span>.
            </p>
          </section>

          {/* ── the doors out ── */}
          <section className="agd-doors">
            <Link className="agd-door" href="/docs/desk" data-journey="Desk: tool reference">
              <span className="agd-label">REFERENCE</span>
              <span className="agd-door__title">Every tool, one by one</span>
            </Link>
            <Link className="agd-door" href="/docs/jobs" data-journey="Desk: jobs over REST">
              <span className="agd-label">REST</span>
              <span className="agd-door__title">The same jobs without MCP</span>
            </Link>
            <Link className="agd-door" href="/docs/trust" data-journey="Desk: trust model">
              <span className="agd-label">SAFETY</span>
              <span className="agd-door__title">How a build is checked</span>
            </Link>
            <a className="agd-door" href="https://www.npmjs.com/package/pantessa" target="_blank" rel="noopener noreferrer" data-journey="Desk: SDK on npm">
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
