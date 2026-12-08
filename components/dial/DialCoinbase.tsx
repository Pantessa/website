'use client'

// THE DIAL · the owner's Coinbase account, shown to the owner only.
//
// The routes behind it (/api/dial/coinbase and /api/dial/coinbase/orders) are
// the gate; this file only decides whether to ask. A visitor who is not an
// owner never sees the block and never sends a request.
//
// Two parts. The account: what the key may do and what it holds. Tonight on
// Coinbase: the exact orders the rules make for this account, a button that
// places them after a second press that names the count and the dollars, and
// a button that cancels the dial's own resting orders. Nothing is sent to
// Coinbase without a press.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '@/lib/session'
import { isAdminAddress } from '@/lib/admin'
import type { CbAccountAnswer, CbHolding } from '@/lib/coinbase-account'
import type { CbCancelAnswer, CbOpenOrder, CbPlaceAnswer, CbPlaceResult, CbPlanAnswer, CbPlanLine, CbQuote } from '@/lib/coinbase-orders'

export interface DialLiveForm {
  coins: string
  phase: string
  maxCoin: string
  turnover: string
  fee: string
}

const qty = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
const until = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })

type Shown = CbAccountAnswer | { state: 'failed'; why: string }
type Plan = Extract<CbPlanAnswer, { state: 'plan' }>
type Ready = Extract<CbPlanLine, { state: 'ready' }>

const isReady = (l: CbPlanLine): l is Ready => l.state === 'ready'

export default function DialCoinbase({ form }: { form: DialLiveForm }) {
  const { address } = useSession()
  const owner = isAdminAddress(address)
  const [shown, setShown] = useState<Shown | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const read = useCallback(async (basket: string) => {
    const mine = ++seq.current
    setBusy(true)
    try {
      const res = await fetch(`/api/dial/coinbase?coins=${encodeURIComponent(basket)}`, { cache: 'no-store' })
      const body = (await res.json()) as CbAccountAnswer | { error?: string }
      if (mine !== seq.current) return
      if ('state' in body) setShown(body)
      else setShown({ state: 'failed', why: body.error ?? 'The account could not be read.' })
    } catch {
      if (mine === seq.current) setShown({ state: 'failed', why: 'The account could not be read. Try again in a moment.' })
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (owner) void read(form.coins)
    // The basket is read when the block opens and when Read again is pressed,
    // not on every keystroke in the coins field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, read])

  if (!owner) return null

  return (
    <section className="pg__board dial-cb" aria-label="Coinbase account" data-dial="coinbase" data-state={shown?.state ?? 'waiting'}>
      <div className="dial-cb__head">
        <h2 className="dial-cb__h">Your Coinbase account</h2>
        <button type="button" className="dial-cb__again" onClick={() => void read(form.coins)} disabled={busy}>
          {busy ? 'Reading' : 'Read again'}
        </button>
      </div>
      {shown === null ? (
        <p className="dial-cb__p">Reading the account.</p>
      ) : shown.state === 'off' ? (
        <p className="dial-cb__p">
          No Coinbase key is set on this server. Make a key on Coinbase with View and Trade only, no Transfer, then set COINBASE_API_KEY_NAME and COINBASE_API_PRIVATE_KEY in the server&apos;s environment. A key
          that can transfer is refused.
        </p>
      ) : shown.state === 'malformed' || shown.state === 'failed' ? (
        <p className="dial-cb__p dial-cb__p--stop">{shown.why}</p>
      ) : shown.state === 'refused' || shown.state === 'unreachable' ? (
        <p className="dial-cb__p dial-cb__p--stop">
          Key ending {shown.keyTail}: {shown.why}
        </p>
      ) : (
        <>
          <p className="dial-cb__p">
            Key ending {shown.keyTail}. It can view the account, {shown.canTrade ? 'it can trade' : 'it cannot trade'}, and it cannot move money out. Read at {clock.format(new Date(shown.readAt))}.
          </p>
          <div className="dial-cb__grid">
            {[...shown.coins, ...shown.cash].map((h: CbHolding) => (
              <div key={h.coin} className="dial-cb__cell">
                <div className="dial-cb__k">{h.coin}</div>
                <div className="dial-cb__v">{qty.format(h.available)}</div>
                {h.onHold > 0 ? <div className="dial-cb__s">{qty.format(h.onHold)} on order</div> : null}
              </div>
            ))}
          </div>
          <Tonight form={form} onChanged={() => void read(form.coins)} />
        </>
      )}
    </section>
  )
}

function Tonight({ form, onChanged }: { form: DialLiveForm; onChanged: () => void }) {
  const [quote, setQuote] = useState<CbQuote>('USD')
  const [floor, setFloor] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [note, setNoteText] = useState<string | null>(null)
  // A note is a stop unless it is said to be plain news (a cancel that worked).
  const [noteIsNews, setNoteIsNews] = useState(false)
  const setNote = (text: string | null, news = false) => {
    setNoteText(text)
    setNoteIsNews(news)
  }
  const [results, setResults] = useState<CbPlaceResult[] | null>(null)
  const [busy, setBusy] = useState<'plan' | 'place' | 'cancel' | null>(null)
  const [confirm, setConfirm] = useState(false)

  const fields = () => ({ coins: form.coins, phase: form.phase, maxCoin: form.maxCoin, turnover: form.turnover, fee: form.fee, quote, floor: floor.trim() === '' ? '0' : floor.trim() })

  const take = (p: CbPlanAnswer) => {
    if (p.state === 'plan') {
      setPlan(p)
      setNote(null)
    } else {
      setPlan(null)
      setNote(p.why)
    }
  }

  const show = async () => {
    setBusy('plan')
    setConfirm(false)
    setResults(null)
    try {
      const res = await fetch(`/api/dial/coinbase/orders?${new URLSearchParams(fields())}`, { cache: 'no-store' })
      const body = (await res.json()) as CbPlanAnswer | { error?: string }
      if ('state' in body) take(body)
      else setNote(body.error ?? 'The plan could not be read.')
    } catch {
      setNote('The plan could not be read. Try again in a moment.')
    } finally {
      setBusy(null)
    }
  }

  const place = async () => {
    if (!plan) return
    setBusy('place')
    setConfirm(false)
    try {
      const res = await fetch('/api/dial/coinbase/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...fields(), hash: plan.hash }) })
      const body = (await res.json()) as CbPlaceAnswer | { error?: string }
      if (!('state' in body)) setNote(body.error ?? 'The orders were not sent.')
      else if (body.state === 'stopped') setNote(`Nothing was sent. ${body.why}`)
      else if (body.state === 'changed') {
        take(body.plan)
        setNote('The plan changed since you read it, so nothing was sent. Read it again, then press.')
      } else {
        setResults(body.results)
        take(body.plan)
        onChanged()
      }
    } catch {
      setNote('The answer did not come back. Check the open orders below before pressing again.')
    } finally {
      setBusy(null)
    }
  }

  const cancel = async () => {
    setBusy('cancel')
    try {
      const res = await fetch('/api/dial/coinbase/orders', { method: 'DELETE' })
      const body = (await res.json()) as CbCancelAnswer | { error?: string }
      if (!('state' in body)) setNote(body.error ?? 'Nothing was cancelled.')
      else if (body.state === 'stopped') setNote(body.why)
      else {
        setNote(`${body.cancelled} of ${body.asked} cancelled.`, true)
        setPlan((p) => (p ? { ...p, open: body.open } : p))
        onChanged()
      }
    } catch {
      setNote('The answer did not come back. Read the plan again to see what is still open.')
    } finally {
      setBusy(null)
    }
  }

  const ready = plan ? plan.lines.filter(isReady) : []
  const total = ready.reduce((s, l) => s + l.usd, 0)
  const open: CbOpenOrder[] = plan?.open ?? []

  return (
    <div className="dial-live" data-dial="live">
      <h3 className="dial-cb__h dial-live__h">Tonight on Coinbase</h3>
      <p className="dial-cb__p dial-cb__p--quiet">
        The same rules as the paper run, on this account as it stands, with the phase and limits set above. Orders rest as limits and never take the market. Any not reached are gone at the daily close, 00:00 UTC.
      </p>
      <div className="dial-live__row">
        <div className="dial-seg" role="group" aria-label="Cash to trade against">
          {(['USD', 'USDC'] as const).map((q) => (
            <button key={q} type="button" aria-pressed={quote === q} onClick={() => { setQuote(q); setPlan(null); setConfirm(false) }}>
              {q}
            </button>
          ))}
        </div>
        <label className="dial-live__floor">
          <span>Place nothing if the account is under $</span>
          <input className="dial-input" inputMode="decimal" value={floor} onChange={(e) => { setFloor(e.target.value); setPlan(null); setConfirm(false) }} placeholder="no floor" aria-label="Floor in dollars" />
        </label>
        <button type="button" className="dial-cb__again" onClick={() => void show()} disabled={busy !== null}>
          {busy === 'plan' ? 'Reading' : plan ? 'Read the plan again' : 'Show tonight’s orders'}
        </button>
      </div>

      {note ? <p className={noteIsNews ? 'dial-cb__p' : 'dial-cb__p dial-cb__p--stop'} role="status">{note}</p> : null}

      {plan ? (
        <>
          <p className="dial-cb__p">
            Basket and cash at the last daily close: {usd0.format(plan.equity)}. {plan.cap > 0 ? `Ceiling for the day: ${usd0.format(plan.cap)}, ${usd0.format(plan.spentToday)} already used.` : 'No ceiling for the day is set.'}
          </p>
          {plan.lines.length === 0 ? (
            <p className="dial-cb__p">The rules place nothing tonight.</p>
          ) : (
            <div className="dial-live__list">
              {plan.lines.map((l) => (
                <div key={`${l.productId}-${l.side}`} className="dial-orow" data-state={l.state}>
                  <span className="dial-side" data-side={l.side}>{l.side}</span>
                  <div>
                    <div className="dial-omain">
                      {isReady(l) ? (
                        <>
                          {l.baseSize} {l.coin} <span>at ${l.limitPrice}</span>
                        </>
                      ) : (
                        l.coin
                      )}
                    </div>
                    <div className="dial-owhy">{isReady(l) ? `${l.why} Rests until ${until.format(new Date(l.endTime))} UTC.` : `Not placed. ${l.skip}`}</div>
                  </div>
                  <div className="dial-onum">{isReady(l) ? usd2.format(l.usd) : ''}</div>
                </div>
              ))}
            </div>
          )}

          {plan.blocked ? (
            <p className="dial-cb__p dial-cb__p--stop">{plan.blocked}</p>
          ) : ready.length === 0 ? (
            plan.lines.length > 0 ? <p className="dial-cb__p">None of these can be placed tonight.</p> : null
          ) : confirm ? (
            <div className="dial-live__confirm" role="alertdialog" aria-label="Confirm the orders">
              <p className="dial-cb__p">
                This sends {ready.length} real {ready.length === 1 ? 'order' : 'orders'} to Coinbase, {usd2.format(total)} in all. They cannot be taken back once they fill.
              </p>
              <button type="button" className="dial-run" onClick={() => void place()} disabled={busy !== null}>
                {busy === 'place' ? 'Sending' : `Yes, place ${ready.length === 1 ? 'it' : 'them'}`}
              </button>
              <button type="button" className="dial-cb__again" onClick={() => setConfirm(false)} disabled={busy !== null}>
                Not now
              </button>
            </div>
          ) : (
            <button type="button" className="dial-run" onClick={() => setConfirm(true)} disabled={busy !== null}>
              Place {ready.length === 1 ? 'this order' : `these ${ready.length} orders`}
            </button>
          )}

          {results ? (
            <div className="dial-live__list" data-dial="placed">
              {results.map((r) => (
                <div key={`${r.productId}-${r.side}`} className="dial-orow">
                  <span className="dial-side" data-side={r.side}>{r.side}</span>
                  <div>
                    <div className="dial-omain">
                      {r.coin}: {r.ok ? 'resting on Coinbase' : 'not placed'}
                    </div>
                    <div className="dial-owhy">{r.ok ? `Order ${r.orderId}` : r.reason}</div>
                  </div>
                  <div className="dial-onum" />
                </div>
              ))}
            </div>
          ) : null}

          <div className="dial-live__open">
            <p className="dial-cb__p">{open.length === 0 ? 'The dial has no orders resting on Coinbase.' : `The dial has ${open.length} ${open.length === 1 ? 'order' : 'orders'} resting on Coinbase:`}</p>
            {open.length > 0 ? (
              <>
                <div className="dial-live__list">
                  {open.map((o) => (
                    <div key={o.orderId} className="dial-orow">
                      <span className="dial-side" data-side={o.side}>{o.side}</span>
                      <div>
                        <div className="dial-omain">
                          {o.baseSize} {o.productId} <span>at ${o.limitPrice}</span>
                        </div>
                        <div className="dial-owhy">{o.endTime ? `Until ${until.format(new Date(o.endTime))} UTC.` : 'Open.'}</div>
                      </div>
                      <div className="dial-onum" />
                    </div>
                  ))}
                </div>
                <button type="button" className="dial-cb__again" onClick={() => void cancel()} disabled={busy !== null}>
                  {busy === 'cancel' ? 'Cancelling' : 'Cancel the dial’s resting orders'}
                </button>
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
