'use client'

// The plot on a symbol page, in the browser (squad called-it, lane CHART).
//
// ONE plot per page: a handle and (when the viewer chose their own) the pins.
// Every plot reads every call: the All / Bull / Bear choice was removed
// 2026-12-09, and an old `&side=` in the address is read as all and dropped
// on the next write. It lives in the address (`/t/BTC?x=handle&pins=…`), so a
// plot is a link; this store is the page's copy of it, shared by the door on
// the chart's bar, the Calls strip under the chart and the chart itself.
//
//   the address  → parsePlotParams      read after mount and on back / forward
//   the plot     → plotUrl              mirrored with replaceState, the way
//                                       `?tf=` and `?vs=` are (lib/markets)
//   the record   ← GET /api/x/record    one read per handle + side; a pin
//                                       toggle is applied here and costs no read
//
// Pure helpers first (scripts/called-chart-pins holds them); the store and the
// hooks after. Nothing here judges a call or words a verdict: that is
// lib/called-it/spec, and the server's record is the only source of both.

import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { readTokens } from '@/components/markets/chart/chart-tokens'
import { chartPairFor, chartUnitOf } from '@/lib/charts'
import { VERDICT_GLYPH, createCalledPins, type CalledInks, type CalledPinsController } from '@/lib/tv/called-pins'
import { PIN_URL_MAX, POST_ID_RE, VERDICT_WORDS, normalizeHandle, postRefFromUrl, recordHref, type CalledRecord, type CalledSide, type RecordResponse, type ReplotOffer } from './spec'
import { CALL_PARAM, callHref, parseCallParam } from './gtm'
import { SCAN_MARK_KEY, recordScope, scanMarkHeld, scanMarkValue } from './next-path'

// ── The plot and its address (pure) ─────────────────────────────────────

export interface Plot {
  /** Lowercase, no @. */
  handle: string
  side: CalledSide
  /** The viewer's own pins (post ids). Empty = the rule picks. */
  pins: string[]
}

/** Post ids from a list or a comma-separated string: well-formed, no repeats, at most what a URL may carry. */
export function cleanPins(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  const out: string[] = []
  for (const id of list) if (typeof id === 'string' && POST_ID_RE.test(id) && !out.includes(id)) out.push(id)
  return out.slice(0, PIN_URL_MAX)
}

/** `?x=handle&pins=1,2` → the plot, or null when the address plots nothing (or names no real handle). A `side` in it is ignored: every plot is every call. */
export function parsePlotParams(search: string): Plot | null {
  const q = new URLSearchParams(search)
  const handle = normalizeHandle(q.get('x'))
  if (!handle) return null
  return { handle, side: 'all', pins: cleanPins(q.get('pins')) }
}

/** The address with the plot set (or cleared), every other param kept in place. "The rule's pins" are left out, and so is any side (every plot is every call). */
export function plotUrl(plot: Plot | null, pathname: string, search: string): string {
  const q = new URLSearchParams(search)
  q.delete('x')
  q.delete('side')
  q.delete('pins')
  if (plot) {
    q.set('x', plot.handle)
    if (plot.pins.length) q.set('pins', cleanPins(plot.pins).join(','))
  }
  // A comma between ids reads as a list; the encoded form says the same and reads worse.
  const s = q.toString().replace(/%2C/gi, ',')
  return s ? `${pathname}?${s}` : pathname
}

/**
 * What a share of the chart carries over from the page's address: the plot
 * (`x`, `pins`; an old `side` is dropped) and a named call (`call`), cleaned. Nothing else: no
 * `via` (the sharer's own goes on after), no `utm_*`, no `?chart=` engine
 * choice. Without this the chart's Share dialog linked the bare symbol page
 * and `/t/ETH?x=dcinvestor` went out as `/t/ETH` (2026-12-04).
 */
export function plotShareSearch(search: string): string {
  const out = new URLSearchParams()
  const plot = parsePlotParams(search)
  if (plot) {
    out.set('x', plot.handle)
    if (plot.side !== 'all') out.set('side', plot.side)
    if (plot.pins.length) out.set('pins', plot.pins.join(','))
    const call = callFromSearch(search)
    if (call) out.set(CALL_PARAM, call)
  }
  const s = out.toString().replace(/%2C/gi, ',')
  return s ? `?${s}` : ''
}

/**
 * The address a share of a PLOTTED chart sends (2026-12-09, Nate): the record's own page, `/x/<handle>/<SYM>`,
 * never the chart's `?x=` form. The record page's card is the page's own (nothing to fall back to), where a
 * `/t/<SYM>?x=` link unfurled as the plain symbol card whenever the record read ran slow. The pins and a named
 * call ride along as that page reads them (a side no longer does: every plot is every call). Null when the address plots nothing: the chart shares itself.
 */
export function plotSharePath(search: string, symbol: string): string | null {
  const plot = parsePlotParams(search)
  if (!plot) return null
  const sym = symbol.toUpperCase()
  const call = callFromSearch(search)
  const base = call ? callHref(plot.handle, sym, call) : recordHref(plot.handle, sym)
  return plot.pins.length ? `${base}${base.includes('?') ? '&' : '?'}pins=${plot.pins.join(',')}` : base
}

// ── One named call in the address (squad called-gtm, lane TRADE) ────────
//
// `/t/<SYM>?x=<handle>&call=<postId>` (lib/called-it/gtm chartCallHref) opens
// the chart with that call's card open, ONCE, after the record has loaded. An
// id the record does not hold opens nothing and says nothing. The `call` key
// leaves the address (replaceState, never a navigation) as soon as the card
// on screen is not that call: closed, or another call opened.

/** The call an address names (`?call=`), or null. */
export function callFromSearch(search: string): string | null {
  return parseCallParam(new URLSearchParams(search).get(CALL_PARAM))
}

/** The address without its `call` key, every other param kept in place. */
export function withoutCallParam(pathname: string, search: string): string {
  const q = new URLSearchParams(search)
  if (!q.has(CALL_PARAM)) return `${pathname}${search}`
  q.delete(CALL_PARAM)
  const s = q.toString().replace(/%2C/gi, ',')
  return s ? `${pathname}?${s}` : pathname
}

/**
 * A record has answered while the address names a call: which call opens.
 * The named one when the record holds it; otherwise whatever was open stays
 * (when the record still holds it), and the named call is not tried again.
 */
export function deepLinkFocus(pending: string | null, record: Pick<CalledRecord, 'calls'> | null, current: string | null): string | null {
  const holds = (id: string | null) => !!id && !!record && record.calls.some((c) => c.postId === id)
  if (holds(pending)) return pending
  return holds(current) ? current : null
}

/** The `call` key must leave the address: the named call was tried and the card on screen is not it. */
export function callParamStale(s: { pendingCall: string | null; linkedCall: string | null; focusId: string | null }): boolean {
  return s.pendingCall === null && s.linkedCall !== null && s.focusId !== s.linkedCall
}

export function samePlot(a: Plot | null, b: Plot | null): boolean {
  if (!a || !b) return a === b
  return a.handle === b.handle && a.side === b.side && a.pins.join(',') === b.pins.join(',')
}

/** The read for a plot. The pins are not sent: they are applied here (`applyPins`), so toggling one costs no read. */
export function recordApiUrl(plot: Pick<Plot, 'handle' | 'side'>, symbol: string): string {
  const q = new URLSearchParams({ handle: plot.handle, sym: symbol })
  if (plot.side !== 'all') q.set('side', plot.side)
  return `/api/x/record?${q.toString()}`
}

const STATUSES = new Set(['ready', 'unscanned', 'scanning', 'refused'])

/** The admin's replot offer as the server sent it, or null when any part of it is not what the contract says. */
export function asReplotOffer(v: unknown): ReplotOffer | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0
  if (!num(o.reach) || !num(o.from) || !num(o.postCap) || !num(o.maxUsd) || typeof o.stale !== 'boolean' || o.from >= o.reach) return null
  return { reach: o.reach, from: o.from, stale: o.stale, postCap: o.postCap, maxUsd: o.maxUsd }
}

/** A body that has the contract's shape, or null. Nothing else is ever drawn. */
export function asRecordResponse(body: unknown): RecordResponse | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  if (typeof b.status !== 'string' || !STATUSES.has(b.status)) return null
  if (b.status === 'ready') {
    const r = b.record as Partial<CalledRecord> | undefined
    if (!r || typeof r.handle !== 'string' || typeof r.symbol !== 'string' || !Array.isArray(r.calls) || typeof r.words?.headline !== 'string' || typeof r.words?.standing !== 'string' || !r.tally || !r.bySide || !r.profile) return null
    // Whether a scan stands behind the count is not guessed: a record that does not say is not drawn.
    if (typeof r.scanned !== 'boolean') return null
    // Posts a large scan kept but has not labeled yet (lane JUDGE): the strip offers to finish them.
    const unlabeled = typeof b.unlabeled === 'number' && Number.isInteger(b.unlabeled) && b.unlabeled > 0 ? b.unlabeled : 0
    // The admin's replot offer: the server sends it only to an admin's wallet session (spec ReplotOffer). Read whole or not at all.
    const replot = asReplotOffer(b.replot)
    return { status: 'ready', record: r as CalledRecord, ...(unlabeled ? { unlabeled } : {}), ...(replot ? { replot } : {}) }
  }
  // The doors and the price a refusal carries: read the same way on a refused scan and on a look that cannot scan.
  const next = Array.isArray(b.next) ? (b.next as unknown[]).flatMap((n) => (n && typeof (n as { label?: unknown }).label === 'string' && typeof (n as { href?: unknown }).href === 'string' ? [{ label: (n as { label: string }).label, href: (n as { href: string }).href }] : [])) : []
  const p = b.pay as { answers?: unknown; have?: unknown } | undefined
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 1_000_000_000
  const pay = p && whole(p.answers) && whole(p.have) ? { answers: p.answers, have: p.have } : null
  if (b.status === 'refused') {
    if (typeof b.reason !== 'string') return null
    return pay ? { status: 'refused', reason: b.reason, next, pay } : { status: 'refused', reason: b.reason, next }
  }
  if (typeof b.handle !== 'string' || typeof b.symbol !== 'string') return null
  if (b.status === 'scanning') return { status: 'scanning', handle: b.handle, symbol: b.symbol, scanId: typeof b.scanId === 'string' ? b.scanId : '', progress: typeof b.progress === 'string' ? b.progress : '' }
  // A look that cannot scan carries the refusal's doors, so it is never a dead end (squad scan-gtm). They ride only with a reason.
  const why = typeof b.reason === 'string' ? b.reason : null
  return { status: 'unscanned', handle: b.handle, symbol: b.symbol, canScan: b.canScan === true, ...(why ? { reason: why } : {}), ...(why && next.length ? { next } : {}), ...(why && pay ? { pay } : {}) }
}

/**
 * The counts beside All · Bull · Bear: what the SCAN found on each side. A
 * record with no finished scan has no tally, so it has no counts (its pasted
 * posts are shown and marked, never counted).
 */
export function sideCounts(record: Pick<CalledRecord, 'scanned' | 'bySide'> | null): Record<CalledSide, number> | null {
  if (!record || !record.scanned) return null
  return { all: record.bySide.bull.total + record.bySide.bear.total, bull: record.bySide.bull.total, bear: record.bySide.bear.total }
}

/** A link a refusal offers is followed only when it is a path on this site. */
export function safeNextHref(href: string): string | null {
  return /^\/(?![/\\])[^\s]*$/.test(href) && href.length <= 300 ? href : null
}

/** The record with the viewer's own pins on it. No valid pin = the rule's picks stand (the server's rule, lib/called-it/spec buildRecord). The tally is never touched. */
export function applyPins(record: CalledRecord, pins: readonly string[]): CalledRecord {
  const own = cleanPins(pins).filter((id) => record.calls.some((c) => c.postId === id))
  if (!own.length) return record
  const set = new Set(own)
  if (record.calls.every((c) => c.picked === set.has(c.postId))) return record
  return { ...record, calls: record.calls.map((c) => (c.picked === set.has(c.postId) ? c : { ...c, picked: set.has(c.postId) })) }
}

/** Pin or unpin one call. A plot keeps at least one pin and at most what a URL carries; a refusal says which. */
export function togglePin(record: CalledRecord, postId: string): { pins: string[] } | { refused: string } {
  const picked = record.calls.filter((c) => c.picked).map((c) => c.postId)
  if (!record.calls.some((c) => c.postId === postId)) return { refused: 'That call is not on this plot.' }
  if (picked.includes(postId)) {
    if (picked.length === 1) return { refused: 'A plot keeps at least one pin. Pin another call first.' }
    return { pins: picked.filter((id) => id !== postId) }
  }
  if (picked.length >= PIN_URL_MAX) return { refused: `A plot holds ${PIN_URL_MAX} pins. Unpin one first.` }
  return { pins: [...picked, postId] }
}

/** A pasted post link, checked before it is sent: it must be a post, and when the link names an account, this plot's. */
export function checkPostLink(raw: string, handle: string): { ok: true; url: string } | { ok: false; reason: string } {
  const ref = postRefFromUrl(raw)
  if (!ref) return { ok: false, reason: 'Paste the link to one post on X (x.com/name/status/…).' }
  if (ref.handle && ref.handle !== handle) return { ok: false, reason: `That post is by @${ref.handle}. This plot is @${handle}.` }
  return { ok: true, url: raw.trim() }
}

/** The plotted handles a door suggests, whatever envelope the list arrives in. Handles are re-checked; nothing else is trusted. */
export function plottedFrom(body: unknown, limit = 6): { handle: string; symbol: string | null; name: string | null }[] {
  const b = body as { handles?: unknown; plotted?: unknown; rows?: unknown } | unknown[] | null
  const list = Array.isArray(b) ? b : Array.isArray(b?.handles) ? b.handles : Array.isArray(b?.plotted) ? b.plotted : Array.isArray(b?.rows) ? b.rows : []
  const out: { handle: string; symbol: string | null; name: string | null }[] = []
  for (const row of list as unknown[]) {
    const r = (typeof row === 'string' ? { handle: row } : row) as { handle?: unknown; symbol?: unknown; name?: unknown } | null
    const handle = normalizeHandle(r?.handle)
    if (!handle || out.some((o) => o.handle === handle)) continue
    out.push({ handle, symbol: typeof r?.symbol === 'string' && /^[A-Za-z0-9.:^-]{1,24}$/.test(r.symbol) ? r.symbol.toUpperCase() : null, name: typeof r?.name === 'string' ? r.name.slice(0, 60) : null })
    if (out.length >= limit) break
  }
  return out
}

/** The X account this browser proved (GET /api/x/me, lane AUTH), reduced to what this lane reads. */
export interface XViewer {
  xUserId: string
  /** Lowercase, no @. What the cookie says: good for a shortcut, never for "this is the owner". */
  handle: string
}

/** The identity in an `/api/x/me` body (or in the sign-in / sign-out event's detail), or null. */
export function viewerFrom(body: unknown): XViewer | null {
  const id = (body as { identity?: { xUserId?: unknown; handle?: unknown } | null } | null)?.identity
  const handle = normalizeHandle(id?.handle)
  return id && typeof id.xUserId === 'string' && id.xUserId.length > 0 && handle ? { xUserId: id.xUserId, handle } : null
}

/**
 * Is the viewer the account this record is about? Only when the record itself
 * is verified (the account signed in with X and still holds the handle) AND
 * the viewer's proven user id is that account's. Never from the cookie's
 * handle: a handle can change hands, a user id cannot (squad review).
 */
export function viewerOwns(record: Pick<CalledRecord, 'verified' | 'profile'> | null, viewer: XViewer | null): boolean {
  return !!record?.verified && !!viewer && !!record.profile.xUserId && viewer.xUserId === record.profile.xUserId
}

/** The plot as dots for the built-in chart (its markers take a time and a short label): the glyph and the verdict's own word. */
export function classicMarkers(record: CalledRecord | null): { t: number; label: string }[] {
  if (!record) return []
  return record.calls.map((c) => ({ t: c.barTime, label: `${VERDICT_GLYPH[c.verdict]} ${VERDICT_WORDS[c.verdict]}` }))
}

// ── The store ───────────────────────────────────────────────────────────

export type CalledPhase = 'idle' | 'loading' | 'settled' | 'failed'

// ── "The visitor just pressed Plot" (pure; pinned) ──────────────────────
// The door on the share landing navigates to the record's page. When that
// page finds the handle unscanned, the press that brought the visitor there
// already was the ask, so the page scans by itself. The press leaves a mark
// in THIS tab's session for two minutes; a page opened from a link has none,
// so a link never spends on load.

export const PLOT_INTENT_KEY = 'pantessa.called.plot'
export const PLOT_INTENT_MS = 2 * 60 * 1000

/**
 * `sure` false: the visitor pressed Plot without choosing the market (the door opened on its default). With one free scan
 * a day, a scan on a market nobody picked is a trap: that mark never scans by itself, the page asks first (squad scan-gtm).
 */
export function plotIntentValue(handle: string, symbol: string, nowMs: number, sure = true): string {
  return JSON.stringify({ k: `${handle.toLowerCase()}|${symbol.toUpperCase()}`, at: nowMs, ...(sure ? {} : { ask: true }) })
}

/**
 * How long a Plot press waits for the visitor to connect X first (the door asks a signed-out visitor to, before a new
 * handle is scanned). Long enough to sign in to X from scratch; the mark is still read once and only for that pair.
 */
export const PLOT_INTENT_SIGNIN_MS = 15 * 60 * 1000

/** The mark a Plot press leaves when the door sends the visitor to connect X first: it scans on the way back. */
export function plotIntentForSignIn(handle: string, symbol: string, nowMs: number, sure = true): string {
  return JSON.stringify({ k: `${handle.toLowerCase()}|${symbol.toUpperCase()}`, at: nowMs, ttl: PLOT_INTENT_SIGNIN_MS, ...(sure ? {} : { ask: true }) })
}

function plotIntentOf(raw: string | null | undefined, handle: string, symbol: string, nowMs: number): { ask: boolean } | null {
  if (!raw || raw.length > 200) return null
  try {
    const v = JSON.parse(raw) as { k?: unknown; at?: unknown; ask?: unknown; ttl?: unknown }
    // A sign-in mark may wait longer; never longer than PLOT_INTENT_SIGNIN_MS, whatever it says.
    const ttl = v.ttl === PLOT_INTENT_SIGNIN_MS ? PLOT_INTENT_SIGNIN_MS : PLOT_INTENT_MS
    if (v.k !== `${handle.toLowerCase()}|${symbol.toUpperCase()}` || typeof v.at !== 'number' || nowMs - v.at < 0 || nowMs - v.at > ttl) return null
    return { ask: v.ask === true }
  } catch {
    return null
  }
}

/** The visitor just pressed Plot for this handle on a market they did NOT choose: the page asks before it scans. */
export function plotIntentAsks(raw: string | null | undefined, handle: string, symbol: string, nowMs: number): boolean {
  return plotIntentOf(raw, handle, symbol, nowMs)?.ask === true
}

/** The stored mark is for this handle and market and is fresh. Anything else (absent, malformed, another handle, old, from the future) is no mark. */
export function plotIntentMatches(raw: string | null | undefined, handle: string, symbol: string, nowMs: number): boolean {
  // A mark that asks is not a mark to scan on: the scan waits for a press.
  return plotIntentOf(raw, handle, symbol, nowMs)?.ask === false
}

// ── What the door says about the plot (pure; pinned) ────────────────────
// A plot with nothing to pin used to look like nothing had happened: the
// handle sat on the door's pill and every word about it was in the strip
// under the chart, below the fold (Nate, 2026-11-12: "I put @nategeier in
// and nothing popped up"). The pill now names the state and, when the chart
// has no pins to speak for it, a note under the pill says why.

export type PlotStatusKind = 'idle' | 'loading' | 'scanning' | 'unscanned' | 'refused' | 'failed' | 'empty' | 'pasted' | 'ready'

export interface PlotStatus {
  kind: PlotStatusKind
  /** After the handle on the door's pill ("8 calls", "reading posts"). Empty while idle. */
  pill: string
  /** One or two sentences for the note under the pill. Empty when the pins on the chart speak for themselves. */
  line: string
  /** The note offers the Scan button (a plot opened from an address is never scanned without a press). */
  canScan: boolean
  /** Somewhere to go, from a refusal or from a look that cannot scan. Paths on this site only. */
  next: { label: string; href: string }[]
  /** The scan can run for that many answers and the wallet has them. Spent only by a press that says so. */
  pay: { answers: number; have: number } | null
  /** A partial read's scope ("posts since 6 Aug 2026"), said where the pill prints a bare count. Null for a whole read. */
  scope?: string | null
}

const safeNexts = (next: readonly { label: string; href: string }[] | undefined): { label: string; href: string }[] => (next ?? []).map((n) => ({ label: n.label, href: safeNextHref(n.href) ?? '' })).filter((n) => n.href)

const countOf = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function plotStatus(s: { plot: Pick<Plot, 'handle'> | null; symbol: string | null; phase: CalledPhase; response: RecordResponse | null; record: CalledRecord | null; scanning: boolean; progress: string }): PlotStatus {
  const none: PlotStatus = { kind: 'idle', pill: '', line: '', canScan: false, next: [], pay: null }
  if (!s.plot || !s.symbol) return none
  const who = `@${s.plot.handle}`
  const r = s.response
  if ((s.scanning && !s.record) || r?.status === 'scanning') {
    // The scan's own note joins the sentence only when it adds something ("Read 42 posts", "Labeling 42 posts"): its first note says the same thing as this line.
    const raw = (r?.status === 'scanning' ? r.progress : s.progress).trim().replace(/[.\s]+$/, '')
    const note = raw && !/^(reading|starting)\b/i.test(raw) ? `${raw}. ` : ''
    return { ...none, kind: 'scanning', pill: 'reading posts', line: `Reading ${who}'s posts about ${s.symbol}. ${note}${scanTail(raw)}` }
  }
  if (s.record) {
    const rec = s.record
    if (!rec.scanned) return { ...none, kind: 'pasted', pill: `${rec.added} added` }
    if (rec.calls.length === 0) return { ...none, kind: 'empty', pill: 'no calls', line: `No calls by ${who} on ${rec.symbol}. ${rec.words.coverage ?? ''} A call is a post that says where the price goes or tells people what to do.`.replace(/\s+/g, ' ') }
    // A partial read says its scope beside the count (the pill's line under it carries the headline's words).
    return { ...none, kind: 'ready', pill: countOf(rec.tally.total, 'call'), scope: recordScope(rec.words.headline) }
  }
  if (s.phase === 'loading' || s.phase === 'idle') return { ...none, kind: 'loading', pill: 'loading' }
  if (s.phase === 'failed' || !r) return { ...none, kind: 'failed', pill: 'no answer', line: `The record for ${who} did not load.` }
  if (r.status === 'unscanned') {
    // A scan the wallet can pay for is still a scan that can run: the line names the price, and the button says it too.
    const line = r.pay && r.reason ? r.reason : r.canScan ? `Nobody has scanned ${who} on ${s.symbol} yet. A scan reads their posts about it from the last year.` : (r.reason ?? `Nobody has scanned ${who} on ${s.symbol} yet, and scans are not available here.`)
    return { ...none, kind: 'unscanned', pill: 'not scanned', canScan: r.canScan, line, next: r.canScan && !r.pay ? [] : safeNexts(r.next), pay: r.pay ?? null }
  }
  if (r.status === 'refused') return { ...none, kind: 'refused', pill: 'not plotted', line: r.reason, next: safeNexts(r.next), pay: r.pay ?? null }
  return { ...none, kind: 'loading', pill: 'loading' }
}

interface CalledState {
  /** The symbol page the plot is on. A plot never follows to another symbol. */
  symbol: string | null
  plot: Plot | null
  phase: CalledPhase
  /** The server's last answer for this handle and side. */
  response: RecordResponse | null
  /** The record on screen: the answer with the viewer's pins applied. Kept while the other side loads. */
  record: CalledRecord | null
  /** A scan this browser started is running. */
  scanning: boolean
  /** The running scan's own note ("Read 212 posts"), as the server words it. */
  progress: string
  /** Posts a scan kept but has not labeled yet (the strip offers to finish them). */
  unlabeled: number
  /** The admin's replot, when the server offered it with this record (an admin's wallet session, a record short of the year). */
  replotOffer: ReplotOffer | null
  /** The scan in flight is the admin's replot (so its own line, and no other, says so). */
  replotting: boolean
  /** The call the chart and the strip are both pointing at, and who pointed. */
  focusId: string | null
  focusBy: 'chart' | 'strip' | 'card' | null
  /** The side of the chart the call card docks on: the one the focused call's bar is not on. */
  focusDock: 'left' | 'right'
  /** Bumped to ask the chart for "fit all calls". */
  fitNonce: number
  /** Cards the chart is showing (0 = marks only, or the built-in chart). */
  cards: number
  /** The Advanced chart is up and drawing the plot (the built-in chart draws dots and cannot be asked to fit). */
  advanced: boolean
  /** One line the strip shows once (a pin limit). */
  note: string | null
  /** The last scan was refused with a price the wallet can pay (spec RecordResponse `pay`): the note offers it. */
  payOffer: { answers: number; have: number } | null
  /** The doors that refusal offered (pricing, a sign-in, a plotted handle), kept with the note so it is never a dead end. */
  noteNext: { label: string; href: string }[]
  /** The address has been read on this page (nothing is mirrored before that). */
  opened: boolean
  /** A call the address names, waiting for the record to answer (opened once, then cleared). */
  pendingCall: string | null
  /** The call the address carries (`?call=`): it leaves the address once the card on screen is not it. */
  linkedCall: string | null
  /** The named call already tried on this page (symbol|handle|id). A back / forward onto an entry that still names it
   *  (a phone sheet's own history entry pops back to one) never opens it again. */
  triedCall: string | null
  /** `byHand`: the plot is a Plot press (one that waited on a sign-in), so a handle nobody scanned is scanned now. */
  open(symbol: string, plot: Plot | null, opts?: { fit?: boolean; call?: string | null; byHand?: boolean }): void
  /** The `call` key has left the address. */
  unlinkCall(): void
  plotHandle(handle: string, side: CalledSide): void
  setSide(side: CalledSide): void
  togglePin(postId: string): void
  rulePins(): void
  clear(): void
  focus(postId: string | null, by: 'chart' | 'strip' | 'card'): void
  setDock(side: 'left' | 'right'): void
  fit(): void
  retry(): void
  /** `pay`: spend the answers a refusal just offered (spec RecordResponse `pay`). */
  scan(opts?: { pay?: boolean }): Promise<void>
  /** The admin's replot of the record on screen: the posts since the last scan if it is a day old, one pass back to the year's start, then the labels. */
  replot(): Promise<void>
  addPost(url: string): Promise<{ ok: true } | { ok: false; reason: string }>
  setCards(n: number): void
  setAdvanced(on: boolean): void
}

const SCAN_POLL_MS = 2500
const SCAN_POLL_MAX = 48
const FETCH_TIMEOUT_MS = 15_000
let seq = 0
let pollTimer: ReturnType<typeof setTimeout> | null = null
const cache = new Map<string, { at: number; body: RecordResponse }>()
const CACHE_MS = 60_000
const cacheKey = (symbol: string, plot: Pick<Plot, 'handle' | 'side'>) => `${symbol}|${plot.handle}|${plot.side}`

async function getJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), init?.method === 'POST' ? 70_000 : FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init, signal: ctl.signal })
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      /* not JSON: the status speaks */
    }
    return { status: res.status, body }
  } finally {
    clearTimeout(timer)
  }
}

// ── A large scan finishes its labels on the same press ──────────────────
// A scan may read 800 posts (spec SCAN_POST_CAP, 2026-12-08) and one request has time to label about half of them.
// The rest are kept unlabeled, and an ordinary ask on a fresh record labels them for free: it reads nothing from X
// and counts no scan (lib/called-it/scan, "finish"). It used to be a "Finish" press per pass. The press that started
// the scan now asks again by itself until none are left, so a visitor lands on the whole record.

/** Finishing asks one press may make after its scan. Each labels what a request has time for. */
export const FINISH_PASSES = 12
/** The running note while a press finishes a large scan's labels. */
export const finishNote = (left: number): string => `Labeling the posts it read, ${left} to go`
/** The last sentence of a running scan's line: the read takes a minute; finishing a very active account's labels takes more. */
export const scanTail = (note: string): string => (/^Labeling the posts it read,/.test(note) ? 'A very active account takes a few minutes.' : 'It takes up to a minute.')
/**
 * Ask again until the record has no unlabeled posts. Ends when none are left, when two asks in a row label nothing,
 * after `passes` asks, or on any answer that is not a record (a refusal, a scan somebody else runs, no answer): what
 * is labeled so far stands and the page's own "Finish" offers the rest. Returns the last record read, never a worse
 * answer than the one it was given. `ask` is ONE ordinary scan request: no `pay`, no flag.
 */
export async function finishLabels(first: RecordResponse, ask: () => Promise<RecordResponse | null>, say: (left: number) => void = () => undefined, passes = FINISH_PASSES): Promise<RecordResponse> {
  let last = first
  let left = first.status === 'ready' ? (first.unlabeled ?? 0) : 0
  let stalls = 0
  for (let i = 0; left > 0 && stalls < 2 && i < passes; i++) {
    say(left)
    const a = await ask().catch(() => null)
    if (a?.status !== 'ready') break
    const now = a.unlabeled ?? 0
    stalls = now >= left ? stalls + 1 : 0
    left = now
    last = a
  }
  return last
}

// ── One scan per intent, in this browser ────────────────────────────────
// A scan's request runs for up to a minute. While it does, a second press on
// any scan button for the same handle and market (the chart's note, the strip,
// the record page's three buttons, another tab) must not start a second one.
// This tab keeps the scans it has in flight; a mark in localStorage tells the
// browser's other tabs (lib/called-it/next-path scanMark*, pure and pinned).

const TAB_ID = Math.random().toString(36).slice(2, 10)
const inFlight = new Set<string>()
const flightKey = (handle: string, symbol: string) => `${handle.toLowerCase()}|${symbol.toUpperCase()}`

/** Take the scan of this handle and market. False: this browser already has it in flight, so the press starts nothing. */
export function beginScan(handle: string, symbol: string): boolean {
  const key = flightKey(handle, symbol)
  if (inFlight.has(key)) return false
  try {
    if (scanMarkHeld(window.localStorage.getItem(SCAN_MARK_KEY), handle, symbol, Date.now(), TAB_ID)) return false
    window.localStorage.setItem(SCAN_MARK_KEY, scanMarkValue(handle, symbol, Date.now(), TAB_ID))
  } catch {
    /* no storage: this tab's own guard still holds */
  }
  inFlight.add(key)
  return true
}

/** The scan's request has answered (or failed): the next press is a new ask. */
export function endScan(handle: string, symbol: string): void {
  inFlight.delete(flightKey(handle, symbol))
  try {
    // Only this tab's own mark is taken away.
    const raw = window.localStorage.getItem(SCAN_MARK_KEY)
    if (scanMarkHeld(raw, handle, symbol, Date.now()) && !scanMarkHeld(raw, handle, symbol, Date.now(), TAB_ID)) window.localStorage.removeItem(SCAN_MARK_KEY)
  } catch {
    /* no storage */
  }
}

/** Another tab's mark turned out to stand for nothing (the record says no scan is running): drop it. */
export function clearScanMark(handle: string, symbol: string): void {
  try {
    if (scanMarkHeld(window.localStorage.getItem(SCAN_MARK_KEY), handle, symbol, Date.now())) window.localStorage.removeItem(SCAN_MARK_KEY)
  } catch {
    /* no storage */
  }
}

export const useCalled = create<CalledState>((set, get) => {
  const stopPoll = () => {
    if (pollTimer) clearTimeout(pollTimer)
    pollTimer = null
  }
  /** Take an answer for the current plot. */
  const settle = (my: number, body: RecordResponse, opts: { fit?: boolean } = {}) => {
    const { plot, symbol } = get()
    if (my !== seq || !plot || !symbol) return
    const record = body.status === 'ready' ? applyPins(body.record, plot.pins) : null
    if (body.status === 'ready') cache.set(cacheKey(symbol, plot), { at: Date.now(), body })
    set((s) => ({
      phase: 'settled',
      response: body,
      record,
      unlabeled: body.status === 'ready' ? (body.unlabeled ?? 0) : 0,
      replotOffer: body.status === 'ready' ? (body.replot ?? null) : null,
      progress: body.status === 'scanning' ? body.progress : '',
      fitNonce: record && opts.fit ? s.fitNonce + 1 : s.fitNonce,
      // A call the address named opens here, once; a scan still running keeps it waiting for the record.
      ...(() => {
        const focusId = deepLinkFocus(s.pendingCall, record, s.focusId)
        const linked = !!s.pendingCall && focusId === s.pendingCall
        return {
          focusId,
          focusBy: linked ? ('card' as const) : focusId ? s.focusBy : null,
          pendingCall: body.status === 'scanning' ? s.pendingCall : null,
        }
      })(),
    }))
    stopPoll()
    // Somebody else's scan is running: the answer arrives by asking again.
    if (body.status === 'scanning') {
      let polls = 0
      const again = () => {
        pollTimer = setTimeout(() => {
          if (my !== seq || ++polls > SCAN_POLL_MAX) return
          void read(my, { quiet: true, fit: true }).then((still) => {
            if (still) again()
          })
        }, SCAN_POLL_MS)
      }
      again()
    }
  }
  /** One read of the record. Returns true while the answer is still "scanning". */
  const read = async (my: number, opts: { quiet?: boolean; fit?: boolean; fresh?: boolean } = {}): Promise<boolean> => {
    const { plot, symbol } = get()
    if (!plot || !symbol) return false
    const hit = opts.fresh || opts.quiet ? null : cache.get(cacheKey(symbol, plot))
    if (hit && Date.now() - hit.at < CACHE_MS) {
      settle(my, hit.body, opts)
      return false
    }
    if (!opts.quiet) set({ phase: 'loading' })
    try {
      const { body } = await getJson(recordApiUrl(plot, symbol))
      if (my !== seq) return false
      const answer = asRecordResponse(body)
      if (!answer) {
        if (!opts.quiet) set({ phase: 'failed', response: null })
        return false
      }
      if (opts.quiet) {
        // A poll while a scan runs only carries its progress note; the scan's own request brings the answer.
        if (answer.status === 'scanning') {
          set(get().record ? { progress: answer.progress } : { progress: answer.progress, response: answer })
          return true
        }
        if (get().scanning) return false
      }
      settle(my, answer, opts)
      return false
    } catch {
      if (my === seq && !opts.quiet) set({ phase: 'failed', response: null })
      return false
    }
  }
  const load = (plot: Plot, opts: { fit?: boolean; keep?: boolean; byHand?: boolean } = {}) => {
    const my = ++seq
    stopPoll()
    set((s) => ({ plot, phase: 'loading', scanning: false, progress: '', note: null, payOffer: null, noteNext: [], focusId: null, focusBy: null, ...(opts.keep && s.record && s.record.handle === plot.handle ? {} : { record: null, response: null, unlabeled: 0, replotOffer: null }) }))
    void read(my, { fit: opts.fit }).then(() => {
      // The door's press IS the ask: a handle nobody has scanned is scanned now, not after a second button under the
      // chart. A plot opened from an address (a shared link, a reload) never scans without a press: `open` passes no byHand.
      if (!opts.byHand || my !== seq) return
      // A scan that would cost answers is never started without a press on its own button.
      const r = get().response
      if (r?.status === 'unscanned' && r.canScan && !r.pay) void get().scan()
    })
  }

  return {
    symbol: null,
    plot: null,
    phase: 'idle',
    response: null,
    record: null,
    scanning: false,
    progress: '',
    unlabeled: 0,
    replotOffer: null,
    replotting: false,
    focusId: null,
    focusBy: null,
    focusDock: 'right',
    fitNonce: 0,
    cards: 0,
    advanced: false,
    note: null,
    payOffer: null,
    noteNext: [],
    opened: false,
    pendingCall: null,
    linkedCall: null,
    triedCall: null,

    open(symbol, plot, opts) {
      const named = plot ? (opts?.call ?? null) : null
      const tried = named ? `${symbol}|${plot!.handle}|${named}` : null
      // ONCE: a call already tried here is not opened again; its key still leaves the address.
      const call = named && get().triedCall !== tried ? named : null
      if (named) set({ pendingCall: call, linkedCall: named, ...(call ? { triedCall: tried } : {}) })
      const s = get()
      if (s.symbol === symbol && s.opened && samePlot(s.plot, plot)) {
        // The record is already here (back / forward to the same plot): the named call opens now.
        if (call && s.response && s.response.status !== 'scanning') {
          const focusId = deepLinkFocus(call, s.record, s.focusId)
          set({ focusId, focusBy: focusId === call ? 'card' : focusId ? s.focusBy : null, pendingCall: null })
        }
        return
      }
      const sameHandle = s.symbol === symbol && !!plot && !!s.plot && s.plot.handle === plot.handle && s.plot.side === plot.side
      if (s.symbol !== symbol) {
        seq++
        stopPoll()
        set({ symbol, plot: null, phase: 'idle', response: null, record: null, scanning: false, progress: '', unlabeled: 0, replotOffer: null, focusId: null, focusBy: null, fitNonce: 0, cards: 0, note: null, opened: true, pendingCall: call, linkedCall: named })
      } else set({ opened: true })
      if (!plot) {
        if (get().plot) get().clear()
        return
      }
      // Back / forward to the same handle with other pins: no read, the pins are applied here.
      if (sameHandle && s.response?.status === 'ready') set({ plot, record: applyPins(s.response.record, plot.pins) })
      else load(plot, { fit: opts?.fit ?? true, byHand: opts?.byHand })
    },
    plotHandle(handle, side) {
      if (!get().symbol) return
      load({ handle, side, pins: [] }, { fit: true, byHand: true })
    },
    setSide(side) {
      const { plot } = get()
      if (!plot || plot.side === side) return
      // A side is its own plot: the rule picks again, and the other side's cards stay up until this one answers.
      load({ handle: plot.handle, side, pins: [] }, { fit: true, keep: true })
    },
    togglePin(postId) {
      const { plot, record } = get()
      if (!plot || !record) return
      const next = togglePin(record, postId)
      if ('refused' in next) {
        set({ note: next.refused })
        return
      }
      const pins = cleanPins(next.pins)
      set({ plot: { ...plot, pins }, record: applyPins(record, pins), note: null })
    },
    rulePins() {
      const { plot, response } = get()
      if (!plot || !plot.pins.length || response?.status !== 'ready') return
      set({ plot: { ...plot, pins: [] }, record: response.record, note: null })
    },
    clear() {
      seq++
      stopPoll()
      set({ plot: null, phase: 'idle', response: null, record: null, scanning: false, progress: '', unlabeled: 0, replotOffer: null, focusId: null, focusBy: null, note: null, cards: 0, pendingCall: null })
    },
    unlinkCall() {
      if (get().linkedCall !== null) set({ linkedCall: null })
    },
    focus(postId, by) {
      set({ focusId: postId, focusBy: postId ? by : null })
    },
    setDock(side) {
      if (get().focusDock !== side) set({ focusDock: side })
    },
    fit() {
      set((s) => ({ fitNonce: s.fitNonce + 1 }))
    },
    retry() {
      const { plot } = get()
      if (plot) load(plot, { fit: true })
    },
    async scan(opts) {
      const { plot, symbol, scanning } = get()
      if (!plot || !symbol || scanning) return
      // ONE scan per intent: a press while this browser already has this scan in flight (another button on the page,
      // another tab) starts nothing. It reads the record instead: a scan that is running is followed to its end.
      if (!beginScan(plot.handle, symbol)) {
        const mine = ++seq
        stopPoll()
        const still = await read(mine, { fresh: true })
        const now = get().response
        if (mine !== seq || still || (now && now.status !== 'unscanned')) return
        // Nothing is running after all (the other press was refused, or its tab closed): this press is the ask.
        clearScanMark(plot.handle, symbol)
        if (!beginScan(plot.handle, symbol)) return
      }
      const my = ++seq
      stopPoll()
      // A first scan shows its progress in place of the record; "Finish" (a record is already up) keeps the record on screen.
      if (get().record) set({ scanning: true })
      else set({ scanning: true, phase: 'settled', response: { status: 'scanning', handle: plot.handle, symbol, scanId: '', progress: '' } })
      set({ payOffer: null, noteNext: [] })
      // The scan runs inside this request; its own progress note is read beside it.
      let polls = 0
      const tick = () => {
        pollTimer = setTimeout(() => {
          if (my !== seq || !get().scanning || ++polls > SCAN_POLL_MAX) return
          void read(my, { quiet: true }).then(() => {
            if (get().scanning) tick()
          })
        }, SCAN_POLL_MS)
      }
      tick()
      try {
        const post = (pay: boolean) => getJson('/api/x/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: plot.handle, sym: symbol, side: plot.side, ...(pay ? { pay: true } : {}) }) })
        const { status, body } = await post(opts?.pay === true)
        let answer = asRecordResponse(body)
        // A large scan kept posts it had no time to label: this press finishes them with ordinary asks (free, nothing
        // more is read from X, and never `pay`) before the record is drawn. Another plot chosen meanwhile ends it.
        if (answer?.status === 'ready' && answer.unlabeled && my === seq) {
          answer = await finishLabels(
            answer,
            async () => (my === seq ? asRecordResponse((await post(false)).body) : null),
            (left) => {
              if (my !== seq) return
              const progress = finishNote(left)
              set((s) => ({ progress, ...(s.response?.status === 'scanning' ? { response: { ...s.response, progress } } : {}) }))
            },
          )
        }
        endScan(plot.handle, symbol)
        if (my !== seq) return
        stopPoll()
        cache.delete(cacheKey(symbol, plot))
        set({ scanning: false })
        const had = get().record
        if (answer && !(answer.status === 'scanning' && !answer.scanId) && !(had && answer.status !== 'ready')) settle(my, answer, { fit: !had })
        else if (had) set({ note: answer?.status === 'refused' ? answer.reason : 'The rest could not be labeled just now. The record on screen stands.', payOffer: answer?.status === 'refused' ? (answer.pay ?? null) : null, noteNext: answer?.status === 'refused' ? safeNexts(answer.next) : [] })
        else settle(my, { status: 'refused', reason: status === 404 ? 'Scans are not on this server yet. One post can still be added by its link.' : 'The scan did not finish. Nothing was plotted. Try again in a moment.', next: [] })
      } catch {
        endScan(plot.handle, symbol)
        if (my !== seq) return
        stopPoll()
        set({ scanning: false })
        if (get().record) set({ note: 'The rest could not be labeled just now. The record on screen stands.' })
        else settle(my, { status: 'refused', reason: 'The scan did not answer in time. If it is still running, the plot will be here when you come back.', next: [] })
      }
    },
    // THE ADMIN'S REPLOT, from the chart (2026-12-08). Nate, on /t/BTC?x=saylor: "I tried pressing plot again and
    // still see only until aug". The record page had the control; the chart had none. It is drawn only from an offer
    // the SERVER put on the record for an admin's wallet session (spec ReplotOffer), and the press sends `replot: true`
    // on ONE ask, which the scan route checks against the session again. Around it: an ordinary ask first when the
    // record is a day old (the posts since the last scan), and ordinary asks after it to finish the labels.
    async replot() {
      const { plot, symbol, scanning, replotOffer } = get()
      if (!plot || !symbol || scanning || !replotOffer || !get().record) return
      // ONE scan per intent: a press while this browser already has a scan of this pair in flight starts nothing.
      if (!beginScan(plot.handle, symbol)) return
      const my = ++seq
      stopPoll()
      const who = `@${plot.handle}`
      const say = (progress: string) => {
        if (my === seq) set({ progress })
      }
      set({ scanning: true, replotting: true, note: null, payOffer: null, noteNext: [] })
      const post = async (flag: boolean): Promise<RecordResponse | null> =>
        my === seq ? asRecordResponse((await getJson('/api/x/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: plot.handle, sym: symbol, side: plot.side, ...(flag ? { replot: true } : {}) }) })).body) : null
      /** One ask, then its labels finished with plain asks. A pass somebody else is running is not a record: it ends the run. */
      const pass = async (flag: boolean): Promise<RecordResponse | null> => {
        const a = await post(flag)
        return a?.status === 'ready' && a.unlabeled ? finishLabels(a, () => post(false), (left) => say(finishNote(left))) : a
      }
      let answer: RecordResponse | null = null
      try {
        let go = true
        if (replotOffer.stale) {
          say(`Reading what ${who} has posted about ${symbol} since the last scan`)
          answer = await pass(false)
          go = answer?.status === 'ready'
        }
        if (go) {
          say(`Reading ${who}'s older posts about ${symbol}`)
          answer = await pass(true)
        }
      } catch {
        answer = null
      }
      endScan(plot.handle, symbol)
      // Another plot was chosen meanwhile: the flag still comes down (the scan flag is that plot's own business).
      set({ replotting: false })
      if (my !== seq) return
      cache.delete(cacheKey(symbol, plot))
      set({ scanning: false, progress: '' })
      if (answer?.status === 'ready') settle(my, answer, { fit: true })
      // Refused (the session is no longer an admin's, or the day's lookups are over): its words, and the control goes,
      // since the offer it was drawn from no longer stands. The next look brings it back if the server offers it again.
      else if (answer?.status === 'refused') set({ note: answer.reason, payOffer: null, noteNext: safeNexts(answer.next), replotOffer: null })
      // Somebody else's scan of this pair is running, or no answer came: what was read is kept, and the next look shows it.
      else set({ note: answer?.status === 'scanning' ? 'A scan of this record is already running. Open it again in a minute.' : 'The replot did not finish answering. What it read is kept. Open the record again in a minute.' })
    },
    async addPost(url) {
      const { plot, symbol } = get()
      if (!plot || !symbol) return { ok: false, reason: 'Plot a handle first.' }
      const checked = checkPostLink(url, plot.handle)
      if (!checked.ok) return checked
      const my = seq
      try {
        const { status, body } = await getJson('/api/x/add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: plot.handle, sym: symbol, url: checked.url }) })
        if (my !== seq) return { ok: false, reason: 'The plot changed before the post was added.' }
        const answer = asRecordResponse(body)
        if (answer?.status === 'refused') return { ok: false, reason: answer.reason }
        cache.delete(cacheKey(symbol, plot))
        if (answer?.status === 'ready') {
          // The side on screen may not be the side the answer was built for: read this plot's own.
          if (answer.record.side === plot.side) settle(my, answer)
          else await read(my, { quiet: true, fresh: true })
          return { ok: true }
        }
        if (status === 404) return { ok: false, reason: 'Adding a post is not on this server yet.' }
        if (status >= 200 && status < 300) {
          await read(my, { quiet: true, fresh: true })
          return { ok: true }
        }
        return { ok: false, reason: 'That post could not be added. Try again in a moment.' }
      } catch {
        return { ok: false, reason: 'That post could not be added. Try again in a moment.' }
      }
    },
    setCards(n) {
      if (get().cards !== n) set({ cards: n })
    },
    setAdvanced(on) {
      if (get().advanced !== on) set({ advanced: on })
    },
  }
})

// ── The hooks ───────────────────────────────────────────────────────────

/**
 * Back from connecting X with a Plot press waiting (HandleDoor left the mark before it sent the visitor away): the
 * plot the address opens is that press, so a handle nobody has scanned is scanned now, as it would have been. Read once.
 */
/** Take the gate's `from=plot` marker (lib/campaign-landing) off the address once the page has landed. */
export function dropFromPlotMarker(): void {
  try {
    const q = new URLSearchParams(window.location.search)
    if (q.get('from') !== 'plot') return
    q.delete('from')
    const s = q.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${s ? `?${s}` : ''}${window.location.hash}`)
  } catch {
    /* the marker stays: harmless */
  }
}

function pressedBeforeSignIn(handle: string, symbol: string): boolean {
  try {
    const raw = window.sessionStorage.getItem(PLOT_INTENT_KEY)
    if (!raw || !plotIntentMatches(raw, handle, symbol, Date.now())) return false
    window.sessionStorage.removeItem(PLOT_INTENT_KEY)
    return true
  } catch {
    return false
  }
}

/**
 * The page's side of the plot: read the address after mount and on back /
 * forward, and mirror every change back into it. Mounted ONCE per symbol page
 * (the Calls strip mounts it).
 */
export function useCalledAddress(symbol: string): void {
  const plot = useCalled((s) => (s.symbol === symbol ? s.plot : null))
  const opened = useCalled((s) => s.symbol === symbol && s.opened)
  useEffect(() => {
    const read = () => {
      dropFromPlotMarker()
      const q = new URLSearchParams(window.location.search)
      const tf = q.get('tf')
      const call = callFromSearch(window.location.search)
      // A plot opens on daily bars with every call in view, unless the address asks for another frame. A named call
      // always fits: daily bars with every call on screen is how its bar comes into view.
      const plot = parsePlotParams(window.location.search)
      useCalled.getState().open(symbol, plot, { fit: !!call || !tf || tf.toLowerCase() === '1d', call, byHand: plot ? pressedBeforeSignIn(plot.handle, symbol) : false })
    }
    read()
    window.addEventListener('popstate', read)
    return () => window.removeEventListener('popstate', read)
  }, [symbol])
  const mirrored = useRef(false)
  useEffect(() => {
    if (!opened) return
    // First run: the address is already the truth (it was just read).
    if (!mirrored.current) {
      mirrored.current = true
      return
    }
    const { pathname, search } = window.location
    const next = plotUrl(plot, pathname, search)
    if (next !== `${pathname}${search}`) window.history.replaceState(null, '', next)
  }, [plot, opened])
  // The named call's key leaves the address once the card on screen is not that call (closed, or another opened).
  const stale = useCalled((s) => s.symbol === symbol && callParamStale(s))
  useEffect(() => {
    if (!stale) return
    const { pathname, search } = window.location
    const next = withoutCallParam(pathname, search)
    if (next !== `${pathname}${search}`) window.history.replaceState(window.history.state, '', next)
    useCalled.getState().unlinkCall()
  }, [stale])
}

/** The X identity this browser proved, kept in step with a sign-in or sign-out on the same page. Null until known, and when there is none. */
export function useXViewer(): XViewer | null {
  const [viewer, setViewer] = useState<XViewer | null>(null)
  useEffect(() => {
    let alive = true
    fetch('/api/x/me', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => alive && setViewer(viewerFrom(body)))
      .catch(() => undefined)
    const onChange = (e: Event) => alive && setViewer(viewerFrom((e as CustomEvent<unknown>).detail))
    window.addEventListener('pantessa:x-identity', onChange)
    return () => {
      alive = false
      window.removeEventListener('pantessa:x-identity', onChange)
    }
  }, [])
  return viewer
}

function inksNow(): CalledInks {
  const t = readTokens()
  return { up: t.up, down: t.down, fg: t.fg, bg: t.bg, surf: t.surf, muted: t.muted, line: t.line }
}

/** The Advanced chart's pins, tied to the page's plot. One controller per chart (the chart is keyed by its symbol). */
export function useCalledPins(symbol: string): CalledPinsController {
  const ref = useRef<CalledPinsController | null>(null)
  if (!ref.current) {
    ref.current = createCalledPins({
      symbol,
      unit: chartUnitOf(chartPairFor(symbol)),
      inks: inksNow,
      // A dot or a card pressed again closes its call card.
      onPick: (postId) => useCalled.getState().focus(useCalled.getState().focusId === postId ? null : postId, 'chart'),
      onDock: (side) => useCalled.getState().setDock(side),
      onCards: (n) => useCalled.getState().setCards(n),
      onAttach: (on) => useCalled.getState().setAdvanced(on),
    })
  }
  const record = useCalled((s) => (s.symbol && s.symbol.toUpperCase() === symbol.toUpperCase() ? s.record : null))
  const focusId = useCalled((s) => s.focusId)
  const fitNonce = useCalled((s) => s.fitNonce)
  useEffect(() => {
    ref.current?.set({ record, focusId, fitNonce })
  }, [record, focusId, fitNonce])
  return ref.current
}

/** The plot as dots on the built-in chart (the strip under it carries the words). */
export function useClassicCalledMarkers(symbol: string): { t: number; label: string }[] {
  const record = useCalled((s) => (s.symbol && s.symbol.toUpperCase() === symbol.toUpperCase() ? s.record : null))
  const ref = useRef<{ record: CalledRecord | null; markers: { t: number; label: string }[] }>({ record: null, markers: [] })
  if (ref.current.record !== record) ref.current = { record, markers: classicMarkers(record) }
  return ref.current.markers
}
