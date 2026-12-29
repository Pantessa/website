'use client'

// Dashboard · Checkout: the store owner's own page (Pantessa Checkout, lib/checkout). Behind the dashboard's SIWE
// gate like every page here, and the API it calls takes a session only: an API key can make orders and can never
// change where they are paid.
//
//   · No store yet: a short guided path, one thing per step (components/dashboard/checkout/SetupFlow): name the
//     store, say how it will take payments, say where the money goes. Then the LINKS way makes the first pay link in
//     place (the page's own LinksPanel) and meets no key and no webhook secret; the SITE way gets the two secrets
//     together with copy buttons (KeysCard), then what is next.
//     Where the server offers tokenized stocks, one screen comes between the payout address and those: what the store
//     already has, and the one choice it may make (StocksChoice). One press goes on and leaves the choice off.
//   · A store: it opens on its state and its next action (SetupNext), then pay links, orders, the keys, how the
//     store's server hears of a payment, and the settings under plain headings (StoreSettings). With no key and no
//     webhook address (a links store) the two server parts are one optional press and a closed line.
//   · Every state has its own screen: loading, a load that failed, a sign-in that ran out, Checkout off on this
//     server, by invitation, test mode, paused.
//
// The three panels (SignalsPanel, LinksPanel, OrdersPanel) are other hands' work: this page mounts them with the
// same props and gives each a place and an anchor.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '@/lib/session'
import KeysCard from '@/components/dashboard/checkout/KeysCard'
import LinksPanel from '@/components/dashboard/checkout/LinksPanel'
import OrdersPanel from '@/components/dashboard/checkout/OrdersPanel'
import SetupFlow, { SetupSteps } from '@/components/dashboard/checkout/SetupFlow'
import SetupNext from '@/components/dashboard/checkout/SetupNext'
import SignalsPanel from '@/components/dashboard/checkout/SignalsPanel'
import StoreSettings from '@/components/dashboard/checkout/StoreSettings'
import StocksChoice from '@/components/dashboard/checkout/StocksChoice'
import PayoutPending from '@/components/dashboard/checkout/PayoutPending'
import { FIRST_LINK, KEYS, SETTINGS, SETTINGS_STOCKS, SETUP, STATES, takesStocks } from '@/components/dashboard/checkout/SetupWords'
import type { CheckoutState as State } from '@/components/dashboard/checkout/types'
import '@/components/dashboard/checkout/checkout-dash.css'

type Load = 'loading' | 'ready' | 'failed' | 'signed-out'

export default function DashboardCheckoutPage() {
  const [state, setState] = useState<State | null>(null)
  const [load, setLoad] = useState<Load>('loading')
  // The first run, after the store is made: the first link (links way) or the keys (site way), then the settled view
  // with a word of welcome. 'opened-links' has no stepper: the links way ended on Share.
  const [run, setRun] = useState<'choice' | 'link' | 'keys' | 'opened' | 'opened-links' | null>(null)
  // Where the first run goes after its one screen about what a buyer may send (drawn only where the server offers it).
  const [after, setAfter] = useState<'link' | 'keys'>('link')
  // The links way: a link exists, so the step is now Share.
  const [linkMade, setLinkMade] = useState(false)
  // Whether the owner's sign-in has an email address (asked once a first link is made): only then does the page say an
  // email follows a payment. The address itself never reaches the page.
  const [emailOnFile, setEmailOnFile] = useState(false)
  useEffect(() => {
    if (!linkMade) return
    let live = true
    fetch('/api/checkout/merchant?ask=email', { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as { emailOnFile?: unknown }).emailOnFile === true : false))
      .catch(() => false)
      .then((v) => {
        if (live) setEmailOnFile(v)
      })
    return () => {
      live = false
    }
  }, [linkMade])
  // The webhook secret the store's creation answered with. Held here only on the site way, until the owner says it
  // is saved. The links way never keeps it: a new one is one press away if that store ever has a server.
  const [hookSecret, setHookSecret] = useState<string | null>(null)
  const { address: sessionAddress } = useSession()
  const top = useRef<HTMLDivElement | null>(null)

  // Only the newest read is believed: one that started before a link was made must not land after it and undo it.
  const newest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++newest.current
    try {
      const res = await fetch('/api/checkout/merchant', { cache: 'no-store' })
      if (mine !== newest.current) return
      if (res.status === 401) return setLoad('signed-out')
      if (!res.ok) return setLoad('failed')
      const said = (await res.json()) as State
      if (mine !== newest.current) return
      setState(said)
      setLoad('ready')
    } catch {
      if (mine === newest.current) setLoad('failed')
    }
  }, [])
  useEffect(() => {
    void read()
  }, [read])
  // The checklist's facts come from the server: a panel that just made a link or sent a test event says so with a
  // window event (SignalsShared nudgeDeliveries, LinksPanel), and the page reads its state again.
  useEffect(() => {
    const again = () => void read()
    const link = () => {
      setLinkMade(true)
      // A link event while the page counts none means the first one was just made: say so now, then read.
      setState((s) => (s?.counts && s.counts.links === 0 ? { ...s, counts: { ...s.counts, links: 1, openLinks: 1 } } : s))
      void read()
    }
    window.addEventListener('pantessa:checkout-deliveries', again)
    window.addEventListener('pantessa:checkout-links', link)
    return () => {
      window.removeEventListener('pantessa:checkout-deliveries', again)
      window.removeEventListener('pantessa:checkout-links', link)
    }
  }, [read])

  const m = state?.merchant ?? null
  const linksOnly = !!m && !state?.key && !m.webhookUrl
  const toTop = () => top.current?.scrollIntoView({ block: 'start' })

  return (
    <div className="ckd" ref={top} data-cko-page={load === 'ready' ? (m ? (run === 'keys' || run === 'link' || run === 'choice' ? run : 'store') : state?.mayCreate && state.on ? 'setup' : 'closed') : load}>
      <h1 className="dash__h1">{SETUP.h1}</h1>
      <p className="dash__sub">{takesStocks(state) ? SETTINGS_STOCKS.sub : SETUP.sub}</p>

      {load === 'loading' ? (
        <div className="ckd-card" role="status" aria-label={STATES.loading} data-cko-loading>
          <div className="ckd-wait" aria-hidden>
            <i />
            <i />
            <i />
          </div>
        </div>
      ) : null}

      {load === 'failed' && !state ? (
        <div className="ckd-note ckd-note--bad" role="alert" data-cko-load-failed>
          <p>{STATES.loadFailed}</p>
          <p>{STATES.loadFailedWhat}</p>
          <div className="ckd-note__act">
            <button
              type="button"
              className="ckd-btn ckd-btn--sm"
              onClick={() => {
                setLoad('loading')
                void read()
              }}
            >
              {STATES.retry}
            </button>
          </div>
        </div>
      ) : null}

      {load === 'signed-out' ? (
        <div className="ckd-note ckd-note--bad" role="alert" data-cko-signed-out>
          <p>{STATES.signedOut}</p>
          <p>{STATES.signedOutWhat}</p>
          <div className="ckd-note__act">
            <button type="button" className="ckd-btn ckd-btn--sm" onClick={() => window.location.reload()}>{STATES.signIn}</button>
          </div>
        </div>
      ) : null}

      {state && load !== 'signed-out' ? (
        <>
          {!state.on ? (
            <div className="ckd-note ckd-note--bad" data-checkout-off>
              <p>{state.reason ?? STATES.off}</p>
              <p>{STATES.offWhat}</p>
            </div>
          ) : state.test ? (
            <div className="ckd-note ckd-note--test" data-cko-test>
              <p>{STATES.test(state.chain)}</p>
            </div>
          ) : null}

          {!m && state.on && !state.mayCreate ? (
            <div className="ckd-card" data-cko-invite>
              <h2 className="ckd-h2">{STATES.invite}</h2>
              <p className="ckd-lede">{STATES.inviteWhat}</p>
              <div className="ckd-actions">
                <a className="ckd-btn ckd-btn--quiet ckd-btn--wide" href="mailto:hello@pantessa.com?subject=Checkout%20invitation">{STATES.inviteMail}</a>
              </div>
            </div>
          ) : null}

          {!m && state.on && state.mayCreate ? (
            <SetupFlow
              state={state}
              sessionAddress={sessionAddress ?? null}
              onCreated={(merchant, secret, way) => {
                setHookSecret(way === 'site' ? secret : null)
                setLinkMade(false)
                setRun(way === 'site' ? 'keys' : 'link')
                // Where stocks are offered, one screen first: what the store has, and its one choice.
                if (state.stocksOffered === true) {
                  setAfter(way === 'site' ? 'keys' : 'link')
                  setRun('choice')
                }
                setState((s) => (s ? { ...s, merchant, suggestedPayout: null, counts: s.counts ?? { links: 0, openLinks: 0, orders: 0, paidOrders: 0 } } : s))
                toTop()
                void read()
              }}
            />
          ) : null}

          {m && run === 'choice' ? (
            <div data-cko-first-choice>
              <SetupSteps at={1} way={after === 'keys' ? 'site' : 'links'} />
              <div className="ckd-card ckd-anchor">
                <h2 className="ckd-h2">{SETTINGS_STOCKS.runTitle}</h2>
                <StocksChoice
                  state={state}
                  merchant={m}
                  onSaved={read}
                  firstRun
                  onDone={() => {
                    setRun(after)
                    toTop()
                  }}
                />
              </div>
            </div>
          ) : null}

          {m && run === 'link' ? (
            <div data-cko-first-link={linkMade ? 'made' : 'form'}>
              <SetupSteps at={linkMade ? 3 : 2} way="links" />
              <div className="ckd-card ckd-anchor">
                <h2 className="ckd-h2">{linkMade ? FIRST_LINK.madeTitle : FIRST_LINK.title}</h2>
                <p className="ckd-lede" role="status">{linkMade ? FIRST_LINK.madeLede + (emailOnFile ? FIRST_LINK.madeMail : '') : FIRST_LINK.lede}</p>
                <LinksPanel merchant={m} />
                <div className="ckd-actions">
                  <button
                    type="button"
                    className={linkMade ? 'ckd-btn ckd-btn--wide' : 'ckd-link'}
                    onClick={() => {
                      setRun('opened-links')
                      toTop()
                    }}
                    data-cko-link-done
                  >
                    {linkMade ? FIRST_LINK.done : FIRST_LINK.later}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {m && run === 'keys' ? (
            <>
              <SetupSteps at={2} way="site" />
              <KeysCard
                keyInfo={state.key ?? null}
                freshHookSecret={hookSecret}
                firstRun
                onChanged={() => void read()}
                onDone={() => {
                  setHookSecret(null)
                  setRun('opened')
                  toTop()
                }}
              />
            </>
          ) : null}

          {m && run !== 'keys' && run !== 'link' && run !== 'choice' ? (
            <>
              {run === 'opened' ? <SetupSteps at={3} way="site" /> : null}
              {m.paused ? (
                <div className="ckd-note ckd-note--bad" data-cko-paused>
                  <p>{STATES.paused}</p>
                  <div className="ckd-note__act">
                    <a className="ckd-btn ckd-btn--sm ckd-btn--quiet" href="#cko-set-pause">Resume in settings</a>
                  </div>
                </div>
              ) : null}
              {state.pendingPayout ? <PayoutPending merchant={m} pending={state.pendingPayout} onChanged={read} /> : null}
              <SetupNext state={state} merchant={m} justOpened={run === 'opened' || run === 'opened-links'} />

              <div className="ckd-anchor" id="cko-links" data-cko-seat="links">
                <LinksPanel merchant={m} />
              </div>
              <div className="ckd-anchor" id="cko-orders" data-cko-seat="orders">
                <OrdersPanel merchant={m} orders={state.orders ?? []} />
              </div>

              {/* One seat whether or not a key exists, so a key made here stays on screen after the page reads again. */}
              <div className="ckd-section" data-cko-seat="keys">
                <span className="ckd-label">{linksOnly ? KEYS.bareSection : KEYS.section}</span>
                <KeysCard keyInfo={state.key ?? null} freshHookSecret={null} hasHook={!!m.webhookUrl} onChanged={() => void read()} />
              </div>
              <div className="ckd-anchor" id="cko-signals" data-cko-seat="signals">
                {linksOnly ? (
                  <details className="ckd-more" data-cko-signals-more>
                    <summary>{KEYS.bareSignals}</summary>
                    <SignalsPanel merchant={m} />
                  </details>
                ) : (
                  <SignalsPanel merchant={m} />
                )}
              </div>

              <div className="ckd-section" data-cko-seat="settings">
                <span className="ckd-label">{SETTINGS.title}</span>
                <StoreSettings state={state} merchant={m} onSaved={read} />
              </div>
            </>
          ) : null}

          {load === 'failed' ? (
            <p className="ckd-says" data-tone="bad" role="status">{STATES.loadFailed} {STATES.loadFailedWhat}</p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
