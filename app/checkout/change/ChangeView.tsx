'use client'

// The cancel page's one screen per state: reading the link, the change it would cancel, cancelled, a link that no
// longer works, a link with nothing in it, and "could not be read just now". The secret is read from the fragment
// ONCE, removed from the address bar at once, kept in this component's memory only, and sent in a POST body.

import { useEffect, useRef, useState } from 'react'
import { CANCEL_TOKEN_RE } from '@/lib/checkout/change-spec'

const WORDS = {
  label: 'Pantessa Checkout',
  reading: 'Reading the link…',
  title: 'Cancel this payout change?',
  store: 'Store',
  now: 'Pays now',
  next: 'Would change to',
  when: 'Takes effect',
  what: 'Until it takes effect, every new order is still paid to the address the store pays now. If you cancel, it stays that way.',
  cancel: 'Cancel this change',
  cancelling: 'Cancelling…',
  doneTitle: 'The change is cancelled',
  done: 'The store keeps paying the address it paid before. Nothing else was changed.',
  after: 'If you did not ask for that change, someone else can sign in as you. Change the password of the email or account you sign in to Pantessa with, then check your store.',
  goneTitle: 'This link no longer works',
  gone: 'It was already used, the change was cancelled or replaced, or it has taken effect. Sign in to see where your store stands.',
  noneTitle: 'This link is not complete',
  none: 'Open the link from the email again, or copy all of it. Nothing was changed.',
  failTitle: 'The change could not be read just now',
  fail: 'Nothing was changed. Try again in a minute.',
  retry: 'Try again',
  dashboard: 'Open your store',
  help: 'Write to hello@pantessa.com',
} as const

interface Change {
  store: string
  from: string
  to: string
  effectiveAt: string
}
type Seen = { kind: 'reading' } | { kind: 'none' } | { kind: 'gone' } | { kind: 'fail' } | { kind: 'ready'; change: Change } | { kind: 'done'; keeps: string }

const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}

async function ask(body: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> } | null> {
  try {
    const res = await fetch('/api/checkout/merchant/change-cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', referrerPolicy: 'no-referrer' })
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> }
  } catch {
    return null
  }
}

export default function ChangeView() {
  const token = useRef<string | null>(null)
  const [seen, setSeen] = useState<Seen>({ kind: 'reading' })
  const [busy, setBusy] = useState(false)

  const look = async () => {
    if (!token.current) return setSeen({ kind: 'none' })
    setSeen({ kind: 'reading' })
    const a = await ask({ token: token.current, look: true })
    if (!a || (a.status !== 200 && a.status !== 404)) return setSeen({ kind: 'fail' })
    if (a.status === 404) return setSeen({ kind: 'gone' })
    setSeen({ kind: 'ready', change: { store: String(a.data.store ?? ''), from: String(a.data.from ?? ''), to: String(a.data.to ?? ''), effectiveAt: String(a.data.effectiveAt ?? '') } })
  }

  useEffect(() => {
    // Read the fragment, then take it out of the address bar at once. A second run of this effect (a remount) finds
    // it already gone and keeps what was read. A link opened again in this same tab arrives as a `hashchange`.
    const read = () => {
      const raw = window.location.hash.replace(/^#/, '')
      if (raw) {
        window.history.replaceState(null, '', window.location.pathname)
        token.current = CANCEL_TOKEN_RE.test(raw) ? raw : ''
      } else if (token.current === null) token.current = ''
      void look()
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cancel = async () => {
    if (!token.current) return
    setBusy(true)
    const a = await ask({ token: token.current })
    setBusy(false)
    if (!a || (a.status !== 200 && a.status !== 404)) return setSeen({ kind: 'fail' })
    if (a.status === 404) return setSeen({ kind: 'gone' })
    token.current = ''
    setSeen({ kind: 'done', keeps: String(a.data.keeps ?? '') })
  }

  return (
    <main className="ckx" data-cko-change={seen.kind}>
      <p className="ckx__label mono">{WORDS.label}</p>
      {seen.kind === 'reading' ? <h1 className="ckx__title">{WORDS.reading}</h1> : null}

      {seen.kind === 'ready' ? (
        <>
          <h1 className="ckx__title">{WORDS.title}</h1>
          <dl className="ckx__pair mono">
            <dt>{WORDS.store}</dt>
            <dd data-cko-change-store>{seen.change.store}</dd>
            <dt>{WORDS.now}</dt>
            <dd data-cko-change-from>{seen.change.from}</dd>
            <dt>{WORDS.next}</dt>
            <dd data-cko-change-to>{seen.change.to}</dd>
            <dt>{WORDS.when}</dt>
            <dd>{when(seen.change.effectiveAt)}</dd>
          </dl>
          <p className="ckx__fine" style={{ margin: '0 0 20px' }}>{WORDS.what}</p>
          <button type="button" className="ckx__btn" disabled={busy} onClick={() => void cancel()} data-cko-change-cancel>
            {busy ? WORDS.cancelling : WORDS.cancel}
          </button>
        </>
      ) : null}

      {seen.kind === 'done' ? (
        <>
          <h1 className="ckx__title">{WORDS.doneTitle}</h1>
          <p className="ckx__box ckx__box--done" role="status">{WORDS.done}</p>
          {seen.keeps ? (
            <dl className="ckx__pair mono">
              <dt>{WORDS.now}</dt>
              <dd data-cko-change-keeps>{seen.keeps}</dd>
            </dl>
          ) : null}
          <p className="ckx__fine">{WORDS.after}</p>
          <p className="ckx__fine">
            <a href="/dashboard/checkout">{WORDS.dashboard}</a> · <a href="mailto:hello@pantessa.com">{WORDS.help}</a>
          </p>
        </>
      ) : null}

      {seen.kind === 'gone' || seen.kind === 'none' ? (
        <>
          <h1 className="ckx__title">{seen.kind === 'gone' ? WORDS.goneTitle : WORDS.noneTitle}</h1>
          <p className="ckx__box" role="status">{seen.kind === 'gone' ? WORDS.gone : WORDS.none}</p>
          <p className="ckx__fine">
            <a href="/dashboard/checkout">{WORDS.dashboard}</a> · <a href="mailto:hello@pantessa.com">{WORDS.help}</a>
          </p>
        </>
      ) : null}

      {seen.kind === 'fail' ? (
        <>
          <h1 className="ckx__title">{WORDS.failTitle}</h1>
          <p className="ckx__box" role="alert">{WORDS.fail}</p>
          <button type="button" className="ckx__btn" onClick={() => void look()}>{WORDS.retry}</button>
        </>
      ) : null}
    </main>
  )
}
