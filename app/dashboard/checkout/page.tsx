'use client'

// Dashboard · Checkout: the store owner's own page (Pantessa Checkout, lib/checkout). Behind the dashboard's SIWE
// gate like every page here, and the API it calls takes a session only: an API key can make orders and can never
// change where they are paid.
//
//   · No store yet: a short guided path, one thing per step (components/dashboard/checkout/SetupFlow): name the
//     store, say where the money goes, then the two secrets together with copy buttons (KeysCard), then what is next.
//   · A store: it opens on its state and its next action (SetupNext), then pay links, orders, how the store hears of
//     a payment, the keys, and the settings under plain headings (StoreSettings).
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
import PayoutPending from '@/components/dashboard/checkout/PayoutPending'
import { SETTINGS, SETUP, STATES } from '@/components/dashboard/checkout/SetupWords'
import type { CheckoutState as State } from '@/components/dashboard/checkout/types'
import '@/components/dashboard/checkout/checkout-dash.css'

type Load = 'loading' | 'ready' | 'failed' | 'signed-out'

export default function DashboardCheckoutPage() {
  const [state, setState] = useState<State | null>(null)
  const [load, setLoad] = useState<Load>('loading')
  // The first run, after the store is made: the keys step, then the settled view with a word of welcome.
  const [run, setRun] = useState<'keys' | 'opened' | null>(null)
  // The webhook secret the store's creation answered with. Held here only until the owner says it is saved.
  const [hookSecret, setHookSecret] = useState<string | null>(null)
  const { address: sessionAddress } = useSession()
  const top = useRef<HTMLDivElement | null>(null)

  const read = useCallback(async () => {
    try {
      const res = await fetch('/api/checkout/merchant', { cache: 'no-store' })
      if (res.status === 401) return setLoad('signed-out')
      if (!res.ok) return setLoad('failed')
      setState((await res.json()) as State)
      setLoad('ready')
    } catch {
      setLoad('failed')
    }
  }, [])
  useEffect(() => {
    void read()
  }, [read])
  // The checklist's facts come from the server: a panel that just made a link or sent a test event says so with a
  // window event (SignalsShared nudgeDeliveries, LinksPanel), and the page reads its state again.
  useEffect(() => {
    const again = () => void read()
    window.addEventListener('pantessa:checkout-deliveries', again)
    window.addEventListener('pantessa:checkout-links', again)
    return () => {
      window.removeEventListener('pantessa:checkout-deliveries', again)
      window.removeEventListener('pantessa:checkout-links', again)
    }
  }, [read])

  const m = state?.merchant ?? null
  const toTop = () => top.current?.scrollIntoView({ block: 'start' })

  return (
    <div className="ckd" ref={top} data-cko-page={load === 'ready' ? (m ? (run === 'keys' ? 'keys' : 'store') : state?.mayCreate && state.on ? 'setup' : 'closed') : load}>
      <h1 className="dash__h1">{SETUP.h1}</h1>
      <p className="dash__sub">{SETUP.sub}</p>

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
              onCreated={(merchant, secret) => {
                setHookSecret(secret)
                setRun('keys')
                setState((s) => (s ? { ...s, merchant, suggestedPayout: null, counts: s.counts ?? { links: 0, openLinks: 0, orders: 0, paidOrders: 0 } } : s))
                toTop()
                void read()
              }}
            />
          ) : null}

          {m && run === 'keys' ? (
            <>
              <SetupSteps at={2} />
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

          {m && run !== 'keys' ? (
            <>
              {run === 'opened' ? <SetupSteps at={3} /> : null}
              {m.paused ? (
                <div className="ckd-note ckd-note--bad" data-cko-paused>
                  <p>{STATES.paused}</p>
                  <div className="ckd-note__act">
                    <a className="ckd-btn ckd-btn--sm ckd-btn--quiet" href="#cko-set-pause">Resume in settings</a>
                  </div>
                </div>
              ) : null}
              {state.pendingPayout ? <PayoutPending merchant={m} pending={state.pendingPayout} onChanged={read} /> : null}
              <SetupNext state={state} merchant={m} justOpened={run === 'opened'} />

              <div className="ckd-anchor" id="cko-links" data-cko-seat="links">
                <LinksPanel merchant={m} />
              </div>
              <div className="ckd-anchor" id="cko-orders" data-cko-seat="orders">
                <OrdersPanel merchant={m} orders={state.orders ?? []} />
              </div>
              <div className="ckd-anchor" id="cko-signals" data-cko-seat="signals">
                <SignalsPanel merchant={m} />
              </div>

              <div className="ckd-section" data-cko-seat="keys">
                <span className="ckd-label">For your server</span>
                <KeysCard keyInfo={state.key ?? null} freshHookSecret={null} onChanged={() => void read()} />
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
