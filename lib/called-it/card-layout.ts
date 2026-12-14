// CALLED IT, lane RECORD: where things stand on the two pictures of a record.
//
//   · the SHARE IMAGE (app/api/og/called): a scoreboard column, and a panel
//     with the price line and up to four post cards, each tied to its day by a
//     leader line (`ogLayout`);
//   · the LANDING's chart (components/called/RecordChart): the same line with
//     a numbered flag per pinned call on a rail above it (`railPins`).
//
// Pure: no React, no node builtins, no colour. Numbers in, boxes out, so the
// harness can pin what a picture promises: cards never overlap each other or
// the scoreboard, a leader line never crosses a card or another leader, and a
// post's words reach a small card only clamped, never reworded.
//
// The leader proof, in one place (pinned on thousands of random spreads in
// scripts/called-record-pins.ts):
//   1. Cards live in two rows, above and below the band the line is drawn in;
//      a leader runs from its card's band-side edge to its day's point, so it
//      stays inside the band and can only touch a card at its own edge.
//   2. The top row takes the calls whose points stand HIGHEST, the bottom row
//      the lowest. A top leader lives above its point and a bottom leader
//      below its point, so a top and a bottom leader cannot cross.
//   3. A row holds at most two cards, in date order. When they push apart the
//      left card only ever moves left of its day and the right card right, so
//      the two leaders lean away from each other.
import { ADDED_MARK, VERDICT_WORDS, fmtDay, headlineScope, moveLine, type CalledCall, type CallVerdict } from './spec'

// ── Shapes ──────────────────────────────────────────────────────────────

/** One daily close: the bar's open time (unix seconds) and its close. */
export interface ClosePoint {
  t: number
  c: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Pt {
  x: number
  y: number
}

/** Where a time and a price stand, each as a fraction: x 0 = the first bar, y 0 = the highest price. */
export interface PlotScale {
  t0: number
  t1: number
  lo: number
  hi: number
  x: (tSec: number) => number
  y: (price: number) => number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * The scale a record's line and pins share. Null with fewer than two closes.
 * `prices` (the calls' prices that day) widen the range, so a pin can never
 * stand outside the plot even if the record was judged on a newer bar.
 */
export function plotScale(closes: readonly ClosePoint[], prices: readonly number[] = []): PlotScale | null {
  if (closes.length < 2) return null
  const t0 = closes[0].t
  const t1 = closes[closes.length - 1].t
  if (!(t1 > t0)) return null
  let lo = Infinity
  let hi = -Infinity
  for (const p of closes) {
    if (p.c < lo) lo = p.c
    if (p.c > hi) hi = p.c
  }
  for (const p of prices) {
    if (!(p > 0)) continue
    if (p < lo) lo = p
    if (p > hi) hi = p
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  if (!(hi > lo)) {
    hi = lo * 1.01 + 1e-9
    lo = lo * 0.99
  }
  return {
    t0,
    t1,
    lo,
    hi,
    x: (tSec) => clamp((tSec - t0) / (t1 - t0), 0, 1),
    y: (price) => clamp((hi - price) / (hi - lo), 0, 1),
  }
}

/** A drawn line starts this long before the first call, so the first pin never sits on the plot's left edge. */
export const PLOT_LEAD_DAYS = 21

/**
 * Where a record's drawn line starts (unix seconds). The chart holds more
 * history than a scan reads, and a line that opens with months no pin can
 * stand on wastes the picture: so the line starts one scan window back from
 * now, or a few weeks before the first call when that is earlier (a post a
 * viewer pasted can be older than a scan), and never before the record's own
 * first bar.
 */
export function plotFromSec(windowFromMs: number, nowMs: number, firstCallBarSec: number | null, scanDays: number): number {
  const day = 86_400
  const scanFrom = Math.floor(nowMs / 1000) - scanDays * day
  const lead = firstCallBarSec === null ? scanFrom : firstCallBarSec - PLOT_LEAD_DAYS * day
  return Math.max(Math.floor(windowFromMs / 1000), Math.min(scanFrom, lead))
}

/**
 * How much of the plot's left side the scans did NOT read, as a fraction of
 * its width: 0 when coverage reaches back to the first drawn bar (or there is
 * no coverage to speak of), more when a scan stopped at its cap and the line
 * is drawn further back than it read. A picture must not let an unread
 * stretch pass for "no calls there" (review R8), so both pictures dim it.
 */
export function unreadShare(scale: PlotScale, coverageFromMs: number | null | undefined): number {
  if (coverageFromMs == null || !Number.isFinite(coverageFromMs)) return 0
  const x = scale.x(Math.floor(coverageFromMs / 1000))
  // Under a day's width of a year-long plot it is not a stretch worth marking.
  return x < 0.01 ? 0 : Math.round(x * 10000) / 10000
}

/** The line and the area under it, drawn inside `box`. Coordinates to one decimal. */
export function linePaths(closes: readonly ClosePoint[], scale: PlotScale, box: Rect): { line: string; area: string } {
  const pts = closes.map((p) => `${round1(box.x + scale.x(p.t) * box.w)} ${round1(box.y + scale.y(p.c) * box.h)}`)
  const line = `M${pts.join('L')}`
  const base = round1(box.y + box.h)
  return { line, area: `${line}L${round1(box.x + box.w)} ${base}L${round1(box.x)} ${base}Z` }
}

// ── The share image ─────────────────────────────────────────────────────

export const OG_SIZE = { w: 1200, h: 630 } as const
/** The scoreboard: who, on what, the full tally, the standing line, the address. */
export const OG_COLUMN: Rect = { x: 44, y: 40, w: 316, h: 550 }
/** The exhibit: the price line and the post cards. */
export const OG_PANEL: Rect = { x: 392, y: 40, w: 764, h: 550 }
export const OG_CARD = {
  w: 356,
  h: 126,
  /** Card edge to panel edge. */
  inset: 14,
  /** Least air between two cards in a row. */
  gap: 12,
  /** Card row to the band. */
  rowGap: 14,
  /** A leader never leaves a card closer than this to its corner. */
  attachInset: 22,
  /** Air between the band and the panel edge (or a row) above and below the line. */
  bandPadTop: 12,
  bandPadBottom: 26,
} as const
/** Post cards on one image. Two rows of two is what stays readable at feed size. */
export const OG_MAX_CARDS = 4

export interface OgCallIn {
  id: string
  /** The bar the call stands on (unix seconds). */
  t: number
  /** The close that day. */
  price: number
}

export interface OgCardBox extends Rect {
  id: string
  row: 'top' | 'bottom'
  /** The day's point on the line. */
  anchor: Pt
  /** Where the leader leaves the card: on its band-side edge. */
  attach: Pt
}

export interface OgDot extends Pt {
  id: string
  carded: boolean
}

export interface OgLayout {
  panel: Rect
  column: Rect
  /** The box the line is drawn in. */
  band: Rect
  cards: OgCardBox[]
  /** Every call's point on the line, carded or not, in the order given. */
  dots: OgDot[]
}

/**
 * Lay out one share image. `carded` are the calls that get a post card (the
 * first OG_MAX_CARDS are used, the caller ranks them); `others` are drawn as
 * dots only. With no scale (no chart) there are no cards and no dots.
 */
export function ogLayout(scale: PlotScale | null, carded: readonly OgCallIn[], others: readonly OgCallIn[] = []): OgLayout {
  const C = OG_CARD
  const P = OG_PANEL
  const bandX = P.x + C.inset + C.attachInset + 4
  const bandW = P.w - 2 * (C.inset + C.attachInset + 4)
  const fullBand: Rect = { x: bandX, y: P.y + C.inset + C.bandPadTop, w: bandW, h: P.h - 2 * C.inset - C.bandPadTop - C.bandPadBottom }
  if (!scale) return { panel: P, column: OG_COLUMN, band: fullBand, cards: [], dots: [] }

  const seen = new Set<string>()
  const picks = carded.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).slice(0, OG_MAX_CARDS)
  const norm = picks.map((c) => ({ id: c.id, xN: scale.x(c.t), yN: scale.y(c.price) }))

  // Rows: the highest points go up, the lowest go down (proof step 2).
  const byHeight = [...norm].sort((a, b) => a.yN - b.yN || a.xN - b.xN || (a.id < b.id ? -1 : 1))
  const upper = norm.filter((c) => c.yN <= 0.5).length
  const n = norm.length
  const kTop = n === 0 ? 0 : n === 4 ? 2 : n === 3 ? clamp(upper, 1, 2) : upper
  const topIds = new Set(byHeight.slice(0, kTop).map((c) => c.id))
  const hasTop = kTop > 0
  const hasBottom = n - kTop > 0

  const top = P.y + C.inset + (hasTop ? C.h + C.rowGap : 0) + C.bandPadTop
  const bottom = P.y + P.h - C.inset - (hasBottom ? C.h + C.rowGap : 0) - C.bandPadBottom
  const band: Rect = { x: bandX, y: top, w: bandW, h: bottom - top }
  const at = (xN: number, yN: number): Pt => ({ x: round1(band.x + xN * band.w), y: round1(band.y + yN * band.h) })

  const minX = P.x + C.inset
  const maxX = P.x + P.w - C.inset - C.w
  const place = (row: 'top' | 'bottom'): OgCardBox[] => {
    const inRow = norm
      .filter((c) => topIds.has(c.id) === (row === 'top'))
      .map((c) => ({ id: c.id, anchor: at(c.xN, c.yN) }))
      .sort((a, b) => a.anchor.x - b.anchor.x || (a.id < b.id ? -1 : 1))
    const xs = inRow.map((c) => clamp(c.anchor.x - C.w / 2, minX, maxX))
    if (xs.length === 2 && xs[1] - xs[0] < C.w + C.gap) {
      // Push apart about the midpoint of the two ideal spans (proof step 3)…
      const mid = (xs[0] + xs[1] + C.w) / 2
      xs[0] = mid - C.gap / 2 - C.w
      xs[1] = mid + C.gap / 2
      // …then slide the pair back inside the panel.
      if (xs[0] < minX) {
        xs[1] += minX - xs[0]
        xs[0] = minX
      }
      if (xs[1] > maxX) {
        xs[0] -= xs[1] - maxX
        xs[1] = maxX
      }
    }
    const y = row === 'top' ? P.y + C.inset : P.y + P.h - C.inset - C.h
    return inRow.map((c, i) => {
      const x = round1(xs[i])
      return {
        id: c.id,
        row,
        x,
        y,
        w: C.w,
        h: C.h,
        anchor: c.anchor,
        attach: { x: round1(clamp(c.anchor.x, x + C.attachInset, x + C.w - C.attachInset)), y: row === 'top' ? y + C.h : y },
      }
    })
  }
  const cards = [...place('top'), ...place('bottom')]
  const cardedIds = new Set(cards.map((c) => c.id))
  const dots: OgDot[] = []
  const dotSeen = new Set<string>()
  for (const c of [...picks, ...carded.slice(OG_MAX_CARDS), ...others]) {
    if (dotSeen.has(c.id)) continue
    dotSeen.add(c.id)
    dots.push({ id: c.id, ...at(scale.x(c.t), scale.y(c.price)), carded: cardedIds.has(c.id) })
  }
  return { panel: P, column: OG_COLUMN, band, cards, dots }
}

// ── The landing's chart ─────────────────────────────────────────────────

/** Two pinned calls closer than this (a fraction of the plot's width) fly their flags at different heights. A 24px flag on a 340px phone plot is 7%. */
export const RAIL_MIN_DX = 0.075
export const RAIL_LEVELS = 3

export interface RailPin {
  postId: string
  /** The call's number: its place in the record, date ascending, from 1. The card under the chart wears the same number. */
  n: number
  /** Fractions of the plot: x 0 = the first bar, y 0 = the highest price. */
  x: number
  y: number
  picked: boolean
  verdict: CallVerdict
  /** A viewer pasted this post. It is drawn hollow: shown, marked, never counted. */
  added: boolean
  /** Which rail row the flag flies on (picked calls only; 0 is the top row). */
  level: number
}

/**
 * Every call's place on the landing's chart. Picked calls fly a numbered flag
 * on a rail above the line; a flag never shares a rail row with another flag
 * closer than `minDx` (three rows are enough for any three neighbours; a
 * tighter crowd reuses the row furthest back).
 */
export function railPins(calls: readonly (Pick<CalledCall, 'postId' | 'barTime' | 'priceAt' | 'picked' | 'verdict'> & { origin?: CalledCall['origin'] })[], scale: PlotScale, minDx = RAIL_MIN_DX): { pins: RailPin[]; levels: number } {
  const pins: RailPin[] = calls.map((c, i) => ({ postId: c.postId, n: i + 1, x: scale.x(c.barTime), y: scale.y(c.priceAt), picked: c.picked, verdict: c.verdict, added: c.origin === 'added', level: 0 }))
  const flown: RailPin[] = []
  for (const p of [...pins].filter((q) => q.picked).sort((a, b) => a.x - b.x || a.n - b.n)) {
    const near = flown.filter((q) => p.x - q.x < minDx)
    const taken = new Set(near.map((q) => q.level))
    let level = 0
    while (level < RAIL_LEVELS && taken.has(level)) level++
    if (level === RAIL_LEVELS) {
      // More than three neighbours: take the row whose last flag is furthest back.
      let best = 0
      let bestX = Infinity
      for (let l = 0; l < RAIL_LEVELS; l++) {
        const last = Math.max(...near.filter((q) => q.level === l).map((q) => q.x))
        if (last < bestX) {
          bestX = last
          best = l
        }
      }
      level = best
    }
    p.level = level
    flown.push(p)
  }
  return { pins, levels: flown.length ? Math.max(...flown.map((p) => p.level)) + 1 : 0 }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** Month marks along the time axis: at most `max`, on the first of a month, the year on the first mark and on every January. */
export function monthTicks(t0: number, t1: number, max = 6): { x: number; label: string }[] {
  if (!(t1 > t0)) return []
  const firsts: number[] = []
  const d = new Date(t0 * 1000)
  let y = d.getUTCFullYear()
  let m = d.getUTCMonth()
  for (let i = 0; i < 600; i++) {
    const ts = Date.UTC(y, m, 1) / 1000
    if (ts > t1) break
    if (ts >= t0) firsts.push(ts)
    m++
    if (m === 12) {
      m = 0
      y++
    }
  }
  if (firsts.length === 0) return []
  const step = Math.max(1, Math.ceil(firsts.length / max))
  // Count back from the newest month so the right end of the axis is always marked.
  const kept = firsts.filter((_, i) => (firsts.length - 1 - i) % step === 0)
  return kept.map((ts, i) => {
    const dt = new Date(ts * 1000)
    const mon = MONTHS[dt.getUTCMonth()]
    return { x: (ts - t0) / (t1 - t0), label: i === 0 || dt.getUTCMonth() === 0 ? `${mon} ${dt.getUTCFullYear()}` : mon }
  })
}

// ── Words on a card (X's words stay X's words) ──────────────────────────

/** Invisible formatting that can reorder or hide text: C0/C1 controls and the bidi overrides. Never a letter, never an emoji joiner. */
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩]/g

/**
 * A post's words for a SMALL card: one line of whitespace, cut on a word
 * boundary at `max` characters with an ellipsis. Nothing is reworded; the full
 * text is on the landing, one tap away.
 */
export function clampPostText(text: string, max: number): string {
  const one = text.replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(one)
  if (chars.length <= max) return one
  const cut = chars.slice(0, Math.max(1, max - 1)).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** How wide a character runs against a lowercase letter: capitals and digits wider, thin letters and spaces narrower, CJK and emoji double. */
function charUnits(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  if (cp > 0x2e7f) return 2
  if (/[MW@%]/.test(ch)) return 1.55
  if (/[A-Z0-9$#&?]/.test(ch)) return 1.22
  if (/[ iljtfrI.,:;'!|()\-]/.test(ch)) return 0.58
  return 1
}

/** A text's drawn width in lowercase-letter widths (an estimate: good enough to decide where a card's two lines end). */
export function textUnits(text: string): number {
  let n = 0
  for (const ch of text) n += charUnits(ch)
  return Math.round(n * 100) / 100
}

/**
 * clampPostText by drawn width instead of by count: a post in capitals or
 * with emoji fills a card's lines sooner than its character count says, and
 * its ellipsis must not fall off the card.
 */
export function clampPostWidth(text: string, maxUnits: number): string {
  const one = text.replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim()
  if (textUnits(one) <= maxUnits) return one
  let used = 1.2 // the ellipsis
  let cut = ''
  for (const ch of one) {
    const u = charUnits(ch)
    if (used + u > maxUnits) break
    used += u
    cut += ch
  }
  const space = cut.lastIndexOf(' ')
  return `${(space > cut.length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}\u2026`
}

/** The same cleaning with no cut: for a name on a card. */
export function cleanLine(text: string, max: number): string {
  return clampPostText(text, max)
}

// ── A display name on the share image (2026-12-10) ──────────────────────
//
// The image is drawn with the faces in assets/og-fonts, and a character none
// of them holds goes one of two ways in the renderer (next/og):
//   · an EMOJI is drawn as a picture (it fetches the emoji's own artwork), so
//     the wolf in a name draws;
//   · any other SYMBOL is looked up in two symbol faces fetched at render
//     time. They miss whole blocks, and a miss draws as an empty box: the
//     Ethereum diamond U+27E0 in "DeFi Dad [diamond] defidad.eth" did, on the live
//     card, 2026-12-10.
// So a name on the image keeps its letters, numbers and punctuation in any
// script, its emoji, and the symbols every bundled face holds; any other
// symbol is left out. The page's own text is not touched: a browser has
// faces for these, the image renderer does not.

/**
 * Symbols every face on the card holds: Latin-1, the euro and the trade mark sign. Pinned against the font files
 * in assets/og-fonts (scripts/called-record-pins.ts), so widening this without the glyphs fails a pin.
 */
export const CARD_FACE_SYMBOLS = /^[\u0020-\u00ff\u20ac\u2122]$/
/** Drawn as a picture, not from a face: an emoji, a skin tone, a flag's letters. */
const EMOJI_CHAR = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]$/u
/** A symbol (currency, math, arrows, shapes, dingbats), a private-use character or an unassigned one: the classes a face can simply lack. */
const SYMBOL_CHAR = /^[\p{S}\p{Co}\p{Cn}]$/u

/** Pure: can the share image draw this one character of a name? */
export function cardDraws(ch: string): boolean {
  if (!SYMBOL_CHAR.test(ch)) return true
  return EMOJI_CHAR.test(ch) || CARD_FACE_SYMBOLS.test(ch)
}

/**
 * A display name as the share image prints it: cleaned to one line (cleanLine), with every symbol the image cannot
 * draw left out and the gap closed. Emoji stay. Empty when nothing drawable is left; the caller then prints the handle.
 */
export function cardName(name: string, max: number): string {
  let kept = ''
  for (const ch of name) kept += cardDraws(ch) ? ch : ' '
  return cleanLine(kept, max)
}

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The post's text split around the span the label quoted, so a page can mark
 * it. The three parts joined are the text, byte for byte. Null when the span
 * is not there (the page then prints the text unmarked).
 */
export function splitQuote(text: string, quote: string | null | undefined): [string, string, string] | null {
  const q = (quote ?? '').trim()
  if (q.length < 3) return null
  let from = text.indexOf(q)
  let len = q.length
  if (from < 0) {
    // The stored quote is whitespace-normalized (one space where the post has a newline or a run of spaces), so
    // match it against the post with whitespace collapsed on both sides (spec quoteIsFromPost's own rule).
    let m: RegExpExecArray | null = null
    try {
      m = new RegExp(q.split(/\s+/).map(reEscape).join('\\s+')).exec(text)
    } catch {
      m = null
    }
    if (!m) return null
    from = m.index
    len = m[0].length
  }
  return [text.slice(0, from), text.slice(from, from + len), text.slice(from + len)]
}

/**
 * The record's headline as the pieces a page colours: who, then each count.
 * The pieces joined are the headline exactly (the words are spec's; nothing is
 * re-worded here). Null when the headline is not a tally ("no calls found").
 */
export function headlineParts(headline: string): { who: string; counts: { text: string; kind: CallVerdict | 'total' }[]; end: string } | null {
  const cut = headline.indexOf(': ')
  if (cut < 0 || !headline.endsWith('.')) return null
  const who = headline.slice(0, cut + 2)
  const rest = headline.slice(cut + 2, -1)
  const phrases = rest.split(', ')
  if (!/^\d+ calls?$/.test(phrases[0] ?? '')) return null
  const kinds = Object.entries(VERDICT_WORDS) as [CallVerdict, string][]
  const counts: { text: string; kind: CallVerdict | 'total' }[] = []
  for (const [i, text] of phrases.entries()) {
    if (i === 0) {
      counts.push({ text, kind: 'total' })
      continue
    }
    const hit = kinds.find(([, word]) => text.endsWith(` ${word}`) && /^\d+ /.test(text))
    if (!hit) return null
    counts.push({ text, kind: hit[0] })
  }
  return { who, counts, end: '.' }
}

/**
 * The tally half of a headline: "10 calls, 5 called it, 3 missed." (or "no calls found in this window."). A
 * headline that carries a scope (spec headlineScope: the scans did not read the whole window) keeps it here, in
 * brackets: "10 calls, 5 called it, 3 missed (posts since 6 Aug 2026)." A count from a partial read never travels
 * without it.
 */
export function headlineTally(headline: string): string {
  const cut = headline.indexOf(': ')
  if (cut < 0) return headline
  const tally = headline.slice(cut + 2)
  const scope = headlineScope(headline)
  return scope ? `${tally.replace(/\.$/, '')} (${scope}).` : tally
}

// ── Dates, prices, counts ───────────────────────────────────────────────

/** `14 Jun 2026`, UTC. */
export function fmtUtcDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** `14 Jun 2026, 18:00 UTC`. */
export function fmtUtcDateTime(ms: number): string {
  const d = new Date(ms)
  return `${fmtUtcDate(ms)}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`
}

/** A price in the chart's own unit: dollars, an index level, or a yield in percent. */
export function fmtCallPrice(v: number, unit: 'usd' | 'level' | 'yield' = 'usd'): string {
  if (!Number.isFinite(v)) return '-'
  if (unit === 'yield') return `${v.toFixed(3)}%`
  const a = Math.abs(v)
  const body = a >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : a >= 0.01 ? v.toFixed(4) : v.toPrecision(3)
  return unit === 'usd' ? `$${body}` : body
}

/** `950` · `4.2K` · `12K` · `1.3M`. */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 10_000) return `${(Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, '')}K`
  if (n < 1_000_000) return `${Math.floor(n / 1000)}K`
  return `${(Math.floor(n / 100_000) / 10).toFixed(1).replace(/\.0$/, '')}M`
}

/** The letter an avatar falls back to: the name's first letter or number, else the handle's. */
export function initialOf(name: string | null | undefined, handle: string): string {
  for (const src of [name ?? '', handle]) {
    const m = /[\p{L}\p{N}]/u.exec(src)
    if (m) return m[0].toUpperCase()
  }
  return '@'
}

// ── Avatars (the server fetches them; these are the rules it fetches by) ─

export const AVATAR_HOSTS: ReadonlySet<string> = new Set(['pbs.twimg.com', 'abs.twimg.com'])
export const AVATAR_TIMEOUT_MS = 2000
export const AVATAR_MAX_BYTES = 400_000
export const AVATAR_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/gif'])

/**
 * The one URL an avatar is fetched from, or null: https, one of X's two image
 * hosts exactly, no port, no credentials. X's default 48px file is swapped for
 * its 200px sibling (the same file name, X's own suffix).
 */
export function avatarFetchUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  if (!AVATAR_HOSTS.has(u.hostname.toLowerCase())) return null
  u.hash = ''
  u.pathname = u.pathname.replace(/_normal(\.[A-Za-z0-9]+)$/, '_200x200$1')
  return u.toString()
}

// ── The image's address ─────────────────────────────────────────────────

/**
 * The share image for a record. `pins` rides along only when the page's URL
 * carried its own. With `call` (a post id) it is the image of that ONE call,
 * and nothing else rides along: a call is always drawn beside the whole
 * record's tally, both sides, so a side or a viewer's pins have no say in it
 * (squad called-gtm; lane OUTREACH links this exact shape).
 */
export function calledImageHref(handle: string, symbol: string, side: 'all' | 'bull' | 'bear' = 'all', pins: readonly string[] = [], call?: string | null): string {
  const q = new URLSearchParams({ handle, sym: symbol.toUpperCase() })
  if (call) {
    q.set('call', call)
    return `/api/og/called?${q.toString()}`
  }
  if (side !== 'all') q.set('side', side)
  if (pins.length) q.set('pins', pins.join(','))
  return `/api/og/called?${q.toString()}`
}

// ── One call (squad called-gtm, lane CALL, 2026-11-16) ──────────────────
// The page and the image that lead with ONE call (/x/<handle>/<SYM>?call=<id>,
// /api/og/called?...&call=<id>). The rules that keep them honest live here,
// pure, so they are pinned:
//   · the verdict is said in spec's words and no others ("called it" only
//     when the verdict is right);
//   · a post's words reach the image as a quote that is either the whole post
//     as X shows it, or the span the label quoted with an ellipsis on every
//     side where the post has more words. Never a rewording;
//   · the text that unfurls (title, description) always carries the record's
//     whole tally and its standing line.

/** Spec's words standing alone as a sentence: the same words with a capital to open them. */
export function sentenceCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** `@cz_binance on BTC, 15 Aug 2026: called it.` The title of one call, any verdict, in spec's verdict words. A pasted post says so. */
export function callHeadline(handle: string, symbol: string, call: Pick<CalledCall, 'postedAt' | 'verdict' | 'origin'>): string {
  return `@${handle} on ${symbol.toUpperCase()}, ${fmtDay(call.postedAt)}${call.origin === 'added' ? ` (${ADDED_MARK})` : ''}: ${VERDICT_WORDS[call.verdict]}.`
}

/**
 * What unfurls under the title: the price that day and the record's own move
 * words, then the WHOLE tally and the standing line, each in the record's own
 * words. A call never travels without them.
 */
export function callDescription(record: { symbol: string; words: { headline: string; standing: string } }, call: Pick<CalledCall, 'priceAt' | 'verdict' | 'judgedPct'> & Partial<Pick<CalledCall, 'now' | 'target'>>, unit: 'usd' | 'level' | 'yield' = 'usd'): string {
  // "Full record" only when the scans read the whole window; a partial read is "Record", with its scope beside the counts (headlineTally).
  return `${record.symbol} was ${fmtCallPrice(call.priceAt, unit)} that day: ${moveLine(call)}. ${headlineScope(record.words.headline) ? 'Record' : 'Full record'}: ${headlineTally(record.words.headline)} ${record.words.standing}`
}

const LEAD_MENTIONS_RE = /^(?:@[A-Za-z0-9_]{1,15}\s+)+/
const TRAIL_LINKS_RE = /(?:\s*https?:\/\/t\.co\/[A-Za-z0-9]+)+\s*$/

/**
 * A post on one line, the way X itself shows it: the accounts a reply opens
 * with and the t.co links it closes with are X's plumbing (X draws them as
 * "replying to" and as a card), so they are left off. Not one word between
 * them is touched. Falls back to the cleaned text when nothing else is left.
 */
export function displayPost(text: string): string {
  const one = text.replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim()
  return one.replace(LEAD_MENTIONS_RE, '').replace(TRAIL_LINKS_RE, '').trim() || one
}

/** The longest quote the call image draws, in lowercase-letter widths (its smallest type, six lines). */
export const OG_CALL_QUOTE_UNITS = 160

/**
 * The quote's type on the call image for a text this wide: big while it is
 * short, never under 34px. `capacity` is what a size holds with room to spare
 * (lines break on words, so a size is never filled past four fifths).
 */
export const OG_CALL_QUOTE_STEPS = [
  { capacity: 44, size: 60, lines: 3 },
  { capacity: 76, size: 49, lines: 4 },
  { capacity: 112, size: 41, lines: 5 },
  { capacity: OG_CALL_QUOTE_UNITS, size: 34, lines: 6 },
] as const

export function callQuoteFit(units: number): (typeof OG_CALL_QUOTE_STEPS)[number] {
  return OG_CALL_QUOTE_STEPS.find((s) => units <= s.capacity) ?? OG_CALL_QUOTE_STEPS[OG_CALL_QUOTE_STEPS.length - 1]
}

/**
 * The words the call image quotes. The whole post (displayPost) when it fits
 * `maxUnits`. Otherwise the span the label quoted, which is the post's own
 * words, with an ellipsis on each side where the post goes on; a span that is
 * itself too long is cut on a word with an ellipsis. `cut` says anything was
 * left out. Never reworded, never reordered.
 */
export function callQuote(text: string, quote: string | null | undefined, maxUnits: number = OG_CALL_QUOTE_UNITS): { text: string; cut: boolean } {
  const shown = displayPost(text)
  if (textUnits(shown) <= maxUnits) return { text: shown, cut: false }
  const q = (quote ?? '').replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim()
  const at = q.length >= 3 ? shown.indexOf(q) : -1
  if (at < 0) return { text: clampPostWidth(shown, maxUnits), cut: true }
  const before = at > 0
  const after = at + q.length < shown.length
  const budget = maxUnits - (before ? 1.2 : 0) - (after ? 1.2 : 0)
  const body = textUnits(q) <= budget ? q : clampPostWidth(q, budget)
  return { text: `${before ? '\u2026' : ''}${body}${after && !body.endsWith('\u2026') ? '\u2026' : ''}`, cut: true }
}

/** Where things stand on the call image: the words on the left, the price line on the right, the record along the foot. */
export const OG_CALL = {
  pad: 56,
  /** The quote's box (its left edge wears the verdict's rule). */
  quote: { x: 56, y: 172, w: 632, h: 252 } as Rect,
  /** The price line's box. */
  plot: { x: 752, y: 150, w: 392, h: 196 } as Rect,
  /** The hairline over the record's own tally. */
  footY: 508,
} as const

export interface CallPlot {
  /** THIS call's point on the line. */
  dot: Pt
  /** Every other call of the record: drawn small, in its verdict's colour, so the line never shows one call alone. */
  others: (Pt & { id: string })[]
}

/** The call image's points, inside `box`. Null with no scale (no chart): the image then draws no line and says so. */
export function callPlot(scale: PlotScale | null, call: OgCallIn, others: readonly OgCallIn[], box: Rect = OG_CALL.plot): CallPlot | null {
  if (!scale) return null
  const at = (c: OgCallIn): Pt => ({ x: round1(box.x + scale.x(c.t) * box.w), y: round1(box.y + scale.y(c.price) * box.h) })
  return { dot: at(call), others: others.filter((o) => o.id !== call.id).map((o) => ({ id: o.id, ...at(o) })) }
}

// ── The account's card (app/api/og/called/card.tsx ProfileCard, 2026-12-09) ──

/** Markets drawn on the account's card; the rest are counted in words. */
export const OG_PROFILE_MAX_MARKETS = 4
/** The gap between the account card's tiles. */
export const OG_PROFILE_GAP = 16
const PF_GAP = OG_PROFILE_GAP
const pf2 = (v: number) => Math.round(v * 100) / 100

/** A board line ("M x yL x y…" in a 100 by 100 box) as pixel points in `box`. Numbers only: anything else in the string is dropped. */
export function sparkPath(line: string, box: { x: number; y: number; w: number; h: number }): string {
  const nums = (line.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter((v) => Number.isFinite(v))
  const pts: string[] = []
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${pf2(box.x + (Math.min(100, Math.max(0, nums[i])) / 100) * box.w)} ${pf2(box.y + (Math.min(100, Math.max(0, nums[i + 1])) / 100) * box.h)}`)
  return pts.length > 1 ? `M${pts.join('L')}` : ''
}

export interface ProfileCell<E = unknown> {
  entry: E
  /** The tile's own box. */
  x: number
  y: number
  w: number
  h: number
  /** Where its price line is drawn. */
  plot: { x: number; y: number; w: number; h: number }
}

/** Where each market stands in the panel: one large chart (with room under it for two calls), two rows, or a two by two grid. Pure. */
export function profileCells<E extends { best: unknown; worst: unknown }>(entries: readonly E[]): { cells: ProfileCell<E>[]; quotes: { x: number; y: number; w: number; h: number } | null } {
  const P = OG_PANEL
  const list = entries.slice(0, OG_PROFILE_MAX_MARKETS)
  if (list.length === 1) {
    const e = list[0]
    const has = !!(e.best || e.worst)
    const h = has ? 330 : P.h
    return { cells: [{ entry: e, x: P.x, y: P.y, w: P.w, h, plot: { x: P.x + 26, y: P.y + 78, w: P.w - 52, h: h - 78 - 30 } }], quotes: has ? { x: P.x, y: P.y + h + PF_GAP, w: P.w, h: P.h - h - PF_GAP } : null }
  }
  const cols = list.length === 2 ? 1 : 2
  const w = (P.w - PF_GAP * (cols - 1)) / cols
  const h = (P.h - PF_GAP) / 2
  return {
    cells: list.map((entry, i) => {
      const x = P.x + (i % cols) * (w + PF_GAP)
      const y = P.y + Math.floor(i / cols) * (h + PF_GAP)
      return { entry, x, y, w, h, plot: { x: x + 22, y: y + 66, w: w - 44, h: h - 66 - 66 } }
    }),
    quotes: null,
  }
}
