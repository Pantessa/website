// lib/share-posts.ts — the words and the address of every share (pure; no
// React, no node builtins, so the pins and the client both import it).
//
// One rulebook for a pre-written post, wherever it is composed:
//   · never an @mention first (X files a post that opens with one as a
//     reply and shows it to far fewer people); the account is named once,
//     from lib/social, inside the sentence.
//   · a ticker leads as a cashtag, once.
//   · no hashtags; one link, last (the `url` param), so the card draws
//     under the text.
//   · a user's own words are quoted and cut to a budget, never rewritten;
//     anything address-shaped in them is masked before it leaves.
//
// The sharer's `via` id (a one-way hash of their wallet, lib/share-receipts
// viaIdOf) rides on the link so an arrival can be traced back to the share.
// It is analytics today (wallet_arrivals); creator earnings follow an intent
// link (/i/<slug>), which carries its creator in the link itself.

import { X_MENTION } from '@/lib/social'
import { SITE_URL, absoluteUrl } from '@/lib/site-url'
import { MARKETS_HREF } from '@/lib/markets'
import { ADDED_MARK, VERDICT_WORDS, fmtDay, headlineScope, moveLine, type CalledCall } from '@/lib/called-it/spec'
import { headlineTally } from '@/lib/called-it/card-layout'
import { callHref } from '@/lib/called-it/gtm'

/** ?via= values the door accepts (mirrors lib/share-receipts VIA_RE). */
export const SHARE_VIA_RE = /^[a-z0-9]{4,16}$/

/** The salt of the sharer id — the same string lib/share-receipts hashes. */
export const VIA_SALT = 'yeetful-via-1'

/** The sharer id, computed where there is no node:crypto (the browser; also
 *  any runtime with WebCrypto). The twin of lib/share-receipts viaIdOf,
 *  pinned equal in scripts/gtm-share-pins.ts. */
export async function viaIdOfBrowser(wallet: string): Promise<string | null> {
  try {
    const bytes = new TextEncoder().encode(`${VIA_SALT}|${wallet.toLowerCase()}`)
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 10)
  } catch {
    return null
  }
}

/** What a post may quote of somebody's sentence. */
export const POST_QUOTE_MAX = 160

/** 0x1234…abcd for anything address-shaped inside free text. */
export function maskAddresses(text: string): string {
  return text.replace(/0x[a-fA-F0-9]{40}\b/g, (a) => `${a.slice(0, 6)}…${a.slice(-4)}`).replace(/0x[a-fA-F0-9]{64}\b/g, (h) => `${h.slice(0, 10)}…`)
}

/** A quoted sentence that fits a post: masked, one line, cut on the budget. */
export function quoteForPost(text: string, max = POST_QUOTE_MAX): string {
  const one = maskAddresses(text).replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

/** Append the sharer's id to one of OUR links. Leaves anything else alone:
 *  a foreign origin, a malformed id, or a link that already carries one. */
export function withVia(url: string, via: string | null | undefined): string {
  if (!via || !SHARE_VIA_RE.test(via)) return url
  const own = url.startsWith('/') || url.startsWith(`${SITE_URL}/`) || url === SITE_URL
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url)
  if (!own && !local) return url
  if (/[?&]via=/.test(url)) return url
  const [base, hash = ''] = url.split('#')
  return `${base}${base.includes('?') ? '&' : '?'}via=${via}${hash ? `#${hash}` : ''}`
}

/** X's composer, prefilled. `text` never contains the link. */
export function xIntentHref(text: string, url: string): string {
  return `https://twitter.com/intent/tweet?${new URLSearchParams({ text, url }).toString()}`
}

export interface SharePost {
  /** The page being shared (absolute). */
  url: string
  /** The share sheet's title line. */
  title: string
  /** The pre-written post, link excluded. */
  text: string
}

const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`

/** A symbol page. The move rides along when the caller has a live quote. */
export function symbolPost(symbol: string, opts?: { name?: string; changePct?: number | null }): SharePost {
  const sym = symbol.toUpperCase()
  const move = typeof opts?.changePct === 'number' && Number.isFinite(opts.changePct) ? ` ${pct(opts.changePct)} today.` : ''
  return {
    url: absoluteUrl(`/t/${sym}`),
    title: `${sym}${opts?.name && opts.name.toUpperCase() !== sym ? ` · ${opts.name}` : ''} on Pantessa`,
    text: `$${sym}${move} Live chart, and the chart is the order form. Via ${X_MENTION}:`,
  }
}

/** The markets index. */
export function marketsPost(): SharePost {
  return {
    url: absoluteUrl(MARKETS_HREF),
    title: 'Pantessa Markets',
    text: `Stocks 24/7, crypto and perps on one board, and every row is an order form. Watchlists and alerts are free. Via ${X_MENTION}:`,
  }
}

/** The read (2026-11-09): the home's own sentence about the market (lib/read
 *  readHeadlineText), ready to post — the line leads, as it was composed. */
export function readPost(line: string): SharePost {
  return {
    url: absoluteUrl(MARKETS_HREF),
    title: 'The read on Pantessa',
    text: `${line}\n\nThe market in one sentence, and every word is a button. Via ${X_MENTION}:`,
  }
}

/** A public watchlist. Up to four tickers lead as cashtags. */
export function listPost(list: { slug: string; name: string; symbols: string[] }): SharePost {
  const tags = list.symbols.slice(0, 4).map((s) => `$${s.toUpperCase()}`)
  const more = list.symbols.length - tags.length
  const lead = tags.length ? `${tags.join(' ')}${more > 0 ? ` +${more}` : ''}\n\n` : ''
  return {
    url: absoluteUrl(`/lists/${list.slug}`),
    title: `${list.name} — a Pantessa watchlist`,
    text: `${lead}"${quoteForPost(list.name, 80)}", a watchlist you can follow in one tap. Live quotes, every row trades. Via ${X_MENTION}:`,
  }
}

/** An intent link: the ask is the post. */
export function intentLinkPost(link: { slug: string; ask: string }): SharePost {
  return {
    url: absoluteUrl(`/i/${link.slug}`),
    title: quoteForPost(link.ask, 90),
    text: `"${quoteForPost(link.ask)}"\n\nTap it, connect a wallet, sign. Built and guarded by ${X_MENTION}:`,
  }
}

/** A creator's page of links. */
export function creatorPagePost(handle: string, brandName?: string | null): SharePost {
  return {
    url: absoluteUrl(`/l/${handle}`),
    title: `${brandName ?? `@${handle}`} on Pantessa`,
    text: `Links that move money, from ${brandName ?? handle}. Tap one, connect a wallet, sign. Via ${X_MENTION}:`,
  }
}

/** The front door. */
export function sitePost(): SharePost {
  return {
    url: SITE_URL,
    title: 'Pantessa — the chart that executes',
    text: `The chart that executes: stocks 24/7, crypto and perps, and you trade from the chart with your own wallet. ${X_MENTION}:`,
  }
}

/** The post's X href, with the sharer's id on the link. */
export function postHref(post: SharePost, via?: string | null): string {
  return xIntentHref(post.text, withVia(post.url, via))
}

/** An intent link named by its path ("/i/abc"), its URL, or its slug. */
export function intentLinkPostAt(ask: string, pathOrSlug: string): SharePost {
  const slug = pathOrSlug.replace(/^https?:\/\/[^/]+/, '').replace(/^\/?i\//, '').replace(/[?#].*$/, '')
  return intentLinkPost({ slug, ask })
}

/** The X post for an intent link. */
export function intentLinkXHref(ask: string, pathOrSlug: string, via?: string | null): string {
  return postHref(intentLinkPostAt(ask, pathOrSlug), via)
}

/** The X post for a creator page. */
export function creatorPageXHref(handle: string, brandName?: string | null): string {
  return postHref(creatorPagePost(handle, brandName))
}

/** How many of a list's rows its social card draws (the board holds nine
 *  43px rows), and how many it says follow. */
export const LIST_CARD_ROWS = 9
export function listCardRows(symbols: string[]): { rows: string[]; more: number } {
  const rows = symbols.slice(0, LIST_CARD_ROWS)
  return { rows, more: Math.max(0, symbols.length - rows.length) }
}

// ── Called it (squad called-it, 2026-11-11, lane RECORD) ──────────────────
// The post for one record: an X handle's calls on one market, pinned to the
// days they were posted (lib/called-it). The house rules above hold: the
// ticker leads as a cashtag, the handle is tagged INSIDE the sentence (a post
// that opens with an @mention is filed as a reply), no hashtags, one link,
// last. Three more, from the squad's honesty rules:
//   · the tally is the record's own words (the headline's second half: every
//     call found, in numbers, never a pick of them);
//   · the standing line is the record's own ("Not verified…" for a plot of
//     somebody else, "Verified…" only for the account itself);
//   · everything is ASCII, one line, and fits the house limit (270, ten under
//     X's 280) with the link counted as X counts it (23). A long symbol or a
//     four-digit tally drops the closing sentence, then the standing line's
//     second half, before it would ever run over; on a cashtag (six letters
//     at most) and a four-digit tally the standing line's first sentence
//     ("Not verified." / "Verified.") always stays;
//   · a record nobody has scanned (its posts were pasted by viewers) is never
//     written up as a record: the post states no counts at all, and says
//     there is no tally (squad review R1).

/**
 * What a called-it post is written from: a CalledRecord (lib/called-it/spec)
 * has all of it. Only the HANDLE names the account: a display name comes from
 * X, can carry emoji or a right-to-left override, and never enters a post.
 */
export interface CalledPostInput {
  handle: string
  symbol: string
  side: 'all' | 'bull' | 'bear'
  words: { headline: string; standing: string }
  /** False = no scan has finished: the posts on the page were pasted by viewers and there is NO tally to state. Left out = scanned. */
  scanned?: boolean
}

/** X's limit, and what X charges a link whatever its length. */
export const X_POST_MAX = 280
export const X_LINK_WEIGHT = 23
/** The house limit for a called-it post (the brand brief: under 270): ten under X's, so an edit in the composer still fits. */
// A post must weigh LESS than this (the fitters compare with `<`): 269 at most (2026-12-09; it was 270 at most).
export const CALLED_POST_MAX = 270

/** What a prefilled post weighs on X: the text, one space, the link. (ASCII text: one per character.) */
export function xPostWeight(text: string): number {
  return text.length + 1 + X_LINK_WEIGHT
}

/** Printable ASCII, one line: what a share intent may receive. */
export const SHARE_ASCII_RE = /^[\x20-\x7e]*$/

/** `$BTC` where X draws a cashtag (one to six letters); the plain symbol where it would not. */
function calledTicker(symbol: string): string {
  return /^[A-Z]{1,6}$/.test(symbol) ? `$${symbol}` : symbol
}

/**
 * The tally half of the record's headline: "10 calls, 5 called it, 3 missed." A record read in part keeps its scope:
 * "18 calls, ... (posts since 6 Aug 2026)." (lib/called-it/card-layout headlineTally). A whole read is unchanged.
 */
function calledTally(record: CalledPostInput): string {
  return headlineTally(record.words.headline)
}

/** A record read in part is never called the "full" record (its headline carries the scope). */
const partRead = (record: CalledPostInput): boolean => !!headlineScope(record.words.headline)

/** The fullest of `variants` that fits a post; the last one whatever it weighs (it is the shortest we write). */
function fitPost(variants: string[]): string {
  return variants.find((t) => xPostWeight(t) < CALLED_POST_MAX) ?? variants[variants.length - 1]
}

function calledUrl(record: CalledPostInput): string {
  return absoluteUrl(`/x/${record.handle}/${encodeURIComponent(record.symbol.toUpperCase())}${record.side === 'all' ? '' : `?side=${record.side}`}`)
}

/** What a post says in place of a tally when no scan has finished. No number in it. */
export const CALLED_NO_TALLY = 'No scan yet, so no tally.'

/** Somebody else's handle: their calls on a market, the tally in numbers, "Not verified", the link. */
export function calledPost(record: CalledPostInput): SharePost {
  const lean = record.side === 'bull' ? 'Bullish ' : record.side === 'bear' ? 'Bearish ' : ''
  const ticker = calledTicker(record.symbol.toUpperCase())
  const standing = record.words.standing
  const short = `${standing.split('. ')[0].replace(/\.$/, '')}.`
  const close = `Plot any handle with ${X_MENTION}:`
  if (record.scanned === false) {
    // Pasted posts only: what they are, and that nothing was counted.
    const lead = `${lean}${ticker} posts by @${record.handle}, pinned by a viewer to the day each was posted. ${CALLED_NO_TALLY}`
    return { url: calledUrl(record), title: record.words.headline, text: fitPost([`${lead} ${short} ${close}`, `${lead} ${short}`, lead]) }
  }
  const lead = `${lean}${ticker} calls by @${record.handle}, each pinned to the day it was posted: ${calledTally(record)}`
  return {
    url: calledUrl(record),
    title: record.words.headline,
    text: fitPost([`${lead} ${standing} ${close}`, `${lead} ${short} ${close}`, `${lead} ${short}`, lead]),
  }
}

/** The account's own record, signed in with X: first person, the same tally, "Verified", the link. */
export function myCalledPost(record: CalledPostInput): SharePost {
  const lean = record.side === 'bull' ? 'bullish ' : record.side === 'bear' ? 'bearish ' : ''
  const ticker = calledTicker(record.symbol.toUpperCase())
  const standing = record.words.standing
  const short = `${standing.split('. ')[0].replace(/\.$/, '')}.`
  const close = `Plot yours with ${X_MENTION}:`
  if (record.scanned === false) {
    const lead = `My ${lean}${ticker} posts, each pinned to the day I posted it. ${CALLED_NO_TALLY}`
    return { url: calledUrl(record), title: record.words.headline, text: fitPost([`${lead} ${standing} ${close}`, `${lead} ${standing}`, `${lead} ${short}`, lead]) }
  }
  const lead = `My ${lean}${ticker} calls, each pinned to the day I posted it: ${calledTally(record)}`
  return {
    url: calledUrl(record),
    title: record.words.headline,
    text: fitPost([`${lead} ${standing} ${close}`, `${lead} ${standing}`, `${lead} ${short}`, lead]),
  }
}

// ── One call (squad called-gtm, 2026-11-16, lane CALL) ────────────────────
// The post for ONE call of a record: the link outreach sends an account, and
// the one a reader shares from /x/<handle>/<SYM>?call=<id>. The house rules
// and the three above hold, and two more:
//   · the verdict is spec's word for it and nothing else ("called it" only
//     when the call was right; a miss is shared as a miss);
//   · the call never travels alone: the record's whole tally is in the text
//     (every call found, hits and misses), and where a very long symbol or
//     target would push that over X's limit, the text says the full record is
//     at the link instead. A post a viewer pasted says so and that it is not
//     counted; a record nobody scanned states no counts at all.
// The link is the call's own address on the WHOLE record (no side: one call
// is never set beside half a tally).

/** What a one-call post is written from: a CalledCall has all of it. */
export type CalledCallInput = Pick<CalledCall, 'postId' | 'postedAt' | 'stance' | 'verdict' | 'judgedPct' | 'origin'> & Partial<Pick<CalledCall, 'now' | 'target'>>

/** What a one-call post says when its tally would not fit. No number in it. */
export const CALLED_FULL_AT_LINK = 'Full record, hits and misses, at the link:'
/** The same, for a record read in part. */
export const CALLED_RECORD_AT_LINK = 'Record, hits and misses, at the link:'

function calledCallUrl(record: CalledPostInput, call: CalledCallInput): string {
  return absoluteUrl(callHref(record.handle, record.symbol.toUpperCase(), call.postId))
}

/** `called it, +24.1% in 30 days, +2.2% since.` Spec's verdict word, then the record's own move words. */
function calledCallResult(call: CalledCallInput): string {
  return `${VERDICT_WORDS[call.verdict]}, ${moveLine(call)}.`
}

/** Somebody else's call: the day, the verdict in spec's word, the move, the whole tally, "Not verified", the link. */
export function calledCallPost(record: CalledPostInput, call: CalledCallInput): SharePost {
  const ticker = calledTicker(record.symbol.toUpperCase())
  const lean = call.stance === 'bull' ? 'Bullish' : 'Bearish'
  const standing = record.words.standing
  const short = `${standing.split('. ')[0].replace(/\.$/, '')}.`
  const close = `Plot any handle with ${X_MENTION}:`
  const added = call.origin === 'added'
  const lead = `${lean} ${ticker} ${added ? `post by @${record.handle}, ${ADDED_MARK}` : `call by @${record.handle}`}, ${fmtDay(call.postedAt)}: ${calledCallResult(call)}`
  const atLink = partRead(record) ? CALLED_RECORD_AT_LINK : CALLED_FULL_AT_LINK
  const full = record.scanned === false ? CALLED_NO_TALLY : `${partRead(record) ? 'Record' : 'Full record'}${added ? ' (this post is not counted)' : ''}: ${calledTally(record)}`
  return {
    url: calledCallUrl(record, call),
    title: `@${record.handle} on ${record.symbol.toUpperCase()}, ${fmtDay(call.postedAt)}: ${VERDICT_WORDS[call.verdict]}.`,
    text: fitPost([`${lead} ${full} ${standing} ${close}`, `${lead} ${full} ${short} ${close}`, `${lead} ${full} ${short}`, `${lead} ${full}`, `${lead} ${short} ${atLink}`, `${lead} ${atLink}`]),
  }
}

/** The account's own call, signed in with X: first person, the same verdict word, the same whole tally, "Verified", the link. */
export function myCalledCallPost(record: CalledPostInput, call: CalledCallInput): SharePost {
  const ticker = calledTicker(record.symbol.toUpperCase())
  const lean = call.stance === 'bull' ? 'bullish' : 'bearish'
  const standing = record.words.standing
  const short = `${standing.split('. ')[0].replace(/\.$/, '')}.`
  const close = `Plot yours with ${X_MENTION}:`
  const added = call.origin === 'added'
  const lead = `My ${lean} ${ticker} ${added ? `post, ${ADDED_MARK}` : 'call'}, ${fmtDay(call.postedAt)}: ${calledCallResult(call)}`
  const atLink = partRead(record) ? CALLED_RECORD_AT_LINK : CALLED_FULL_AT_LINK
  const full = record.scanned === false ? CALLED_NO_TALLY : `${partRead(record) ? 'My record' : 'My full record'}${added ? ' (this post is not counted)' : ''}: ${calledTally(record)}`
  return {
    url: calledCallUrl(record, call),
    title: `@${record.handle} on ${record.symbol.toUpperCase()}, ${fmtDay(call.postedAt)}: ${VERDICT_WORDS[call.verdict]}.`,
    text: fitPost([`${lead} ${full} ${standing} ${close}`, `${lead} ${full} ${standing}`, `${lead} ${full} ${short}`, `${lead} ${full}`, `${lead} ${short} ${atLink}`, `${lead} ${atLink}`]),
  }
}
