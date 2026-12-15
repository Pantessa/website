// What a chart link with an X account plotted on it unfurls as (2026-12-09).
//
// `/t/<SYM>?x=<handle>` is the live chart with that account's calls pinned on
// it, and `/t/<SYM>?x=<handle>&call=<postId>` is the same with one call's card
// open (lib/called-it/gtm chartCallHref). They are the links the chart's own
// Share sends, the links the community board and the profile rows open, and
// the page most people arrive on. Until this file they unfurled as the plain
// symbol card ("Bitcoin (BTC) price and live chart"): the `x` was ignored.
//
// The rule, pure so the pins hold it:
//   · a scanned record (calls found or not) unfurls as its Called it card: the
//     same image the record page uses (app/api/og/called), the record's own
//     headline as the title, and words that say what the link opens;
//   · a link that names one call the scan found leads with THAT call: the
//     call's image (the verdict, the post, the day on the price line) with the
//     record's whole tally along its foot, the call's own sentence as the
//     title, and the whole tally and the standing line in the text. The call
//     is read on the WHOLE record (no side, no pins), as on the record page;
//   · anything else (no such handle, a handle nobody scanned, posts a viewer
//     pasted with no scan behind them, a read that failed or ran slow) is null:
//     the page keeps the plain symbol card, never a broken one.
//
// The page's <title>, meta description and canonical stay the symbol page's
// (one indexed address per market; the plot is a view of it, and leaving it
// clears the plot without a navigation). Only what unfurls changes.
import type { ChartUnit } from '@/lib/charts'
import { OG_SIZE, calledImageHref, callDescription, callHeadline } from './card-layout'
import { chartCallHref } from './gtm'
import { chartHref, recordHref, type CalledCall, type CalledRecord, type CalledSide } from './spec'

/**
 * How long the plotted card may hold the page's head before the plain symbol card is served instead. The record
 * read measured 2 to 4.5 seconds on prod (2026-12-09), and at 2.5s the card was the plain one on about half the
 * crawls. A crawler's first read of a link is the one it keeps (X holds a card for days), so this stays well
 * above the slow read. Pinned: never under 6 seconds.
 */
export const PLOT_META_BUDGET_MS = 8_000
/** How long a card that was read is held (app/t/[symbol]/page.tsx plottedCard): the next crawl answers at once. */
export const PLOT_META_HOLD_S = 300

export interface PlotMetaInput {
  /** The chart's symbol, as the page names it. */
  symbol: string
  handle: string
  side: CalledSide
  /** The address's own pins (valid ids only). */
  pins: readonly string[]
  /** The record the address reads. Only a scanned one unfurls as a Called it card. */
  record: Pick<CalledRecord, 'handle' | 'symbol' | 'scanned' | 'tally' | 'words'>
  /** The one call the address names, when the scan found it on this record. */
  call: CalledCall | null
  unit?: ChartUnit
}

export interface PlotMeta {
  /** The card's kind, for the pins and for anyone debugging an unfurl. */
  kind: 'record' | 'call'
  title: string
  description: string
  /** The address this card is for (path; the page makes it absolute). */
  path: string
  image: { url: string; width: number; height: number; alt: string; type: 'image/png' }
}

const SIDE_WORD: Record<CalledSide, string> = { all: '', bull: 'bullish ', bear: 'bearish ' }

/** The words under a plotted chart's title: what the link opens, then the record's standing line. No number in the lead: the title carries the tally. */
export function plotDescription(record: PlotMetaInput['record'], side: CalledSide, symbol: string): string {
  const sym = symbol.toUpperCase()
  const lead =
    record.tally.total > 0
      ? `The live ${sym} chart with every ${SIDE_WORD[side]}call by @${record.handle} pinned to the day it was posted, each judged by what the price did next.`
      : `The live ${sym} chart. The scan found no ${SIDE_WORD[side]}calls by @${record.handle} on ${sym}.`
  return `${lead} ${record.words.standing}`.trim()
}

/**
 * What unfurls under a RECORD page's title (/x/<handle>/<SYM>): the standing line first (who plotted it, verified
 * or not), one sentence on what the page shows, and the record's own coverage line. It used to be the standing line
 * and the whole method paragraph, about 550 characters that Telegram and iMessage print in full (2026-12-09). The
 * method stays on the page, under "How this is judged".
 */
export function recordDescription(record: Pick<CalledRecord, 'handle' | 'symbol' | 'side' | 'scanned' | 'tally' | 'words'>): string {
  const sym = record.symbol.toUpperCase()
  const h = record.handle
  const what = !record.scanned
    ? `Posts by @${h} on ${sym}, added by viewers and pinned to the day each was posted. No scan yet, so nothing is counted.`
    : record.tally.total > 0
      ? `Every ${SIDE_WORD[record.side]}call by @${h} on ${sym}, pinned to the day it was posted and judged by what the price did next.`
      : `The scan found no ${SIDE_WORD[record.side]}calls by @${h} on ${sym}.`
  return [record.words.standing, what, record.scanned ? record.words.coverage : null].filter(Boolean).join(' ')
}

/** The chart address a card is for: the call's own address (no side: a call is read on the whole record), or the plot with its toggle and pins. */
export function plotPath(symbol: string, handle: string, side: CalledSide, pins: readonly string[], call: string | null): string {
  if (call) return chartCallHref(handle, symbol.toUpperCase(), call)
  const base = chartHref(handle, symbol, side)
  return pins.length ? `${base}&pins=${pins.join(',')}` : base
}

/**
 * The canonical address of a plotted chart (`/t/<SYM>?x=<handle>`): the RECORD page that card belongs to, the same
 * address the record page names as its own canonical (a call's is the whole record). It was the bare symbol page
 * (`/t/<SYM>`); a desktop visitor is sent to the plotted chart, copies that address, and a preview service that
 * resolves the canonical drew the plain symbol card for it (Telegram, 2026-12-15).
 */
export function plotCanonicalPath(kind: PlotMeta['kind'], symbol: string, handle: string, side: CalledSide): string {
  return kind === 'call' ? recordHref(handle, symbol.toUpperCase()) : recordHref(handle, symbol.toUpperCase(), side)
}

/** The card a plotted chart link unfurls as, or null (the page keeps the plain symbol card). */
export function plotMeta(input: PlotMetaInput): PlotMeta | null {
  const { record, call, handle, side, pins } = input
  if (!record.scanned) return null
  const symbol = record.symbol.toUpperCase()
  if (call && call.origin === 'scan') {
    const title = callHeadline(handle, symbol, call)
    return {
      kind: 'call',
      title,
      description: callDescription(record, call, input.unit ?? 'usd'),
      path: plotPath(symbol, handle, 'all', [], call.postId),
      image: { url: calledImageHref(handle, symbol, 'all', [], call.postId), width: OG_SIZE.w, height: OG_SIZE.h, alt: `${title} ${record.words.headline}`, type: 'image/png' },
    }
  }
  const title = record.words.headline
  return {
    kind: 'record',
    title,
    description: plotDescription(record, side, symbol),
    path: plotPath(symbol, handle, side, pins, null),
    image: { url: calledImageHref(handle, symbol, side, pins), width: OG_SIZE.w, height: OG_SIZE.h, alt: title, type: 'image/png' },
  }
}
