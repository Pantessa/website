'use client'

// The settings of a store that exists, each under a plain heading with one sentence of what it does and its own
// Save: name, payout address, the email when an order is paid, webhook address, quote address, stock tokens, pause.
//
// The checks are the server's and are not touched here (PATCH /api/checkout/merchant). Where the money goes, and
// where a link's price is asked, change only with a fresh signature from the owner's wallet: the same two messages
// as before (lib/checkout/spec payoutChangeMessage, quoteUrlChangeMessage), asked only for the one that changed.
// A sign-in by email, Google or Apple signs with the account's own wallet and that wallet shows no prompt of its
// own, so the payout change is confirmed on a card of THIS page first: the old address, the new one, one button.
// That card stops a mistaken press and nothing else. What stops someone else's press is the server's second step
// (lib/checkout/change-spec): every change to the payout, webhook or quote address is emailed to the owner, and a
// payout change on a store that has been paid WAITS before it takes effect. This file only says so in words.

import { useEffect, useState, type ReactNode } from 'react'
import { useAccount, useSignMessage } from 'wagmi'
import { payoutChangeMessage, quoteUrlChangeMessage } from '@/lib/checkout/spec'
import type { CheckoutState, Merchant } from './types'
import { SETTINGS, SETTINGS_STOCKS, shortAddress, whenText } from './SetupWords'

/** The "order paid" email. Whether an address is on file is asked once this section is drawn, so the page never waits for it. */
const MAIL = {
  title: 'Email me when an order is paid',
  what: 'One email for each paid order, to the address on your sign-in: the amount, what it was for and a link to your orders.',
  none: 'There is no email address on your sign-in, so Pantessa has nowhere to send this. Paid orders show on this page.',
  checking: 'Checking for an email address on your sign-in...',
  unread: 'Pantessa could not check just now whether your sign-in has an email address. If it has none, no email is sent.',
  on: 'Turn on',
  off: 'Turn off',
  nowOn: 'On. You get an email when an order is paid.',
  nowOff: 'Off. No email is sent when an order is paid.',
} as const

const ADDR = /^0x[0-9a-fA-F]{40}$/
type Said = { tone: 'ok' | 'bad'; text: string } | null
type Answer = { ok: boolean; status: number; data: { error?: string; sign?: { quoteUrl?: string }; notified?: boolean; pendingPayout?: { effectiveAt: string } | null } }

async function patch(body: Record<string, unknown>): Promise<Answer | null> {
  try {
    const res = await fetch('/api/checkout/merchant', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { ok: res.ok, status: res.status, data: (await res.json().catch(() => ({}))) as Answer['data'] }
  } catch {
    return null
  }
}
/** The server's sentence, with this page's word for its "merchant". */
/** "Saved.", and that an email about the change went out when one did. */
const saved = (d: Answer['data']) => SETTINGS.saved + (d.notified === true ? SETTINGS.mailed : '')
const words = (a: Answer | null) => (a ? (a.data.error ? a.data.error.replace(/\bthis merchant\b/g, 'this store').replace(/\bthe merchant\b/g, 'the store') : SETTINGS.failed) : SETTINGS.offline)

function Section({ id, title, what, children, said }: { id: string; title: string; what: string; children: ReactNode; said: Said }) {
  return (
    <section className="ckd-set ckd-anchor" id={id} data-cko-set={id.replace('cko-set-', '')}>
      <h3 className="ckd-h3">{title}</h3>
      <p className="ckd-fine" style={{ marginTop: 0 }}>{what}</p>
      {children}
      {said ? <p className="ckd-says" data-tone={said.tone} role="status" data-checkout-note>{said.text}</p> : null}
    </section>
  )
}

export default function StoreSettings({ state, merchant: m, onSaved }: { state: CheckoutState; merchant: Merchant; onSaved: () => Promise<void> | void }) {
  const { address: wallet } = useAccount()
  const { signMessageAsync } = useSignMessage()
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<Record<string, Said>>({})
  const say = (k: string, v: Said) => setSaid((s) => ({ ...s, [k]: v }))

  const [name, setName] = useState(m.name)
  const [payout, setPayout] = useState('')
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [payoutCheck, setPayoutCheck] = useState(false)
  const [hook, setHook] = useState(m.webhookUrl ?? '')
  const [quote, setQuote] = useState(m.quoteUrl ?? '')
  // What the server holds is what the fields show, once a save lands.
  useEffect(() => setName(m.name), [m.name])
  useEffect(() => setHook(m.webhookUrl ?? ''), [m.webhookUrl])
  useEffect(() => setQuote(m.quoteUrl ?? ''), [m.quoteUrl])

  // true or false once read, null when it could not be, undefined while asking.
  const [emailOnFile, setEmailOnFile] = useState<boolean | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    fetch('/api/checkout/merchant?ask=email', { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as { emailOnFile?: unknown }).emailOnFile : null))
      .catch(() => null)
      .then((v) => {
        if (live) setEmailOnFile(typeof v === 'boolean' ? v : null)
      })
    return () => {
      live = false
    }
  }, [m.id])
  const mailOn = m.paidEmail !== false

  // `done` may read the server's answer: whether the change waits, and whether an email about it was sent.
  const run = async (k: string, body: Record<string, unknown>, done: string | ((data: Answer['data']) => string)) => {
    setBusy(k)
    say(k, null)
    const a = await patch(body)
    if (a?.ok) {
      await onSaved()
      say(k, { tone: 'ok', text: typeof done === 'string' ? done : done(a.data) })
    } else say(k, { tone: 'bad', text: words(a) })
    setBusy(null)
    return !!a?.ok
  }

  // ── Where the money goes: a card of this page first, then the wallet's signature, then the server's check ──
  const to = payout.trim()
  const askPayout = () => {
    say('payout', null)
    if (!ADDR.test(to)) return say('payout', { tone: 'bad', text: SETTINGS.payoutBad })
    if (to.toLowerCase() === m.payoutAddress.toLowerCase()) return say('payout', { tone: 'bad', text: 'That is the address the store already pays.' })
    setPayoutCheck(true)
  }
  const signPayout = async () => {
    if (!wallet) return say('payout', { tone: 'bad', text: SETTINGS.payoutNoWallet })
    const issuedAt = Math.floor(Date.now() / 1000)
    setBusy('payout')
    say('payout', null)
    let signature: string
    try {
      signature = await signMessageAsync({ message: payoutChangeMessage(m.id, to, issuedAt) })
    } catch {
      setBusy(null)
      return say('payout', { tone: 'bad', text: SETTINGS.payoutNoSign })
    }
    const ok = await run('payout', { payoutAddress: to, signature, issuedAt }, (d) => (d.pendingPayout ? SETTINGS.payoutHeldDone(whenText(d.pendingPayout.effectiveAt)) : SETTINGS.payoutDone) + (d.notified === true ? SETTINGS.mailed : d.notified === false ? SETTINGS.notMailed : ''))
    if (ok) {
      setPayout('')
      setPayoutOpen(false)
      setPayoutCheck(false)
    }
  }

  // ── The quote address. The server signs for the address as IT writes it (a trailing slash, a lower-case host), so
  // it is asked first: an unsigned change is refused with the exact address to sign, and changes nothing. ──
  const saveQuote = async () => {
    setBusy('quote')
    say('quote', null)
    const first = await patch({ quoteUrl: quote })
    if (first?.ok) {
      await onSaved()
      say('quote', { tone: 'ok', text: saved(first.data) })
      return setBusy(null)
    }
    const toSign = first && first.status === 403 && typeof first.data.sign?.quoteUrl === 'string' ? first.data.sign.quoteUrl : null
    if (!toSign) {
      say('quote', { tone: 'bad', text: words(first) })
      return setBusy(null)
    }
    if (!wallet) {
      say('quote', { tone: 'bad', text: SETTINGS.quoteNoWallet })
      return setBusy(null)
    }
    const issuedAt = Math.floor(Date.now() / 1000)
    const message = quoteUrlChangeMessage(m.id, toSign, issuedAt)
    if (!message) {
      say('quote', { tone: 'bad', text: SETTINGS.quoteAscii })
      return setBusy(null)
    }
    let quoteSignature: string
    try {
      quoteSignature = await signMessageAsync({ message })
    } catch {
      say('quote', { tone: 'bad', text: SETTINGS.payoutNoSign })
      return setBusy(null)
    }
    await run('quote', { quoteUrl: toSign, quoteSignature, quoteIssuedAt: issuedAt }, saved)
  }

  const held = state.payoutHold?.applies === true
  const holdHours = Math.round((state.payoutHold?.seconds ?? 0) / 3600)
  const waiting = state.pendingPayout ?? null

  const showStocks = state.stocksOffered === true || m.acceptStocks === true

  return (
    <div data-cko-settings>
      <Section id="cko-set-name" title={SETTINGS.nameTitle} what={SETTINGS.nameWhat} said={said.name ?? null}>
        <form
          className="ckd-set__form"
          onSubmit={(e) => {
            e.preventDefault()
            void run('name', { name }, SETTINGS.saved)
          }}
        >
          <label className="ckd-label" htmlFor="cko-name">Name buyers see</label>
          <input id="cko-name" className="ckd-field ckd-field--plain" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          <div className="ckd-actions">
            <button type="submit" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null || name.trim() === m.name}>{SETTINGS.save}</button>
          </div>
        </form>
      </Section>

      <Section id="cko-set-payout" title={SETTINGS.payoutTitle} what={SETTINGS.payoutWhat} said={said.payout ?? null}>
        <p className="ckd-set__now" data-cko-payout-now>{m.payoutAddress}</p>
        {waiting ? <p className="ckd-fine" data-cko-payout-waiting>{SETTINGS.pendingLine(shortAddress(waiting.address), whenText(waiting.effectiveAt))}</p> : null}
        {!payoutOpen ? (
          <div className="ckd-actions">
            <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" onClick={() => setPayoutOpen(true)} data-cko-payout-open>{SETTINGS.payoutChange}</button>
          </div>
        ) : payoutCheck ? (
          <div className="ckd-confirm" data-cko-payout-confirm>
            <h4 className="ckd-h3">{SETTINGS.payoutConfirmTitle}</h4>
            <dl className="ckd-pair">
              <dt>{SETTINGS.payoutFrom}</dt>
              <dd>{m.payoutAddress}</dd>
              <dt>{SETTINGS.payoutTo}</dt>
              <dd data-cko-payout-new>{to.toLowerCase()}</dd>
            </dl>
            <p data-cko-payout-held={held ? 'yes' : 'no'}>{held ? SETTINGS.payoutConfirmHeld(holdHours) : SETTINGS.payoutConfirm}</p>
            <div className="ckd-row">
              <button type="button" className="ckd-btn ckd-btn--sm" disabled={busy !== null} onClick={() => void signPayout()} data-cko-payout-sign>{held ? SETTINGS.payoutYesHeld : SETTINGS.payoutYes}</button>
              <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null} onClick={() => setPayoutCheck(false)}>Back</button>
            </div>
          </div>
        ) : (
          <form
            className="ckd-set__form"
            onSubmit={(e) => {
              e.preventDefault()
              askPayout()
            }}
          >
            <label className="ckd-label" htmlFor="cko-payout">{SETTINGS.payoutNew}</label>
            <input id="cko-payout" className="ckd-field" value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="0x..." spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off" />
            <div className="ckd-actions">
              <button type="submit" className="ckd-btn ckd-btn--sm" data-cko-payout-next>Check the address</button>
              <button
                type="button"
                className="ckd-btn ckd-btn--sm ckd-btn--quiet"
                onClick={() => {
                  setPayoutOpen(false)
                  setPayout('')
                  say('payout', null)
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </Section>

      <Section id="cko-set-mail" title={MAIL.title} what={emailOnFile === false ? MAIL.none : MAIL.what} said={said.mail ?? null}>
        {emailOnFile === undefined ? <p className="ckd-fine">{MAIL.checking}</p> : null}
        {emailOnFile === null ? <p className="ckd-fine">{MAIL.unread}</p> : null}
        {emailOnFile === true || emailOnFile === null ? (
          <div className="ckd-actions" data-cko-paid-mail={mailOn ? 'on' : 'off'}>
            <span className="ckd-chip" data-tone={mailOn ? 'ok' : undefined}>{mailOn ? 'On' : 'Off'}</span>
            <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null} onClick={() => void run('mail', { paidEmail: !mailOn }, mailOn ? MAIL.nowOff : MAIL.nowOn)} data-cko-paid-mail-toggle>
              {mailOn ? MAIL.off : MAIL.on}
            </button>
          </div>
        ) : null}
      </Section>

      <Section id="cko-set-hook" title={SETTINGS.hookTitle} what={SETTINGS.hookWhat} said={said.hook ?? null}>
        <form
          className="ckd-set__form"
          onSubmit={(e) => {
            e.preventDefault()
            void run('hook', { webhookUrl: hook }, (d) => (hook.trim() ? SETTINGS.saved : 'Saved. No webhook address: paid orders show on this page.') + (d.notified === true ? SETTINGS.mailed : ''))
          }}
        >
          <label className="ckd-label" htmlFor="cko-hook">{SETTINGS.hookLabel}</label>
          <input id="cko-hook" className="ckd-field" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="https://yoursite.com/api/pantessa/webhook" spellCheck={false} autoComplete="off" autoCapitalize="off" inputMode="url" />
          <div className="ckd-actions">
            <button type="submit" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null || hook.trim() === (m.webhookUrl ?? '')} data-cko-hook-save>{SETTINGS.save}</button>
          </div>
        </form>
      </Section>

      <Section id="cko-set-quote" title={SETTINGS.quoteTitle} what={SETTINGS.quoteWhat} said={said.quote ?? null}>
        <form
          className="ckd-set__form"
          onSubmit={(e) => {
            e.preventDefault()
            void saveQuote()
          }}
        >
          <label className="ckd-label" htmlFor="cko-quote">{SETTINGS.quoteLabel}</label>
          <input id="cko-quote" className="ckd-field" value={quote} onChange={(e) => setQuote(e.target.value)} placeholder="https://yoursite.com/api/pantessa/quote" spellCheck={false} autoComplete="off" autoCapitalize="off" inputMode="url" />
          <div className="ckd-actions">
            <button type="submit" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null || quote.trim() === (m.quoteUrl ?? '')} data-cko-quote-save>{SETTINGS.save}</button>
          </div>
        </form>
      </Section>

      {showStocks ? (
        <Section id="cko-set-stocks" title={SETTINGS_STOCKS.title} what={SETTINGS_STOCKS.what} said={said.stocks ?? null}>
          <div className="ckd-actions" data-cko-accept-stocks={m.acceptStocks ? 'on' : 'off'}>
            <span className="ckd-chip" data-tone={m.acceptStocks ? 'ok' : undefined}>{m.acceptStocks ? SETTINGS_STOCKS.stateOn : SETTINGS_STOCKS.stateOff}</span>
            <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null} onClick={() => void run('stocks', { acceptStocks: !m.acceptStocks }, m.acceptStocks ? SETTINGS_STOCKS.nowOff : SETTINGS_STOCKS.nowOn)} data-cko-stocks-toggle>
              {m.acceptStocks ? SETTINGS_STOCKS.off : SETTINGS_STOCKS.on}
            </button>
          </div>
          {state.stocksOffered === false ? <p className="ckd-fine">{SETTINGS_STOCKS.notHere}</p> : null}
        </Section>
      ) : null}

      <Section id="cko-set-pause" title={m.paused ? 'The store is paused' : SETTINGS.pauseTitle} what={SETTINGS.pauseWhat} said={said.pause ?? null}>
        <div className="ckd-actions">
          <button type="button" className={`ckd-btn ckd-btn--sm ${m.paused ? '' : 'ckd-btn--quiet'}`} disabled={busy !== null} onClick={() => void run('pause', { paused: !m.paused }, m.paused ? SETTINGS.resumedNow : SETTINGS.pausedNow)} data-cko-pause>
            {m.paused ? SETTINGS.resume : SETTINGS.pause}
          </button>
        </div>
      </Section>
    </div>
  )
}
