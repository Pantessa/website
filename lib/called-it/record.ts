// One record, read on the server: the route (app/api/x/record), the share
// landing (app/x/**) and the share image all call readRecord, so a page and
// the JSON it could have fetched never disagree.
//
// Lane JUDGE (squad called-it, 2026-11-11): the handle row + its cached posts
// + their labels for this symbol + the symbol's daily candles → buildRecord.
// `verified` only when the account itself claimed the handle (and X has not
// since given the handle to a different user id). The fixture handle keeps
// its own path (the harness's and the UI lanes' ground truth): it never
// needs the store, and only reads a claim from it when the store answers.
import { loadCandleSeries, loadCandlesBefore } from '@/lib/candles-server'
import type { Candle } from '@/lib/charts'
import * as Store from './store'
import { refreshGone, scansAvailable } from './source'
import { scanAllowance } from './budget'
import { FIXTURE_HANDLE, FIXTURE_PROFILE, fixturePosts, fixtureServed } from './fixture'
import { MISSING_NEXT, RUNNING_STALE_MS, missingRemembered, missingWords, scanMayLabel, scanNext, scanWindowFrom, type AllowanceFn, type StoreApi } from './scan'
import { marketFor, thinHistory, type MarketDoor } from './market'
import { takenDown } from './takedown'
import { circulatingSupply } from './supply'

export { takenDown }
import type { FinishedScan } from './store'
import { FAKE_LABEL_MODELS } from './classify'
import { POST_ID_RE, buildRecord, historyTooThin, parseTargetSpan, fakeModeOn, normalizeHandle, normalizeSide, type Coverage, type LabeledPost, type RecordResponse, type Requester, type XProfile } from './spec'

const DAY_MS = 86_400_000

/** @deprecated The market door is lib/called-it/market marketFor (review R5); kept for callers outside this lane. */
export const SYMBOL_RE = /^[A-Za-z0-9.:^-]{1,24}$/

export interface RecordQuery {
  handle: unknown
  symbol: unknown
  side?: unknown
  /** Comma-separated post ids, or a list. */
  pins?: unknown
  /** Who is looking (the route passes it): decides whether `unscanned` says canScan. Pages leave it out. */
  requester?: Requester
  /** The connection that asked, as a salted hash (lib/turn-limits hashIp); the route passes it. Null or absent: not counted. */
  ipHash?: string | null
}

export interface RecordAnswer {
  http: number
  body: RecordResponse
}

export interface RecordDeps {
  store: Pick<StoreApi, 'getHandle' | 'postsFor' | 'labelsFor' | 'latestScan' | 'finishedScans'>
  /** The symbol's daily candles. `fromMs`: where the finished scans' coverage starts, so a deep record gets bars that far back. */
  candles: (symbol: string, fromMs?: number) => Promise<Candle[] | null>
  scansAvailable: () => boolean
  allowance?: AllowanceFn
  /** Re-read stale posts by id after the answer (lane SOURCE's refreshGone). */
  refreshGone?: (postIds: readonly string[]) => Promise<unknown>
  /** The market door (lib/called-it/market). Absent: the house resolver. */
  market?: (raw: unknown) => Promise<MarketDoor>
  /** Circulating supply for market-cap targets (lib/called-it/supply). Absent: market-cap targets are not priced. */
  supply?: (symbol: string, lastClose: number) => Promise<number | null>
  /** Is there a database to keep records in at all? Absent: the server has a DATABASE_URL. Decides what a failed read says (see readRecord). */
  storeConfigured?: () => boolean
  now: () => number
}

/** Older pages a deep record may ask for (600 daily bars a page): the deep series plus these holds five years. */
export const DAILY_OLDER_PAGES = 3

/**
 * The daily series, reaching back to `fromMs` when the deep load stops short of it (a crypto deep load holds
 * 380 to 600 days; a scan read a year back from the day it ran). Older bars come from the chart's own zoom-out pages, a week of
 * room before the first call. A page that fails or comes back empty leaves the series as far back as it got: the
 * record then starts at its first bar, as it always has. Null = no chart.
 */
export async function loadDailyFrom(symbol: string, fromMs?: number): Promise<{ candles: Candle[]; pair: NonNullable<Awaited<ReturnType<typeof loadCandleSeries>>>['pair'] } | null> {
  const loaded = await loadCandleSeries(symbol, '1d', { deep: true })
  if (!loaded) return null
  let candles = loaded.series.candles
  if (fromMs === undefined || !Number.isFinite(fromMs) || !candles.length) return { candles, pair: loaded.pair }
  const want = Math.floor(fromMs / 1000) - 7 * 86_400
  for (let i = 0; i < DAILY_OLDER_PAGES && candles[0].t > want; i++) {
    try {
      const got = await loadCandlesBefore(symbol, '1d', candles[0].t)
      const first = candles[0].t
      const older = got ? got.page.older.filter((c) => c.t < first) : []
      if (!older.length) break
      candles = [...older, ...candles]
      if (got!.page.exhausted) break
    } catch {
      break
    }
  }
  return { candles, pair: loaded.pair }
}

async function loadDaily(symbol: string, fromMs?: number): Promise<Candle[] | null> {
  const loaded = await loadDailyFrom(symbol, fromMs)
  return loaded ? loaded.candles : null
}

export function defaultRecordDeps(): RecordDeps {
  return { store: Store, candles: loadDaily, scansAvailable, allowance: scanAllowance, refreshGone, supply: circulatingSupply, now: Date.now }
}

export function parsePins(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  return list.filter((id): id is string => typeof id === 'string' && POST_ID_RE.test(id)).slice(0, 16)
}

/** The store did not answer this read: a 503 with somewhere to go, never "nothing here". */
const recordNotLoaded = (handle: string, symbol: string): RecordAnswer => ({ http: 503, body: { status: 'refused', reason: 'The record did not load. Try again in a moment.', next: scanNext(handle, symbol) } })
/** A server with no DATABASE_URL keeps no records (a bare local checkout). */
const storeConfigured = (): boolean => !!process.env.DATABASE_URL
const chartRefused = (symbol: string): RecordAnswer => ({ http: 503, body: { status: 'refused', reason: `The chart for ${symbol} did not answer. Try again in a moment.`, next: [{ label: `Open ${symbol}`, href: `/t/${encodeURIComponent(symbol)}` }] } })
const noChart = (symbol: string): RecordAnswer => ({ http: 404, body: { status: 'refused', reason: `${symbol} has no chart here, so there is nothing to pin a post to.`, next: [{ label: 'Markets', href: '/' }] } })

/** The claim counts only while X still says the handle belongs to the account that claimed it. */
/** ONE rule decides "verified" (store claimVerified, review R9); the record and the public list both call it. */
export function verifiedOf(row: Pick<Store.StoredHandle, 'claimedXUserId' | 'claimedAt' | 'xUserId'> | null, fake: boolean = fakeModeOn()): { at: number } | null {
  return Store.claimVerified(row, fake)
}

/**
 * What this symbol's finished scans read (review R8), never the chart's window: `from` is the earliest
 * moment any of them reached (for a truncated scan, the oldest post it read), `to` the latest end,
 * `postsRead` their sum, and `truncated` whether the OLDEST reach was a truncated one (posts before it
 * were not read), and `gap` the newest stretch inside the coverage that no scan read. Null when nothing
 * has finished. Pure; pinned.
 */
export function coverageOf(scans: readonly Pick<FinishedScan, 'windowFrom' | 'windowTo' | 'postsRead' | 'truncated' | 'oldestPostAt'>[]): Coverage | null {
  if (!scans.length) return null
  const reach = (s: (typeof scans)[number]) => (s.truncated ? (s.oldestPostAt ?? s.windowTo) : s.windowFrom)
  let oldest = scans[0]
  for (const s of scans) if (reach(s) < reach(oldest) || (reach(s) === reach(oldest) && !s.truncated)) oldest = s
  // A later scan that stopped at its cap leaves a stretch between where the scan before it ended and the oldest
  // post it read. Nothing fills that stretch yet, so the record says it (the newest one; a whole coverage has none).
  const spans = scans.map((s) => ({ from: reach(s), to: s.windowTo })).sort((a, b) => a.from - b.from)
  let gap: { from: number; to: number } | undefined
  let covered = spans[0].to
  for (const sp of spans.slice(1)) {
    if (sp.from > covered + DAY_MS) gap = { from: covered, to: sp.from }
    covered = Math.max(covered, sp.to)
  }
  return {
    from: reach(oldest),
    to: Math.max(...scans.map((s) => s.windowTo)),
    postsRead: scans.reduce((n, s) => n + s.postsRead, 0),
    truncated: oldest.truncated,
    ...(gap ? { gap } : {}),
  }
}

export async function readRecord(q: RecordQuery, deps: RecordDeps = defaultRecordDeps()): Promise<RecordAnswer> {
  const handle = normalizeHandle(q.handle)
  if (!handle) return { http: 400, body: { status: 'refused', reason: 'That is not an X handle. A handle is 1 to 15 letters, numbers or underscores.', next: [{ label: 'Plot a handle', href: '/x' }] } }
  // One door for the market (review R5): the symbol page's own spelling, or a named refusal before anything is read.
  const door = await (deps.market ?? marketFor)(q.symbol)
  if (!door.ok) return { http: door.http, body: { status: 'refused', reason: door.reason, next: door.next } }
  const symbol = door.symbol
  const side = normalizeSide(q.side)
  const pins = parsePins(q.pins)
  const nowMs = deps.now()

  // ── The fixture (local servers and previews only) ──
  if (handle === FIXTURE_HANDLE && fixtureServed()) {
    let candles: Candle[] | null
    try {
      candles = await deps.candles(symbol)
    } catch {
      return chartRefused(symbol)
    }
    if (!candles || candles.length === 0) return noChart(symbol)
    let verified: { at: number } | null = null
    try {
      verified = verifiedOf(await deps.store.getHandle(handle))
    } catch {
      verified = null
    }
    const posts = fixturePosts(nowMs)
    return { http: 200, body: { status: 'ready', record: buildRecord({ handle, symbol, side, profile: FIXTURE_PROFILE, verified, posts, candles, nowMs, scannedAt: nowMs, postsRead: posts.length, pins }) } }
  }

  // ── A real handle ──
  let row: Store.StoredHandle | null
  let scan: Awaited<ReturnType<StoreApi['latestScan']>>
  let labels: Awaited<ReturnType<StoreApi['labelsFor']>>
  let finished: FinishedScan[]
  try {
    // Each read runs inside its own async call, so a store that throws at once rejects instead of stranding the others.
    ;[row, scan, labels, finished] = await Promise.all([(async () => deps.store.getHandle(handle))(), (async () => deps.store.latestScan(handle, symbol))(), (async () => deps.store.labelsFor(handle, symbol))(), (async () => deps.store.finishedScans(handle, symbol))()])
  } catch {
    // Two different things (squad scan-gtm, QA's drive): a server with no database keeps no records, and says so;
    // a database that did not answer THIS read is a hiccup, and "records are not kept" would tell a stranger the
    // feature does not exist. That one is a named refusal with a way on, the same words the posts read uses below.
    if ((deps.storeConfigured ?? storeConfigured)()) return recordNotLoaded(handle, symbol)
    return { http: 200, body: { status: 'unscanned', handle, symbol, canScan: false, reason: 'Records are not kept on this server yet, so nothing has been plotted here.' } }
  }

  // Taken down, or no longer public: refused by name, everywhere (review R12).
  const down = takenDown(handle, row)
  if (down) return { http: 410, body: down }

  if (scan?.status === 'running' && nowMs - scan.startedAt < RUNNING_STALE_MS) {
    return { http: 200, body: { status: 'scanning', handle, symbol, scanId: scan.id, progress: scan.note ?? `Reading @${handle}'s posts about ${symbol}` } }
  }

  // A pasted call, or calls an earlier scan found (a later re-scan may have failed), still make a record.
  // A label a harness labeler wrote is never read as a call outside fake mode (review R6).
  const fake = fakeModeOn()
  const usable = labels.filter((l) => fake || !l.model || !FAKE_LABEL_MODELS.has(l.model))
  const hasCalls = usable.some((l) => l.stance !== 'none')
  if (!finished.length && !hasCalls) {
    let canScan = deps.scansAvailable()
    let reason: string | undefined
    // The doors an allowance refusal offers (pricing, a sign-in, a plotted handle) ride with the look, so it is never a dead end.
    let next: { label: string; href: string }[] | undefined
    let pay: { answers: number; have: number } | undefined
    if (!canScan) reason = 'Scans are not switched on on this server. One pasted post still works.'
    else if (row?.isProtected) {
      canScan = false
      reason = `@${handle}'s posts are protected, so they cannot be read.`
    } else if (missingRemembered(row, nowMs)) {
      // X said there is no such account, and the press answers that from memory for a day: the look says it first.
      canScan = false
      reason = missingWords(handle)
      next = MISSING_NEXT
    } else if (q.requester && deps.allowance) {
      try {
        const a = await deps.allowance(q.requester, nowMs, { handle, symbol, ...(q.ipHash ? { ipHash: q.ipHash } : {}) })
        if (!a.ok) {
          // A scan the wallet can pay for is still a scan that can run: the button stays, and the reason names the price.
          if (a.over !== 'pay') canScan = false
          reason = a.reason
          next = a.next
          pay = a.pay
        }
      } catch {
        /* the scan route will word it */
      }
    }
    // TOO LITTLE PRICE HISTORY (squad scan-gtm): the press refuses a scan on a market with fewer than MIN_HISTORY_CANDLES
    // daily candles (lib/called-it/market historyFor), so the look says it first, in the press's own words and with its
    // doors (no pricing: paying does not add price history). The same candles the record draws are counted. A read
    // that failed says nothing here: the press says it, and nothing is spent.
    if (canScan) {
      let daily: Candle[] | null = null
      try {
        daily = await deps.candles(symbol)
      } catch {
        daily = null
      }
      if (daily && daily.length > 0 && historyTooThin(daily)) {
        const thin = thinHistory(symbol, daily.length)
        if (thin) {
          canScan = false
          reason = thin.reason
          next = [...thin.next, ...scanNext(handle, symbol)]
          pay = undefined
        }
      }
    }
    if (canScan && scan?.status === 'failed' && scan.note) reason = `The last scan did not finish (${scan.note.replace(/^Stopped: /, '').replace(/\.$/, '')}). It can run again.`
    return { http: 200, body: reason ? { status: 'unscanned', handle, symbol, canScan, reason, ...(next?.length ? { next } : {}), ...(pay ? { pay } : {}) } : { status: 'unscanned', handle, symbol, canScan } }
  }

  let candles: Candle[] | null
  const coverage = coverageOf(finished)
  try {
    candles = await deps.candles(symbol, coverage?.from)
  } catch {
    return chartRefused(symbol)
  }
  if (!candles || candles.length === 0) return noChart(symbol)

  const fromMs = candles[0].t * 1000
  let cached: Awaited<ReturnType<StoreApi['postsFor']>>
  try {
    // From the chart's first bar, or from where the scans began when that is earlier (a young market): a call the scan
    // found from before the first close cannot be pinned, and the record says how many there are instead of losing them.
    cached = await deps.store.postsFor(handle, Math.min(fromMs, ...finished.map((f) => f.windowFrom)))
  } catch {
    return recordNotLoaded(handle, symbol)
  }
  const byPost = new Map(usable.map((l) => [l.postId, l]))
  // A post that failed to parse once is still to label (review R11b): the UI offers to finish it.
  const anyLabel = new Set(labels.filter((l) => l.model !== 'unparsed-1').map((l) => l.postId))
  const posts: LabeledPost[] = []
  for (const p of cached) {
    // A post whose author is not the handle's current owner is not this account's (the handle changed hands, review R9).
    const author = (p as { xUserId?: string | null }).xUserId ?? null
    if (author && row?.xUserId && author !== row.xUserId) continue
    const l = byPost.get(p.id)
    if (l) posts.push({ ...p, label: { stance: l.stance, conviction: l.conviction, quote: l.quote, target: l.target ?? null }, origin: l.origin })
  }
  // Supply is read only when some call names a market cap (one cached request a day per symbol).
  let supply: number | null = null
  if (deps.supply && posts.some((p) => p.label.stance !== 'none' && p.label.target && parseTargetSpan(p.label.target)?.unit === 'mcap')) {
    try {
      supply = await deps.supply(symbol, candles[candles.length - 1].c)
    } catch {
      supply = null
    }
  }
  const profile: XProfile = row ? { handle, name: row.name, avatarUrl: row.avatarUrl, followers: row.followers, blue: row.blue, xUserId: row.xUserId } : { handle, name: handle, avatarUrl: null, followers: null, blue: false, xUserId: null }
  const record = buildRecord({
    handle,
    symbol,
    side,
    profile,
    verified: verifiedOf(row),
    posts,
    candles,
    nowMs,
    scannedAt: finished.length ? Math.max(...finished.map((f) => f.finishedAt)) : null,
    // What THIS symbol's scans read (review R8), not every post cached for the handle on any market.
    postsRead: coverage?.postsRead ?? 0,
    scanned: finished.length > 0,
    coverage,
    supply,
    pins,
  })
  if (deps.refreshGone && record.calls.length) {
    const ids = record.calls.map((c) => c.postId)
    const refresh = deps.refreshGone
    try {
      const { after } = await import('next/server')
      after(() => refresh(ids).catch(() => undefined))
    } catch {
      /* outside a request (a script): skip */
    }
  }
  // Posts kept but not yet labeled for this symbol (a scan that ran out of time): the UI offers to finish them, free.
  // The window is the one a scan labels in (lib/called-it/scan runScan `windowFrom`): a year, or as far back as a
  // finished scan of this pair read. A deep read's older posts are counted too, so the page offers to finish them.
  const winFrom = Math.max(fromMs, Math.min(scanWindowFrom(nowMs), ...finished.map((f) => f.windowFrom)))
  // Only a post a scan may label (scanMayLabel): a post somebody pasted on another market is never labeled here by a
  // finish, so counting it offered a "Finish" that could not finish.
  const unlabeled = cached.filter((p) => p.postedAt >= winFrom && !anyLabel.has(p.id) && scanMayLabel(p)).length
  return { http: 200, body: unlabeled > 0 ? { status: 'ready', record, unlabeled } : { status: 'ready', record } }
}
