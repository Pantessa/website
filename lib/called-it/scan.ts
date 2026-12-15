// One scan: read a handle's posts about one symbol, keep them, label them
// (squad called-it, lane JUDGE).
//
//   fresh / running / finishable? → allowance → profile → start (or join a
//   running scan) → search the window → save the posts → label the ones with
//   no label for this symbol → save the labels → finish the row with its
//   counts, cost and a note.
//
// The row is never left `running`: a throw BEFORE the posts are saved finishes
// it as `failed` with a plain reason (nothing was kept: it is not the
// requester's free scan and a paid one's answers go back); a throw AFTER they
// are saved finishes it as `done` with the labels still to write, which the
// next ask finishes for free (squad scan-gtm: the read was paid for and kept,
// so nobody pays X for the same posts twice). A request that is KILLED leaves
// the row `running`: the store retires it by the same two rules (store
// retireDead). A scan has a TIME BUDGET measured from the
// start of the request (SCAN_TIME_BUDGET_MS): once it is spent no new label
// batch starts, the rest stay unlabeled, and the scan finishes as `done`
// with "Labeled 240 of 400 posts. Open it again to finish." The next ask
// FINISHES it for free: it labels only the unlabeled posts, reads nothing
// from X, opens no new row (so it never counts against a daily allowance).
// Every dependency can be handed in (the pins run it over an in-memory store,
// and over the real store on the TEST database).
import * as Store from './store'
import { addAllowanceFor, allowanceFor, dailyUsdCap, maxScanCostUsd, paidDailyUsdCap, scanAllowance, scanPostCap, type Allowance } from './budget'
import { answersLeft } from '@/lib/billing'
import type { XSearchQueryTimed } from './source/x-api'
import { readPostById, sourceFor } from './source'
import { labelPosts, type LabelDeps, type LabelResult } from './classify'
import { assetTermsFor, marketTermsFor, termsFor } from './terms'
import { historyFor, marketFor, type HistoryDoor, type MarketDoor } from './market'
import { takenDown } from './takedown'
import {
  cleanDeep,
  DEEP_SCAN,
  MIN_CALL_CONVICTION,
  RESCAN_AFTER_MS,
  SCAN_WINDOW_DAYS,
  postRefFromUrl,
  postTimeAgrees,
  type CalledRecord,
  type CallLabel,
  type DeepScan,
  type PostRead,
  type RecordResponse,
  type ReplotOffer,
  type Requester,
  type ScanRow,
  type StoredLabel,
  type XPost,
  type XSource,
} from './spec'

export { requesterOf, isInternalRun } from './budget'
export type { Allowance } from './budget'

const DAY_MS = 86_400_000

// The two meters' numbers (free scans per connection, the site's pasted-post ceiling) live in budget.ts with the rest
// of the arithmetic, so the look (lib/called-it/record) and the press read one rule. Re-exported for callers here.
export { ADDS_DAILY_CAP, FREE_SCANS_PER_CONNECTION, addsDailyCap, freeScansPerConnection } from './budget'

/** An account X said does not exist, remembered for MISS_REMEMBER_MS: the press (404) and the look (lib/called-it/record) say it alike. */
export function missingRemembered(known: { missingAt: number | null } | null | undefined, nowMs: number): boolean {
  return !!known?.missingAt && nowMs - known.missingAt < MISS_REMEMBER_MS
}
export const missingWords = (handle: string): string => `There is no X account named @${handle}. Check the spelling.`
export const MISSING_NEXT: { label: string; href: string }[] = [{ label: 'Plot another handle', href: '/x' }]

/** A `running` row older than this is a dead scan (its process ended); a new one may start. Same as the store's SCAN_JOIN_MS. */
export const RUNNING_STALE_MS = 2 * 60 * 1000
/** How long a scan may work inside one request. The route's maxDuration is 60 s; the rest is room to save and answer. */
export const SCAN_TIME_BUDGET_MS = 45_000
/** Of the budget, what the search leaves for labeling (review R4e): the search stops paging this long before the deadline. */
export const SEARCH_LABEL_RESERVE_MS = 15_000
/** "No such account" and "protected" are answered from the store this long before X is asked again (review R4b). */
export const MISS_REMEMBER_MS = 24 * 60 * 60 * 1000
/** An incremental re-scan starts this long before the last scan's end (review R7). */
export const RESCAN_OVERLAP_MS = 60 * 60 * 1000

export type StoreApi = Pick<
  typeof Store,
  'getHandle' | 'saveProfile' | 'savePosts' | 'postsFor' | 'newestPostId' | 'labelsFor' | 'saveLabels' | 'latestScan' | 'startScan' | 'updateScan' | 'openScan' | 'markMissing' | 'markProtected' | 'finishedScans' | 'openFinish' | 'closeFinish'
> & {
  /** Give a paid scan's answers back (lib/called-it/store refundScan). Optional: a store with no ledger charges nothing. */
  refundScan?: (id: string) => Promise<number>
}

export type AllowanceFn = (requester: Requester, nowMs: number, ctx: { handle?: string; symbol?: string; ipHash?: string | null; owner?: string | null; paidOnly?: boolean }) => Promise<Allowance>

export interface ScanDeps {
  store: StoreApi
  /** ONE instance per scan: a source bills its profile read into the next search's cost. */
  source: XSource | null
  label: (posts: readonly XPost[], symbol: string, deps?: LabelDeps) => Promise<LabelResult>
  allowance: AllowanceFn
  now: () => number
  /** The market door (lib/called-it/market). Absent: the house resolver. */
  market?: (raw: unknown) => Promise<MarketDoor>
  /** The payer's monthly plan allowance (lib/billing answersLeft). Absent: the house ledger. */
  planOf?: (owner: string) => Promise<{ allowance: number }>
  /**
   * The price-history door (lib/called-it/market historyFor): a market too young to judge a call is refused before a
   * row opens, so nothing is spent and no scan is counted. Absent: no gate (the doubles in the pins); the house's
   * scan (defaultScanDeps) always has it.
   */
  history?: (symbol: string) => Promise<HistoryDoor>
}

export interface ScanInput {
  handle: string
  symbol: string
  requester: Requester
  internal: boolean
  /** Absolute ms after which no new label batch starts. Default: SCAN_TIME_BUDGET_MS from now. */
  deadlineMs?: number
  /** The wallet SESSION that may pay with answers (never a claimed address). Absent: only a free scan can run. */
  owner?: string | null
  /** The request said to spend answers. Without it a scan that needs them is refused with the offer. */
  pay?: boolean
  /**
   * THE DEEP SETTING (spec DEEP_SCAN_*): the whole year, under a larger cap of posts. Two callers build an input
   * with it: a script Nate runs (scripts/called-batch-scan.ts --deep), and the scan route for an ADMIN session (its
   * first scan of a pair, and its `replot: true` on a plotted one; pinned: no other request reaches it). On a pair
   * with no finished scan it reads the whole deep window. On a pair already scanned it reads only the stretch
   * OLDER than what the finished scans reached (a backfill) and leaves the newer posts to an ordinary scan. Every
   * cap still decides it: the row reserves the deep cap's worst case against the day's pool.
   */
  deep?: DeepScan
  /** A salted hash of the connection that asked (lib/turn-limits hashIp). Absent or null (localhost, the harness): not counted per connection. */
  ipHash?: string | null
  /**
   * THE PAID DOOR (lib/crypto-pay/scan-door): `owner` is a wallet proven by its x402 payment, not by a session, and the
   * scan is always charged its answers, never the free one. Only that door builds an input with it.
   */
  paidOnly?: boolean
}

export { cleanDeep, DEEP_SCAN, type DeepScan } from './spec'

/** Where a deep window starts: `windowDays` before the start of today, UTC. Pure. */
export function deepFromMs(nowMs: number, deep: Pick<DeepScan, 'windowDays'> = DEEP_SCAN): number {
  return utcDayStart(nowMs) - deep.windowDays * DAY_MS
}

type Reached = Pick<Store.FinishedScan, 'windowFrom' | 'windowTo' | 'truncated' | 'oldestPostAt'>

/** The earliest moment a set of finished scans read from (record coverageOf's `from`); null with none. Pure. */
export function reachOf(scans: readonly Reached[]): number | null {
  if (!scans.length) return null
  return Math.min(...scans.map((s) => (s.truncated ? (s.oldestPostAt ?? s.windowTo) : s.windowFrom)))
}

/**
 * What a deep scan still has to read. Pure; pinned.
 *   no finished scan      → the whole deep window, up to now
 *   reach is older already → nothing (a day's slack: the window's start moves a day each day)
 *   otherwise             → the backfill: from the deep window's start up to where the finished scans reached
 */
export function deepPlan(scans: readonly Reached[], deepFromMs: number, nowMs: number): { fromMs: number; toMs: number } | null {
  const reach = reachOf(scans)
  if (reach === null) return { fromMs: deepFromMs, toMs: nowMs }
  if (reach <= deepFromMs + DAY_MS) return null
  return { fromMs: deepFromMs, toMs: reach }
}

/**
 * Has a record whose scans reach back to `reachMs` (its coverage's `from`) an older stretch a deep scan would read?
 * deepPlan's own rule, for a surface that holds the coverage and not the scan rows (the record page's replot control). Pure; pinned.
 */
export function deepLeft(reachMs: number, nowMs: number, deep: Pick<DeepScan, 'windowDays'> = DEEP_SCAN): boolean {
  return Number.isFinite(reachMs) && reachMs > deepFromMs(nowMs, deep) + DAY_MS
}

/**
 * What a replot of this record would read, or null when its scans already reach the year's start (or it has none).
 * Pure; pinned. WHO may be offered it is not decided here: see withReplot.
 */
export function replotOfferFor(record: Pick<CalledRecord, 'scanned' | 'scannedAt' | 'coverage'>, nowMs: number): ReplotOffer | null {
  const reach = record.scanned ? (record.coverage?.from ?? null) : null
  if (reach === null || !deepLeft(reach, nowMs)) return null
  return { reach, from: deepFromMs(nowMs), stale: record.scannedAt !== null && nowMs - record.scannedAt > RESCAN_AFTER_MS, postCap: DEEP_SCAN.postCap, maxUsd: maxScanCostUsd(DEEP_SCAN.postCap) }
}

/**
 * A record answer with the admin's replot offer on it. `admin` is the caller's own check of the SESSION wallet
 * (isAdminAddress(await payerOf())); with false, or with nothing to replot, the answer goes out as it came. Pure; pinned.
 */
export function withReplot(body: RecordResponse, admin: boolean, nowMs: number = Date.now()): RecordResponse {
  if (!admin || body.status !== 'ready') return body
  const offer = replotOfferFor(body.record, nowMs)
  return offer ? { ...body, replot: offer } : body
}

type Refused = Extract<RecordResponse, { status: 'refused' }>

export type ScanOutcome =
  /** The scan ran, finished an earlier one, or a fresh one already existed: read the record. */
  | { kind: 'done'; scanId: string | null; unlabeled: number }
  /** Somebody else's scan for this handle and symbol is running. */
  | { kind: 'joined'; scan: ScanRow }
  | { kind: 'refused'; http: number; body: Refused }

/** Somewhere to go when a scan cannot run. */
export function scanNext(handle: string, symbol: string): { label: string; href: string }[] {
  return [
    { label: 'Open a handle that is already plotted', href: '/x' },
    { label: 'Paste one of their posts instead', href: `/t/${encodeURIComponent(symbol)}?x=${handle}` },
  ]
}

const refused = (http: number, reason: string, next: { label: string; href: string }[], pay?: { answers: number; have: number }): ScanOutcome => ({ kind: 'refused', http, body: pay ? { status: 'refused', reason, next, pay } : { status: 'refused', reason, next } })

function utcDayStart(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS
}

export function scanWindowFrom(nowMs: number): number {
  return utcDayStart(nowMs) - SCAN_WINDOW_DAYS * DAY_MS
}

export function defaultScanDeps(): ScanDeps {
  return { store: Store, source: sourceFor(), label: labelPosts, allowance: scanAllowance, now: Date.now, history: historyFor }
}

/** The search ran out of the scan's time before X answered one page: nothing was read (squad scan-gtm). */
export class NothingReadInTime extends Error {
  constructor() {
    super('the scan ran out of time before a post was read')
    this.name = 'NothingReadInTime'
  }
}

/** A short, plain reason for a failed row (never a stack, never a header, never X's body). */
export function failNote(err: unknown): string {
  const kind = err && typeof err === 'object' && 'kind' in err ? String((err as { kind: unknown }).kind) : ''
  const m = err instanceof Error ? err.message : String(err)
  if (err instanceof NothingReadInTime) return 'Stopped: the scan ran out of time before a post was read.'
  // X's own errors are named by their kind. Words are matched only on an error that is NOT ours to name, and never on
  // a bare "rate": a database error whose text held "generate" or "accelerate" used to be told as X's rate limit.
  if (kind === 'rate-limited') return 'Stopped: X asked us to slow down. Try again later.'
  if (kind === 'unauthorized') return 'Stopped: X refused this server\'s key.'
  if (kind === 'no-credits') return 'Stopped: the credits this site reads X with are spent. Scans return when they are topped up.'
  if (kind === 'unavailable') return /in time/i.test(m) ? 'Stopped: X did not answer in time.' : 'Stopped: X did not answer.'
  if (kind === 'bad-request') return 'Stopped: X refused the search as it was written.'
  if (/\brate.limit|\b429\b|too many requests/i.test(m)) return 'Stopped: X asked us to slow down. Try again later.'
  if (/timeout|timed out|abort/i.test(m)) return 'Stopped: X did not answer in time.'
  return 'Stopped: the scan hit an error before it finished.'
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The note a scan finishes with. Pure; pinned. */
/** A label that is a CALL (spec MIN_CALL_CONVICTION): a remark is stored and never counted, here or on the record. */
export function isCallLabel(l: { stance: string; conviction: number }): boolean {
  return l.stance !== 'none' && l.conviction >= MIN_CALL_CONVICTION
}

export function doneNote(p: { calls: number; postsRead: number; labeled: number; toLabel: number; unlabeled: number }): string {
  if (p.unlabeled > 0) return `Labeled ${p.labeled} of ${p.toLabel} posts. Open it again to finish.`
  return `Found ${plural(p.calls, 'call')} in ${plural(p.postsRead, 'post')}.`
}

/** What a source has spent so far, when it says (SOURCE's XApiSource keeps `spentUsd`). */
function spentOf(source: XSource): number | null {
  const v = (source as { spentUsd?: unknown }).spentUsd
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** The cached posts in the window with no label for this symbol. */
/** A post whose batch failed to parse once (in an earlier request) is marked with this model; a second failure gives it UNPARSED_MODEL (review R11b). */
export const UNPARSED_ONCE_MODEL = 'unparsed-1'
export const UNPARSED_MODEL = 'unparsed'

/**
 * May a SCAN label this cached post? Only a post a scan itself read. A post a
 * viewer pasted is cached with source `syndication` (the keyless read), and a
 * scan used to pick it up from the cache on the handle's next scan of any
 * market and label it `origin: 'scan'` - which put a hand-picked post in the
 * tally, the one thing a pasted post must never do (the 2026-11-11 contract).
 * A pasted post a scan later reads for itself is promoted in the cache
 * (store.savePosts) and counts like any other.
 */
export function scanMayLabel(post: { source?: string | null }): boolean {
  return post.source !== 'syndication'
}

/**
 * `retrySettled` (squad scan-gtm): a METERED scan (a new row, counted or paid) also takes back the posts a labeler
 * failure settled as "not a call" (model `unparsed`). Two bad minutes at the model provider used to turn real calls
 * into `none` for good, since nothing ever asked again. The free finish never does this (review R11b stands: a free
 * ask cannot buy relabels for ever); the retries are bounded by scans, one free a day or the scan's price in answers each.
 */
async function unlabeledIn(store: StoreApi, handle: string, symbol: string, fromMs: number, opts: { retrySettled?: boolean } = {}): Promise<{ todo: XPost[]; have: StoredLabel[]; failedOnce: Set<string> }> {
  const [all, posts] = await Promise.all([store.labelsFor(handle, symbol), store.postsFor(handle, fromMs)])
  // A post that failed to parse once is still to label (one more try, in a later request).
  const failedOnce = new Set(all.filter((l) => l.model === UNPARSED_ONCE_MODEL).map((l) => l.postId))
  const again = new Set(opts.retrySettled ? all.filter((l) => l.model === UNPARSED_MODEL && l.origin === 'scan').map((l) => l.postId) : [])
  const have = all.filter((l) => !failedOnce.has(l.postId) && !again.has(l.postId))
  const labeled = new Set(have.map((l) => l.postId))
  return { todo: posts.filter((p) => scanMayLabel(p) && !labeled.has(p.id)), have, failedOnce }
}

/** Label `todo` within the deadline and save what came back. */
async function labelAndSave(deps: ScanDeps, todo: XPost[], symbol: string, deadlineMs: number, failedOnce: ReadonlySet<string> = new Set()): Promise<{ rows: StoredLabel[]; unlabeled: number }> {
  if (!todo.length) return { rows: [], unlabeled: 0 }
  const res = await deps.label(todo, symbol, { deadlineMs, now: deps.now })
  // ONLY THE POSTS THAT WERE SENT (squad scan-gtm): a label for a post id the labeler was never given (a model that
  // invents an id, a labeler that answers for another batch) is dropped here, whatever the labeler is; and one label
  // a post, the first. A label is only ever saved for a post this handle wrote and this scan asked about.
  const sent = new Set(todo.map((p) => p.id))
  const once = new Set<string>()
  const kept = res.labels.filter((l) => sent.has(l.postId) && !once.has(l.postId) && !!once.add(l.postId))
  const rows: StoredLabel[] = kept.map((l) => ({ ...l.label, postId: l.postId, symbol, origin: 'scan', model: res.model }))
  // A batch that never parsed (asked twice): its posts are marked, and on the second request that fails they are
  // given `none` for good (review R11b: an account whose posts break the JSON answer cannot buy relabels forever).
  const failed = new Set((res.failed ?? []).filter((id) => sent.has(id) && !once.has(id)))
  const marks: StoredLabel[] = [...failed].map((postId) => ({ postId, symbol, stance: 'none', conviction: 0, quote: null, origin: 'scan', model: failedOnce.has(postId) ? UNPARSED_MODEL : UNPARSED_ONCE_MODEL }))
  if (rows.length || marks.length) await deps.store.saveLabels([...rows, ...marks])
  const settled = marks.filter((m) => m.model === UNPARSED_MODEL).length
  // What is still to label is counted from what was SENT and came back with no label, never from the labeler's own list.
  return { rows: [...rows, ...marks.filter((m) => m.model === UNPARSED_MODEL)], unlabeled: Math.max(0, todo.length - rows.length - settled) }
}

export async function runScan(input: ScanInput, deps: ScanDeps = defaultScanDeps()): Promise<ScanOutcome> {
  const { handle, requester, internal } = input
  // One door for the market (review R5): six spellings of BTC are one record, and a market with no chart is refused before anything is read.
  const door = await (deps.market ?? marketFor)(input.symbol)
  if (!door.ok) return refused(door.http, door.reason, door.next)
  const symbol = door.symbol
  // A symbol with no words to search would read every post the account wrote (review R20).
  if (!termsFor(symbol).length) return refused(422, `There are no words to search X for ${symbol} (its ticker starts with a number and it has no name we know), so a scan would read every post the account wrote. Paste one of their posts instead.`, scanNext(handle, symbol))
  const { store, source } = deps
  // A handle taken down is refused before anything else (review R12). A protected one is answered further down,
  // where its 24 h memory decides whether X is asked again.
  const known = await store.getHandle(handle)
  if (known?.hiddenAt) {
    const down = takenDown(handle, { hiddenAt: known.hiddenAt, isProtected: false })!
    return refused(410, down.reason, down.next)
  }
  const nowMs = deps.now()
  const deadlineMs = input.deadlineMs ?? nowMs + SCAN_TIME_BUDGET_MS
  const next = scanNext(handle, symbol)
  const deep = cleanDeep(input.deep)
  const prior = await store.finishedScans(handle, symbol)
  // Labels reach as far back as any finished scan of this pair read: a deep scan's older posts are finished by an
  // ordinary ask too, never left unlabeled because the ordinary window is a year.
  const windowFrom = Math.min(deep ? deepFromMs(nowMs, deep) : scanWindowFrom(nowMs), ...prior.map((p) => p.windowFrom))
  const plan = deep ? deepPlan(prior, deepFromMs(nowMs, deep), nowMs) : null

  const last = await store.latestScan(handle, symbol)
  if (last?.status === 'running' && nowMs - last.startedAt < RUNNING_STALE_MS) return { kind: 'joined', scan: last }

  // A finished scan with posts still to label is FINISHED, for free: nothing
  // is read from X, no row opens, no allowance is spent. Works with no source.
  if (last?.status === 'done') {
    const pending = await unlabeledIn(store, handle, symbol, windowFrom)
    const fresh = !!last.finishedAt && nowMs - last.finishedAt < RESCAN_AFTER_MS
    // A deep scan with an older stretch to read goes on to read it: the read labels these posts too, and a deep ask
    // answered by a free finish would leave the caller believing the older posts were read.
    if (pending.todo.length && (fresh || !source) && !(plan && source)) {
      // The same lock as a scan (review R11a): a second request joins, it does not label the same posts again.
      const lease = await store.openFinish({ handle, symbol, requestedBy: requester, isInternal: internal, nowMs })
      if (lease.kind === 'joined') return { kind: 'joined', scan: lease.scan }
      try {
        // Read again under the lease: a finish that just ended may have labeled them.
        const { todo, have, failedOnce } = await unlabeledIn(store, handle, symbol, windowFrom)
        const { rows, unlabeled } = await labelAndSave(deps, todo, symbol, deadlineMs, failedOnce)
        const calls = [...have, ...rows].filter(isCallLabel).length
        try {
          await store.updateScan(last.id, { callsFound: calls, note: doneNote({ calls, postsRead: last.postsRead, labeled: have.length + rows.length, toLabel: have.length + todo.length, unlabeled }) })
        } catch {
          /* the labels are saved; the note is a courtesy */
        }
        return { kind: 'done', scanId: last.id, unlabeled }
      } finally {
        await store.closeFinish(lease.id).catch(() => undefined)
      }
    }
    // A deep scan asks about the OLDER stretch, so a fresh record does not answer it; one with nothing older to read does.
    if (deep ? !plan : fresh) return { kind: 'done', scanId: last.id, unlabeled: 0 }
  }
  if (deep && !plan) return { kind: 'done', scanId: last?.id ?? null, unlabeled: 0 }

  if (!source) return refused(503, 'Scans are not switched on on this server, so no new posts can be read. Records already plotted still open, and one pasted post still works.', next)

  // What we already know about the account answers for a day, before X is asked again (review R4b).
  const another = MISSING_NEXT
  if (missingRemembered(known, nowMs)) return refused(404, missingWords(handle), another)
  if (known?.isProtected && known.readAt && nowMs - known.readAt < MISS_REMEMBER_MS) return refused(403, `@${handle}'s posts are protected, so they cannot be read. Only posts X shows to everyone can be plotted.`, another)

  // THE CHEAP NO BEFORE THE LOCK (squad scan-gtm): a request that cannot scan at all (signed out, the free scan used
  // and no answers, the offer not yet accepted) used to queue on the ONE lock every scan's money passes through, only
  // to be told no; enough of them at once and a real visitor's scan timed out waiting. The unlocked look answers
  // them here. A request that looks admissible goes on, and the locked count below still has the last word. A look
  // that throws decides nothing.
  let early: Allowance | null = null
  try {
    // The paid door names its wallet (proven by its payment, not by a session) and never spends the free scan.
    early = await deps.allowance(requester, nowMs, { handle, symbol, ipHash: input.ipHash ?? null, ...(input.paidOnly ? { owner: input.owner ? input.owner.toLowerCase() : null, paidOnly: true } : {}) })
  } catch {
    early = null
  }
  if (early && !early.ok && !(early.pay && input.pay === true)) return refused(early.pay ? 402 : 429, early.reason, early.next, early.pay)

  // TOO LITTLE PRICE HISTORY TO JUDGE A CALL (squad scan-gtm): said before a row opens, so nothing is read from X,
  // nothing is spent and the requester's free scan is not counted. A paste still works (it costs no scan).
  if (deps.history) {
    const hist = await deps.history(symbol)
    if (!hist.ok) return refused(hist.http, hist.reason, [...hist.next, ...next])
  }

  // AN INCREMENTAL RE-SCAN IS PER MARKET (review R7): it reads from the end of the last FINISHED scan of THIS
  // handle on THIS symbol, an hour of overlap kept (the upsert de-duplicates), never from the handle's newest
  // post on any market. With no finished scan it reads the whole window.
  // A DEEP scan reads its plan instead: the whole deep window, or only the stretch older than the finished scans.
  const lastTo = prior.length ? Math.max(...prior.map((p) => p.windowTo)) : null
  const fromMs = plan ? plan.fromMs : lastTo === null ? windowFrom : Math.max(windowFrom, lastTo - RESCAN_OVERLAP_MS)
  const toMs = plan ? plan.toMs : nowMs

  // RESERVE BEFORE SPENDING (review R3): the allowance, the day's spend (running scans at their worst case) and
  // this row are decided together under one lock, and the row holds this scan's worst case until it finishes.
  const postCap = deep ? deep.postCap : scanPostCap()
  const capUsd = dailyUsdCap()
  const owner = input.owner ? input.owner.toLowerCase() : null
  const payer = owner ? { owner, allowance: (await (deps.planOf ?? answersLeft)(owner)).allowance } : null
  const opened = await store.openScan({
    handle,
    symbol,
    provider: source.name,
    requestedBy: requester,
    isInternal: internal,
    windowFrom: fromMs,
    windowTo: toMs,
    reserveUsd: maxScanCostUsd(postCap),
    nowMs,
    payer,
    // A scan of this handle and market that finished while this request was on its way answers for it (the store
    // looks again under the lock): one press, one scan, one charge. A DEEP BACKFILL reads what no finished scan
    // read, so a record scanned inside the day does not answer it: only a scan that finished AFTER this request
    // began does (the second of two presses; one that finished before it is already in `prior`, and so in the
    // plan). With the day-long rule here, the store answered `fresh` to every backfill of a pair scanned that
    // day, and the batch's own top-up made every pair one: no backfill ever read.
    freshAfterMs: plan ? nowMs + 1 : nowMs - RESCAN_AFTER_MS,
    ipHash: input.ipHash ?? null,
    // THE FREE SCAN IS ALSO COUNTED PER CONNECTION: lib/called-it/budget allowanceFor decides it (the look asks the same
    // function), from the connection's count read under the lock. A request that named no connection is not counted.
    decide: (c) => allowanceFor({ requester, ...c, ipScansToday: input.ipHash ? c.ipScansToday : null, capUsd, postCap, handle, symbol, owner, pay: input.pay === true, paidCapUsd: paidDailyUsdCap(), nowMs, paidOnly: input.paidOnly === true }),
  })
  if (opened.kind === 'joined') return { kind: 'joined', scan: opened.scan }
  if (opened.kind === 'fresh') return { kind: 'done', scanId: opened.scan.id, unlabeled: 0 }
  if (opened.kind === 'refused') {
    const a = opened.allowance
    // 402: the scan can run, for answers the wallet has. Nothing was spent.
    return a.ok ? refused(429, 'Scans are resting.', next) : refused(a.pay ? 402 : 429, a.reason, a.next, a.pay)
  }
  const { scan } = opened
  // A paid scan that kept nothing gives its answers back (the account does not exist, X refused, it failed before a post was saved).
  // Tried twice: after it the row is finished, and a finished row is not refunded by anything else. If both tries fail the
  // visitor is told so in plain words, never "returned".
  const giveBack = async (): Promise<string> => {
    if (!opened.charged || !store.refundScan) return ''
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const n = await store.refundScan(scan.id)
        return n > 0 ? ` Your ${n} answers were returned.` : ''
      } catch {
        /* once more */
      }
    }
    return ` Your ${opened.charged} answers could not be returned just now. Write to hello@pantessa.com and they will be.`
  }

  let postsRead = 0
  let saved = false
  const cost = () => spentOf(source) ?? 0
  try {
    // NO SPEND WITHOUT A ROW (review R4a): the profile read happens after the row is open, so its cent is on it whatever X answers.
    const profile = await source.profile(handle)
    if (!profile || profile.handle !== handle) {
      const miss = (source as { lastProfileMiss?: unknown }).lastProfileMiss
      const reason = !profile && miss === 'protected' ? `@${handle}'s posts are protected, so they cannot be read. Only posts X shows to everyone can be plotted.` : !profile && miss === 'suspended' ? `X has suspended @${handle}, so its posts cannot be read.` : !profile ? `There is no X account named @${handle}. Check the spelling.` : `X answered for a different account than @${handle}.`
      try {
        if (!profile && miss === 'protected') await store.markProtected(handle)
        else if (!profile) await store.markMissing(handle)
      } catch {
        /* the refusal still stands */
      }
      await store.updateScan(scan.id, { status: 'refused', finished: true, costUsd: cost(), note: reason })
      // A miss is not the requester's scan (store scansToday never counts a `refused` row); it is one of the day's lookups.
      return refused(!profile && miss === 'protected' ? 403 : 404, `${reason} This was not counted as your scan.${await giveBack()}`, another)
    }
    await store.saveProfile({ ...profile, isProtected: false })
    await store.updateScan(scan.id, { note: `Reading @${handle}'s posts about ${symbol}`, costUsd: cost() })

    // The search gets the scan's time budget less what labeling needs (review R4e).
    const searchDeadline = Math.max(nowMs, deadlineMs - SEARCH_LABEL_RESERVE_MS)
    const found = await searchInPhases(source, { handle, symbol, fromMs, toMs, cap: postCap, deadlineMs: searchDeadline })
    postsRead = found.readCount
    // The time ran out before X answered a single page (a slow lock, a slow profile read): that is not "this account
    // has no posts about the market". It fails as the house's, so it is not the requester's scan and can run again.
    if (found.readCount === 0 && found.truncated && !found.stoppedByX) throw new NothingReadInTime()
    // Every post carries its author's id (review R9): X's own author_id when the search named it, else the profile X just answered.
    const own = found.posts.filter((p) => p.handle === handle && postTimeAgrees(p.id, p.postedAt)).map((p) => ({ ...p, xUserId: (p as { xUserId?: string | null }).xUserId ?? profile.xUserId }))
    await store.savePosts(own)
    saved = true
    const readNote = found.stoppedByX ? `Read ${plural(postsRead, 'post')} before X stopped answering; older posts were not read.` : `Read ${plural(postsRead, 'post')}`
    // What this scan covered goes on its row (review R8): the record says how far back it read, never the chart's window.
    await store.updateScan(scan.id, { postsRead, costUsd: cost() || found.costUsd, note: readNote, truncated: found.truncated, oldestPostAt: found.oldestPostAt })

    const { todo, have, failedOnce } = await unlabeledIn(store, handle, symbol, windowFrom, { retrySettled: true })
    if (todo.length) await store.updateScan(scan.id, { note: `Labeling ${plural(todo.length, 'post')}` })
    const { rows, unlabeled } = await labelAndSave(deps, todo, symbol, deadlineMs, failedOnce)
    const calls = [...have, ...rows].filter(isCallLabel).length
    // A PAID scan that read no post at all gives its answers back (squad scan-gtm): the account never wrote about this
    // market, the house paid X one profile read, and a visitor should not pay a scan's price to learn that. The record
    // still stands (a scanned record with no calls), and the day's lookup limit bounds how often it can be asked.
    const returned = postsRead === 0 && /were returned/.test(await giveBack())
    await store.updateScan(scan.id, {
      status: 'done',
      finished: true,
      postsRead,
      costUsd: cost() || found.costUsd,
      callsFound: calls,
      note: doneNote({ calls, postsRead, labeled: have.length + rows.length, toLabel: have.length + todo.length, unlabeled }) + (returned ? ` Its ${opened.charged} answers were returned.` : ''),
    })
    return { kind: 'done', scanId: scan.id, unlabeled }
  } catch (err) {
    if (saved) {
      // THE READ IS KEPT (squad scan-gtm). The posts are saved and X is paid: what failed is the labeling or a write
      // after it. The row used to end `failed`, which threw the read away twice over: the record did not open, and
      // the next ask paid X for the same posts again (and, for a signed-in visitor, the day's free scan was gone).
      // It ends `done` with the labels still to write; the next ask finishes them for free, like a scan that ran
      // out of time. A paid scan keeps its charge: it got its read.
      let left = 0
      try {
        const { todo, have } = await unlabeledIn(store, handle, symbol, windowFrom)
        left = todo.length
        const calls = have.filter(isCallLabel).length
        await store.updateScan(scan.id, { status: 'done', finished: true, postsRead, costUsd: cost(), callsFound: calls, note: doneNote({ calls, postsRead, labeled: have.length, toLabel: have.length + todo.length, unlabeled: todo.length }) })
        return { kind: 'done', scanId: scan.id, unlabeled: left }
      } catch {
        try {
          await store.updateScan(scan.id, { status: 'done', finished: true, postsRead, costUsd: cost(), note: 'The posts were read and kept, but labeling stopped before it finished. Open it again to finish.' })
          return { kind: 'done', scanId: scan.id, unlabeled: left }
        } catch {
          /* the store retires a running row with saved posts as `done` after RUNNING_STALE_MS (store retireDead) */
        }
      }
      return refused(502, 'The posts were read and kept, but the record did not finish saving. Open it again in a minute or two to finish. Nothing more is spent.', next)
    }
    // NOTHING WAS KEPT: the house's failure or X's. The row says 0 posts (its cost is still what X billed), so it is
    // never the requester's free scan (store scansToday) and a paid one gets its answers back, whatever was read.
    try {
      // What was spent is on the row whatever failed (review R4): the profile, and every page the source billed.
      await store.updateScan(scan.id, { status: 'failed', finished: true, postsRead: 0, costUsd: cost(), note: failNote(err) })
    } catch {
      /* the store retires a running row after RUNNING_STALE_MS, charged its whole reservation, and refunds a paid one */
    }
    const back = await giveBack()
    return refused(502, `${failNote(err)} Nothing was kept, so this was not counted as your scan.${back}`, next)
  }
}

/** What one scan's search read, over its phases. */
export interface PhasedRead {
  posts: XPost[]
  readCount: number
  costUsd: number
  /** A phase stopped before its window's start: posts older than `oldestPostAt` were not all read. */
  truncated: boolean
  /** For a truncated read, the time from which it is complete (ms); null when it read the whole window. */
  oldestPostAt: number | null
  /** X itself stopped the read (an error or a rate limit after a page), not the cap. */
  stoppedByX: boolean
}

/**
 * The search, in two phases for a market proxy (review R8): the asset's own
 * words first with the whole cap, then the market-call words with whatever
 * the cap left. A phase that stopped early marks the read truncated; the read
 * is complete only from the NEWEST of the truncated phases' oldest posts.
 */
export async function searchInPhases(source: XSource, q: { handle: string; symbol: string; fromMs: number; toMs: number; cap: number; deadlineMs: number }): Promise<PhasedRead> {
  const phases = [assetTermsFor(q.symbol), marketTermsFor(q.symbol)].filter((t) => t.length > 0)
  const byId = new Map<string, XPost>()
  let readCount = 0
  let costUsd = 0
  let truncated = false
  let stoppedByX = false
  let completeFrom: number | null = null
  for (const terms of phases) {
    const left = q.cap - readCount
    // Too little cap left for X's smallest page: the market-word phase is not read. The read is not whole, and
    // the coverage stays what the asset's own words reached (the market words are the secondary net; judgment
    // call, lane FIX hand-back).
    if (left < 10) {
      truncated = true
      if (completeFrom === null) completeFrom = byId.size ? Math.min(...[...byId.values()].map((p) => p.postedAt)) : q.toMs
      break
    }
    const query: XSearchQueryTimed = { handle: q.handle, terms, fromMs: q.fromMs, toMs: q.toMs, cap: left, deadlineMs: q.deadlineMs }
    let r: Awaited<ReturnType<XSource['search']>>
    try {
      r = await source.search(query)
    } catch (e) {
      // A LATER PHASE THAT FAILS KEEPS WHAT THE EARLIER ONES READ (squad scan-gtm). X failing on the market-word
      // search's first page used to throw away every post the asset-word search had read and X had billed: the row
      // ended failed with nothing kept, and the retry paid for the same posts again. It is a partial read, like X
      // stopping on a later page: marked truncated, the coverage what the first phase reached.
      if (readCount === 0) throw e
      truncated = true
      stoppedByX = true
      if (completeFrom === null) completeFrom = byId.size ? Math.min(...[...byId.values()].map((p) => p.postedAt)) : q.toMs
      break
    }
    readCount += r.readCount
    costUsd += r.costUsd
    for (const p of r.posts) byId.set(p.id, p)
    if (r.truncated) {
      truncated = true
      const oldest = r.posts.length ? Math.min(...r.posts.map((p) => p.postedAt)) : q.toMs
      completeFrom = Math.max(completeFrom ?? -Infinity, oldest)
      const stop = (source as { lastStop?: unknown }).lastStop
      if (stop === 'error' || stop === 'rate-limited') stoppedByX = true
      // X stopped, or the time ran out: the next phase would only read less of it.
      if (stop !== 'cap') break
    }
  }
  const posts = [...byId.values()].sort((a, b) => b.postedAt - a.postedAt)
  return { posts, readCount, costUsd: Math.round(costUsd * 1e6) / 1e6, truncated, oldestPostAt: truncated ? completeFrom : null, stoppedByX }
}

// ── The mutation routes' door (app/api/x/scan, app/api/x/add) ────────────

export const CROSS_SITE: Refused = {
  status: 'refused',
  reason: 'This request did not come from Pantessa.',
  next: [{ label: 'Plot a handle', href: '/x' }],
}

/** Same-origin JSON only (lib/community/origin), then the body as an object of at most 4 KB. Null = refuse. */
export async function readWriteBody(req: Request): Promise<Record<string, unknown> | null | 'cross-site'> {
  const { sameOriginJson } = await import('@/lib/community/origin')
  if (!sameOriginJson(req.headers)) return 'cross-site'
  let text: string
  try {
    text = await req.text()
  } catch {
    return null
  }
  if (text.length > 4096) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// ── One post pasted by hand ──────────────────────────────────────────────

export interface AddDeps {
  store: Pick<StoreApi, 'getHandle' | 'saveProfile' | 'savePosts' | 'labelsFor' | 'saveLabels'> & Pick<typeof Store, 'addsCount' | 'reserveAdd'>
  read: (id: string) => Promise<PostRead>
  label: ScanDeps['label']
  now: () => number
  market?: (raw: unknown) => Promise<MarketDoor>
}

export function defaultAddDeps(): AddDeps {
  return { store: Store, read: readPostById, label: labelPosts, now: Date.now }
}

export type AddOutcome = { kind: 'added'; postId: string; label: CallLabel } | { kind: 'refused'; http: number; body: Refused }

/**
 * A viewer pastes a post link: read it from X by id (keyless), refuse it
 * unless it is by this handle, label that one post for this symbol, keep it
 * as `added`. METERED (review R2b): each paste is one house-paid model call,
 * so a requester may add GUEST_ADDS_PER_DAY / PROVEN_ADDS_PER_DAY a UTC day
 * and ADDS_PER_MINUTE a minute, counted from x_calls.added_by (a `none` label
 * counts: it cost a call). The count and the reservation happen together
 * under the requester's lock (store reserveAdd), BEFORE the model is called.
 * A post already labeled for the symbol costs nothing and is not counted.
 */
export async function addPost(input: { handle: string; symbol: string; url: unknown; requester: Requester }, deps: AddDeps = defaultAddDeps()): Promise<AddOutcome> {
  const { handle, requester } = input
  // The market door first (review R2a): no read and no model call for a market with no chart.
  const door = await (deps.market ?? marketFor)(input.symbol)
  if (!door.ok) return { kind: 'refused', http: door.http, body: { status: 'refused', reason: door.reason, next: door.next } }
  const symbol = door.symbol
  const back = [{ label: `Back to @${handle} on ${symbol}`, href: `/t/${encodeURIComponent(symbol)}?x=${handle}` }]
  const no = (http: number, reason: string, next = back): AddOutcome => ({ kind: 'refused', http, body: { status: 'refused', reason, next } })
  const ref = postRefFromUrl(input.url)
  if (!ref) return no(400, 'That is not a link to a post on X. Copy the post\'s link (x.com/<handle>/status/<number>) and paste it here.')
  if (ref.handle && ref.handle !== handle) return no(400, `That link is a post by @${ref.handle}, not @${handle}.`)

  // Taken down or protected: no paste either (review R12).
  const down = takenDown(handle, await deps.store.getHandle(handle))
  if (down) return { kind: 'refused', http: 410, body: down }

  const have = await deps.store.labelsFor(handle, symbol)
  const already = have.find((l) => l.postId === ref.id)
  if (already?.model === Store.ADD_PENDING_MODEL) return no(409, 'That post is being labeled right now. Open the record again in a moment.')
  if (already) return { kind: 'added', postId: ref.id, label: { stance: already.stance, conviction: already.conviction, quote: already.quote } }

  // A cheap look before the read (so a requester over the limit does not make us read X either); the locked count below decides.
  // THE SITE-WIDE CEILING (squad scan-gtm): past ADDS_DAILY_CAP pasted posts in a UTC day, from everybody, no more are
  // labeled until 00:00 UTC. Decided before the per-requester arithmetic, in the cheap look and again under the lock.
  // (The arithmetic and the words are lib/called-it/budget addAllowanceFor's.)
  const decide = (c: { today: number; lastMinute: number; todayAll?: number }): ReturnType<typeof addAllowanceFor> => addAllowanceFor({ requester, ...c, handle, symbol, nowMs: deps.now() })
  const early = decide(await deps.store.addsCount(requester, deps.now()))
  if (!early.ok) return no(429, early.reason, [...back, ...early.next])

  const got = await deps.read(ref.id)
  if (!got.ok && (got as { retweet?: boolean }).retweet) return no(400, 'That is a repost of somebody else\'s post, so it is not their call. Paste one of their own posts.')
  if (!got.ok) return got.reason === 'gone' ? no(404, 'X no longer serves that post, so it cannot be added.') : no(503, 'X did not answer for that post. Try again in a moment.')
  const { post, profile } = got
  if (post.handle !== handle || profile.handle !== handle) return no(400, `That post is by @${post.handle}, not @${handle}.`)
  if (!postTimeAgrees(post.id, post.postedAt)) return no(400, 'X answered with a time that does not match the post, so it was not added.')

  await deps.store.saveProfile(profile)
  await deps.store.savePosts([post])
  const held = await deps.store.reserveAdd({ postId: post.id, symbol, requester, nowMs: deps.now(), decide })
  if (held.kind === 'over') return no(429, held.allowance.ok ? 'Too many posts added.' : held.allowance.reason, held.allowance.ok ? back : [...back, ...held.allowance.next])
  if (held.kind === 'exists') {
    if (held.label.model === Store.ADD_PENDING_MODEL) return no(409, 'That post is being labeled right now. Open the record again in a moment.')
    return { kind: 'added', postId: post.id, label: { stance: held.label.stance, conviction: held.label.conviction, quote: held.label.quote } }
  }
  const res = await deps.label([post], symbol)
  const one = res.labels.find((l) => l.postId === post.id)
  if (!one) {
    // The call was made and paid for: the reservation stays counted, as a post that took no side we could check.
    await deps.store.saveLabels([{ stance: 'none', conviction: 0, quote: null, postId: post.id, symbol, origin: 'added', model: 'unparsed', addedBy: requester }])
    return no(502, 'The post was read, but the labeler gave no answer we could check against its words, so it is kept as not a call.')
  }
  await deps.store.saveLabels([{ ...one.label, postId: post.id, symbol, origin: 'added', model: res.model, addedBy: requester }])
  if (one.label.stance === 'none') return no(200, `Read it. That post does not take a side on ${symbol} in words we can quote, so it is not a call.`)
  return { kind: 'added', postId: post.id, label: one.label }
}
