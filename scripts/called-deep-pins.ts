// Pins for THE DEEP SETTING of a Called it scan (2026-12-07): the whole year under 800 posts for an account Nate is
// about to write to, where the ordinary scan stops at 150 posts. Pure and in-memory: no network, no database.
// Since 2026-12-08: ONE YEAR FOR ALL (the deep window is the ordinary year; it was two for a day), and THE ADMIN'S
// SCANS: the one way the site reaches that setting (POST /api/x/scan from a wallet session on the admin list: its first
// scan of a pair, and `replot: true` on a plotted one), and the "fresh" rule that used to answer every backfill with
// the old record.
// Since 2026-12-08, later that day: 800 POSTS FOR EVERYONE (Nate: "Raise to 800"). The ordinary cap is the deep cap,
// so the scans these pins backfill are run under the OLD cap of 150 (underOldCap), as the records plotted before were;
// and a large scan's labels are finished by the press that started it (use-record finishLabels).
//   npx tsx scripts/called-deep-pins.ts            (npm run pins:called-deep)
//   BASE=http://localhost:PORT npx tsx scripts/called-deep-pins.ts   (adds the served check)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEEP_SCAN_MAX_DAYS, DEEP_SCAN_MAX_POSTS, DEEP_SCAN_POST_CAP, DEEP_SCAN_WINDOW_DAYS, SCAN_POST_CAP, SCAN_WINDOW_DAYS, cleanDeep, type ScanRow, type StoredLabel, type XPost, type XProfile, type XSearchQuery, type XSource } from '../lib/called-it/spec'
import type { Candle } from '../lib/charts'
import { DEEP_SCAN, deepFromMs, deepLeft, deepPlan, reachOf, replotOfferFor, runScan, withReplot, type ScanDeps, type StoreApi } from '../lib/called-it/scan'
import { coverageOf, readRecord, type RecordDeps } from '../lib/called-it/record'
import { allowanceFor, maxScanCostUsd } from '../lib/called-it/budget'
import { FINISH_PASSES, asRecordResponse, asReplotOffer, finishLabels, finishNote, plotStatus, scanTail } from '../lib/called-it/use-record'
import type { CalledRecord, RecordResponse } from '../lib/called-it/spec'
import { parseBatchArgs, pairsThatFit, DEEP_PASS_MS } from './called-batch-scan'
import { FIXTURE_HANDLE } from '../lib/called-it/fixture'

type Check = (name: string, ok: boolean, extra?: string) => void

const DAY = 86_400_000
/** The cap every scan had until 2026-12-08. A record plotted under it is what a replot backfills. */
const OLD_CAP = 150
/** Run one ordinary scan as it ran before the cap was raised (env XCALLS_SCAN_POST_CAP, read at the ask; put back after). */
async function underOldCap<T>(run: () => Promise<T>): Promise<T> {
  const prev = process.env.XCALLS_SCAN_POST_CAP
  process.env.XCALLS_SCAN_POST_CAP = String(OLD_CAP)
  try {
    return await run()
  } finally {
    if (prev === undefined) delete process.env.XCALLS_SCAN_POST_CAP
    else process.env.XCALLS_SCAN_POST_CAP = prev
  }
}
const HANDLE = 'deep_double'
const PROFILE: XProfile = { handle: HANDLE, name: 'Deep Double', avatarUrl: null, followers: 9000, blue: false, xUserId: '4242' }

/** A post whose id carries its own time, as X's do. */
function post(daysAgo: number, nowMs: number, seq = 0): XPost {
  const postedAt = Math.floor(nowMs / DAY) * DAY - daysAgo * DAY + 12 * 3_600_000 + seq * 1000
  const id = ((BigInt(postedAt) - BigInt(1288834974657)) << BigInt(22)).toString()
  return { id, handle: HANDLE, text: `$BTC goes much higher from here, buying more (${daysAgo}d)`, postedAt, likes: 10, replies: 0, reposts: 0, isReply: false, source: 'x-api' }
}

type Row = ScanRow & { requestedBy: string; isInternal: boolean; windowFrom: number; windowTo: number; truncated: boolean; oldestPostAt: number | null; reservedUsd: number }

class Mem {
  posts = new Map<string, XPost>()
  labels = new Map<string, StoredLabel>()
  scans: Row[] = []
  postCaps: number[] = []
  seq = 0
  async getHandle() {
    return { ...PROFILE, isProtected: false, claimedXUserId: null, claimedAt: null, readAt: Date.now(), hiddenAt: null, missingAt: null }
  }
  async saveProfile() {}
  async markMissing() {}
  async markProtected() {}
  async savePosts(ps: readonly XPost[]) {
    for (const p of ps) this.posts.set(p.id, p)
  }
  async postsFor(h: string, fromMs: number) {
    return [...this.posts.values()].filter((p) => p.handle === h && p.postedAt >= fromMs).sort((a, b) => a.postedAt - b.postedAt)
  }
  async newestPostId() {
    return null
  }
  async labelsFor(_h: string, sym: string) {
    return [...this.labels.values()].filter((l) => l.symbol === sym)
  }
  async saveLabels(ls: readonly StoredLabel[]) {
    for (const l of ls) this.labels.set(`${l.postId}:${l.symbol}`, l)
  }
  async latestScan(h: string, sym: string) {
    const rows = this.scans.filter((s) => s.handle === h && s.symbol === sym)
    return rows.length ? { ...rows[rows.length - 1] } : null
  }
  async finishedScans(h: string, sym: string) {
    return this.scans.filter((s) => s.handle === h && s.symbol === sym && s.status === 'done').map((s) => ({ id: s.id, windowFrom: s.windowFrom, windowTo: s.windowTo, finishedAt: s.finishedAt ?? s.startedAt, postsRead: s.postsRead, truncated: s.truncated, oldestPostAt: s.oldestPostAt }))
  }
  async startScan(): Promise<never> {
    throw new Error('unused')
  }
  async openScan<A extends { ok: boolean }>(r: { handle: string; symbol: string; requestedBy: string; isInternal: boolean; windowFrom: number; windowTo: number; reserveUsd: number; freshAfterMs?: number; decide: (c: { spentTodayUsd: number; scansToday: number; lookupsToday: number; paidSpentTodayUsd: number; paidScansToday: number; answers: number }) => A }) {
    // As the real store (openScan, under its lock): a finished scan of this pair that ended at or after `freshAfterMs` answers for the ask.
    const fresh = r.freshAfterMs === undefined ? null : [...this.scans].reverse().find((x) => x.handle === r.handle && x.symbol === r.symbol && x.status === 'done' && (x.finishedAt ?? 0) >= r.freshAfterMs!)
    if (fresh) return { kind: 'fresh' as const, scan: { ...fresh } }
    const allowance = r.decide({ spentTodayUsd: 0, scansToday: 0, lookupsToday: 0, paidSpentTodayUsd: 0, paidScansToday: 0, answers: 0 })
    this.postCaps.push((allowance as unknown as { postCap?: number }).postCap ?? -1)
    if (!allowance.ok) return { kind: 'refused' as const, allowance }
    const row: Row = { id: `scan${++this.seq}`, handle: r.handle, symbol: r.symbol, status: 'running', postsRead: 0, callsFound: 0, costUsd: 0, note: null, startedAt: Date.now(), finishedAt: null, requestedBy: r.requestedBy, isInternal: r.isInternal, windowFrom: r.windowFrom, windowTo: r.windowTo, truncated: false, oldestPostAt: null, reservedUsd: r.reserveUsd }
    this.scans.push(row)
    return { kind: 'opened' as const, scan: { ...row } }
  }
  async updateScan(id: string, patch: Record<string, unknown>) {
    const s = this.scans.find((x) => x.id === id)!
    const { finished, ...rest } = patch
    Object.assign(s, rest)
    if (finished) s.finishedAt = Date.now()
  }
  async openFinish() {
    return { kind: 'opened' as const, id: `finish${++this.seq}` }
  }
  async closeFinish() {}
}

/** X, as a list of posts: answers the asset phase only, newest first, and stops at the cap like the real source. */
class FakeX implements XSource {
  readonly name = 'x-api' as const
  searches: XSearchQuery[] = []
  lastStop: 'cap' | null = null
  constructor(private all: XPost[]) {}
  async profile() {
    return PROFILE
  }
  async search(q: XSearchQuery) {
    this.lastStop = null
    if (!q.terms.some((t) => t.startsWith('$'))) return { posts: [], readCount: 0, costUsd: 0, truncated: false }
    this.searches.push(q)
    const inWindow = this.all.filter((p) => p.postedAt >= q.fromMs && p.postedAt < q.toMs).sort((a, b) => b.postedAt - a.postedAt)
    const posts = inWindow.slice(0, q.cap)
    const truncated = inWindow.length > posts.length
    if (truncated) this.lastStop = 'cap'
    return { posts, readCount: posts.length, costUsd: posts.length * 0.005, truncated }
  }
}

const label: ScanDeps['label'] = async (posts) => ({ labels: posts.map((p) => ({ postId: p.id, label: { stance: 'bull' as const, conviction: 2 as const, quote: 'goes much higher from here' } })), unlabeled: [], model: 'pin' })
const deps = (store: Mem, source: XSource, over: Partial<ScanDeps> = {}): ScanDeps => ({ store: store as unknown as StoreApi, source, label, allowance: async () => ({ ok: true, scansLeft: 1, postCap: SCAN_POST_CAP, usdLeft: 100, charge: 0 }), now: Date.now, market: async () => ({ ok: true as const, symbol: 'BTC' }) as never, ...over })
const ask = (over: Record<string, unknown> = {}) => ({ handle: HANDLE, symbol: 'BTC', requester: 'ip:outreach-batch', internal: true, ...over })
const DEEP = { windowDays: DEEP_SCAN_WINDOW_DAYS, postCap: DEEP_SCAN_POST_CAP }

function candles(nowMs: number, days: number): Candle[] {
  const today = Math.floor(nowMs / DAY) * DAY
  return Array.from({ length: days }, (_, i) => {
    const k = days - 1 - i
    const c = 100 + (days - k) * 0.5
    return { t: (today - k * DAY) / 1000, o: c, h: c * 1.01, l: c * 0.99, c, v: 1 }
  })
}

export function calledDeepPins(check: Check): void {
  const now = Date.UTC(2026, 11, 7, 10)
  const day0 = Math.floor(now / DAY) * DAY
  const deepFrom = day0 - 365 * DAY

  // ONE YEAR FOR ALL (Nate, 2026-12-08): the deep window is the ordinary year, and no setting reads past it.
  check('deep: the setting is one year and 800 posts, $4.01 at worst', DEEP_SCAN_WINDOW_DAYS === 365 && DEEP_SCAN_WINDOW_DAYS === SCAN_WINDOW_DAYS && DEEP_SCAN_POST_CAP === 800 && Math.abs(maxScanCostUsd(DEEP_SCAN_POST_CAP) - 4.01) < 1e-9)
  // RE-PINNED 2026-12-08 (Nate: "Raise to 800"): it pinned the ordinary cap at 150. Every scan reads up to 800 posts now.
  check('deep: every scan reads a year under 800 posts, $4.01 at worst: the ordinary cap is the deep cap', SCAN_WINDOW_DAYS === 365 && SCAN_POST_CAP === 800 && DEEP_SCAN_POST_CAP === SCAN_POST_CAP && Math.abs(maxScanCostUsd(SCAN_POST_CAP) - 4.01) < 1e-9)
  // The free pool holds a whole worst case back, so at 800 posts a $5 day rests once about a dollar is spent, and says so truthfully.
  {
    const base = { requester: 'w:0xabc', scansToday: 0, capUsd: 5, postCap: SCAN_POST_CAP, handle: 'somebody', symbol: 'BTC', env: {} }
    const open = allowanceFor({ ...base, spentTodayUsd: 0.99 })
    const rest = allowanceFor({ ...base, spentTodayUsd: 1 })
    check(
      'cap 800 pool: a free scan starts only while the day\'s pool can pay a whole 800-post scan ($4.01 of $5), and the refusal no longer says the house "has spent" the pool',
      open.ok && !rest.ok && rest.over === 'house' && /what is left of the house's \$5\.00 a day for them cannot cover a whole scan/.test(rest.reason) && !/has spent its/.test(rest.reason),
      rest.ok ? 'ok' : rest.reason,
    )
  }
  check('deep: no setting reads past a year, and none past the outer cap of posts', DEEP_SCAN_MAX_DAYS === 365 && cleanDeep({ windowDays: 99_999, postCap: 99_999 })?.windowDays === 365 && cleanDeep({ windowDays: 730, postCap: 800 })?.windowDays === 365 && cleanDeep({ windowDays: 99_999, postCap: 99_999 })?.postCap === DEEP_SCAN_MAX_POSTS)
  check('deep: nonsense is not a setting', cleanDeep(undefined) === null && cleanDeep(true) === null && cleanDeep({ windowDays: 0, postCap: 800 }) === null && cleanDeep({ windowDays: 730, postCap: 5 }) === null && cleanDeep({ windowDays: 'x', postCap: 800 }) === null)

  const whole = { windowFrom: day0 - 365 * DAY, windowTo: now, truncated: false, oldestPostAt: null }
  const cut = { windowFrom: day0 - 365 * DAY, windowTo: now, truncated: true, oldestPostAt: day0 - 150 * DAY }
  check('deep plan: a pair never scanned reads the whole deep window', JSON.stringify(deepPlan([], deepFrom, now)) === JSON.stringify({ fromMs: deepFrom, toMs: now }))
  check('deep plan: a scan cut at its cap is backfilled from its oldest post', JSON.stringify(deepPlan([cut], deepFrom, now)) === JSON.stringify({ fromMs: deepFrom, toMs: day0 - 150 * DAY }))
  check('deep plan: a scan that read the whole year leaves nothing to read', deepPlan([whole], deepFrom, now) === null && deepPlan([{ ...whole, windowFrom: day0 - 395 * DAY, windowTo: now - 30 * DAY }], deepFrom, now) === null)
  check('deep plan: nothing to read once the reach is that old (a day of slack)', deepPlan([cut, { windowFrom: deepFrom + DAY / 2, windowTo: day0 - 150 * DAY, truncated: false, oldestPostAt: null }], deepFrom, now) === null)
  check('deep plan: a backfill cut at ITS cap is continued from its oldest post', deepPlan([cut, { windowFrom: deepFrom, windowTo: day0 - 150 * DAY, truncated: true, oldestPostAt: day0 - 300 * DAY }], deepFrom, now)?.toMs === day0 - 300 * DAY)
  check('deep plan: reach is the earliest moment read, as the record words it', reachOf([cut]) === coverageOf([{ ...cut, postsRead: 1 }])?.from && reachOf([]) === null)

  // ── the batch script ──
  const plain = parseBatchArgs(['list.csv'])
  const deep = parseBatchArgs(['list.csv', '--deep'])
  const own = parseBatchArgs(['list.csv', '--deep', '--deep-days=200', '--deep-posts=1200'])
  const far = parseBatchArgs(['list.csv', '--deep', '--deep-days=1000'])
  check('batch: deep is off unless asked for', !('error' in plain) && plain.deep === null)
  check('batch: --deep is the spec setting', !('error' in deep) && deep.deep?.windowDays === 365 && deep.deep.postCap === 800)
  check('batch: --deep-days and --deep-posts change it, and no number of days reads past a year', !('error' in own) && own.deep?.windowDays === 200 && own.deep.postCap === 1200 && !('error' in far) && far.deep?.windowDays === 365)
  check('batch: a deep number without --deep is an error, never a silent ordinary run', 'error' in parseBatchArgs(['list.csv', '--deep-posts=1200']) && 'error' in parseBatchArgs(['list.csv', '--deep', '--deep-days=two']))
  check('batch: --deep --apply still needs --max-usd', 'error' in parseBatchArgs(['list.csv', '--deep', '--apply']))
  check('batch: pairs fit in order, each at its own worst case', pairsThatFit([4.01, 4.77, 4.01], 10) === 2 && pairsThatFit([4.01], 4) === 0 && pairsThatFit([], 5) === 0 && pairsThatFit([4.01, 4.01], 8.02) === 2)
  check('batch: one deep pass ends before the store would retire its row as dead (2 min)', DEEP_PASS_MS < 120_000)

  // ── nobody but the script can ask for it ──
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
  const route = read('app/api/x/scan/route.ts')
  // THE ONE DOOR ON THE SITE (2026-12-08): an admin session. The route hands runScan the deep setting in exactly one
  // place, under a switch that is only ever true for a wallet session on the admin list: its replot (a flag already
  // refused 403 for everyone else), or its first scan of a pair.
  const gate = route.indexOf('if (replot && !admin) {')
  const call = route.indexOf('runScan({')
  check(
    'deep: the scan route passes the deep setting only for an admin session (its replot, refused 403 for anyone else before runScan, and its first scan of a pair)',
    gate > 0 && call > gate && /const owner = await payerOf\(\)\n\s*const admin = isAdminAddress\(owner\)\n\s*const replot = body\.replot === true/.test(route) && /if \(replot && !admin\) \{\s*return json\([^\n]+, 403\)/.test(route) &&
      /let fullYear = replot\n\s*if \(admin && !replot\) \{\s*try \{\s*fullYear = \(await finishedScans\(handle, sym\)\)\.length === 0\s*\} catch \{\s*fullYear = false\s*\}\s*\}/.test(route) && (route.match(/fullYear = /g) ?? []).length === 3 &&
      (route.match(/\bdeep:/g) ?? []).length === 1 && /\.\.\.\(fullYear \? \{ deep: DEEP_SCAN \} : \{\}\)/.test(route) && /import \{ isAdminAddress \} from '@\/lib\/admin'/.test(route),
  )
  check('deep: the site\'s replot reads with the house setting, the batch\'s default', DEEP_SCAN.windowDays === DEEP_SCAN_WINDOW_DAYS && DEEP_SCAN.postCap === DEEP_SCAN_POST_CAP)
  {
    const now = Date.UTC(2026, 11, 8, 15)
    const from = deepFromMs(now)
    check('replot: a record is offered the read back a year while its scans stop short of it, and never once they reach it (deepPlan\'s own rule)', from === Date.UTC(2026, 11, 8) - 365 * DAY && deepLeft(now - 150 * DAY, now) && deepLeft(from + 2 * DAY, now) && !deepLeft(now - 365 * DAY, now) && !deepLeft(from - 40 * DAY, now) && !deepLeft(from, now) && !deepLeft(from + DAY / 2, now) && !deepLeft(Number.NaN, now) && deepLeft(now - 150 * DAY, now) === !!deepPlan([{ windowFrom: now - 365 * DAY, windowTo: now, truncated: true, oldestPostAt: now - 150 * DAY }], from, now))
  }
  const page = read('app/x/[handle]/[symbol]/page.tsx')
  check(
    'replot: the record page mounts the control only for a wallet session on the admin list, decided on the server',
    /const admin = record\.scanned && isAdminAddress\(await getSessionAddress\(\)\.catch\(\(\) => null\)\)/.test(page) && /const replot = admin && reach !== null && deepLeft\(reach, Date\.now\(\)\) && \(/.test(page) && (page.match(/<AdminReplot /g) ?? []).length === 1 && page.indexOf('<AdminReplot ') > page.indexOf('const replot = admin &&') && !/^'use client'/.test(page),
  )
  const control = read('components/called/AdminReplot.tsx')
  check(
    'replot: the control never decides who is an admin, sends the flag on ONE ask, and finishes labels with ordinary asks',
    !/isAdminAddress|OWNER_WALLETS|lib\/admin/.test(control) && (control.match(/await ask\(true\)/g) ?? []).length === 1 && /replot \? \{ handle, sym: symbol, replot: true \} : \{ handle, sym: symbol \}/.test(control) && /beginScan\(handle, symbol\)/.test(control) && /endScan\(handle, symbol\)/.test(control),
  )
  check('replot: it starts by itself only on the door\'s own Plot press (a fresh mark for this pair, read once)', /if \(!auto\) return/.test(control) && /plotIntentMatches\(raw, handle, symbol, Date\.now\(\)\)\) window\.sessionStorage\.removeItem\(PLOT_INTENT_KEY\)/.test(control) && /if \(raw\) void start\(\)/.test(control))
  const door = read('components/called/HandleDoor.tsx')
  check('replot: an "Already plotted" chip leaves no mark (a tap opens the record and starts nothing)', /if \(variant === 'page' && mark\) \{/.test(door) && /go\(p\.handle, side, symbol \? sym : \(p\.symbol \?\? sym\), undefined, false\)/.test(door) && /go\(handle, side, sym\)\n/.test(door))
  const batch = read('scripts/called-batch-scan.ts')
  check('deep: the batch keeps its fences (dry run by default, --max-usd, internal runs, the host check)', /internal: !args\.publicRun/.test(batch) && !/internal: false/.test(batch) && /if \(args\.deep\) return deepBatch/.test(batch) && /--host-ok=/.test(batch))
  check('deep: after its one deep pass a pair is only finished by ordinary asks (a pass cut at its cap is never repeated in the same run)', (batch.match(/pass\(true\)/g) ?? []).length === 1 && /at = await pass\(false\)/.test(batch))
}

/**
 * THE ADMIN'S REPLOT FROM THE CHART (2026-12-08). The record page had the control; the chart (/t/<SYM>?x=<handle>) had
 * none, so "pressing Plot again" there showed the same record. The chart draws its control from an OFFER the server
 * puts on the record, and the server puts it there only for a wallet session on the admin list.
 */
export function chartReplotPins(check: Check): void {
  const now = Date.UTC(2026, 11, 8, 12)
  const day0 = Math.floor(now / DAY) * DAY
  const rec = (over: Partial<Pick<CalledRecord, 'scanned' | 'scannedAt' | 'coverage'>> = {}) => ({ scanned: true, scannedAt: now - 3_600_000, coverage: { from: now - 150 * DAY, to: now, postsRead: 144, truncated: true }, ...over })
  const offer = replotOfferFor(rec(), now)
  check(
    'chart replot offer: a record that stops short of the year is offered the read back to the year\'s start, with the pass\'s cap and its worst cost',
    !!offer && offer.reach === now - 150 * DAY && offer.from === day0 - 365 * DAY && offer.from === deepFromMs(now) && offer.postCap === DEEP_SCAN_POST_CAP && Math.abs(offer.maxUsd - maxScanCostUsd(DEEP_SCAN_POST_CAP)) < 1e-9 && offer.stale === false,
    JSON.stringify(offer),
  )
  check('chart replot offer: a record scanned more than a day ago says so (the press reads the newer posts first)', replotOfferFor(rec({ scannedAt: now - 2 * DAY }), now)?.stale === true && replotOfferFor(rec({ scannedAt: now - DAY + 60_000 }), now)?.stale === false)
  check(
    'chart replot offer: none once the scans reach the year\'s start, for a record nobody scanned, or with no coverage',
    replotOfferFor(rec({ coverage: { from: deepFromMs(now) + DAY / 2, to: now, postsRead: 400, truncated: false } }), now) === null && replotOfferFor(rec({ scanned: false }), now) === null && replotOfferFor(rec({ coverage: null }), now) === null,
  )
  const ready = { status: 'ready', record: rec() as unknown as CalledRecord } as RecordResponse
  const whole = { status: 'ready', record: rec({ coverage: { from: deepFromMs(now), to: now, postsRead: 400, truncated: false } }) as unknown as CalledRecord } as RecordResponse
  const refusal: RecordResponse = { status: 'refused', reason: 'no', next: [] }
  const forAdmin = withReplot(ready, true, now)
  check(
    'chart replot offer: only an admin\'s answer carries it. Anyone else\'s goes out as it came, and so does an answer with nothing to replot',
    withReplot(ready, false, now) === ready && !('replot' in withReplot(ready, false, now)) && forAdmin.status === 'ready' && forAdmin.replot?.reach === now - 150 * DAY && withReplot(whole, true, now) === whole && withReplot(refusal, true, now) === refusal,
  )

  // The browser reads the offer whole or not at all.
  const good = { reach: now - 150 * DAY, from: deepFromMs(now), stale: true, postCap: 800, maxUsd: 4.01 }
  check(
    'chart replot offer (client): read whole, or not at all (a missing part, a string, a start that is not before the reach)',
    JSON.stringify(asReplotOffer(good)) === JSON.stringify(good) && asReplotOffer({ ...good, maxUsd: undefined }) === null && asReplotOffer({ ...good, reach: '1' }) === null && asReplotOffer({ ...good, stale: 'yes' }) === null && asReplotOffer({ ...good, from: good.reach }) === null && asReplotOffer(null) === null && asReplotOffer('replot') === null,
  )
  const full = { handle: 'saylor', symbol: 'BTC', calls: [], words: { headline: 'h', standing: 's' }, tally: {}, bySide: {}, profile: {}, scanned: true }
  const parsed = asRecordResponse({ status: 'ready', record: full, replot: good })
  const plain = asRecordResponse({ status: 'ready', record: full })
  const junk = asRecordResponse({ status: 'ready', record: full, replot: { reach: 1 } })
  check('chart replot offer (client): a record answer keeps a sound offer, and one without (or with junk) has none', parsed?.status === 'ready' && parsed.replot?.postCap === 800 && plain?.status === 'ready' && !('replot' in plain) && junk?.status === 'ready' && !('replot' in junk))

  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
  const recordRoute = read('app/api/x/record/route.ts')
  const scanRoute = read('app/api/x/scan/route.ts')
  check(
    'chart replot source (server): the look adds the offer only for the SIWE wallet of an admin, read only when there is something to offer, and never caches the answer',
    /const admin = body\.status === 'ready' && replotOfferFor\(body\.record, Date\.now\(\)\) !== null && isAdminAddress\(await payerOf\(\)\.catch\(\(\) => null\)\)/.test(recordRoute) && /NextResponse\.json\(withReplot\(body, admin\), \{ status: http, headers: \{ 'cache-control': 'no-store' \} \}\)/.test(recordRoute) && (recordRoute.match(/withReplot\(/g) ?? []).length === 1,
  )
  check(
    'chart replot source (server): the answer after a scan carries it for the same admin check the scan itself used, and for nobody by default',
    /async function recordAfter\(q: [^)]*\}, admin = false\)/.test(scanRoute) && /return json\(withReplot\(body, admin\), http\)/.test(scanRoute) && /const admin = isAdminAddress\(owner\)/.test(scanRoute) && /return recordAfter\(\{ handle, symbol: sym, side: body\.side, requester \}, admin\)\s*\n\}/.test(scanRoute) && /if \(handle === FIXTURE_HANDLE\) return recordAfter\(\{ handle, symbol: sym, side: body\.side, requester \}\)/.test(scanRoute),
  )
  const panel = read('components/called/CallsPanel.tsx')
  const store = read('lib/called-it/use-record.ts')
  check(
    'chart replot source (panel): the control is drawn only from the server\'s offer; the panel never asks who is an admin',
    /\{replotOffer \? \(\s*<p className="xcc__line" role="status" data-admin-replot="">/.test(panel) && (panel.match(/data-admin-replot/g) ?? []).length === 1 && /onClick=\{\(\) => void replot\(\)\}/.test(panel) && !/isAdminAddress|lib\/admin|ADMIN_WALLETS/.test(panel) && !/isAdminAddress|lib\/admin|ADMIN_WALLETS/.test(store),
  )
  check(
    'chart replot source (store): no offer, no press; the flag rides on ONE ask, the asks around it are ordinary, and the offer leaves with the record or with a refusal',
    /if \(!plot \|\| !symbol \|\| scanning \|\| !replotOffer \|\| !get\(\)\.record\) return/.test(store) && (store.match(/\.\.\.\(flag \? \{ replot: true \} : \{\}\)/g) ?? []).length === 1 && (store.match(/\{ replot: true \}/g) ?? []).length === 1 && (store.match(/await pass\(true\)/g) ?? []).length === 1 && /answer = await pass\(false\)/.test(store) && /finishLabels\(a, \(\) => post\(false\)/.test(store) &&
      /replotOffer: body\.status === 'ready' \? \(body\.replot \?\? null\) : null/.test(store) && (store.match(/replotOffer: null/g) ?? []).length >= 5 && /answer\?\.status === 'refused'\) set\(\{ note: answer\.reason, payOffer: null, noteNext: safeNexts\(answer\.next\), replotOffer: null \}\)/.test(store),
  )
}

export async function calledDeepPinsAsync(check: Check): Promise<void> {
  // The batch's requester is a guest, and a guest has no free scan unless the run's environment gives it some.
  const prev = process.env.XCALLS_GUEST_SCANS
  process.env.XCALLS_GUEST_SCANS = '9'
  try {
    await deepScanPins(check)
    await finishPins(check)
  } finally {
    if (prev === undefined) delete process.env.XCALLS_GUEST_SCANS
    else process.env.XCALLS_GUEST_SCANS = prev
  }
}

/**
 * 800 FOR EVERYONE (2026-12-08): one request labels about half of a full scan, so the press that started the scan
 * finishes the labels itself with ordinary asks (use-record finishLabels), on the record page and on the chart.
 */
async function finishPins(check: Check): Promise<void> {
  const ready = (unlabeled: number): RecordResponse => (unlabeled ? { status: 'ready', record: {} as CalledRecord, unlabeled } : { status: 'ready', record: {} as CalledRecord })
  const run = async (first: RecordResponse, answers: (RecordResponse | null)[], passes?: number) => {
    const said: number[] = []
    let asks = 0
    const last = await finishLabels(first, async () => answers[asks++] ?? null, (left) => said.push(left), passes)
    return { last, asks, said }
  }
  const whole = await run(ready(500), [ready(260), ready(20), ready(0)])
  check('finish: the press asks again until no post is left to label, and says how many are left each time', whole.asks === 3 && whole.last.status === 'ready' && !whole.last.unlabeled && whole.said.join() === '500,260,20', JSON.stringify(whole))
  const none = await run(ready(0), [ready(0)])
  check('finish: a scan that labeled everything asks nothing more', none.asks === 0 && none.said.length === 0)
  const stuck = await run(ready(90), [ready(90), ready(90), ready(90), ready(0)])
  check('finish: two asks in a row that label nothing end it (posts a model cannot label do not loop)', stuck.asks === 2 && stuck.last.status === 'ready' && stuck.last.unlabeled === 90, JSON.stringify(stuck))
  const refused = await run(ready(300), [ready(120), { status: 'refused', reason: 'no', next: [] }, ready(0)])
  check('finish: an answer that is not a record ends it, and the last record read stands (never a worse answer than the scan gave)', refused.asks === 2 && refused.last.status === 'ready' && refused.last.unlabeled === 120, JSON.stringify(refused))
  const silent = await run(ready(300), [null])
  check('finish: no answer ends it with the scan\'s own record', silent.asks === 1 && silent.last.status === 'ready' && silent.last.unlabeled === 300)
  const thrown = await finishLabels(ready(40), async () => { throw new Error('network') })
  check('finish: an ask that throws ends it quietly', thrown.status === 'ready' && thrown.unlabeled === 40)
  const bounded = await run(ready(10_000), Array.from({ length: 50 }, (_, k) => ready(9_999 - k)))
  check('finish: one press makes a bounded number of asks', bounded.asks === FINISH_PASSES && FINISH_PASSES === 12, String(bounded.asks))

  // The words while it runs: the read takes a minute; finishing a very active account's labels is said to take longer.
  const base = { plot: { handle: 'saylor' }, symbol: 'BTC', phase: 'settled' as const, response: null, record: null, scanning: true, progress: '' }
  check(
    'finish words: the running line says the posts left to label and that a very active account takes a few minutes; a plain read still says a minute',
    finishNote(260) === 'Labeling the posts it read, 260 to go' && scanTail(finishNote(260)) === 'A very active account takes a few minutes.' && scanTail('Read 42 posts') === 'It takes up to a minute.' && scanTail('') === 'It takes up to a minute.' &&
      plotStatus({ ...base, progress: finishNote(260) }).line === "Reading @saylor's posts about BTC. Labeling the posts it read, 260 to go. A very active account takes a few minutes." &&
      plotStatus({ ...base, progress: 'Read 42 posts' }).line === "Reading @saylor's posts about BTC. Read 42 posts. It takes up to a minute.",
    plotStatus({ ...base, progress: finishNote(260) }).line,
  )

  // Both presses finish, and a finishing ask never carries `pay` or a flag.
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
  const scanNow = read('components/called/ScanNow.tsx')
  const store = read('lib/called-it/use-record.ts')
  check(
    'finish source (record page): the Scan press finishes the labels with plain asks before it reloads onto the record',
    /if \(answer\.status === 'ready' && answer\.unlabeled\) await finishLabels\(answer, \(\) => post\(false\), \(left\) => setPhase\(\{ kind: 'scanning', note: finishNote\(left\) \}\)\)\s*\n[^\n]*\n\s*window\.location\.reload\(\)/.test(scanNow) && /const answer = await post\(pay\)/.test(scanNow) && /\{scanTail\(note\)\}/.test(scanNow),
  )
  check(
    'finish source (chart): the chart\'s scan finishes the labels the same way before the record is drawn, and stops when another plot is chosen',
    /if \(answer\?\.status === 'ready' && answer\.unlabeled && my === seq\) \{\s*answer = await finishLabels\(\s*answer,\s*async \(\) => \(my === seq \? asRecordResponse\(\(await post\(false\)\)\.body\) : null\),/.test(store) && /const \{ status, body \} = await post\(opts\?\.pay === true\)/.test(store),
  )
  // RE-PINNED 2026-12-08 (the chart's admin replot): the store now sends the flag, from the replot press alone (chartReplotPins
  // pins that one ask). The Scan press and its finishing asks still carry none: their body is built with `pay` only.
  check('finish source: a finishing ask is one ordinary scan request (the Scan press sends no replot flag, on the page or the chart)', !/replot/.test(scanNow) && /const post = \(pay: boolean\) => getJson\('\/api\/x\/scan', \{[^\n]*\.\.\.\(pay \? \{ pay: true \} : \{\}\) \}\) \}\)/.test(store))
}

async function deepScanPins(check: Check): Promise<void> {
  const now = Date.now()
  const day0 = Math.floor(now / DAY) * DAY
  const deepFrom = day0 - 365 * DAY
  // A prolific account: one post every 2 days for three years (182 inside the year, more than the old cap of 150).
  const all = Array.from({ length: 548 }, (_, k) => post(k * 2 + 1, now))

  // 1. A pair never scanned: the whole deep window under the deep cap.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    const row = store.scans[0]
    const q = x.searches[0]
    const inYear = all.filter((p) => p.postedAt >= deepFrom).length
    check('deep scan: a new pair is searched a year back, under the deep cap', out.kind === 'done' && q?.fromMs === deepFrom && q.cap === DEEP_SCAN_POST_CAP && Math.abs(q.toMs - now) < 5000, JSON.stringify(q))
    check('deep scan: the row holds the deep worst case and the allowance is decided on the deep cap', row?.reservedUsd === maxScanCostUsd(DEEP_SCAN_POST_CAP) && store.postCaps[0] === DEEP_SCAN_POST_CAP, `${row?.reservedUsd} ${store.postCaps}`)
    check('deep scan: every post in the window is read and labeled, none older', row.postsRead === inYear && store.labels.size === inYear && inYear > OLD_CAP && all.length > inYear * 2, `${row.postsRead} ${store.labels.size} ${inYear}`)
    const again = await runScan(ask({ deep: DEEP }), deps(store, x))
    check('deep scan: asked again, there is nothing older to read and nothing is spent', again.kind === 'done' && x.searches.length === 1 && store.scans.length === 1)
  }

  // 1b. 800 FOR EVERYONE: an ordinary scan of that account reads its whole year now, and leaves nothing to backfill.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const out = await runScan(ask(), deps(store, x))
    const row = store.scans[0]
    const inYear = all.filter((p) => p.postedAt >= deepFrom).length
    check('cap 800: an ordinary scan asks under 800 posts and holds $4.01 back', out.kind === 'done' && x.searches[0]?.cap === 800 && row?.reservedUsd === maxScanCostUsd(800), `${x.searches[0]?.cap} ${row?.reservedUsd}`)
    check('cap 800: an account the old cap cut at five months is read for its whole year, uncut', row.postsRead === inYear && inYear > OLD_CAP && !row.truncated && store.labels.size === inYear, `${row.postsRead} ${inYear} ${row.truncated}`)
    const again = await runScan(ask({ deep: DEEP }), deps(store, x))
    check('cap 800: a replot of that record has nothing older to read', again.kind === 'done' && x.searches.length === 1 && store.scans.length === 1)
  }

  // 2. A pair an ordinary scan cut at the OLD cap (a record plotted before 2026-12-08): only the older stretch is read.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const first = await underOldCap(() => runScan(ask(), deps(store, x)))
    // The scan stopped at the old cap by itself (182 posts in the year, 150 read); cut it shorter by hand so the stretch to backfill is long.
    const r0 = store.scans[0]
    const cutByCap = r0.truncated && r0.postsRead === OLD_CAP
    const kept = [...store.posts.values()].sort((a, b) => b.postedAt - a.postedAt).slice(0, 20)
    const cutAt = kept[kept.length - 1].postedAt
    for (const p of [...store.posts.values()]) if (p.postedAt < cutAt) { store.posts.delete(p.id); store.labels.delete(`${p.id}:BTC`) }
    Object.assign(r0, { truncated: true, oldestPostAt: cutAt, postsRead: 20 })
    check('deep scan: a scan under the old cap of 150 asked for a year, and the cap stopped it short of the year', first.kind === 'done' && x.searches[0].fromMs === day0 - SCAN_WINDOW_DAYS * DAY && x.searches[0].cap === OLD_CAP && cutByCap)

    const before = coverageOf(await store.finishedScans(HANDLE, 'BTC'))
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    const q = x.searches[1]
    const row = store.scans[1]
    check('deep scan: a pair already scanned is backfilled: from the deep start up to the oldest post already read', out.kind === 'done' && q?.fromMs === deepFrom && q.toMs === cutAt && q.cap === DEEP_SCAN_POST_CAP, JSON.stringify(q))
    check('deep scan: the backfill row says what it read (its own window, never up to now)', row?.windowFrom === deepFrom && row.windowTo === cutAt && row.status === 'done' && !row.truncated)
    check('deep scan: no post is read twice', row.postsRead === all.filter((p) => p.postedAt >= deepFrom && p.postedAt < cutAt).length && row.postsRead > 100, String(row.postsRead))
    const after = coverageOf(await store.finishedScans(HANDLE, 'BTC'))
    check('deep scan: the record\'s coverage now starts a year back, whole and with no gap', before?.from === cutAt && before.truncated && after?.from === deepFrom && !after.truncated && !after.gap, JSON.stringify(after))
    check('deep scan: the older posts are labeled', [...store.posts.values()].every((p) => store.labels.has(`${p.id}:BTC`)) && store.posts.size > 120)
    // The pair was scanned a moment ago, so by the day-long rule it is "fresh": the store used to answer the backfill
    // with that record and nothing older was ever read (this double now answers `fresh` as the real store does).
    check('deep scan: a backfill is not answered by a record scanned inside the day', store.scans.length === 2 && x.searches.length === 2 && store.scans[0].finishedAt !== null && now - store.scans[0].finishedAt! < DAY)

    // The record of that pair: it asks for bars back to its coverage, and shows the calls from the start of the year.
    let askedFrom: number | undefined
    const recDeps: RecordDeps = { store: store as unknown as RecordDeps['store'], candles: async (_s, from) => ((askedFrom = from), candles(now, 800)), scansAvailable: () => true, now: Date.now, market: async () => ({ ok: true as const, symbol: 'BTC' }) as never }
    const rec = await readRecord({ handle: HANDLE, symbol: 'BTC' }, recDeps)
    const calls = rec.body.status === 'ready' ? rec.body.record.calls : []
    check('deep record: the candles are asked for back to where the scans reached', askedFrom === deepFrom, String(askedFrom))
    check('deep record: calls from the start of the year are on the record, and none from before it', calls.some((c) => c.postedAt < day0 - 350 * DAY) && calls.every((c) => c.postedAt >= deepFrom) && rec.body.status === 'ready' && rec.body.record.coverage?.from === deepFrom, `${calls.length}`)

    // An ordinary ask on a deep pair labels a post the deep pass had no time for, the oldest of the year included.
    const old = [...store.posts.values()].sort((a, b) => a.postedAt - b.postedAt)[0]
    store.labels.delete(`${old.id}:BTC`)
    const fin = await runScan(ask(), deps(store, x))
    check('deep scan: an ordinary ask finishes a deep pair\'s unlabeled posts, free, the oldest of the year included', fin.kind === 'done' && store.labels.has(`${old.id}:BTC`) && old.postedAt < day0 - 360 * DAY && x.searches.length === 2 && store.scans.length === 2)
  }

  // 3. A deep pass cut at ITS cap: the row says so, and the next run continues from there.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const small = { windowDays: 365, postCap: 30 }
    await runScan(ask({ deep: small }), deps(store, x))
    const r1 = store.scans[0]
    check('deep scan: a pass cut at its cap is marked, with the time it is complete from', r1.truncated && r1.postsRead === 30 && typeof r1.oldestPostAt === 'number')
    await runScan(ask({ deep: small }), deps(store, x))
    check('deep scan: the next pass continues below it', x.searches[1]?.toMs === r1.oldestPostAt && x.searches[1].fromMs === deepFrom && store.scans[1]?.windowTo === r1.oldestPostAt)
  }

  // 3b. The second of two presses: a backfill that finished after this request began answers for it (one press, one read).
  {
    const store = new Mem()
    const x = new FakeX(all)
    await underOldCap(() => runScan(ask(), deps(store, x)))
    let clock = Date.now()
    const frozen = deps(store, x, { now: () => clock })
    await runScan(ask({ deep: DEEP }), frozen)
    const reads = x.searches.length
    // Asked "before" that backfill finished (the clock is put back), with the plan a slow request would still hold.
    clock = store.scans[1].startedAt - 1
    const stale = store.finishedScans.bind(store)
    store.finishedScans = async (h: string, sym: string) => (await stale(h, sym)).slice(0, 1)
    const second = await runScan(ask({ deep: DEEP }), frozen)
    check('deep scan: a backfill that finished while a second press was on its way answers for it (no second read)', second.kind === 'done' && x.searches.length === reads && store.scans.length === 2, `${x.searches.length} ${store.scans.length}`)
  }

  // 3c. A deep ask on a pair with labels still to write reads the older stretch (and labels them all); it is not answered by a free finish.
  {
    const store = new Mem()
    const x = new FakeX(all)
    await underOldCap(() => runScan(ask(), deps(store, x)))
    const some = [...store.posts.values()][0]
    store.labels.delete(`${some.id}:BTC`)
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    check('deep scan: labels still to write do not stand in for the older read', out.kind === 'done' && x.searches.length === 2 && store.scans.length === 2 && store.labels.has(`${some.id}:BTC`) && [...store.posts.values()].every((p) => store.labels.has(`${p.id}:BTC`)))
    // The record counts what a finish would label. Ten days on, the year has moved and the oldest post the scan read
    // is older than a year: it is still one a finish labels (the scans' own window), so it is still counted.
    const old = [...store.posts.values()].sort((a, b) => a.postedAt - b.postedAt)[0]
    store.labels.delete(`${old.id}:BTC`)
    const later = Date.now() + 10 * DAY
    const recDeps: RecordDeps = { store: store as unknown as RecordDeps['store'], candles: async () => candles(later, 800), scansAvailable: () => true, now: () => later, market: async () => ({ ok: true as const, symbol: 'BTC' }) as never }
    const rec = await readRecord({ handle: HANDLE, symbol: 'BTC' }, recDeps)
    check('deep record: a post the scans read, older than a year by the day the record is opened, is still counted as to label', old.postedAt < later - 366 * DAY && old.postedAt >= deepFrom && rec.body.status === 'ready' && rec.body.unlabeled === 1, JSON.stringify(rec.body.status === 'ready' ? rec.body.unlabeled : rec.body.status))
  }

  // 4. The house's refusal still stands.
  {
    const store = new Mem()
    const x = new FakeX(all)
    store.openScan = (async () => ({ kind: 'refused' as const, allowance: { ok: false, over: 'pool', reason: 'Free scans are resting for today.', next: [{ label: 'x', href: '/x' }] } })) as never
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    check('deep scan: a refusal by the day\'s caps stops it before X is read', out.kind === 'refused' && x.searches.length === 0)
  }
}

/** Against a running server: the replot flag from a browser with no admin session runs nothing. */
export async function calledDeepPinsServed(check: Check, BASE: string): Promise<void> {
  const r = await fetch(`${BASE}/api/x/scan`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-yf-internal-run': '1' }, body: JSON.stringify({ handle: 'zz_pin_replot', sym: 'BTC', replot: true }) })
  const body = (await r.json().catch(() => null)) as { status?: string; reason?: string; next?: { href: string }[] } | null
  check('replot (served): the flag without an admin session is refused 403 in words, with a way on, and no scan row opens', r.status === 403 && body?.status === 'refused' && /admins/.test(body.reason ?? '') && /a year/.test(body.reason ?? '') && (body.next?.length ?? 0) > 0, `${r.status} ${JSON.stringify(body)}`)
  const row = await fetch(`${BASE}/api/x/record?handle=zz_pin_replot&sym=BTC`).then((x) => x.json()).catch(() => null) as { status?: string } | null
  check('replot (served): the refused pair is still unscanned', row?.status === 'unscanned', JSON.stringify(row))
  // The chart's control comes from an offer on the record. A look with no session never carries one.
  const look = (await fetch(`${BASE}/api/x/record?handle=${FIXTURE_HANDLE}&sym=BTC`).then((x) => x.json()).catch(() => null)) as Record<string, unknown> | null
  check('chart replot (served): a record read with no admin session carries no replot offer', look?.status === 'ready' && !('replot' in look), JSON.stringify(look).slice(0, 200))
}

if (process.argv[1]?.endsWith('called-deep-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    calledDeepPins(check)
    chartReplotPins(check)
    await calledDeepPinsAsync(check)
    if (process.env.BASE) await calledDeepPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} called-it deep pins failed` : `\nall ${n} called-it deep pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
