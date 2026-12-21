'use client'

// A pay link's one island (Pantessa Checkout, lib/checkout/link-spec, 2026-12-18; the buyer's pass, 2026-12-21).
//
// A person opened this from a text message or an email. In one screen it says who is asking, what for, how much, and
// that the money goes straight to the store's own wallet; then one button. Under the button it names the ways to pay
// that are TRUE here: USDC on Base and other crypto always, stocks only when the server lists them, and shares "as
// they are" only when this store chose to take them (`facts`, read on the server by lib/checkout/link-open).
//
// The press asks the SERVER to open the link: the server reads the link's stored row, asks the store for the price
// when the link has none of its own, makes an ordinary order and answers with its pay page. This component sends
// nothing but the press: no amount, no wallet, no parameters. Nothing is paid here. The pay page is where the visitor
// connects, picks a way to pay and signs. The hand-over stays inside the same frame: the pay page is opened in place,
// with the button held in its busy state until it is drawn.
//
// Every state says what to do next: a closed link, a paused store, a link already paid, an amount outside what an
// order may be, a price that is slow, refused or unreachable. The words are in ./link/words, shared with the home's
// drawing of this page.

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { LinkFacts, LinkStop, OpenReason } from '@/lib/checkout/link-open'
import { LINK_PAGE, PAID_WORDS, fill, stopWords, waysFor } from './link/words'
import './checkout.css'
import './link/link.css'

export interface PublicLink {
  id: string
  merchant: string
  title: string
  state: 'open' | 'closed' | 'paid'
  amount: string | null
  currency: string | null
  once: boolean
}

const money = (amount: string, currency: string | null) => `${currency === 'EUR' ? '€' : '$'}${amount}`
/** Only an address on this site's own pay page is followed. */
const payPath = (url: unknown): string | null => {
  if (typeof url !== 'string') return null
  try {
    const u = new URL(url, window.location.origin)
    return /^\/pay\/co_[a-z0-9]{24}$/.test(u.pathname) ? u.pathname : null
  } catch {
    return null
  }
}
/** When the wait is said out loud, and when the press gives up (the server's own limit is 30 seconds). */
const SLOW_MS = 2500
const GIVE_UP_MS = 20000
/** If the pay page has not been drawn in place by then, it is loaded the plain way. */
const HANDOVER_MS = 6000

type Answer = { url?: unknown; error?: string; reason?: OpenReason; next?: string; state?: 'closed' | 'paid'; says?: string }

export default function OpenPayLink({ link, facts }: { link: PublicLink; facts: LinkFacts }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [slow, setSlow] = useState(false)
  const [state, setState] = useState(link.state)
  const [stop, setStop] = useState<LinkStop | null>(facts.stop)
  const [note, setNote] = useState<string | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [says, setSays] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const turn = useRef(0)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const clear = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }
  useEffect(() => clear, [])

  const store = link.merchant
  const fixed = link.amount ? money(link.amount, link.currency) : null

  const open = async () => {
    if (busy) return
    const mine = ++turn.current
    setBusy(true)
    setSlow(false)
    setNote(null)
    setNext(null)
    setSays(null)
    clear()
    timers.current.push(setTimeout(() => mine === turn.current && setSlow(true), SLOW_MS))
    const fail = (words: string, then: string | null = null) => {
      clear()
      setNote(words)
      setNext(then)
      setTried(true)
      setSlow(false)
      setBusy(false)
    }
    try {
      const res = await Promise.race([fetch(`/api/checkout/links/${link.id}/open`, { method: 'POST', cache: 'no-store' }), new Promise<null>((done) => timers.current.push(setTimeout(() => done(null), GIVE_UP_MS)))])
      if (mine !== turn.current) return
      if (!res) {
        // The answer is no longer waited for: a late one is dropped, and pressing again asks afresh.
        turn.current++
        return fail(LINK_PAGE.timedOut)
      }
      const data = (await res.json().catch(() => ({}))) as Answer
      const path = res.ok ? payPath(data.url) : null
      if (path) {
        // The hand-over: the pay page is drawn in place, in the same frame, while this button stays busy.
        clear()
        setSlow(false)
        router.push(path)
        timers.current.push(setTimeout(() => window.location.pathname !== path && window.location.assign(path), HANDOVER_MS))
        return
      }
      if (data.state) setState(data.state)
      if (data.reason === 'closed' || data.reason === 'paused') setStop(data.reason)
      if (typeof data.says === 'string' && data.says) setSays(data.says)
      fail(data.error ?? LINK_PAGE.failed, typeof data.next === 'string' && data.next ? data.next : null)
    } catch {
      if (mine === turn.current) fail(LINK_PAGE.offline)
    }
  }

  const live = state === 'open' && !stop
  const halted = live || state === 'paid' ? null : stopWords(stop ?? 'closed', store, fixed, facts.min, facts.max)
  const ways = waysFor(store, facts.stocks, facts.shares)

  return (
    <section className="cko ckl" data-cko-link={state} data-cko-link-priced={link.amount ? 'fixed' : 'quote'} data-ckl-stop={halted ? (stop ?? 'closed') : undefined} data-ckl-stocks={facts.stocks ? 'on' : 'off'} data-ckl-shares={facts.shares ? 'on' : 'off'}>
      <p className="cko__to mono">{LINK_PAGE.from}</p>
      <h1 className="cko__merchant cko__merchant--what">{store}</h1>
      <p className="cko__what" data-cko-what>{link.title}</p>
      {fixed ? <p className="cko__amount" data-cko-link-amount>{fixed}</p> : null}

      {live ? (
        <>
          {!fixed ? (
            <p className="ckl__sub" data-cko-link-quote>
              {fill(LINK_PAGE.quote, store)}
            </p>
          ) : link.currency === 'EUR' ? (
            <p className="ckl__sub" data-ckl-euro>
              {LINK_PAGE.euro}
            </p>
          ) : null}
          <p className="ckl__goes" data-ckl-goes>
            {fill(LINK_PAGE.goes, store)}
          </p>
          <button type="button" className="btn btn--solid cko__pay" onClick={() => void open()} disabled={busy} aria-busy={busy} data-cko-link-open>
            {busy ? (fixed ? LINK_PAGE.opening : fill(LINK_PAGE.asking, store)) : tried ? LINK_PAGE.goAgain : fixed ? LINK_PAGE.go : LINK_PAGE.goQuote}
          </button>
          <p className="cko__fine ckl__fine" role="status" data-ckl-wait={busy && slow ? '' : undefined}>
            {busy && slow ? (fixed ? LINK_PAGE.slow : fill(LINK_PAGE.slowQuote, store)) : LINK_PAGE.fine}
          </p>
        </>
      ) : state === 'paid' ? (
        <>
          <p className="cko__state cko__state--done" role="status">{PAID_WORDS.says}</p>
          <button type="button" className="btn btn--solid cko__pay ckl__see" onClick={() => void open()} disabled={busy} aria-busy={busy} data-cko-link-open>
            {busy ? LINK_PAGE.opening : PAID_WORDS.see}
          </button>
          <p className="cko__fine" data-ckl-next>{fill(PAID_WORDS.next, store)}</p>
        </>
      ) : halted ? (
        <>
          <p className="cko__state" role="status">{halted.says}</p>
          <p className="ckl__next" data-ckl-next>
            {halted.next}
          </p>
          {stop === 'paused' ? (
            <button type="button" className="btn ckl__again" onClick={() => window.location.reload()} data-ckl-again>
              Check again
            </button>
          ) : null}
        </>
      ) : null}

      {note && !halted ? (
        <p className="cko__note mono" role="status" data-cko-link-note>
          {note}
        </p>
      ) : null}
      {says && !halted ? (
        <p className="cko__says" data-cko-link-says>
          {store} says: {says}
        </p>
      ) : null}
      {next && !halted ? (
        <p className="ckl__next" data-ckl-next>
          {next}
        </p>
      ) : null}

      {live ? (
        <div className="ckl__ways" data-ckl-ways={ways.length}>
          <p className="ckl__wayshead mono">{LINK_PAGE.waysHead}</p>
          <ul>
            {ways.map((w) => (
              <li key={w.key} data-ckl-way={w.key}>
                <span className="ckl__wayname">{w.name}</span>
                <span className="ckl__wayhow">{w.how}</span>
              </li>
            ))}
          </ul>
          <p className="ckl__waystail">{LINK_PAGE.waysTail}</p>
        </div>
      ) : null}

      <p className="cko__foot ckl__foot">
        {live ? (
          <span className="ckl__care">
            {link.once ? `${LINK_PAGE.once} ` : ''}
            {LINK_PAGE.care}
          </span>
        ) : null}
        <span className="mono">Link {link.id}</span>
        <span className="mono">
          {LINK_PAGE.foot}{' '}
          <a className="ckl__how" href="/checkout" target="_blank" rel="noopener">
            {LINK_PAGE.how}
          </a>
        </span>
      </p>
    </section>
  )
}
