// The `next` a Verify with X button links with (review NOTE; squad called-it,
// lane FIX). The production link is built as PROD_ORIGIN + next, so a `next`
// of `@evil.example/` would make https://www.pantessa.com@evil.example/. A
// next must be a path: it starts with exactly one `/`, no backslash, printable
// ASCII; anything else becomes `/x`. The server's safeNext still checks it.
// Pure: the client component uses it. Its one import (lib/pricing-return) is
// pure too.
import { PAID_PARAM, pricingHref } from '@/lib/pricing-return'

export function safeNextProp(next: string | undefined | null): string {
  if (typeof next !== 'string') return '/x'
  if (!/^\/(?![\/\\])/.test(next) || next.includes('\\') || !/^[\x20-\x7e]+$/.test(next) || next.length > 300) return '/x'
  return next
}

// ── The doors a refused scan offers (squad scan-gtm, lane limits) ────────
//
// A scan that cannot run (the day's free one is used, a sign-in is needed, a
// pool is resting) is never a dead end: it offers ONE primary door that fits
// who the visitor is, and quieter ones beside it. The way back from every door
// is the same handle and market on the surface the visitor is on, built from
// the handle and the symbol, never from the address bar.

/** Where the visitor met the refusal: a symbol page's chart, or the record's own page. */
export type ScanPlace = 'chart' | 'record'
/** `guest`: no sign-in at all. `x`: verified with X, no wallet session. `wallet`: a wallet session (it can hold answers). */
export type ScanViewer = 'guest' | 'x' | 'wallet'
type Side = 'all' | 'bull' | 'bear'

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/
const SYMBOL_RE = /^[A-Za-z0-9.:^-]{1,24}$/

/** This handle and market on that surface: `/t/NVDA?x=somebody` or `/x/somebody/NVDA`. Null when either is not well formed. */
export function scanPlacePath(place: ScanPlace, handle: string, symbol: string, side: Side = 'all'): string | null {
  if (!HANDLE_RE.test(handle) || !SYMBOL_RE.test(symbol)) return null
  const h = handle.toLowerCase()
  const s = encodeURIComponent(symbol.toUpperCase())
  if (place === 'chart') return `/t/${s}?x=${h}${side === 'all' ? '' : `&side=${side}`}`
  return `/x/${h}/${s}${side === 'all' ? '' : `?side=${side}`}`
}

/** A link to the pricing page, whatever it carries. */
export function isPricingHref(href: string): boolean {
  return /^\/pricing(?:[?#]|$)/.test(href)
}

/**
 * The mark of a refusal a sign-in opens: the server (lib/called-it/budget) puts a link that ends in this hash among
 * the refusal's `next`, and a page draws it as the sign-in door. Followed as a plain link it is the record's own page.
 */
export const SIGN_IN_HASH = '#sign-in'
export function isSignInHref(href: string): boolean {
  return href.endsWith(SIGN_IN_HASH)
}

/** The words on every door to pricing from a scan limit. */
export const MORE_SCANS_LABEL = 'Get more scans'
/** The same door where it is the quiet one (a guest's first door is the sign-in). */
export const MORE_SCANS_QUIET_LABEL = 'See what more scans cost'
/** The words on the sign-in door of a scan a guest cannot start. */
export const SIGN_IN_TO_SCAN_LABEL = 'Sign in to scan'

export type ScanDoor =
  /** Spend the answers the wallet has. Always a press. */
  | { kind: 'pay'; label: string; answers: number; have: number }
  /** The pricing page, carrying the way back. */
  | { kind: 'pricing'; label: string; href: string }
  /** The unified sign-in door, returning to `back`. */
  | { kind: 'signin'; label: string; back: string | null }
  /** Verify with X, returning to `back`. */
  | { kind: 'verify'; back: string | null }
  | { kind: 'link'; label: string; href: string }

export interface ScanDoorsInput {
  /** The refusal's own links (lib/called-it/budget), already checked as paths on this site. */
  next: readonly { label: string; href: string }[]
  /** The price the wallet can pay, when the refusal carries one. */
  pay?: { answers: number; have: number } | null
  viewer: ScanViewer
  place: ScanPlace
  handle: string
  symbol: string
  side?: Side
}

/**
 * The ONE primary door of a refused scan, and the quieter ones:
 *   the wallet has the answers → "Scan for N answers" (pricing is not needed);
 *   a sign-in opens it         → sign in (the free daily scan), Verify with X beside it, pricing as a quiet link;
 *   paying opens it            → pricing, carrying the way back to this handle and market;
 *   neither helps              → the first place the refusal offers (a handle already plotted).
 * Sign-in and pricing are offered only where the refusal itself offers them: the server knows what opens the scan.
 * A refusal with no doors of its own (the scan failed, the account does not exist) gets none invented here.
 */
export function scanDoors(i: ScanDoorsInput): { primary: ScanDoor | null; rest: ScanDoor[] } {
  const back = scanPlacePath(i.place, i.handle, i.symbol, i.side)
  const links: ScanDoor[] = []
  let pricing: Extract<ScanDoor, { kind: 'pricing' }> | null = null
  let signIn = false
  for (const n of i.next) {
    if (isSignInHref(n.href)) signIn = true
    else if (isPricingHref(n.href)) {
      // Every door to pricing carries the way back to THIS surface, whatever the server's link named.
      if (!pricing) pricing = { kind: 'pricing', label: MORE_SCANS_LABEL, href: pricingHref(back) }
      // A link back to the very place the visitor is standing on is no door.
    } else if (n.href !== back && !links.some((l) => l.kind === 'link' && l.href === n.href)) links.push({ kind: 'link', label: n.label, href: n.href })
  }
  if (i.pay && i.pay.answers > 0 && i.pay.have >= i.pay.answers) {
    return { primary: { kind: 'pay', label: `Scan for ${i.pay.answers} answers`, answers: i.pay.answers, have: i.pay.have }, rest: links }
  }
  // Somebody who is already signed in is never asked to sign in again (a look answered a moment before the sign-in landed).
  if (signIn && i.viewer === 'guest') {
    return { primary: { kind: 'signin', label: SIGN_IN_TO_SCAN_LABEL, back }, rest: [{ kind: 'verify', back }, ...(pricing ? [{ ...pricing, label: MORE_SCANS_QUIET_LABEL }] : []), ...links] }
  }
  if (pricing) return { primary: pricing, rest: links }
  return { primary: links[0] ?? null, rest: links.slice(1) }
}

// ── "At 00:00 UTC" in the visitor's terms (pure) ────────────────────────

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** How long until the next 00:00 UTC, in plain words: "in about 3 hours", "in about 20 minutes", "in under a minute". */
export function untilUtcMidnight(nowMs: number): string {
  if (!Number.isFinite(nowMs)) return ''
  const left = DAY_MS - (((nowMs % DAY_MS) + DAY_MS) % DAY_MS)
  if (left < 60_000) return 'in under a minute'
  if (left < 50 * 60_000) {
    const m = Math.max(1, Math.round(left / 60_000))
    return `in about ${m} minute${m === 1 ? '' : 's'}`
  }
  const h = Math.max(1, Math.round(left / HOUR_MS))
  return `in about ${h} hour${h === 1 ? '' : 's'}`
}

/** "at 00:00 UTC", with how long that is from `nowMs` when the caller knows the time. */
export function comesBackWords(nowMs?: number): string {
  const rel = nowMs === undefined ? '' : untilUtcMidnight(nowMs)
  return rel ? `at 00:00 UTC, ${rel}` : 'at 00:00 UTC'
}

/** A refusal's words with "at 00:00 UTC" said in the visitor's terms too, when the words do not already say so. */
export function withComesBack(reason: string, nowMs: number): string {
  if (!/00:00 UTC/.test(reason) || /00:00 UTC, in /.test(reason)) return reason
  const rel = untilUtcMidnight(nowMs)
  return rel ? reason.replace(/(?:at|after) 00:00 UTC/, (m) => `${m}, ${rel}`) : reason
}

/** How long ago a scan finished, in whole days: "1 day ago", "19 days ago". Under a day is "today". */
export function scannedAgoWords(elapsedMs: number): string {
  const d = Math.floor(elapsedMs / DAY_MS)
  return d < 1 ? 'today' : `${d} day${d === 1 ? '' : 's'} ago`
}

// ── Back from pricing (`?paid=`) ────────────────────────────────────────

/**
 * The address says the visitor is back from pricing (`?paid=pack` or `?paid=plus`), or null. Anybody can put that key on
 * a link, so it proves NOTHING: it only means "go and check". No sentence about a payment is ever built on it; the
 * balance and the price are read from the server. Any other value is dropped silently.
 */
export function paidFromSearch(search: string): 'pack' | 'plus' | null {
  const v = new URLSearchParams(search).get(PAID_PARAM)
  return v === 'pack' || v === 'plus' ? v : null
}

/** The address without its `paid` key, every other param kept in place. */
export function withoutPaidParam(pathname: string, search: string, hash = ''): string {
  const q = new URLSearchParams(search)
  if (!q.has(PAID_PARAM)) return `${pathname}${search}${hash}`
  q.delete(PAID_PARAM)
  const s = q.toString().replace(/%2C/gi, ',')
  return `${pathname}${s ? `?${s}` : ''}${hash}`
}

/**
 * What a visitor back from pricing is shown, decided from the server's look alone (never from the address):
 *   `offer`   the account has the answers this scan costs: the price and the button;
 *   `free`    a free scan is still here: this one costs no answers;
 *   `waiting` the look says answers are short and that paying opens the scan (it offers pricing): a payment may still
 *             be landing, so the page checks again;
 *   `record`  the record is already on the page (or a scan is running);
 *   `quiet`   anything else (nobody is signed in, or the scan is closed for a reason paying does not change): the page's
 *             own words and doors say it, and this says nothing.
 */
export type PaidLook = { kind: 'offer'; answers: number; have: number } | { kind: 'free' } | { kind: 'waiting' } | { kind: 'record' } | { kind: 'quiet' }

export function paidLook(answer: { status: string; canScan?: boolean; next?: readonly { label: string; href: string }[]; pay?: { answers: number; have: number } } | null): PaidLook | null {
  if (!answer) return null
  if (answer.status === 'ready' || answer.status === 'scanning') return { kind: 'record' }
  if (answer.status !== 'unscanned') return { kind: 'quiet' }
  if (answer.pay && answer.pay.answers > 0 && answer.pay.have >= answer.pay.answers) return { kind: 'offer', answers: answer.pay.answers, have: answer.pay.have }
  if (answer.canScan) return { kind: 'free' }
  const next = answer.next ?? []
  // A guest is asked to sign in by the page itself; a refusal that offers no pricing is one that paying does not open.
  if (next.some((n) => isSignInHref(n.href)) || !next.some((n) => isPricingHref(n.href))) return { kind: 'quiet' }
  return { kind: 'waiting' }
}

// ── One scan per intent, in this browser (pure) ─────────────────────────
// A scan runs for up to a minute inside its own request. A second press, a
// second mount of the button, or a second tab must not start another one for
// the same handle and market: the first press leaves a mark (localStorage,
// shared by this browser's tabs) that lasts as long as a scan can run.

export const SCAN_MARK_KEY = 'pantessa.called.scanning'
/** A scan's own request is cut at 60 s (the route's maxDuration); the mark outlives it by a little. */
export const SCAN_MARK_MS = 75_000

export function scanMarkValue(handle: string, symbol: string, nowMs: number, tab: string): string {
  return JSON.stringify({ k: `${handle.toLowerCase()}|${symbol.toUpperCase()}`, at: nowMs, tab })
}

/** Another press already started this scan: a fresh mark for this handle and market. With `tab`, a mark this tab left is not "another". */
export function scanMarkHeld(raw: string | null | undefined, handle: string, symbol: string, nowMs: number, tab?: string): boolean {
  if (!raw || raw.length > 240) return false
  try {
    const v = JSON.parse(raw) as { k?: unknown; at?: unknown; tab?: unknown }
    if (v.k !== `${handle.toLowerCase()}|${symbol.toUpperCase()}` || typeof v.at !== 'number') return false
    if (nowMs - v.at < 0 || nowMs - v.at > SCAN_MARK_MS) return false
    return tab === undefined || v.tab !== tab
  } catch {
    return false
  }
}

// ── A partial read, said beside a bare count (lane quality's request) ──────
// A scan that stopped at its post cap read the account only back to a date, and
// the record's headline says so ("@h on ETH, posts since 6 Aug 2026: 18 calls,
// ..."). A place that prints the COUNT without that headline prints the scope
// beside it, so "18 calls" from a partial read never reads as the whole record.

/**
 * The scope of a partial read as the headline states it ("posts since 6 Aug 2026", "some posts not read"), or null for a
 * whole read. The same rule as lane quality's spec `headlineScope` (lib/called-it/spec, pinned to agree with it).
 */
export function recordScope(headline: string | null | undefined): string | null {
  if (typeof headline !== 'string') return null
  const cut = headline.indexOf(': ')
  const m = cut < 0 ? null : /, (posts since \d{1,2} [A-Z][a-z]{2} \d{4}|some posts not read)$/.exec(headline.slice(0, cut))
  return m ? m[1] : null
}

/** "18 calls", or "18 calls (posts since 6 Aug 2026)" for a partial read. */
export function countWithScope(total: number, headline: string | null | undefined): string {
  const scope = recordScope(headline)
  return `${total} ${total === 1 ? 'call' : 'calls'}${scope ? ` (${scope})` : ''}`
}
