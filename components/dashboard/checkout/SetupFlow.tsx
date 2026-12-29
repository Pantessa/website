'use client'

// The first run of /dashboard/checkout, up to the open store: name it, say how it will take payments (pay links, or on
// the owner's own site), then say where the money goes. One thing per screen. The answer to the question is not sent
// anywhere: it only decides what the page shows after the store is made (the first link, or the two secrets). Nothing is saved until "Open my store": the store is made by ONE request (POST /api/checkout/merchant) with
// the two fields it needs. A webhook address and a quote address are settings for later, not questions for a
// stranger. The answer carries the webhook secret, once; the page shows it
// beside the key on the site way, and drops it on the links way.

import { useEffect, useRef, useState } from 'react'
import type { CheckoutState, Merchant } from './types'
import { SETUP, SETUP_STEPS, type SetupWay } from './SetupWords'

const ADDR = /^0x[0-9a-fA-F]{40}$/

/** The stepper every first-run screen wears. `at` is the current step, from 0. */
export function SetupSteps({ at, way }: { at: number; way?: SetupWay | null }) {
  return (
    <ol className="ckd-steps" aria-label="Steps to open a store" data-cko-steps={at + 1}>
      {SETUP_STEPS[way ?? 'unsure'].map((s, i) => (
        <li key={s} data-at={i === at ? 'now' : i < at ? 'done' : 'next'} aria-current={i === at ? 'step' : undefined}>
          <b aria-hidden>{i < at ? '✓' : i + 1}</b>
          {s}
        </li>
      ))}
    </ol>
  )
}

/** An address in groups of four, the first and the last group marked: the two a person compares. */
function ReadBack({ address }: { address: string }) {
  const body = address.slice(2)
  const groups = body.match(/.{1,4}/g) ?? []
  return (
    <div className="ckd-readback" data-cko-readback>
      <span className="ckd-label">{SETUP.payoutCheck}</span>
      <p className="ckd-readback__addr" aria-label={address}>
        {groups.map((g, i) => (
          <span key={i} data-edge={i === 0 || i === groups.length - 1 ? '' : undefined}>
            {i === 0 ? `0x${g}` : g}
          </span>
        ))}
      </p>
    </div>
  )
}

export default function SetupFlow({
  state,
  sessionAddress,
  onCreated,
}: {
  state: CheckoutState
  /** The wallet this visitor signed in with. A default for the payout address, never more than that. */
  sessionAddress: string | null
  /** The store exists now. `webhookSecret` is the only time the server says it. */
  onCreated: (merchant: Merchant, webhookSecret: string | null, way: SetupWay) => void
}) {
  const [step, setStep] = useState<'name' | 'way' | 'payout'>('name')
  const [way, setWay] = useState<SetupWay | null>(null)
  const [name, setName] = useState('')
  const [payout, setPayout] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const head = useRef<HTMLHeadingElement | null>(null)

  // A default only: what is saved is what the owner submits. Pantessa's own wallets get the address the server
  // suggests (with its warning, below); everyone else gets the wallet they signed in with.
  const suggested = state.suggestedPayout ?? null
  useEffect(() => {
    if (touched) return
    setPayout((now) => now || suggested || sessionAddress || '')
  }, [suggested, sessionAddress, touched])

  // A step change moves the reader to the new step's heading (a phone has scrolled past it).
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    head.current?.focus()
  }, [step])

  const cleanName = name.replace(/\s+/g, ' ').trim()
  const to = payout.trim()
  const isSuggested = !!suggested && to.toLowerCase() === suggested.toLowerCase()
  const isMine = !isSuggested && !!sessionAddress && to.toLowerCase() === sessionAddress.toLowerCase()

  const create = async () => {
    if (!way) return setStep('way')
    if (!ADDR.test(to)) {
      setError(SETUP.payoutBad)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/checkout/merchant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: cleanName, payoutAddress: to }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; merchant?: Merchant; webhookSecret?: string }
      if (!res.ok || !data.merchant) {
        // The server's own sentence, with "store" for its word "merchant" (the visible word on this page).
        setError(data.error ? data.error.replace(/\bthe merchant\b/g, 'the store').replace(/\ba merchant\b/g, 'a store') : SETUP.failed)
        return
      }
      onCreated(data.merchant, data.webhookSecret ?? null, way)
    } catch {
      setError(SETUP.offline)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-checkout-merchant="new" data-cko-setup={step}>
      <SetupSteps at={step === 'payout' ? 1 : 0} way={way} />
      {step === 'name' ? (
        <form
          className="ckd-card"
          onSubmit={(e) => {
            e.preventDefault()
            if (cleanName.length < 2) {
              setError(SETUP.nameShort)
              return
            }
            setError(null)
            setStep('way')
          }}
        >
          <h2 className="ckd-h2" tabIndex={-1} ref={head}>{SETUP.nameTitle}</h2>
          <p className="ckd-lede">{SETUP.nameHint}</p>
          <div style={{ marginTop: 16 }}>
            <label className="ckd-label" htmlFor="cko-name">{SETUP.nameLabel}</label>
            <input id="cko-name" className="ckd-field ckd-field--plain" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="organization" enterKeyHint="next" />
          </div>
          {cleanName ? (
            <div className="ckd-preview" data-cko-name-preview>
              <span className="ckd-label">{SETUP.namePreview}</span>
              <p className="ckd-preview__pay">
                <span>Pay </span>
                {cleanName}
              </p>
            </div>
          ) : null}
          {error ? <p className="ckd-says" data-tone="bad" role="alert" data-checkout-note>{error}</p> : null}
          <div className="ckd-actions">
            <button type="submit" className="ckd-btn ckd-btn--wide" data-cko-next>{SETUP.nameNext}</button>
          </div>
        </form>
      ) : step === 'way' ? (
        <div className="ckd-card">
          <h2 className="ckd-h2" tabIndex={-1} ref={head}>{SETUP.wayTitle}</h2>
          <p className="ckd-lede">{SETUP.wayLede}</p>
          <div className="ckd-ways">
            {(['links', 'site'] as const).map((w) => (
              <button
                key={w}
                type="button"
                className="ckd-way"
                data-cko-way={w}
                data-picked={way === w ? '' : undefined}
                onClick={() => {
                  setWay(w)
                  setStep('payout')
                }}
              >
                <span className="ckd-way__title">{SETUP.ways[w].title}</span>
                <span className="ckd-way__what">{SETUP.ways[w].what}</span>
                <span className="ckd-way__end">
                  <span className="ckd-label">{SETUP.wayEnd}</span>
                  {SETUP.ways[w].end}
                </span>
              </button>
            ))}
          </div>
          <div className="ckd-actions">
            <button type="button" className="ckd-btn ckd-btn--quiet ckd-btn--wide" onClick={() => setStep('name')} data-cko-back>{SETUP.back}</button>
          </div>
        </div>
      ) : (
        <form
          className="ckd-card"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <h2 className="ckd-h2" tabIndex={-1} ref={head}>{SETUP.payoutTitle}</h2>
          <p className="ckd-lede">{SETUP.payoutNote}</p>
          <div className="ckd-get" data-cko-get>
            <h3 className="ckd-h3">{SETUP.getTitle}</h3>
            <p className="ckd-fine">{SETUP.getWhat}</p>
          </div>
          <div style={{ marginTop: 16 }}>
            <label className="ckd-label" htmlFor="cko-payout">{SETUP.payoutLabel}</label>
            <input
              id="cko-payout"
              className="ckd-field"
              value={payout}
              onChange={(e) => {
                setTouched(true)
                setPayout(e.target.value)
              }}
              placeholder="0x..."
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
            />
          </div>
          {isSuggested ? (
            <p className="ckd-fine" data-cko-suggested>
              Filled in with Pantessa&apos;s own USDC address. Money paid here is mixed with company funds: fine for a test payment, use a separate address for a shop&apos;s real income.
            </p>
          ) : isMine ? (
            <p className="ckd-fine" data-cko-mine>{SETUP.payoutFromSession}</p>
          ) : sessionAddress ? (
            <button
              type="button"
              className="ckd-link"
              data-cko-use-mine
              onClick={() => {
                setTouched(true)
                setPayout(sessionAddress)
              }}
            >
              {SETUP.payoutUseMine}
            </button>
          ) : null}
          {ADDR.test(to) ? <ReadBack address={to} /> : null}
          <p className="ckd-fine">{SETUP.payoutLater}</p>
          {error ? (
            <p className="ckd-says" data-tone="bad" role="alert" data-checkout-note>{error}</p>
          ) : null}
          <div className="ckd-actions">
            <button type="submit" className="ckd-btn ckd-btn--wide" disabled={busy} data-cko-create>{busy ? SETUP.creating : SETUP.create}</button>
            <button
              type="button"
              className="ckd-btn ckd-btn--quiet ckd-btn--wide"
              disabled={busy}
              onClick={() => {
                setError(null)
                setStep('way')
              }}
            >
              {SETUP.back}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
