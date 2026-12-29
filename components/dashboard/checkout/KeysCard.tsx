'use client'

// The two secrets a server needs, in ONE place: the account's secret key (`yf_`, made and rolled through /api/keys,
// the same API the API key page uses) and the store's webhook secret (PATCH /api/checkout/merchant rotateSecret).
// Each is shown once, with a copy button, beside a ready `.env` block and the one line for an AI coding tool.
//
// Nothing here changes what a key may do or how a secret is made: this card only calls the two routes that exist.
// A store with no key and no webhook address (a links store) sees one quiet, optional press here and nothing else.
// Making a NEW secret stops the old one, so both replacements sit behind a second, explained press.

import { useEffect, useRef, useState } from 'react'
import { CHECKOUT_ONE_LINE } from '@/app/checkout/copy'
import type { CheckoutState } from './types'
import { KEYS, envBlock } from './SetupWords'

type KeyInfo = NonNullable<CheckoutState['key']>

const day = (iso: string | null) => {
  if (!iso) return 'never'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? 'never' : d.toLocaleDateString()
}

/** A copy button that says what happened. If the clipboard is closed to the page, the value beside it is selectable. */
export function CopyButton({ value, label = KEYS.copy, quiet, what }: { value: string; label?: string; quiet?: boolean; what: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), [])
  return (
    <button
      type="button"
      className={`ckd-btn ckd-btn--sm${quiet ? ' ckd-btn--quiet' : ''}`}
      data-cko-copy={what}
      data-copied={copied ? '' : undefined}
      aria-label={`${label}: ${what}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          if (timer.current) window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setCopied(false), 2400)
        } catch {
          /* clipboard unavailable: the value is selectable */
        }
      }}
    >
      <span aria-live="polite">{copied ? KEYS.copied : label}</span>
    </button>
  )
}

export default function KeysCard({
  keyInfo,
  freshHookSecret,
  firstRun,
  hasHook,
  onChanged,
  onDone,
}: {
  /** The account's key as the server lists it (prefix and dates), or null when none is made. */
  keyInfo: KeyInfo | null
  /** The webhook secret the store's creation just answered with. Held by the page, never stored. */
  freshHookSecret: string | null
  /** The first run: the card is the whole step and ends with "I have saved them". */
  firstRun?: boolean
  /** The store has a webhook address, so its webhook secret matters even with no key. */
  hasHook?: boolean
  /** A key was made or rolled: the page reads its state again. */
  onChanged: () => void
  /** First run only: the owner says the secrets are saved. */
  onDone?: () => void
}) {
  const [keySecret, setKeySecret] = useState<string | null>(null)
  const [hookSecret, setHookSecret] = useState<string | null>(freshHookSecret)
  const [busy, setBusy] = useState<'key' | 'hook' | null>(null)
  const [confirm, setConfirm] = useState<'key' | 'hook' | null>(null)
  const [error, setError] = useState<{ on: 'key' | 'hook'; text: string } | null>(null)
  useEffect(() => {
    if (freshHookSecret) setHookSecret(freshHookSecret)
  }, [freshHookSecret])

  const makeKey = async (rotate: boolean) => {
    setBusy('key')
    setError(null)
    setConfirm(null)
    try {
      const res = await fetch('/api/keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rotate ? { rotate: true } : {}) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; secret?: string; code?: string }
      if (!res.ok || !data.secret) {
        // Made in another tab since this page loaded: say what is true now, and offer the roll.
        setError({ on: 'key', text: data.code === 'KEY_EXISTS' ? KEYS.keyExists : (data.error ?? KEYS.keyFailed) })
        if (data.code === 'KEY_EXISTS') onChanged()
        return
      }
      setKeySecret(data.secret)
      onChanged()
    } catch {
      setError({ on: 'key', text: KEYS.keyFailed })
    } finally {
      setBusy(null)
    }
  }

  const newHookSecret = async () => {
    setBusy('hook')
    setError(null)
    setConfirm(null)
    try {
      const res = await fetch('/api/checkout/merchant', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rotateSecret: true }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; webhookSecret?: string }
      if (!res.ok || !data.webhookSecret) {
        setError({ on: 'hook', text: data.error ?? KEYS.hookFailed })
        return
      }
      setHookSecret(data.webhookSecret)
    } catch {
      setError({ on: 'hook', text: KEYS.hookFailed })
    } finally {
      setBusy(null)
    }
  }

  const anyShown = !!keySecret || !!hookSecret
  const env = envBlock(keySecret, hookSecret)
  const bare = !firstRun && !keyInfo && !anyShown && !hasHook

  if (bare) {
    return (
      <div className="ckd-card ckd-anchor" id="cko-keys" data-cko-keys="optional">
        <h2 className="ckd-h2">{KEYS.bareTitle}</h2>
        <p className="ckd-lede">{KEYS.bareLede}</p>
        <div className="ckd-actions">
          <button type="button" className="ckd-btn ckd-btn--quiet ckd-btn--wide" disabled={busy !== null} onClick={() => void makeKey(false)} data-cko-make-key>{busy === 'key' ? KEYS.keyMaking : KEYS.keyMake}</button>
        </div>
        {error ? <p className="ckd-says" data-tone="bad" role="alert">{error.text}</p> : null}
      </div>
    )
  }

  return (
    <div className="ckd-card ckd-anchor" id="cko-keys" data-cko-keys={keySecret ? 'shown' : keyInfo ? 'made' : 'none'}>
      <h2 className="ckd-h2">{KEYS.title}</h2>
      <p className="ckd-lede">{KEYS.lede}</p>
      {anyShown ? <p className="ckd-once" data-cko-once>{KEYS.once}</p> : null}

      {/* 1. The secret key */}
      <div className="ckd-secret" data-shown={keySecret ? '' : undefined} data-cko-key>
        <div className="ckd-secret__head">
          <h3 className="ckd-h3">{KEYS.keyLabel}</h3>
          <span className="ckd-secret__env">{KEYS.keyEnv}</span>
        </div>
        {keySecret ? (
          <div className="ckd-secret__value">
            <code data-cko-key-secret>{keySecret}</code>
            <CopyButton value={keySecret} what={KEYS.keyLabel} />
          </div>
        ) : keyInfo ? (
          <>
            <p className="ckd-fine" style={{ marginTop: 0 }}>
              <span className="ckd-mono" style={{ color: 'var(--fg)' }}>{keyInfo.prefix}…</span> Made {day(keyInfo.createdAt)}. Last used {day(keyInfo.lastUsedAt)}.
            </p>
            <p className="ckd-fine">{KEYS.keyExists}</p>
            {confirm === 'key' ? (
              <div className="ckd-confirm" data-cko-roll-confirm>
                <p>{KEYS.keyRollConfirm}</p>
                <div className="ckd-row">
                  <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--danger" disabled={busy !== null} onClick={() => void makeKey(true)} data-cko-roll-yes>{KEYS.keyRollYes}</button>
                  <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" onClick={() => setConfirm(null)}>{KEYS.cancel}</button>
                </div>
              </div>
            ) : (
              <div className="ckd-row" style={{ marginTop: 10 }}>
                <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null} onClick={() => setConfirm('key')} data-cko-roll>{KEYS.keyRoll}</button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="ckd-fine" style={{ marginTop: 0 }}>{KEYS.keyNone}</p>
            <div className="ckd-row" style={{ marginTop: 10 }}>
              <button type="button" className="ckd-btn ckd-btn--wide" disabled={busy !== null} onClick={() => void makeKey(false)} data-cko-make-key>{busy === 'key' ? KEYS.keyMaking : KEYS.keyMake}</button>
            </div>
          </>
        )}
        {error?.on === 'key' ? <p className="ckd-says" data-tone="bad" role="alert">{error.text}</p> : null}
      </div>

      {/* 2. The webhook secret */}
      <div className="ckd-secret" data-shown={hookSecret ? '' : undefined} data-cko-hook-secret-box>
        <div className="ckd-secret__head">
          <h3 className="ckd-h3">{KEYS.hookLabel}</h3>
          <span className="ckd-secret__env">{KEYS.hookEnv}</span>
        </div>
        {hookSecret ? (
          <div className="ckd-secret__value" data-checkout-secret>
            <code data-cko-hook-secret>{hookSecret}</code>
            <CopyButton value={hookSecret} what={KEYS.hookLabel} />
          </div>
        ) : (
          <>
            <p className="ckd-fine" style={{ marginTop: 0 }}>{KEYS.hookHidden}</p>
            {confirm === 'hook' ? (
              <div className="ckd-confirm" data-cko-hook-confirm>
                <p>{KEYS.hookNewConfirm}</p>
                <div className="ckd-row">
                  <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--danger" disabled={busy !== null} onClick={() => void newHookSecret()} data-cko-hook-yes>{KEYS.hookNewYes}</button>
                  <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" onClick={() => setConfirm(null)}>{KEYS.cancel}</button>
                </div>
              </div>
            ) : (
              <div className="ckd-row" style={{ marginTop: 10 }}>
                <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy !== null} onClick={() => setConfirm('hook')} data-cko-hook-new>{KEYS.hookNew}</button>
              </div>
            )}
          </>
        )}
        {error?.on === 'hook' ? <p className="ckd-says" data-tone="bad" role="alert">{error.text}</p> : null}
      </div>

      {/* 3. Both, as the two lines a server reads */}
      {anyShown ? (
        <div className="ckd-secret" data-cko-env>
          <div className="ckd-secret__head">
            <h3 className="ckd-h3">{KEYS.envTitle}</h3>
            <CopyButton value={env} label={KEYS.envCopy} what=".env" quiet />
          </div>
          <pre className="ckd-code" data-cko-env-block>{env}</pre>
          {keySecret && hookSecret ? null : <p className="ckd-fine">{KEYS.envPartNote}</p>}
        </div>
      ) : null}

      {/* 4. The one line for an AI coding tool */}
      <div className="ckd-secret" data-cko-ai>
        <div className="ckd-secret__head">
          <h3 className="ckd-h3">{KEYS.aiTitle}</h3>
          <CopyButton value={CHECKOUT_ONE_LINE} what="the one line" quiet />
        </div>
        <pre className="ckd-code">{CHECKOUT_ONE_LINE}</pre>
        <p className="ckd-fine">{KEYS.aiNote}</p>
      </div>

      <p className="ckd-fine" style={{ marginTop: 14 }}>{KEYS.lost}</p>

      {firstRun && onDone ? (
        <div className="ckd-actions">
          <button type="button" className="ckd-btn ckd-btn--wide" onClick={onDone} data-cko-saved>{anyShown ? KEYS.saved : KEYS.skip}</button>
          {anyShown && !keySecret && !keyInfo ? (
            <button type="button" className="ckd-link" onClick={onDone} data-cko-skip>{KEYS.skip}</button>
          ) : null}
          {anyShown ? <span className="ckd-fine" style={{ margin: 0 }}>{KEYS.savedNote}</span> : null}
        </div>
      ) : null}
    </div>
  )
}
