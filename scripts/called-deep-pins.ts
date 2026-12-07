// Pins for THE DEEP SETTING of a Called it scan (2026-12-07): two years and 800 posts for an account Nate is about
// to write to, where the ordinary scan stops at a year and 150 posts. Pure and in-memory: no network, no database.
//   npx tsx scripts/called-deep-pins.ts            (npm run pins:called-deep)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEEP_SCAN_MAX_DAYS, DEEP_SCAN_MAX_POSTS, DEEP_SCAN_POST_CAP, DEEP_SCAN_WINDOW_DAYS, SCAN_POST_CAP, SCAN_WINDOW_DAYS, cleanDeep, type ScanRow, type StoredLabel, type XPost, type XProfile, type XSearchQuery, type XSource } from '../lib/called-it/spec'
import type { Candle } from '../lib/charts'
import { deepPlan, reachOf, runScan, type ScanDeps, type StoreApi } from '../lib/called-it/scan'
import { coverageOf, readRecord, type RecordDeps } from '../lib/called-it/record'
import { maxScanCostUsd } from '../lib/called-it/budget'
import { parseBatchArgs, pairsThatFit, DEEP_PASS_MS } from './called-batch-scan'

type Check = (name: string, ok: boolean, extra?: string) => void

const DAY = 86_400_000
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
  async openScan<A extends { ok: boolean }>(r: { handle: string; symbol: string; requestedBy: string; isInternal: boolean; windowFrom: number; windowTo: number; reserveUsd: number; decide: (c: { spentTodayUsd: number; scansToday: number; lookupsToday: number; paidSpentTodayUsd: number; paidScansToday: number; answers: number }) => A }) {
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
  const deepFrom = day0 - 730 * DAY

  check('deep: the setting is two years and 800 posts, $4.01 at worst', DEEP_SCAN_WINDOW_DAYS === 730 && DEEP_SCAN_POST_CAP === 800 && Math.abs(maxScanCostUsd(DEEP_SCAN_POST_CAP) - 4.01) < 1e-9)
  check('deep: the ordinary scan is unchanged (a year, 150 posts)', SCAN_WINDOW_DAYS === 365 && SCAN_POST_CAP === 150)
  check('deep: a setting is held inside its outer bounds', cleanDeep({ windowDays: 99_999, postCap: 99_999 })?.windowDays === DEEP_SCAN_MAX_DAYS && cleanDeep({ windowDays: 99_999, postCap: 99_999 })?.postCap === DEEP_SCAN_MAX_POSTS)
  check('deep: nonsense is not a setting', cleanDeep(undefined) === null && cleanDeep(true) === null && cleanDeep({ windowDays: 0, postCap: 800 }) === null && cleanDeep({ windowDays: 730, postCap: 5 }) === null && cleanDeep({ windowDays: 'x', postCap: 800 }) === null)

  const whole = { windowFrom: day0 - 365 * DAY, windowTo: now, truncated: false, oldestPostAt: null }
  const cut = { windowFrom: day0 - 365 * DAY, windowTo: now, truncated: true, oldestPostAt: day0 - 150 * DAY }
  check('deep plan: a pair never scanned reads the whole deep window', JSON.stringify(deepPlan([], deepFrom, now)) === JSON.stringify({ fromMs: deepFrom, toMs: now }))
  check('deep plan: a scan cut at its cap is backfilled from its oldest post', JSON.stringify(deepPlan([cut], deepFrom, now)) === JSON.stringify({ fromMs: deepFrom, toMs: day0 - 150 * DAY }))
  check('deep plan: a whole year is backfilled from where it began', deepPlan([whole], deepFrom, now)?.toMs === day0 - 365 * DAY)
  check('deep plan: nothing to read once the reach is that old (a day of slack)', deepPlan([cut, { windowFrom: deepFrom + DAY / 2, windowTo: day0 - 150 * DAY, truncated: false, oldestPostAt: null }], deepFrom, now) === null)
  check('deep plan: a backfill cut at ITS cap is continued from its oldest post', deepPlan([cut, { windowFrom: deepFrom, windowTo: day0 - 150 * DAY, truncated: true, oldestPostAt: day0 - 400 * DAY }], deepFrom, now)?.toMs === day0 - 400 * DAY)
  check('deep plan: reach is the earliest moment read, as the record words it', reachOf([cut]) === coverageOf([{ ...cut, postsRead: 1 }])?.from && reachOf([]) === null)

  // ── the batch script ──
  const plain = parseBatchArgs(['list.csv'])
  const deep = parseBatchArgs(['list.csv', '--deep'])
  const own = parseBatchArgs(['list.csv', '--deep', '--deep-days=1000', '--deep-posts=1200'])
  check('batch: deep is off unless asked for', !('error' in plain) && plain.deep === null)
  check('batch: --deep is the spec setting', !('error' in deep) && deep.deep?.windowDays === 730 && deep.deep.postCap === 800)
  check('batch: --deep-days and --deep-posts change it', !('error' in own) && own.deep?.windowDays === 1000 && own.deep.postCap === 1200)
  check('batch: a deep number without --deep is an error, never a silent ordinary run', 'error' in parseBatchArgs(['list.csv', '--deep-posts=1200']) && 'error' in parseBatchArgs(['list.csv', '--deep', '--deep-days=two']))
  check('batch: --deep --apply still needs --max-usd', 'error' in parseBatchArgs(['list.csv', '--deep', '--apply']))
  check('batch: pairs fit in order, each at its own worst case', pairsThatFit([4.01, 4.77, 4.01], 10) === 2 && pairsThatFit([4.01], 4) === 0 && pairsThatFit([], 5) === 0 && pairsThatFit([4.01, 4.01], 8.02) === 2)
  check('batch: one deep pass ends before the store would retire its row as dead (2 min)', DEEP_PASS_MS < 120_000)

  // ── nobody but the script can ask for it ──
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
  const route = read('app/api/x/scan/route.ts')
  check('deep: the scan route calls runScan and never passes a deep setting', /runScan\(\{/.test(route) && !/\bdeep\b/i.test(route))
  const batch = read('scripts/called-batch-scan.ts')
  check('deep: the batch keeps its fences (dry run by default, --max-usd, internal runs, the host check)', /internal: !args\.publicRun/.test(batch) && !/internal: false/.test(batch) && /if \(args\.deep\) return deepBatch/.test(batch) && /--host-ok=/.test(batch))
  check('deep: after its one deep pass a pair is only finished by ordinary asks (a pass cut at its cap is never repeated in the same run)', (batch.match(/pass\(true\)/g) ?? []).length === 1 && /at = await pass\(false\)/.test(batch))
}

export async function calledDeepPinsAsync(check: Check): Promise<void> {
  // The batch's requester is a guest, and a guest has no free scan unless the run's environment gives it some.
  const prev = process.env.XCALLS_GUEST_SCANS
  process.env.XCALLS_GUEST_SCANS = '9'
  try {
    await deepScanPins(check)
  } finally {
    if (prev === undefined) delete process.env.XCALLS_GUEST_SCANS
    else process.env.XCALLS_GUEST_SCANS = prev
  }
}

async function deepScanPins(check: Check): Promise<void> {
  const now = Date.now()
  const day0 = Math.floor(now / DAY) * DAY
  const deepFrom = day0 - 730 * DAY
  // One post every 5 days for three years.
  const all = Array.from({ length: 220 }, (_, k) => post(k * 5 + 1, now))

  // 1. A pair never scanned: the whole deep window under the deep cap.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    const row = store.scans[0]
    const q = x.searches[0]
    const inTwoYears = all.filter((p) => p.postedAt >= deepFrom).length
    check('deep scan: a new pair is searched two years back, under the deep cap', out.kind === 'done' && q?.fromMs === deepFrom && q.cap === DEEP_SCAN_POST_CAP && Math.abs(q.toMs - now) < 5000, JSON.stringify(q))
    check('deep scan: the row holds the deep worst case and the allowance is decided on the deep cap', row?.reservedUsd === maxScanCostUsd(DEEP_SCAN_POST_CAP) && store.postCaps[0] === DEEP_SCAN_POST_CAP, `${row?.reservedUsd} ${store.postCaps}`)
    check('deep scan: every post in the window is read and labeled, none older', row.postsRead === inTwoYears && store.labels.size === inTwoYears && inTwoYears > 140, `${row.postsRead} ${store.labels.size} ${inTwoYears}`)
    const again = await runScan(ask({ deep: DEEP }), deps(store, x))
    check('deep scan: asked again, there is nothing older to read and nothing is spent', again.kind === 'done' && x.searches.length === 1 && store.scans.length === 1)
  }

  // 2. A pair an ordinary scan cut at its cap: only the older stretch is read.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const first = await runScan(ask(), deps(store, x))
    // The ordinary cap is read from the environment; stand in for a prolific account by cutting the row by hand.
    const r0 = store.scans[0]
    const kept = [...store.posts.values()].sort((a, b) => b.postedAt - a.postedAt).slice(0, 20)
    const cutAt = kept[kept.length - 1].postedAt
    for (const p of [...store.posts.values()]) if (p.postedAt < cutAt) { store.posts.delete(p.id); store.labels.delete(`${p.id}:BTC`) }
    Object.assign(r0, { truncated: true, oldestPostAt: cutAt, postsRead: 20 })
    check('deep scan: the ordinary scan read a year under the ordinary cap', first.kind === 'done' && x.searches[0].fromMs === day0 - SCAN_WINDOW_DAYS * DAY && x.searches[0].cap === SCAN_POST_CAP)

    const before = coverageOf(await store.finishedScans(HANDLE, 'BTC'))
    const out = await runScan(ask({ deep: DEEP }), deps(store, x))
    const q = x.searches[1]
    const row = store.scans[1]
    check('deep scan: a pair already scanned is backfilled: from the deep start up to the oldest post already read', out.kind === 'done' && q?.fromMs === deepFrom && q.toMs === cutAt && q.cap === DEEP_SCAN_POST_CAP, JSON.stringify(q))
    check('deep scan: the backfill row says what it read (its own window, never up to now)', row?.windowFrom === deepFrom && row.windowTo === cutAt && row.status === 'done' && !row.truncated)
    check('deep scan: no post is read twice', row.postsRead === all.filter((p) => p.postedAt >= deepFrom && p.postedAt < cutAt).length && row.postsRead > 100, String(row.postsRead))
    const after = coverageOf(await store.finishedScans(HANDLE, 'BTC'))
    check('deep scan: the record\'s coverage now starts two years back, whole and with no gap', before?.from === cutAt && before.truncated && after?.from === deepFrom && !after.truncated && !after.gap, JSON.stringify(after))
    check('deep scan: the older posts are labeled', [...store.posts.values()].every((p) => store.labels.has(`${p.id}:BTC`)) && store.posts.size > 120)

    // The record of that pair: it asks for bars back to its coverage, and shows a call older than a year.
    let askedFrom: number | undefined
    const recDeps: RecordDeps = { store: store as unknown as RecordDeps['store'], candles: async (_s, from) => ((askedFrom = from), candles(now, 800)), scansAvailable: () => true, now: Date.now, market: async () => ({ ok: true as const, symbol: 'BTC' }) as never }
    const rec = await readRecord({ handle: HANDLE, symbol: 'BTC' }, recDeps)
    const calls = rec.body.status === 'ready' ? rec.body.record.calls : []
    check('deep record: the candles are asked for back to where the scans reached', askedFrom === deepFrom, String(askedFrom))
    check('deep record: calls older than a year are on the record', calls.some((c) => c.postedAt < day0 - 500 * DAY) && rec.body.status === 'ready' && rec.body.record.coverage?.from === deepFrom, `${calls.length}`)

    // An ordinary ask on a deep pair labels a post the deep pass had no time for, even one older than a year.
    const old = [...store.posts.values()].sort((a, b) => a.postedAt - b.postedAt)[0]
    store.labels.delete(`${old.id}:BTC`)
    const fin = await runScan(ask(), deps(store, x))
    check('deep scan: an ordinary ask finishes a deep pair\'s unlabeled posts, free, older than a year included', fin.kind === 'done' && store.labels.has(`${old.id}:BTC`) && old.postedAt < day0 - 366 * DAY && x.searches.length === 2 && store.scans.length === 2)
  }

  // 3. A deep pass cut at ITS cap: the row says so, and the next run continues from there.
  {
    const store = new Mem()
    const x = new FakeX(all)
    const small = { windowDays: 730, postCap: 30 }
    await runScan(ask({ deep: small }), deps(store, x))
    const r1 = store.scans[0]
    check('deep scan: a pass cut at its cap is marked, with the time it is complete from', r1.truncated && r1.postsRead === 30 && typeof r1.oldestPostAt === 'number')
    await runScan(ask({ deep: small }), deps(store, x))
    check('deep scan: the next pass continues below it', x.searches[1]?.toMs === r1.oldestPostAt && x.searches[1].fromMs === deepFrom && store.scans[1]?.windowTo === r1.oldestPostAt)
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
    await calledDeepPinsAsync(check)
    console.log(failed ? `\n${failed} of ${n} called-it deep pins failed` : `\nall ${n} called-it deep pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
