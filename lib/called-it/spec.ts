// CALLED IT: an X handle's market calls, pinned on a chart (squad called-it,
// 2026-11-11). This file is the squad's CONTRACT: the shapes every lane
// passes around and the pure rules that decide what a call is worth. It
// imports nothing but a type and ./clean (pure, no imports of its own), so
// the browser, the server, the share image and the harness all read the
// same rules.
//
// THE HONESTY RULES (every lane holds these; the pins hold them too):
//   1. A post is X's own words. Its text, author and time are read from X by
//      the post's id. No model writes, shortens or rewords a post.
//   2. Bull or bear is a LABEL on the post. A label must quote a span that is
//      in the post, or it is dropped (lib/called-it/classify). Only a CALL is
//      on a record: a post that says where the price goes or tells people
//      what to do. A favourable remark ("is resilient", "I hold some") is not
//      a call, so it can never be counted as a miss (the first real scan,
//      2026-11-12, had padded an 18-call tally with nine of them).
//   3. The result is ARITHMETIC on the chart's own daily candles: the close
//      of the day it was posted against the close JUDGE_DAYS later. A call
//      that names a level (a price, a market cap, a percent, a multiple) is
//      judged on that level instead: reached before the price fell (rose,
//      for a bear) the same distance the other way, within TARGET_DAYS. The
//      model only points at the words; code reads the number (2026-11-16).
//   4. The tally is never curated. A viewer chooses which calls are pinned;
//      nobody chooses which calls are counted: the tally counts what the
//      SCAN found. A post a viewer pasted is shown and marked, never counted
//      (review R1: eight hand-picked posts must not read as a record).
//   5. A plot of somebody else's handle says "not verified". Only the
//      account itself, signed in with X, makes a plot "verified".
//   6. A post X no longer serves is never shown again.
//   7. A post and its edits are ONE call. X gives every edit a new id and its
//      search returns every version, so the record keeps the newest version
//      and counts the post once (foldEdits, 2026-12-10).
import type { Candle } from '@/lib/charts'
import { carriesAssetId, postWords, wordsAroundAssetIds } from './clean'

// ── Shapes ──────────────────────────────────────────────────────────────

export type CallStance = 'bull' | 'bear'
/** The toggle. `all` is the default and is left out of every URL. */
export type CalledSide = 'all' | CallStance
export type CallVerdict = 'right' | 'wrong' | 'flat' | 'open'
export type Conviction = 1 | 2 | 3
export type XPostSource = 'x-api' | 'syndication' | 'fixture'

export interface XProfile {
  /** Lowercase, no @. */
  handle: string
  name: string
  avatarUrl: string | null
  followers: number | null
  /** X's own paid check. NOT our "verified" (see CalledRecord.verified). */
  blue: boolean
  xUserId: string | null
}

export interface XPost {
  id: string
  handle: string
  /** X's text, as X returned it. Rendered as text, never as HTML. */
  text: string
  /** Milliseconds. From X; for a snowflake id it must agree with snowflakeMs(id). */
  postedAt: number
  likes: number | null
  replies: number | null
  reposts: number | null
  isReply: boolean
  source: XPostSource
}

/** What the labeler says about one post, for one symbol. */
export interface CallLabel {
  stance: CallStance | 'none'
  /** 0 with `none`. 1 a remark with no call on direction (kept as a label, never on a record), 2 a clear call, 3 a prediction with a level or a time, or a trade just made. */
  conviction: 0 | Conviction
  /** A span of the post's own text that carries the stance. Null with `none`. */
  quote: string | null
  /**
   * A span of the post's own text that names the level the author expects
   * ("$5B is a clear magnet", "150k by March"). Code reads the number from it
   * (parseTargetSpan). Null when the post names none, or when the label was
   * written before targets were read (2026-11-16).
   */
  target?: string | null
}

export interface CallMoves {
  /** The daily close of the day it was posted. */
  priceAt: number
  /** Unix seconds: the open time of that daily bar (where the pin stands). */
  barTime: number
  /** Fractions (0.12 = +12%). Null while that horizon has not elapsed. */
  d7: number | null
  d30: number | null
  d90: number | null
  /** Since the post, to the last close on the chart. */
  now: number
}

export type TargetUnit = 'price' | 'mcap' | 'pct' | 'multiple'
/** hit: the level was reached first. stopped: the price went the same distance the other way first. expired: neither within TARGET_DAYS. open: neither yet. */
export type TargetOutcome = 'hit' | 'stopped' | 'expired' | 'open'

export interface CallTarget {
  /** The post's own words that name the level. */
  span: string
  unit: TargetUnit
  /** The level as written, in words: `$5B`, `$150,000`, `+50%`, `10x`. */
  stated: string
  /** The level as a price on this chart. For a market cap: the level over today's circulating supply. */
  price: number
  /** The other side: the same distance the wrong way, never more than TARGET_STOP_MAX of the price. */
  stop: number
  outcome: TargetOutcome
  /** Ms: the open of the daily bar that reached the level (or the stop). Null while open, or when it expired. */
  at: number | null
}

export interface CalledCall extends CallMoves {
  postId: string
  /** The post on X. Null for the fixture (its ids are not real posts). */
  url: string | null
  /** The post's words as its reader sees them (clean postWords: an asset id X's API wrote in a cashtag's place reads as the cashtag again). */
  text: string
  postedAt: number
  likes: number | null
  replies: number | null
  stance: CallStance
  conviction: Conviction
  /** A span of `text` that carries the stance. Empty when the stored span cannot be shown as the post's own words (shownQuote): the post is then printed unmarked. */
  quote: string
  verdict: CallVerdict
  /** The move the verdict was read from: d30 once it exists, the move so far while open. A target call: the move to its level or its stop. */
  judgedPct: number
  /** Set when the post named a level this chart can price. Null: the call is judged on the close JUDGE_DAYS later. */
  target: CallTarget | null
  impact: number
  /** Found by the scan, or pasted by a viewer. */
  origin: 'scan' | 'added'
  /** On the plot. The rule's choice unless the URL carried its own pins. */
  picked: boolean
  /**
   * The ids of this post's other versions (the author edited it; X keeps each version under its own id). They are
   * folded into this call and counted once (foldEdits). Absent when the post has no other version on the record.
   */
  versions?: string[]
}

export interface CalledTally {
  total: number
  right: number
  wrong: number
  flat: number
  open: number
}

/** What the scans of this handle on this symbol actually read (review R8). The chart's window is not coverage. */
export interface Coverage {
  /** The oldest moment the scans reached (ms): the window's start, or the oldest post read when the cap ended a scan early. */
  from: number
  to: number
  /** Posts read for THIS symbol's searches. */
  postsRead: number
  /** A scan stopped at its cap: posts older than `from` were not read. */
  truncated: boolean
  /**
   * A stretch INSIDE the coverage nobody read: a later scan stopped at its
   * cap before it reached where the scan before it ended. The newest such
   * stretch; absent when the coverage is whole.
   */
  gap?: { from: number; to: number }
}

export interface CalledRecord {
  handle: string
  /** Uppercase, the symbol page's spelling (/t/<symbol>). */
  symbol: string
  side: CalledSide
  profile: XProfile
  /** Set only when the account itself signed in with X. */
  verified: { at: number } | null
  /** Date ascending, already filtered to `side`. */
  calls: CalledCall[]
  /** For `side`. Counts every call the SCAN found, picked or not. A pasted post (origin `added`) is never counted. */
  tally: CalledTally
  bySide: Record<CallStance, CalledTally>
  /** A scan of this handle on this symbol has finished. False = the only calls here were pasted by viewers, and there is no tally. */
  scanned: boolean
  /** Calls in `calls` that a viewer pasted. Shown, marked, not counted. */
  added: number
  /** Null until a scan has finished. */
  coverage: Coverage | null
  window: { from: number; to: number }
  scannedAt: number | null
  postsRead: number
  priceNow: number
  /**
   * Calls the scan found that were posted before this chart's first daily close: there is no price to pin them to,
   * so they are not in `calls` or the tally. Said in `words.history`, never dropped in silence. Absent on a record
   * built before 2026-12-01.
   */
  unpinned?: number
  /**
   * `coverage` is null until scanned; `added` is null when nothing was pasted. `partial` (squad scan-gtm): set when
   * the scans did not read the whole window, so the tally is not the account's whole record; the headline carries
   * the same scope. `history`: set when the chart is too young to judge on, or calls fell before its first close;
   * it is ALSO the last sentence of `coverage`, so a surface that prints `coverage` has already said it.
   */
  words: { headline: string; standing: string; method: string; coverage: string | null; added: string | null; partial?: string | null; history?: string | null }
}

/**
 * THE ADMIN'S REPLOT, offered beside a record (2026-12-08). The SERVER adds it to a `ready` answer only for a wallet
 * session on the admin list (lib/admin), and only while the record's scans stop short of the year. Nobody else's answer
 * carries it, so a surface that draws its control from this field never decides who is an admin. The press is
 * POST /api/x/scan `replot: true`, which checks the session again.
 */
export interface ReplotOffer {
  /** Where the record's scans reach back to (its coverage's start), ms. */
  reach: number
  /** Where a replot reads back to: the start of the year, ms. */
  from: number
  /** The record was scanned more than a day ago: the press reads the posts since then first. */
  stale: boolean
  /** Posts one pass may read, and what that costs on X at the most. */
  postCap: number
  maxUsd: number
}

export type RecordResponse =
  /** `unlabeled` (lane JUDGE, round 2): cached posts in the window still waiting for a label; present only when > 0. Another scan request finishes them for free. */
  | { status: 'ready'; record: CalledRecord; unlabeled?: number; replot?: ReplotOffer }
  /**
   * Nobody has scanned this handle on this symbol. `canScan` false carries the reason. When the reason is an allowance
   * (the free scan is used, a sign-in is needed, the price), `next` carries the same doors a refused scan would offer
   * and `pay` the price the wallet can pay, so a look that cannot scan is never a dead end (squad scan-gtm, 2026-12-01).
   */
  | { status: 'unscanned'; handle: string; symbol: string; canScan: boolean; reason?: string; next?: { label: string; href: string }[]; pay?: { answers: number; have: number } }
  | { status: 'scanning'; handle: string; symbol: string; scanId: string; progress: string }
  /**
   * A named refusal. Never a bare one: `next` always offers somewhere to go. `pay` (2026-11-16): the scan can run for
   * that many answers and the wallet has them; asking again with `pay: true` spends them. Answers are never spent without it.
   */
  | { status: 'refused'; reason: string; next: { label: string; href: string }[]; pay?: { answers: number; have: number } }

// ── The source and the store (lane SOURCE implements, lane JUDGE consumes) ──

export interface XSearchQuery {
  handle: string
  /** OR-ed inside one parenthesis. Built by lib/called-it/terms. */
  terms: string[]
  fromMs: number
  toMs: number
  /** Hard ceiling on posts read (each one is billed). */
  cap: number
  /** Only posts newer than this id (an incremental re-scan). */
  sinceId?: string
}

export interface XSearchResult {
  posts: XPost[]
  readCount: number
  costUsd: number
  /** The cap ended the read before the window did. */
  truncated: boolean
}

export interface XSource {
  readonly name: 'x-api' | 'fixture'
  /** Null when there is no such public account. A miss is never a throw. */
  profile(handle: string): Promise<XProfile | null>
  /** Newest first. Retweets never; replies only when the query's terms ask. */
  search(q: XSearchQuery): Promise<XSearchResult>
}

/** One post by id over X's keyless embed endpoint (lane SOURCE: source/by-id). */
export type PostRead = { ok: true; post: XPost; profile: XProfile } | { ok: false; reason: 'gone' | 'unavailable' }

export interface StoredLabel extends CallLabel {
  postId: string
  symbol: string
  origin: 'scan' | 'added'
  model: string | null
}

export interface ScanRow {
  id: string
  handle: string
  symbol: string
  status: 'running' | 'done' | 'failed' | 'refused'
  postsRead: number
  callsFound: number
  costUsd: number
  note: string | null
  startedAt: number
  finishedAt: number | null
}

/** Who asked: `x:<user id>`, `w:<wallet>` or `ip:<hash>`. Only the first two are proven. */
export type Requester = string

// ── Limits and money ────────────────────────────────────────────────────

/** X's pay-per-use rates, measured from docs.x.com on 2026-11-11. */
export const X_POST_COST_USD = 0.005
export const X_USER_COST_USD = 0.01
/** A scan reads back as far as the daily chart holds. */
export const SCAN_WINDOW_DAYS = 365
/**
 * Posts one scan may read (env XCALLS_SCAN_POST_CAP). 800 posts = $4.01 at worst, with the profile read.
 *
 * 800 FOR EVERYONE (Nate, 2026-12-08: "Raise to 800"). It was 150 ($0.76), which a prolific account fills in five
 * months, so a visitor's scan of one stopped there while the window said a year. It was 400 ($2) before that. A scan
 * costs what it READS, not its cap: an account with 40 posts about a market still costs $0.21. What moved is the worst
 * case, and the free pool holds a whole worst case back before a free scan starts (budget allowanceFor `poolOk`). The
 * record still says how far back the cap let it read.
 */
export const SCAN_POST_CAP = 800
/**
 * THE DEEP SETTING: the WHOLE YEAR, under a cap large enough to reach it. 800 posts = $4.01 at worst. Since
 * 2026-12-08 every scan has that cap; what the deep setting still adds is the BACKFILL of a pair already scanned
 * (a record plotted under the old 150-post cap stops at five months of a prolific account).
 *
 * ONE YEAR FOR ALL (Nate, 2026-12-08): "let's just do 1 year limit for all, that way we can do a year in review of
 * calls". It was two years for a day (2026-12-07); nothing was ever read that far. The deep window IS the ordinary
 * window now, and no setting, on the site or from the command line, reads past it (DEEP_SCAN_MAX_DAYS).
 *
 * No visitor can ask for the backfill: a ScanInput carries `deep` only from scripts/called-batch-scan.ts --deep, or
 * from the scan route for an admin session (an admin's first scan of a pair, and an admin's replot; DEEP_SCAN, below).
 */
export const DEEP_SCAN_WINDOW_DAYS = SCAN_WINDOW_DAYS
export const DEEP_SCAN_POST_CAP = SCAN_POST_CAP
/** The outer bounds of a deep scan, whatever the command line says: never past the year, never more posts than this. */
export const DEEP_SCAN_MAX_DAYS = SCAN_WINDOW_DAYS
export const DEEP_SCAN_MAX_POSTS = 3000

export interface DeepScan {
  windowDays: number
  postCap: number
}

/**
 * The house's deep setting: a year back, 800 posts a pass. Read with it: `scripts/called-batch-scan.ts --deep`, and on
 * the site an ADMIN's scans (POST /api/x/scan from a wallet session on the admin list: the first scan of a pair, and a
 * `replot: true` that backfills a plotted pair to the year's start; nobody else's request can carry it).
 */
export const DEEP_SCAN: DeepScan = { windowDays: DEEP_SCAN_WINDOW_DAYS, postCap: DEEP_SCAN_POST_CAP }
/** A deep setting inside its bounds, or null when it is not one. Pure; pinned. */
export function cleanDeep(d: unknown): DeepScan | null {
  if (!d || typeof d !== 'object') return null
  const days = Math.floor(Number((d as DeepScan).windowDays))
  const cap = Math.floor(Number((d as DeepScan).postCap))
  if (!Number.isFinite(days) || !Number.isFinite(cap) || days < 1 || cap < 10) return null
  return { windowDays: Math.min(days, DEEP_SCAN_MAX_DAYS), postCap: Math.min(cap, DEEP_SCAN_MAX_POSTS) }
}
/**
 * THE FREE POOL: what the house spends on FREE scans in one UTC day before they rest (env XCALLS_DAILY_USD_CAP). It was
 * $10 for every scan; since scans can be paid for with answers (2026-11-16) it bounds only the free ones, so one person
 * using it up no longer stops a scan somebody is paying for.
 */
export const DAILY_USD_CAP = 5
/** The ceiling on X reads PAID FOR WITH ANSWERS in one UTC day (env XCALLS_PAID_DAILY_USD_CAP): a fuse, not a budget. */
export const PAID_DAILY_USD_CAP = 50
/** A guest cannot start a NEW scan (it was 2 a day): each one spends real money, and an address is cheap to rotate. Everybody opens every record already scanned, and a guest can still paste a post. */
export const GUEST_SCANS_PER_DAY = 0
/** Free new scans a signed-in requester (X or wallet) may start in a UTC day (env XCALLS_FREE_SCANS). It was 10: one person could spend $7.60 of the house's day. */
export const FREE_SCANS_PER_DAY = 1
/**
 * What a new scan costs beyond the free one, in house answers (env XCALLS_SCAN_ANSWERS). 200 answers are $2 at the
 * pack's rate (lib/plans ANSWER_PACK: 1,000 for $10), so the pack holds five scans and Plus's month holds six (1,200
 * answers since 2026-12-17). It was 400 ($4, 2026-12-15), priced on the worst case: at the 800-post cap a scan can cost
 * the house $4.01 in X fees. Measured on 2026-12-17 over the scans since that cap: a typical one costs about $1 and the
 * dearest so far $2.27, so $2 covers nearly all of them and a scan of a very active account can cost more than its
 * price. The same price on the site and through x402 (lib/crypto-pay). Drawn from the plan's month first, then the
 * bank, for a wallet session only.
 */
export const SCAN_ANSWER_PRICE = 200
/** Paid scans one wallet may start in a UTC day (under the lookup limit below). */
export const PAID_SCANS_PER_DAY = 30
/** Pasted posts one requester may add in a UTC day, and in one minute (review R2: each one is a model call). */
export const GUEST_ADDS_PER_DAY = 10
export const PROVEN_ADDS_PER_DAY = 40
export const ADDS_PER_MINUTE = 4
/** Handle lookups on X one requester may cause in a UTC day, misses included (review R4: each is a billed profile read). */
export const GUEST_LOOKUPS_PER_DAY = 12
export const PROVEN_LOOKUPS_PER_DAY = 40
/** An account is LISTED on /x only above this many followers, or when its owner verified (review R19). Anyone can still be plotted by name. */
export const LIST_MIN_FOLLOWERS = 5000
/** Characters of one post that go to the labeler (X allows 25,000). The quote is still checked against the whole post. */
export const PROMPT_POST_MAX = 1200
/** A finished scan is fresh this long; after it a re-scan reads only newer posts. */
export const RESCAN_AFTER_MS = 24 * 60 * 60 * 1000

export const ENV = {
  /** App-only bearer for X API reads. Unset = no scans (cached records and pasted posts still work). */
  bearer: 'X_BEARER_TOKEN',
  oauthClientId: 'X_OAUTH_CLIENT_ID',
  /** Optional: set when the X app is a confidential client. */
  oauthClientSecret: 'X_OAUTH_CLIENT_SECRET',
  dailyUsdCap: 'XCALLS_DAILY_USD_CAP',
  paidDailyUsdCap: 'XCALLS_PAID_DAILY_USD_CAP',
  /** Free new scans a signed-in requester may start in a UTC day. Unset: FREE_SCANS_PER_DAY. */
  freeScans: 'XCALLS_FREE_SCANS',
  /** Answers one paid scan costs. Unset: SCAN_ANSWER_PRICE. */
  scanAnswers: 'XCALLS_SCAN_ANSWERS',
  scanPostCap: 'XCALLS_SCAN_POST_CAP',
  /** New scans a guest may start in a UTC day. Unset: GUEST_SCANS_PER_DAY (0). The harness sets it. */
  guestScans: 'XCALLS_GUEST_SCANS',
  /** `1` = the harness: the fixture source, the keyword labeler, the fake X sign-in. Never on prod. */
  fake: 'XCALLS_FAKE',
  /** The labeler's own model id (review: it must not follow the markets AI's model when that changes). */
  model: 'XCALLS_MODEL',
} as const

/**
 * THE one fence for fake mode (review R6). Off on every Vercel deployment,
 * production and preview alike (Vercel sets VERCEL=1), whatever XCALLS_FAKE
 * says: a preview can share production's database and session secret.
 */
export function fakeModeOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.XCALLS_FAKE === '1' && !env.VERCEL && env.VERCEL_ENV !== 'production'
}

/** A user id the fake sign-in wrote. A claim by one never reads "Verified" outside fake mode, whatever database it is in. */
export function isFakeXUserId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith('fake-')
}

// ── Handles and post links ──────────────────────────────────────────────

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/
/** x.com paths that are not accounts. */
const RESERVED_HANDLES = new Set(['i', 'home', 'explore', 'search', 'settings', 'intent', 'share', 'hashtag', 'notifications', 'messages', 'compose', 'login', 'signup', 'tos', 'privacy'])
const X_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com'])

/** `@CZ_Binance`, `cz_binance` or a pasted profile link → `cz_binance`. Null for anything else. */
export function normalizeHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim()
  if (s.length > 200) return null
  if (/[/.]/.test(s)) {
    let u: URL
    try {
      u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    } catch {
      return null
    }
    if (!X_HOSTS.has(u.hostname.toLowerCase())) return null
    const m = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(u.pathname)
    if (!m) return null
    s = m[1]
  }
  s = s.replace(/^@/, '')
  if (!HANDLE_RE.test(s)) return null
  const h = s.toLowerCase()
  return RESERVED_HANDLES.has(h) ? null : h
}

export const POST_ID_RE = /^\d{5,20}$/

/** A post link (x.com / twitter.com, any of their spellings) or a bare id → its id and, when the link names one, its handle. */
export function postRefFromUrl(raw: unknown): { handle: string | null; id: string } | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (s.length > 400) return null
  if (POST_ID_RE.test(s)) return { handle: null, id: s }
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (!X_HOSTS.has(u.hostname.toLowerCase())) return null
  const m = /^\/(?:([A-Za-z0-9_]{1,15})|i\/web)\/status(?:es)?\/(\d{5,20})(?:\/.*)?$/.exec(u.pathname)
  if (!m) return null
  const h = m[1]?.toLowerCase() ?? null
  return { handle: h && !RESERVED_HANDLES.has(h) ? h : null, id: m[2] }
}

export function postUrl(handle: string, id: string): string {
  return `https://x.com/${handle}/status/${id}`
}

export const TWITTER_EPOCH_MS = 1288834974657
/** The time X stamped INTO a post's id. Null for ids from before November 2010 (they carry none). */
export function snowflakeMs(id: string): number | null {
  if (!POST_ID_RE.test(id)) return null
  const n = BigInt(id)
  if (n < BigInt(2 ** 35)) return null
  return Number((n >> BigInt(22)) + BigInt(TWITTER_EPOCH_MS))
}

/** X's `created_at` and the id's own clock agree (ids without a clock pass). */
export function postTimeAgrees(id: string, postedAt: number, toleranceMs = 2000): boolean {
  const ms = snowflakeMs(id)
  return ms === null || Math.abs(ms - postedAt) <= toleranceMs
}

/** Order two post ids as the numbers they are. */
export function cmpPostId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
}

export function normalizeSide(raw: unknown): CalledSide {
  return raw === 'bull' || raw === 'bear' ? raw : 'all'
}

/**
 * Which way an account leans on a market, from what the SCAN found (pasted
 * posts are not counted). One side with at least two calls in three is that
 * side; anything closer is "mixed". No calls, no lean. The pages always show
 * every call; this is the sign beside them (it replaced the All / Bull / Bear
 * filter on 2026-12-09).
 */
export type CallLean = { lean: CallStance | 'mixed'; bull: number; bear: number; total: number }
export const LEAN_SHARE = 2 / 3
export function leanOf(bySide: Record<CallStance, Pick<CalledTally, 'total'>> | null | undefined): CallLean | null {
  const bull = bySide?.bull.total ?? 0
  const bear = bySide?.bear.total ?? 0
  const total = bull + bear
  if (total === 0) return null
  const lean = bull >= total * LEAN_SHARE ? 'bull' : bear >= total * LEAN_SHARE ? 'bear' : 'mixed'
  return { lean, bull, bear, total }
}
export const LEAN_WORDS = { bull: 'Bull', bear: 'Bear', mixed: 'Mixed' } as const
/** The counts behind the lean: "43 of 44 calls bullish", or "5 bullish, 4 bearish". */
export function leanDetail(l: CallLean): string {
  if (l.lean === 'mixed') return `${l.bull} bullish, ${l.bear} bearish`
  const n = l.lean === 'bull' ? l.bull : l.bear
  return `${n} of ${l.total} ${l.total === 1 ? 'call' : 'calls'} ${l.lean === 'bull' ? 'bullish' : 'bearish'}`
}

/** The share landing. */
export function recordHref(handle: string, symbol: string, side: CalledSide = 'all'): string {
  return `/x/${handle}/${encodeURIComponent(symbol.toUpperCase())}${side === 'all' ? '' : `?side=${side}`}`
}

/** The same plot on the live chart. */
export function chartHref(handle: string, symbol: string, side: CalledSide = 'all'): string {
  return `/t/${encodeURIComponent(symbol.toUpperCase())}?x=${handle}${side === 'all' ? '' : `&side=${side}`}`
}

// ── What a call is worth (the arithmetic) ───────────────────────────────

const DAY_MS = 86_400_000
/** What makes a post a CALL. A label below this is a remark: it is stored (so the post is never labeled twice) and never shown, counted or pinned. */
export const MIN_CALL_CONVICTION: Conviction = 2
/** A call is judged on the close this many days after it. */
export const JUDGE_DAYS = 30
/**
 * THE THIN-HISTORY FLOOR (squad scan-gtm, 2026-12-01; one number, shared with the pre-scan gate): the fewest daily
 * candles a market needs before a scan is worth spending. A call is judged on the close JUDGE_DAYS after it and a
 * post before the first candle cannot be pinned, so with N candles only about N - JUDGE_DAYS days of posts can ever
 * be judged: at 31 one day can, at 60 a month can, which is the least a "record" should mean. (Measured: a newly
 * listed stock had 7.)
 */
export const MIN_HISTORY_CANDLES = JUDGE_DAYS * 2
/** A horizon's close is read once the feed shows a later bar. A market that stopped printing bars is read after this many days instead. */
export const SETTLE_DAYS = 5
/** A move smaller than this either way is "no real move". */
export const DEAD_BAND = 0.03
/** The same line in tenths of a percent, the unit a move is printed and judged in. */
const DEAD_BAND_TENTHS = Math.round(DEAD_BAND * 1000)
export const HORIZON_DAYS = [7, 30, 90] as const

/** The UTC day a daily bar belongs to, as ms. One stock feed stamps a day's bar at midnight UTC and the fallback at the session's open; both are that day's bar. */
export function barDayMs(c: Pick<Candle, 't'>): number {
  return Math.floor((c.t * 1000) / DAY_MS) * DAY_MS
}

/**
 * The last daily bar whose UTC day had begun by `ms`. -1 before the first bar. Candles are date ascending.
 * A market that was closed that day (a weekend, a holiday) has no bar for it, so this is the last bar before it:
 * a post on a Saturday stands on Friday's bar.
 */
export function barIndexAt(candles: readonly Candle[], ms: number): number {
  let lo = 0
  let hi = candles.length - 1
  let at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (barDayMs(candles[mid]) <= ms) {
      at = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return at
}

/**
 * Null when the post is older than the chart's first bar, or the chart is empty.
 * The pin stands on the bar of the UTC day the post was made (the last bar before it when the market was closed
 * that day), and each horizon reads the last close on or before its day: 30 days after a post lands on a Sunday,
 * it is Friday's close.
 */
export function movesFor(candles: readonly Candle[], postedAt: number, nowMs: number): CallMoves | null {
  const i = barIndexAt(candles, postedAt)
  if (i < 0) return null
  const priceAt = candles[i].c
  if (!(priceAt > 0)) return null
  const after = (days: number): number | null => {
    const target = postedAt + days * DAY_MS
    if (target > nowMs) return null
    const j = barIndexAt(candles, target)
    if (j < 0) return null
    // Only a FINISHED close is a result. The last bar on the chart may still be trading (its "close" is the price
    // right now), and a stock feed can serve a day's bar late: read then, a call said "missed" one hour and "called
    // it" the next. So the horizon is read once the feed shows a bar after it (the bar read is then closed, and a
    // bar for the horizon's own day is there if the market traded), or after SETTLE_DAYS for a market that stopped.
    if (j === candles.length - 1 && nowMs < target + SETTLE_DAYS * DAY_MS) return null
    return candles[j].c / priceAt - 1
  }
  return { priceAt, barTime: candles[i].t, d7: after(7), d30: after(30), d90: after(90), now: candles[candles.length - 1].c / priceAt - 1 }
}

export function verdictFor(stance: CallStance, moves: Pick<CallMoves, 'd30' | 'now'>): { verdict: CallVerdict; judgedPct: number } {
  if (moves.d30 === null) return { verdict: 'open', judgedPct: moves.now }
  // Judged on the move as the page prints it (fmtMove: one decimal of a percent), so the word beside
  // "-3.0% in 30 days" is always the same word. The daily feed can serve a closed day's close a few
  // cents apart from one read to the next; judged on the raw move, a call 0.01 points from the line
  // read "missed" on one load and "no real move" on the next.
  const tenths = Math.round(moves.d30 * 1000)
  const signed = stance === 'bull' ? tenths : -tenths
  return { verdict: signed >= DEAD_BAND_TENTHS ? 'right' : signed <= -DEAD_BAND_TENTHS ? 'wrong' : 'flat', judgedPct: moves.d30 }
}

// ── A call that names a level ───────────────────────────────────────────

/** A target call has this long to reach its level. */
export const TARGET_DAYS = 180
/** The stop is the target's distance the other way, capped at this share of the price (a 10x call is not given a free ride to zero). */
export const TARGET_STOP_MAX = 0.5
/** Longest target span kept. */
export const TARGET_SPAN_MAX = 120

const SUFFIX: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12 }
const NUM_RE = /([$+-]?)\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:\s?(trillion|billion|million|thousand|tn|bn|mil|mm|[kmbt])(?![a-z]))?(?:\s?(%)|(x)(?![a-z])|(?![a-z0-9]))/gi
const CAP_WORDS = /\b(market ?cap|mcap|m\.?cap|valuation|fdv|cap)\b/i

/**
 * The level a span names, read by code: the FIRST number that can be a level.
 * `$5B` → 5e9 mcap · `150k` → 150,000 price · `+50%` → pct 0.5 · `10x` →
 * multiple 10. A year, a count ("2 digits"), or a bare small number with no
 * $ and no suffix next to nothing that says price is not a level. Null when
 * the span names none. Pure; pinned.
 */
export function parseTargetSpan(span: string): { value: number; unit: TargetUnit; stated: string } | null {
  const capWord = CAP_WORDS.test(span)
  NUM_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = NUM_RE.exec(span))) {
    const [whole, sign, digits, sufRaw, pct, times] = m
    const after = span.slice(m.index + whole.length)
    if (/^\s*(digits?|figures?|days?|weeks?|months?|years?|hours?|am|pm|st|nd|rd|th)\b/i.test(after)) continue
    const n = Number(digits.replace(/,/g, ''))
    if (!(n > 0) || !Number.isFinite(n)) continue
    const suf = sufRaw?.toLowerCase()
    if (pct) return { value: n / 100, unit: 'pct', stated: `${sign === '-' ? '-' : '+'}${n}%` }
    if (times) return n > 1 ? { value: n, unit: 'multiple', stated: `${n}x` } : null
    if (!sign && !suf && n >= 1900 && n <= 2100 && Number.isInteger(n)) continue // a year
    const value = n * (suf ? SUFFIX[suf] : 1)
    // Millions and up, or a word that says so, is a market cap. A thousands suffix is a price ("150k BTC").
    const unit: TargetUnit = (suf && SUFFIX[suf] >= 1e6) || (capWord && value >= 1e6) ? 'mcap' : 'price'
    if (unit === 'price' && sign !== '$' && !suf) continue // a bare number with no $ is too often not a price
    return { value, unit, stated: `$${fmtLevel(value)}` }
  }
  return null
}

/** `5B`, `150,000`, `3.81`, `0.0042`. */
export function fmtLevel(v: number): string {
  for (const [s, k] of [['T', 1e12], ['B', 1e9], ['M', 1e6]] as const) if (v >= k) return `${+(v / k).toFixed(2)}${s}`
  if (v >= 1000) return Math.round(v).toLocaleString('en-US')
  if (v >= 1) return Number.isInteger(v) ? String(v) : v.toFixed(2)
  return v.toPrecision(2)
}

/**
 * The level as a price on this chart, or null when it cannot be one: a market
 * cap with no supply; a level on the wrong side of the price for the stance,
 * or inside the dead band (a "target" the price already sits at is not a
 * prediction); a price more than 100x away (a misread number).
 */
export function targetPrice(level: { value: number; unit: TargetUnit }, stance: CallStance, priceAt: number, supply: number | null): number | null {
  let p: number | null
  if (level.unit === 'price') p = level.value
  else if (level.unit === 'mcap') p = supply && supply > 0 ? level.value / supply : null
  else if (level.unit === 'pct') p = stance === 'bull' ? priceAt * (1 + level.value) : priceAt * (1 - Math.min(level.value, 0.99))
  else p = stance === 'bull' ? priceAt * level.value : priceAt / level.value
  if (p === null || !(p > 0) || !Number.isFinite(p)) return null
  if (p > priceAt * 100 || p < priceAt / 100) return null
  if (stance === 'bull' ? p < priceAt * (1 + DEAD_BAND) : p > priceAt * (1 - DEAD_BAND)) return null
  return p
}

/**
 * Walk the daily bars AFTER the post's bar: the first bar whose high (low,
 * for a bear) reaches the level is a hit; the first whose low (high) reaches
 * the stop is stopped. A bar that reaches both is stopped (a daily bar does
 * not say which came first, and the rule never guesses in the caller's
 * favour). Neither within TARGET_DAYS: expired. Pure; pinned.
 */
export function judgeTarget(candles: readonly Candle[], postedAt: number, stance: CallStance, priceAt: number, price: number, nowMs: number): { outcome: TargetOutcome; stop: number; at: number | null; judgedPct: number } {
  const dist = Math.min(Math.abs(price - priceAt), priceAt * TARGET_STOP_MAX)
  const stop = stance === 'bull' ? priceAt - dist : priceAt + dist
  const end = postedAt + TARGET_DAYS * DAY_MS
  const i = barIndexAt(candles, postedAt)
  for (let j = i + 1; j < candles.length; j++) {
    const b = candles[j]
    if (b.t * 1000 > end) break
    const stopped = stance === 'bull' ? b.l <= stop : b.h >= stop
    const hit = stance === 'bull' ? b.h >= price : b.l <= price
    if (stopped) return { outcome: 'stopped', stop, at: b.t * 1000, judgedPct: stop / priceAt - 1 }
    if (hit) return { outcome: 'hit', stop, at: b.t * 1000, judgedPct: price / priceAt - 1 }
  }
  if (nowMs >= end) {
    const k = barIndexAt(candles, end)
    return { outcome: 'expired', stop, at: null, judgedPct: (k >= 0 ? candles[k].c : priceAt) / priceAt - 1 }
  }
  return { outcome: 'open', stop, at: null, judgedPct: candles.length ? candles[candles.length - 1].c / priceAt - 1 : 0 }
}

/** A target call's verdict: a hit is right, a stop or an expiry is wrong. */
export const TARGET_VERDICT: Record<TargetOutcome, CallVerdict> = { hit: 'right', stopped: 'wrong', expired: 'wrong', open: 'open' }

/** The level a call names, priced and judged, with the move its verdict reads; null when it names none this chart can price. */
export function targetFor(span: string | null | undefined, stance: CallStance, moves: CallMoves, candles: readonly Candle[], postedAt: number, nowMs: number, supply: number | null): { target: CallTarget; judgedPct: number } | null {
  if (!span) return null
  const level = parseTargetSpan(span)
  if (!level) return null
  const price = targetPrice(level, stance, moves.priceAt, supply)
  if (price === null) return null
  const j = judgeTarget(candles, postedAt, stance, moves.priceAt, price, nowMs)
  const stated = level.unit === 'pct' ? `${stance === 'bull' ? '+' : '-'}${+(level.value * 100).toFixed(2)}%` : level.stated
  return { target: { span, unit: level.unit, stated, price, stop: j.stop, outcome: j.outcome, at: j.at }, judgedPct: j.judgedPct }
}

const CONVICTION_WEIGHT: Record<Conviction, number> = { 1: 0.6, 2: 1, 3: 1.5 }
const VERDICT_WEIGHT: Record<CallVerdict, number> = { right: 1, wrong: 1, open: 0.6, flat: 0.25 }

/** How much a call matters: how sure it sounded, how many people saw it, how far the price went. Right and wrong weigh the same. */
export function impactOf(c: { conviction: Conviction; likes: number | null; judgedPct: number; verdict: CallVerdict }): number {
  const reach = Math.log10(10 + Math.max(0, c.likes ?? 0))
  const size = Math.min(1, Math.abs(c.judgedPct))
  return Math.round(CONVICTION_WEIGHT[c.conviction] * reach * size * VERDICT_WEIGHT[c.verdict] * 10_000) / 10_000
}

export function tallyOf(calls: readonly Pick<CalledCall, 'verdict'>[]): CalledTally {
  const t: CalledTally = { total: calls.length, right: 0, wrong: 0, flat: 0, open: 0 }
  for (const c of calls) t[c.verdict]++
  return t
}

/** Pins on one plot. Six cards is what a chart holds before it reads as noise. */
export const PICK_MAX = 6
/** A URL may carry its own pins, up to this many. */
export const PIN_URL_MAX = 8

/**
 * Which calls are pinned: the highest impact first, never two closer than
 * `minGapSec` on the time axis, and the best hit and the worst miss both on
 * the plot whenever both exist (a plot is never all wins by the rule's hand).
 * Returns ids, date ascending.
 */
export function pickCalls(calls: readonly Pick<CalledCall, 'postId' | 'barTime' | 'impact' | 'verdict'>[], opts: { max?: number; minGapSec?: number } = {}): string[] {
  const max = opts.max ?? PICK_MAX
  const gap = opts.minGapSec ?? 0
  const ranked = [...calls].sort((a, b) => b.impact - a.impact || cmpPostId(a.postId, b.postId))
  const taken: typeof ranked = []
  const clear = (c: (typeof ranked)[number]) => taken.every((t) => Math.abs(t.barTime - c.barTime) >= gap)
  for (const kind of ['right', 'wrong'] as const) {
    if (taken.length >= max) break
    const top = ranked.find((c) => c.verdict === kind && !taken.includes(c) && clear(c)) ?? ranked.find((c) => c.verdict === kind && !taken.includes(c))
    if (top) taken.push(top)
  }
  for (const c of ranked) {
    if (taken.length >= max) break
    if (!taken.includes(c) && clear(c)) taken.push(c)
  }
  return taken.sort((a, b) => a.barTime - b.barTime || cmpPostId(a.postId, b.postId)).map((c) => c.postId)
}

// ── The words (rule-composed, ASCII) ────────────────────────────────────

export const VERDICT_WORDS: Record<CallVerdict, string> = { right: 'called it', wrong: 'missed', flat: 'no real move', open: 'too early to say' }
export const STANDING_NOT_VERIFIED = 'Not verified. Plotted by a viewer from public posts.'
export function standingVerified(handle: string): string {
  return `Verified. @${handle} signed in with X.`
}
export const METHOD_LINE = `Posts come from X: its search for a scan, its public post page for a pasted link. A model labels each post bull or bear and must quote the post's own words. The result is this chart's daily close ${JUDGE_DAYS} days after the post; on a day the market was closed, the last close before it. A post that names a level is judged on the level instead: it must be reached within ${TARGET_DAYS} days, before the price goes the same distance the other way. A market cap becomes a price with today's circulating supply.`
/** Said wherever labels are shown. */
export const LABEL_CAVEAT = 'A model wrote each label, and a label can be wrong.'
export const DELETED_NOTE = 'A post deleted on X leaves this record.'
/** Said beside DELETED_NOTE: why a post the author edited is on the record once (foldEdits). */
export const EDITED_NOTE = 'An edited post counts once, as its newest version.'
export const ADDED_MARK = 'added by a viewer'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** `3 Aug 2026`, UTC. */
export function fmtDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** `+23.4%` / `-29.1%`, ASCII. */
export function fmtMove(p: number): string {
  const v = Math.round(p * 1000) / 10
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(1)}%`
}

type MoveFields = Pick<CalledCall, 'verdict' | 'judgedPct'> & Partial<Pick<CalledCall, 'now' | 'target'>>

/**
 * What the verdict was read from. `-29.1% in 30 days` · `+4.0% so far` ·
 * `hit its $5B target 18 Sep 2026` · `-50.0% before its $5B target` ·
 * `$5B target not reached in 180 days` · `+12.0% so far, $5B target`.
 */
export function judgedLine(c: MoveFields): string {
  const t = c.target
  if (t) {
    if (t.outcome === 'hit') return `hit its ${t.stated} target${t.at !== null ? ` ${fmtDay(t.at)}` : ''}`
    if (t.outcome === 'stopped') return `${fmtMove(c.judgedPct)} before its ${t.stated} target`
    if (t.outcome === 'expired') return `${t.stated} target not reached in ${TARGET_DAYS} days`
    return `${fmtMove(c.judgedPct)} so far, ${t.stated} target`
  }
  return c.verdict === 'open' ? `${fmtMove(c.judgedPct)} so far` : `${fmtMove(c.judgedPct)} in ${JUDGE_DAYS} days`
}

/** `+14.2% since`: from the post to the last close. Null while the call is open (its move so far already says it) or when `now` is unknown. */
export function sinceLine(c: MoveFields): string | null {
  return c.verdict === 'open' || typeof c.now !== 'number' ? null : `${fmtMove(c.now)} since`
}

/** The judged move, and how it has gone since: `-29.1% in 30 days, +14.2% since`. */
export function moveLine(c: MoveFields): string {
  const since = sinceLine(c)
  return since ? `${judgedLine(c)}, ${since}` : judgedLine(c)
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What the scans read, in words. The cap ending a scan early is said, never hidden. */
export function coverageLine(c: Coverage): string {
  const hole = c.gap ? ` Posts between ${fmtDay(c.gap.from)} and ${fmtDay(c.gap.to)} were not read.` : ''
  if (c.truncated) return `Read the newest ${count(c.postsRead, 'matching post')}, back to ${fmtDay(c.from)}. Older posts were not read.${hole}`
  return `Read ${count(c.postsRead, 'matching post')} from ${fmtDay(c.from)} to ${fmtDay(c.to)}.${hole}`
}

/**
 * The scope of a tally that is NOT the account's whole window, in a few words for the headline: a scan stopped at
 * its cap (posts before `from` were not read), or a later scan left a stretch unread. Null for a whole read.
 */
export function partialScope(c: Coverage | null | undefined): string | null {
  if (!c) return null
  if (c.truncated) return `posts since ${fmtDay(c.from)}`
  return c.gap ? 'some posts not read' : null
}

/** The same fact as a sentence, for a surface that shows a tally without the headline. Null for a whole read. */
export function partialLine(c: Coverage | null | undefined): string | null {
  if (!c) return null
  if (c.truncated) return `Partial record: only posts since ${fmtDay(c.from)} were read.`
  return c.gap ? `Partial record: posts between ${fmtDay(c.gap.from)} and ${fmtDay(c.gap.to)} were not read.` : null
}

/** The scope a headline carries (recordHeadline wrote it between the market and the colon), or null. */
export function headlineScope(headline: string): string | null {
  const cut = headline.indexOf(': ')
  const m = cut < 0 ? null : /, (posts since \d{1,2} [A-Z][a-z]{2} \d{4}|some posts not read)$/.exec(headline.slice(0, cut))
  return m ? m[1] : null
}

/** Fewer daily candles than a record needs (MIN_HISTORY_CANDLES). The pre-scan gate and the record read the same rule. */
export function historyTooThin(candles: readonly unknown[]): boolean {
  return candles.length < MIN_HISTORY_CANDLES
}

/**
 * What a young chart cannot do, in one line: said on a record whose market has too little price history to judge
 * on, or whose scan found calls from before the first close. Null when neither is so.
 */
export function historyLine(symbol: string, candles: readonly Candle[], nowMs: number, unpinned = 0): string | null {
  if (!candles.length) return null
  const first = barDayMs(candles[0])
  const out: string[] = []
  if (historyTooThin(candles)) {
    const judgeFrom = first + JUDGE_DAYS * DAY_MS
    out.push(`${symbol}'s price history here starts ${fmtDay(first)} (${count(candles.length, 'daily close')}).`)
    out.push(nowMs < judgeFrom ? `A call is judged on the close ${JUDGE_DAYS} days after it, so no call here can be judged before ${fmtDay(judgeFrom)}.` : `A call is judged on the close ${JUDGE_DAYS} days after it, so only a few weeks of calls can have a result yet.`)
  }
  if (unpinned > 0) out.push(`${count(unpinned, 'call')} posted before ${fmtDay(first)} ${unpinned === 1 ? 'is' : 'are'} not on this record: there is no price to pin ${unpinned === 1 ? 'it' : 'them'} to.`)
  return out.length ? out.join(' ') : null
}

/** Beside a scanned record's tally when viewers pasted posts too. */
export function addedLine(added: number): string {
  return `${count(added, 'more post')} ${added === 1 ? 'was' : 'were'} added by viewers. ${added === 1 ? 'It is' : 'They are'} shown and not counted.`
}

/**
 * The record in one sentence. `state` matters only for a record with no
 * finished scan: its pasted posts are counted as posts, never as a tally.
 */
export function recordHeadline(handle: string, symbol: string, side: CalledSide, tally: CalledTally, state: { scanned: boolean; added: number; scope?: string | null } = { scanned: true, added: 0 }): string {
  const market = side === 'all' ? `@${handle} on ${symbol}` : `@${handle}, ${side === 'bull' ? 'bullish' : 'bearish'} on ${symbol}`
  // A tally from a partial read says so in the same breath (squad scan-gtm): "18 calls" from the newest 150 posts must never read as the account's whole record.
  const who = state.scanned && state.scope ? `${market}, ${state.scope}` : market
  if (!state.scanned) return state.added > 0 ? `${who}: ${count(state.added, 'post')} added by a viewer. No scan yet, so no tally.` : `${who}: not scanned yet.`
  if (tally.total === 0) return `${who}: no calls found in this window.`
  const parts = [count(tally.total, 'call')]
  if (tally.right) parts.push(`${tally.right} called it`)
  if (tally.wrong) parts.push(`${tally.wrong} missed`)
  if (tally.flat) parts.push(`${tally.flat} no real move`)
  if (tally.open) parts.push(`${tally.open} too early to say`)
  return `${who}: ${parts.join(', ')}.`
}

// ── One record from its parts (pure) ────────────────────────────────────

export interface LabeledPost extends XPost {
  label: CallLabel
  origin: 'scan' | 'added'
}

export interface BuildRecordInput {
  handle: string
  symbol: string
  side: CalledSide
  profile: XProfile
  verified: { at: number } | null
  posts: readonly LabeledPost[]
  /** Daily candles, date ascending. */
  candles: readonly Candle[]
  nowMs: number
  scannedAt: number | null
  postsRead: number
  /** The viewer's own pins (post ids). Unknown ids are ignored; none valid = the rule picks. */
  pins?: readonly string[]
  /** A scan of this handle on this symbol has finished. Defaults to `scannedAt !== null`. */
  scanned?: boolean
  /** What those scans read. Left out: derived from the candles' window and `postsRead`, not truncated. */
  coverage?: Coverage | null
  /** Circulating supply today, for market-cap targets. Null/absent: a market-cap target is not priced and the call is judged on the 30-day close. */
  supply?: number | null
}

/**
 * The quote is the post's own words (whitespace aside). The one check between a label and a pin. Both sides are
 * read as the post's reader sees them (clean postWords), so a label that quotes "$ETH" matches a post X's API
 * returned with the asset's id in the cashtag's place, and a label stored with the id still matches too.
 */
export function quoteIsFromPost(quote: string | null, text: string): quote is string {
  if (!quote) return false
  const flat = (s: string) => postWords(s).replace(/\s+/g, ' ').trim()
  const q = flat(quote)
  return q.length >= 3 && flat(text).includes(q)
}

/**
 * The quote a record SHOWS: always a span of the post's shown words, never an internal id. A stored span that
 * holds an asset id postWords can name reads as the cashtag; one that holds an id it cannot name is cut down to
 * its longest stretch of plain words; and when nothing of it can be shown the answer is empty, and the page prints
 * the post unmarked. The call itself stands either way: what is shown never decides what is counted.
 */
export function shownQuote(quote: string, shownText: string): string {
  const q = postWords(quote).replace(/\s+/g, ' ').trim()
  if (!carriesAssetId(q)) return quoteIsFromPost(q, shownText) ? q : ''
  const plain = wordsAroundAssetIds(q)
    .map((part) => part.replace(/^[\s,;:]+|[\s,;:]+$/g, ''))
    .filter((part) => quoteIsFromPost(part, shownText))
    .sort((a, b) => b.length - a.length)
  return plain[0] ?? ''
}

// ── One post, edited, is one call (2026-12-10) ──────────────────────────
//
// X lets an author edit a post for an hour after it went up. Every edit is a
// NEW post with its own id, the older versions stay readable, and X's search
// hands back every version. A scan therefore stored and labeled each one, and
// the record counted one call two or three times (measured on four live
// records, 2026-12-10: 14 of @defi_dad's 85 ETH calls and 3 of @dcinvestor's
// 63 were older versions of a post already on the record).
//
// The store keeps no edit history, so the versions are told apart by what they
// are: the same account, inside X's edit window, saying mostly the same words.
// On those four records (211 calls) this rule folds exactly the posts X's own
// edit history names and no others: versions of one post shared 70% of their
// words or more, and two different posts inside the same hour never shared
// more than 17%. The same words posted twice inside the hour (a delete and
// repost) are folded the same way, which is the same answer: one call.

/** X's edit window: an edit can be made up to this long after the ORIGINAL post went up. */
export const EDIT_WINDOW_MS = 60 * 60 * 1000
/** Two posts inside the window are versions of one post when they share at least this much of their words. */
export const EDIT_SAME_WORDS = 0.5

function wordBag(text: string): Map<string, number> {
  const bag = new Map<string, number>()
  const words = postWords(text).toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{N}$@#']+/gu) ?? []
  for (const w of words) bag.set(w, (bag.get(w) ?? 0) + 1)
  return bag
}

function sharedShare(x: Map<string, number>, y: Map<string, number>): number {
  let shared = 0
  let all = 0
  for (const [w, n] of x) {
    const m = y.get(w) ?? 0
    shared += Math.min(n, m)
    all += Math.max(n, m)
  }
  for (const [w, m] of y) if (!x.has(w)) all += m
  return all === 0 ? 0 : shared / all
}

/**
 * How much of two posts' words are the same, 0 to 1: the words both hold over the words either holds, each counted
 * as often as it appears, links left out (X rewrites a link on every edit). Two posts with no words at all (a link,
 * an emoji) are the same only when they are identical.
 */
export function sameWordsShare(a: string, b: string): number {
  const x = wordBag(a)
  const y = wordBag(b)
  if (x.size === 0 && y.size === 0) return a.trim() === b.trim() ? 1 : 0
  return sharedShare(x, y)
}

/**
 * Posts with each edited post folded into ONE entry: `post` is the version that stands and `versions` the ids of
 * the others, oldest first. Versions are posts no more than EDIT_WINDOW_MS after the first of them that share
 * EDIT_SAME_WORDS of their words with a version already in the group. The NEWEST version stands (it is the one X
 * shows on the account's timeline, and the one the likes are on). `prefer` narrows that choice: when any version
 * passes it, the newest of those stands (buildRecord prefers what the scan found, so pasting a newer version can
 * never take a counted call out of the tally). The caller passes one account's posts. Pure; date ascending.
 */
export function foldEdits<T extends Pick<XPost, 'id' | 'postedAt' | 'text'>>(posts: readonly T[], prefer?: (p: T) => boolean): { post: T; versions: string[] }[] {
  const sorted = [...posts].sort((a, b) => a.postedAt - b.postedAt || cmpPostId(a.id, b.id))
  const bags = new Map<T, Map<string, number>>()
  const bagOf = (p: T) => {
    let bag = bags.get(p)
    if (!bag) bags.set(p, (bag = wordBag(p.text)))
    return bag
  }
  const same = (a: T, b: T) => {
    const x = bagOf(a)
    const y = bagOf(b)
    return (x.size === 0 && y.size === 0 ? (a.text.trim() === b.text.trim() ? 1 : 0) : sharedShare(x, y)) >= EDIT_SAME_WORDS
  }
  const groups: T[][] = []
  for (const p of sorted) {
    let home: T[] | null = null
    // Groups are in the order their first post went up: once one started more than a window ago, so did every one before it.
    for (let i = groups.length - 1; i >= 0 && !home; i--) {
      const g = groups[i]
      if (p.postedAt - g[0].postedAt > EDIT_WINDOW_MS) break
      if (g.some((m) => same(m, p))) home = g
    }
    if (home) home.push(p)
    else groups.push([p])
  }
  return groups
    .map((g) => {
      const preferred = prefer ? g.filter(prefer) : []
      const pool = preferred.length ? preferred : g
      const post = pool[pool.length - 1]
      return { post, versions: g.filter((m) => m !== post).map((m) => m.id) }
    })
    .sort((a, b) => a.post.postedAt - b.post.postedAt || cmpPostId(a.post.id, b.post.id))
}

export function buildRecord(input: BuildRecordInput): CalledRecord {
  const { handle, side, profile, candles, nowMs } = input
  const symbol = input.symbol.toUpperCase()
  const seen = new Set<string>()
  const every: CalledCall[] = []
  // Calls the scan found from before the chart's first close: counted here so the record can say so (historyLine).
  let unpinned = 0
  const callPosts: LabeledPost[] = []
  for (const p of input.posts) {
    const { label } = p
    if (label.stance === 'none' || label.conviction === 0 || label.conviction < MIN_CALL_CONVICTION || seen.has(p.id)) continue
    if (p.handle !== handle || !quoteIsFromPost(label.quote, p.text) || !postTimeAgrees(p.id, p.postedAt)) continue
    seen.add(p.id)
    callPosts.push(p)
  }
  // A post and its edits are one call (rule 7): the newest version the scan found stands, and the others ride on it as `versions`.
  const versionOf = new Map<string, string>()
  for (const { post: p, versions } of foldEdits(callPosts, (v) => v.origin === 'scan')) {
    const { label } = p
    // Every post here passed the call check above; this line only tells the compiler so.
    if (label.stance === 'none' || label.conviction === 0 || label.quote === null) continue
    const moves = movesFor(candles, p.postedAt, nowMs)
    if (!moves) {
      if (p.origin === 'scan' && (side === 'all' || label.stance === side) && candles.length > 0 && p.postedAt < barDayMs(candles[0])) unpinned++
      continue
    }
    for (const id of versions) versionOf.set(id, p.id)
    // The words a visitor reads are the post's own: an asset id from X's API reads as its cashtag, in the post and in the quote alike.
    const text = postWords(p.text)
    const judged = targetFor(label.target, label.stance, moves, candles, p.postedAt, nowMs, input.supply ?? null)
    const target = judged?.target ?? null
    const { verdict, judgedPct } = judged ? { verdict: TARGET_VERDICT[judged.target.outcome], judgedPct: judged.judgedPct } : verdictFor(label.stance, moves)
    const conviction = label.conviction
    every.push({
      ...moves,
      postId: p.id,
      url: p.source === 'fixture' ? null : postUrl(handle, p.id),
      text,
      postedAt: p.postedAt,
      likes: p.likes,
      replies: p.replies,
      stance: label.stance,
      conviction,
      quote: shownQuote(label.quote, text),
      verdict,
      judgedPct,
      target,
      impact: impactOf({ conviction, likes: p.likes, judgedPct, verdict }),
      origin: p.origin,
      picked: false,
      ...(versions.length ? { versions } : {}),
    })
  }
  every.sort((a, b) => a.postedAt - b.postedAt || cmpPostId(a.postId, b.postId))
  // The tally is what the SCAN found. A pasted post is shown and marked, never counted (rule 4, review R1).
  const found = every.filter((c) => c.origin === 'scan')
  const bySide: Record<CallStance, CalledTally> = { bull: tallyOf(found.filter((c) => c.stance === 'bull')), bear: tallyOf(found.filter((c) => c.stance === 'bear')) }
  const calls = side === 'all' ? every : every.filter((c) => c.stance === side)
  const counted = calls.filter((c) => c.origin === 'scan')
  const added = calls.length - counted.length
  const scanned = input.scanned ?? input.scannedAt !== null
  // The record's window is the scan's reach (a year), widened to hold an older call (a pasted post, or one a deep scan read), never past the chart's first bar.
  // (A stock's daily series holds five years: spacing pins by THAT span left three pins on a year of calls.)
  const firstBarMs = candles.length ? candles[0].t * 1000 : nowMs
  const reachMs = nowMs - SCAN_WINDOW_DAYS * DAY_MS
  const windowFrom = Math.max(firstBarMs, Math.min(reachMs, every.length ? every[0].postedAt - 7 * DAY_MS : reachMs))
  const span = Math.max(0, Math.round((nowMs - windowFrom) / 1000))
  // A pin that names an older version of an edited post is a pin on the version that stands.
  const own = (input.pins ?? [])
    .map((id) => versionOf.get(id) ?? id)
    .filter((id, i, a) => a.indexOf(id) === i && calls.some((c) => c.postId === id))
    .slice(0, PIN_URL_MAX)
  // The rule pins from what the scan found. With no scan there is nothing to rank against, so the pasted posts are the plot.
  const picked = new Set(own.length ? own : pickCalls(counted.length ? counted : calls, { minGapSec: Math.round(span / 14) }))
  for (const c of calls) c.picked = picked.has(c.postId)
  const tally = tallyOf(counted)
  const coverage: Coverage | null = !scanned ? null : (input.coverage ?? { from: Math.max(firstBarMs, reachMs), to: input.scannedAt ?? nowMs, postsRead: input.postsRead, truncated: false })
  const history = scanned ? historyLine(symbol, candles, nowMs, unpinned) : null
  return {
    handle,
    symbol,
    side,
    profile,
    verified: input.verified,
    calls,
    tally,
    bySide,
    window: { from: windowFrom, to: nowMs },
    scanned,
    added,
    coverage,
    scannedAt: input.scannedAt,
    postsRead: input.postsRead,
    priceNow: candles.length ? candles[candles.length - 1].c : 0,
    unpinned,
    words: {
      headline: recordHeadline(handle, symbol, side, tally, { scanned, added, scope: partialScope(coverage) }),
      standing: input.verified ? standingVerified(handle) : STANDING_NOT_VERIFIED,
      method: METHOD_LINE,
      coverage: coverage ? [coverageLine(coverage), ...(history ? [history] : [])].join(' ') : null,
      added: scanned && added > 0 ? addedLine(added) : null,
      partial: partialLine(coverage),
      history,
    },
  }
}
