// lib/consent.ts — the browser half of the privacy choice (rules and the list
// of what it covers: lib/consent-rules.ts).
//
// One small store. Everything optional reads it before it does anything:
//   consentAllows()   true only once the visitor is known to be outside the
//                     asked region, or has pressed Agree
//   consentState()    the four-way answer, for code that holds while unknown
//   subscribeConsent  told on every change (an answer, a change of mind)
//   useConsent()      the same, for a component
//
// It can never throw into the app. With storage blocked the answer lives for
// the page load and the question comes back on the next one.

import { useSyncExternalStore } from 'react'
import {
  CONSENT_KEY,
  CONSENT_REGION_KEY,
  consentStateFor,
  isConsentTimeZone,
  parseStoredConsent,
  serializeConsent,
  type ConsentChoice,
  type ConsentState,
} from '@/lib/consent-rules'

const REGION_ENDPOINT = '/api/region'

/** undefined = storage not read yet. */
let choice: ConsentChoice | null | undefined
let asked: boolean | null = null
let reopened = false
let regionRequest: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of [...listeners]) {
    try {
      fn()
    } catch {
      /* a listener's failure is its own */
    }
  }
}

function readChoice(): ConsentChoice | null {
  if (choice !== undefined) return choice
  try {
    choice = parseStoredConsent(window.localStorage.getItem(CONSENT_KEY), Date.now())
  } catch {
    choice = null
  }
  return choice
}

function privacySignal(): boolean {
  try {
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
    return nav.globalPrivacyControl === true || nav.doNotTrack === '1'
  } catch {
    return false
  }
}

function onEmbed(): boolean {
  const p = window.location.pathname
  return p === '/embed' || p.startsWith('/embed/')
}

export function consentState(): ConsentState {
  if (typeof window === 'undefined') return 'unknown'
  return consentStateFor(readChoice(), asked, privacySignal())
}

export function consentAllows(): boolean {
  return consentState() === 'granted'
}

/** The answer on this device, or null when none was given. */
export function consentChoice(): ConsentChoice | null {
  if (typeof window === 'undefined') return null
  return readChoice()
}

/** Is this visitor in the asked region? null until the region answers. */
export function consentAsked(): boolean | null {
  return asked
}

export function subscribeConsent(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function setConsent(next: ConsentChoice): void {
  choice = next
  reopened = false
  try {
    window.localStorage.setItem(CONSENT_KEY, serializeConsent(next, Date.now()))
  } catch {
    /* private mode: the answer holds for this page load */
  }
  emit()
}

/** Put the question back on the screen (the footer and the privacy page),
 *  so a choice is as easy to change as it was to make. */
export function reopenConsent(): void {
  reopened = true
  emit()
}

export function closeConsentPrompt(): void {
  if (!reopened) return
  reopened = false
  emit()
}

/** Should the question be on the screen right now? */
export function consentPromptOpen(): boolean {
  if (typeof window === 'undefined' || onEmbed()) return false
  return reopened || consentState() === 'ask'
}

/** Find out, once per page load, whether this visitor is in the asked
 *  region. Skipped when an answer is already stored (it wins either way) and
 *  on /embed (another site's visitors are never asked here; with no answer
 *  they stay `unknown`, so nothing optional runs for them). */
export function loadConsentRegion(): void {
  if (typeof window === 'undefined' || regionRequest || asked !== null) return
  if (onEmbed()) return
  try {
    const cached = window.sessionStorage.getItem(CONSENT_REGION_KEY)
    if (cached === '1' || cached === '0') {
      asked = cached === '1'
      emit()
      return
    }
  } catch {
    /* no session storage: ask the route */
  }
  const settle = (value: boolean, keep: boolean) => {
    asked = value
    if (keep) {
      try {
        window.sessionStorage.setItem(CONSENT_REGION_KEY, value ? '1' : '0')
      } catch {
        /* asked again on the next load */
      }
    }
    emit()
  }
  regionRequest = fetch(REGION_ENDPOINT, { cache: 'no-store', credentials: 'omit' })
    .then((r) => (r.ok ? (r.json() as Promise<{ ask?: unknown }>) : Promise.reject(new Error(String(r.status)))))
    .then((j) => {
      if (typeof j.ask !== 'boolean') throw new Error('shape')
      settle(j.ask, true)
    })
    .catch(() => {
      // The route did not answer: guess from the clock, on the asking side.
      let zone: string | null = null
      try {
        zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      } catch {
        /* no zone: ask */
      }
      settle(zone ? isConsentTimeZone(zone) : true, false)
    })
}

const serverState = (): ConsentState => 'unknown'
const serverFalse = (): boolean => false

export function useConsent(): ConsentState {
  return useSyncExternalStore(subscribeConsent, consentState, serverState)
}

export function useConsentPromptOpen(): boolean {
  return useSyncExternalStore(subscribeConsent, consentPromptOpen, serverFalse)
}
