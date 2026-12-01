// Pins for squad scan-gtm, lane RELIABILITY (2026-12-01): the scan's failure
// modes. One block per case in the lane's brief; each fix has a pin that was
// red on the tree before it.
//   npx tsx --env-file=.env.local scripts/scan-gtm-reliability-pins.ts
// Pure pins run anywhere. The rest run over the REAL store on the TEST
// database (never prod), with a scripted source and labeler handed in through
// ScanDeps: nothing here reaches X or a model. Rows use `zz_pin_rl_` handles
// and are deleted at the end.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Scan from '@/lib/called-it/scan'
import * as Market from '@/lib/called-it/market'
import * as XApi from '@/lib/called-it/source/x-api'
import { runScan, failNote, type ScanDeps } from '@/lib/called-it/scan'
import { XApiSource } from '@/lib/called-it/source/x-api'
import { labelPosts, type LabelResult } from '@/lib/called-it/classify'
import { readRecord, type RecordDeps } from '@/lib/called-it/record'
import { scanAllowance } from '@/lib/called-it/budget'
import { JUDGE_DAYS, TWITTER_EPOCH_MS, X_POST_COST_USD, X_USER_COST_USD, type XPost, type XProfile, type XSearchResult, type XSource } from '@/lib/called-it/spec'
import type { Candle } from '@/lib/charts'

// The real limits, whatever the env file says: one free scan a day for a signed-in visitor, fake mode off, and a free
// pool no other lane's rows on the shared TEST database can exhaust under these pins.
delete process.env.XCALLS_FAKE
process.env.XCALLS_FREE_SCANS = '1'
process.env.XCALLS_DAILY_USD_CAP = '1000000'
process.env.XCALLS_PAID_DAILY_USD_CAP = '1000000'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const DAY_MS = 86_400_000
const PREFIX = 'zz_pin_rl_'
const TAG = Math.random().toString(36).slice(2, 5).padEnd(3, '0')
const H = (k: string) => `${PREFIX}${k}${TAG}`.slice(0, 15)
let seq = 0
/** A proven requester nobody else uses (`x:<digits>`). */
const who = () => `x:77${Date.now()}${++seq}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** AbortSignal.timeout does not hold a script's event loop open (its timer is unref'd): a pin that waits on one keeps a timer of its own. */
async function awake<T>(fn: () => Promise<T>): Promise<T> {
  const keep = setInterval(() => undefined, 25)
  try {
    return await fn()
  } finally {
    clearInterval(keep)
  }
}
const J = (v: unknown, n = 260) => JSON.stringify(v)?.slice(0, n) ?? 'undefined'

function idAt(ms: number, n: number): string {
  return ((BigInt(Math.floor(ms) - TWITTER_EPOCH_MS) << BigInt(22)) | BigInt(n & 0x3fffff)).toString()
}
let postSeq = Math.floor(Math.random() * 1000) * 1000
/** A post with an id no other post of this run carries (two handles built in the same second must not share ids: a post keeps the handle it was first stored under). */
function post(handle: string, daysAgo: number, n: number, text: string): XPost {
  const postedAt = Math.floor((Date.now() - daysAgo * DAY_MS) / 1000) * 1000
  return { id: idAt(postedAt, ++postSeq), handle, text, postedAt, likes: n, replies: 0, reposts: 0, isReply: false, source: 'x-api' }
}
const profileOf = (handle: string, followers = 10): XProfile => ({ handle, name: handle, avatarUrl: null, followers, blue: false, xUserId: null })

/** A scripted source. Counts what it was asked. */
function scripted(o: { profile?: (h: string) => Promise<XProfile | null> | XProfile | null; search?: () => Promise<XSearchResult> | XSearchResult; posts?: XPost[]; miss?: string; stop?: string | null; spent?: number }) {
  const s = {
    name: 'x-api' as const,
    profiles: 0,
    searches: 0,
    lastProfileMiss: (o.miss ?? null) as string | null,
    lastStop: (o.stop ?? null) as string | null,
    spentUsd: o.spent ?? 0,
    async profile(h: string) {
      s.profiles++
      return o.profile ? o.profile(h) : profileOf(h)
    },
    async search(): Promise<XSearchResult> {
      s.searches++
      if (o.search) return o.search()
      // One phase returns the posts; the market-word phase finds nothing new.
      const posts = s.searches === 1 ? (o.posts ?? []) : []
      return { posts, readCount: posts.length, costUsd: 0, truncated: false }
    },
  }
  return s
}
type Scripted = ReturnType<typeof scripted>
const asSource = (s: Scripted) => s as unknown as XSource

/** Bull when the post says Buying, otherwise no side. The model name is not one of the harness's, so the record reads its labels. */
const label: ScanDeps['label'] = async (posts): Promise<LabelResult> => ({
  labels: posts.map((p) => ({ postId: p.id, label: /Buying/.test(p.text) ? { stance: 'bull' as const, conviction: 2 as const, quote: 'Buying' } : { stance: 'none' as const, conviction: 0 as const, quote: null } })),
  unlabeled: [],
  model: 'pin-model',
})

function fakeX(answer: (url: string, n: number) => { status: number; body?: unknown }): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = []
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    const a = answer(url, calls.length)
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetch: f, calls }
}
const xUser = (handle: string) => ({ data: { id: '9300', name: handle, username: handle, protected: false, verified: false, public_metrics: { followers_count: 10 } } })
function xTweet(daysAgo: number, n: number, text = `post ${n} $BTC`) {
  const ms = Math.floor((Date.now() - daysAgo * DAY_MS) / 1000) * 1000
  return { id: idAt(ms, ++postSeq), text, created_at: new Date(ms).toISOString(), author_id: '9300', public_metrics: { like_count: n, reply_count: 0, retweet_count: 0 } }
}
const realX = (answer: Parameters<typeof fakeX>[0], timeoutMs?: number) => new XApiSource({ bearer: 'PINSECRET-reliability-never-sent', fetch: fakeX(answer).fetch, pageGapMs: 0, ...(timeoutMs ? { timeoutMs } : {}) })

// ── Pure ────────────────────────────────────────────────────────────────

export function reliabilityPins(check: Check): void {
  // 1. What a failed scan is called
  const dbErr = new Error('Invalid `prisma.xScan.update()` invocation: the engine could not generate a query. Tip: try Accelerate.')
  check('1 words: a database error is never told as "X asked us to slow down" (the note matched any text holding "rate")', !/slow down/.test(failNote(dbErr)) && /hit an error/.test(failNote(dbErr)), failNote(dbErr))
  const kinds = (['rate-limited', 'unauthorized', 'no-credits', 'unavailable', 'bad-request'] as const).map((k) => failNote(new XApi.XApiError(k, k === 'unavailable' ? 'X did not answer in time.' : 'x')))
  check('1 words: each way X can fail has its own plain note: slow down, key refused, credits spent, no answer in time, search refused', /slow down/.test(kinds[0]) && /refused this server's key/.test(kinds[1]) && /credits/.test(kinds[2]) && /did not answer in time/.test(kinds[3]) && /refused the search/.test(kinds[4]) && new Set(kinds).size === 5, J(kinds, 400))
  check('1 words: a 5xx from X reads "X did not answer", and a note never carries a status line, a header or a stack', failNote(new XApi.XApiError('unavailable', 'X did not answer (HTTP 503).', 503)) === 'Stopped: X did not answer.' && kinds.every((k) => !/HTTP|Bearer|\bat /.test(k)))

  // 2. A suspended account
  const suspended = (XApi as { xUserIsSuspended?: (b: unknown) => boolean }).xUserIsSuspended
  check('2 suspended: a users body with no data and "User has been suspended" is told apart from "no such account" (and a found or missing account is not suspended)', !!suspended && suspended({ errors: [{ title: 'Forbidden', detail: 'User has been suspended: [somebody].' }] }) && !suspended({ errors: [{ title: 'Not Found Error', detail: 'Could not find user with username: [somebody].' }] }) && !suspended(xUser('somebody')) && !suspended(null))

  // 8. Thin price history
  const M = Market as unknown as { MIN_HISTORY_CANDLES?: number; thinHistory?: (s: string, n: number, floor?: number) => { reason: string; next: { label: string; href: string }[] } | null }
  const thin = M.thinHistory?.('ANT', 7) ?? null
  check(`8 floor: a market needs ${JUDGE_DAYS * 2} daily candles (two judge windows) before a scan may be spent on it`, M.MIN_HISTORY_CANDLES === JUDGE_DAYS * 2 && !!M.thinHistory && M.thinHistory('BTC', JUDGE_DAYS * 2) === null && M.thinHistory('BTC', JUDGE_DAYS * 2 - 1) !== null, String(M.MIN_HISTORY_CANDLES))
  check('8 words: 7 candles is refused in plain words: how many days there are, why that judges nothing, that nothing was spent or counted, and a way on', !!thin && /ANT has only 7 days of price history/.test(thin.reason) && new RegExp(`${JUDGE_DAYS} days after`).test(thin.reason) && /Nothing was spent/.test(thin.reason) && /not counted as your scan/.test(thin.reason) && thin.next.some((n) => n.href === '/t/ANT') && !/—/.test(thin.reason), J(thin, 400))
  check('8 words: one candle is "1 day", not "1 days"', /only 1 day of price/.test(M.thinHistory?.('ANT', 1)?.reason ?? ''))

  // The routes answer in words, never a bare 500
  const scanRoute = src('app/api/x/scan/route.ts')
  const recRoute = src('app/api/x/record/route.ts')
  check('routes: POST /api/x/scan reads the record through one guarded door after a scan (a read that throws answers "the scan is kept", not a bare 500), on every path', /async function recordAfter/.test(scanRoute) && (scanRoute.match(/await readRecord\(/g) ?? []).length === 1 && (scanRoute.match(/return recordAfter\(/g) ?? []).length === 2 && /is kept, but its record did not load/.test(scanRoute))
  check('routes: GET /api/x/record answers a refusal with words and a next when the read throws (a page polling a running scan never gets a bare 500)', /catch \{[\s\S]*status: 'refused'[\s\S]*A scan that is running keeps running[\s\S]*status: 503/.test(recRoute))
  check('routes: a scan that did not start says nothing was spent or counted', /The scan did not start\. Nothing was spent, and this was not counted as your scan\./.test(scanRoute))
  // The house's scan always has the history door; the scan route stays inside the function's 60 s
  check('8 wiring: the house scan (defaultScanDeps) carries the price-history door, and runScan asks it before a row opens', /history: historyFor/.test(src('lib/called-it/scan.ts')) && src('lib/called-it/scan.ts').indexOf('await deps.history(symbol)') > 0 && src('lib/called-it/scan.ts').indexOf('await deps.history(symbol)') < src('lib/called-it/scan.ts').indexOf('await store.openScan('))
  check('3 budget: the scan stops working 15 s before the route is killed (SCAN_TIME_BUDGET_MS 45 s, maxDuration 60), and a dead row is retired after 2 minutes', Scan.SCAN_TIME_BUDGET_MS === 45_000 && /export const maxDuration = 60/.test(scanRoute) && Scan.RUNNING_STALE_MS === 120_000)
}

// ── The door for thin history (doubles, no database) ─────────────────────

export async function reliabilityPinsAsync(check: Check): Promise<void> {
  const M = Market as unknown as { historyFor?: (s: string, o?: { count?: (s: string) => Promise<number | null> }) => Promise<{ ok: boolean; http?: number; reason?: string; candles?: number | null }> }
  if (!M.historyFor) {
    check('8 door: historyFor exists', false)
    return
  }
  const few = await M.historyFor('ANT', { count: async () => 7 })
  const enough = await M.historyFor('BTC', { count: async () => 400 })
  const down = await M.historyFor('BTC', { count: async () => null })
  const threw = await M.historyFor('BTC', { count: async () => { throw new Error('feed down') } })
  check('8 door: 7 candles is refused 422 with the count; 400 opens; a feed that answers nothing or throws is a named 503 that says nothing was spent (the door never throws)', !few.ok && few.http === 422 && few.candles === 7 && enough.ok && !down.ok && down.http === 503 && /Nothing was spent/.test(down.reason ?? '') && !threw.ok && threw.http === 503, J([few, down], 400))
}

// ── Against the TEST database ───────────────────────────────────────────

async function testDb() {
  const url = process.env.DATABASE_URL ?? ''
  if (!url || /ep-wild-credit/.test(url) || !/ep-tiny-butterfly/.test(url) || process.env.USE_DB === 'false') return null
  const { default: prisma } = await import('@/lib/db')
  return prisma
}
type Db = NonNullable<Awaited<ReturnType<typeof testDb>>>

async function clean(prisma: Db): Promise<number> {
  const like = `${PREFIX}%`
  await prisma.$executeRawUnsafe(`DELETE FROM x_calls WHERE post_id IN (SELECT post_id FROM x_posts WHERE handle LIKE $1)`, like)
  await prisma.$executeRawUnsafe(`DELETE FROM x_posts WHERE handle LIKE $1`, like)
  await prisma.$executeRawUnsafe(`DELETE FROM x_scans WHERE handle LIKE $1`, like)
  await prisma.$executeRawUnsafe(`DELETE FROM x_handles WHERE handle LIKE $1`, like)
  const left = (await prisma.$queryRawUnsafe(`SELECT ((SELECT count(*) FROM x_posts WHERE handle LIKE $1) + (SELECT count(*) FROM x_scans WHERE handle LIKE $1) + (SELECT count(*) FROM x_handles WHERE handle LIKE $1))::int AS n`, like)) as { n: number }[]
  return left[0]?.n ?? -1
}

export async function reliabilityPinsDb(check: Check): Promise<void> {
  const prisma = await testDb()
  if (!prisma) {
    console.log('ℹ️  scan-gtm reliability db pins skipped (no TEST DATABASE_URL in this process)')
    return
  }
  const Store = await import('@/lib/called-it/store')
  const S = Store as unknown as Record<string, unknown>
  const store = Store as unknown as ScanDeps['store']
  const allow: ScanDeps['allowance'] = async () => ({ ok: true as const, scansLeft: 1, postCap: 150, usdLeft: 10 })
  const deps = (source: Scripted | XSource, more: Partial<ScanDeps> = {}): ScanDeps => ({ store, source: source as XSource, label, allowance: allow, now: Date.now, planOf: async () => ({ allowance: 0 }), market: async (raw) => ({ ok: true, symbol: String(raw).toUpperCase() }), ...more })
  const run = (handle: string, requester: string, d: ScanDeps, more: Partial<Parameters<typeof runScan>[0]> = {}) => runScan({ handle, symbol: 'BTC', requester, internal: false, ...more }, d)
  const candles: Candle[] = Array.from({ length: 400 }, (_, k) => ({ t: Math.floor((Date.now() - (399 - k) * DAY_MS) / 86_400_000) * 86_400, o: 100 + k, h: 101 + k, l: 99 + k, c: 100 + k, v: 1 }) as Candle)
  /** What GET /api/x/record would answer this requester (the real allowance, the real store; candles handed in). */
  const look = async (handle: string, requester: string) => {
    const d: RecordDeps = { store: Store, candles: async () => candles, scansAvailable: () => true, allowance: scanAllowance, market: async (raw) => ({ ok: true, symbol: String(raw).toUpperCase() }), now: Date.now }
    return (await readRecord({ handle, symbol: 'BTC', requester }, d)).body
  }
  const rowsOf = (handle: string) => prisma.xScan.findMany({ where: { handle }, orderBy: { startedAt: 'asc' } })
  const age = (id: string, min = 3) => prisma.xScan.update({ where: { id }, data: { startedAt: new Date(Date.now() - min * 60_000) } })
  const grant = async (owner: string, n: number) => prisma.creditLedgerEntry.create({ data: { ownerAddress: owner, delta: n, reason: 'zz pin grant', pool: 'bank', grantKey: `zzpin-rl:${owner}` } })
  const bal = async (owner: string) => (await prisma.creditLedgerEntry.aggregate({ where: { ownerAddress: owner }, _sum: { delta: true } }))._sum.delta ?? 0
  const owners: string[] = []
  const wallet = () => {
    const o = `0x${'7'.repeat(28)}${(Date.now() % 0xffffff).toString(16).padStart(6, '0')}${(++seq).toString(16).padStart(6, '0')}`
    owners.push(o)
    return o
  }
  const three = (h: string) => [post(h, 40, 1, 'Buying $BTC here, calling it'), post(h, 50, 2, 'gm, $BTC is a coin'), post(h, 60, 3, 'Buying more bitcoin')]

  try {
    await clean(prisma)

    // ── 1. X errors, is rate-limited, is slow ──
    {
      const cases: [string, number, RegExp][] = [['5xx', 503, /X did not answer\./], ['401', 401, /refused this server's key/], ['402', 402, /credits this site reads X with are spent/], ['429', 429, /slow down/]]
      for (const [name, status, words] of cases) {
        const h = H(`e${status}`.slice(-3))
        const req = who()
        const out = await run(h, req, deps(realX(() => ({ status }))))
        const rows = await rowsOf(h)
        const seen = await look(h, req)
        check(`1 X ${name} on the profile read: the row ends failed with 0 posts and no cost, the visitor is told in words (502) that it was not counted, their free scan is still there, and the look says it can run again`, out.kind === 'refused' && out.http === 502 && words.test(out.body.reason) && /not counted as your scan/.test(out.body.reason) && out.body.next.length > 0 && rows.length === 1 && rows[0].status === 'failed' && rows[0].postsRead === 0 && rows[0].costUsd === 0 && rows[0].reservedUsd === 0 && !!rows[0].finishedAt && (await Store.scansToday(req)) === 0 && seen.status === 'unscanned' && seen.canScan === true && /did not finish .*It can run again/.test(seen.reason ?? ''), `${J(out)} ${J(rows[0])} ${J(seen)}`.slice(0, 500))
      }
      // slow: the profile read has a timeout, and the visitor is told X was slow
      {
        const h = H('slw')
        const req = who()
        const hang = ((_u: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))) as typeof fetch
        const t0 = Date.now()
        const out = await awake(() => run(h, req, deps(new XApiSource({ bearer: 'PINSECRET-reliability-never-sent', fetch: hang, pageGapMs: 0, timeoutMs: 150 }))))
        const took = Date.now() - t0
        const row = (await rowsOf(h))[0]
        check('1 X slow: a profile read that hangs is cut off by its timeout (10 s in production; 150 ms here), the row ends failed, and the visitor is told "X did not answer in time", not counted', out.kind === 'refused' && out.http === 502 && /X did not answer in time/.test(out.body.reason) && took < 5_000 && row?.status === 'failed' && XApi.X_TIMEOUT_MS === 10_000 && (await Store.scansToday(req)) === 0, `${took}ms ${J(out)}`)
      }
      // the first search page fails: the profile's cent is on the row, nothing kept, not counted
      {
        const h = H('sp1')
        const req = who()
        const out = await run(h, req, deps(realX((u) => (u.includes('/users/') ? { status: 200, body: xUser(h) } : { status: 500 }))))
        const row = (await rowsOf(h))[0]
        check('1 X fails on the first search page: failed, 0 posts, the profile read\'s cost on the row, not the visitor\'s scan', out.kind === 'refused' && out.http === 502 && row?.status === 'failed' && row.postsRead === 0 && Math.abs(row.costUsd - X_USER_COST_USD) < 1e-9 && (await Store.scansToday(req)) === 0, J(row))
      }
      // X fails after a page: what was read is a record that says it is partial, and it IS the visitor's scan
      {
        const h = H('sp2')
        const req = who()
        const out = await run(h, req, deps(realX((u, n) => (u.includes('/users/') ? { status: 200, body: xUser(h) } : n === 2 ? { status: 200, body: { data: [xTweet(40, 11, 'Buying $BTC here'), xTweet(41, 12)], meta: { next_token: 't' } } } : { status: 503 }))))
        const row = (await rowsOf(h))[0]
        const seen = await look(h, req)
        check('1 X fails after a page: the scan ends done with what it read, marked truncated ("before X stopped answering"), it counts as the scan, and the record opens', out.kind === 'done' && row?.status === 'done' && row.postsRead === 2 && row.truncated === true && Math.abs(row.costUsd - (X_USER_COST_USD + 2 * X_POST_COST_USD)) < 1e-9 && (await Store.scansToday(req)) === 1 && seen.status === 'ready' && seen.record.scanned === true && seen.record.coverage?.truncated === true, `${J(out)} ${J(row)}`)
      }
      // the time ran out before X answered one page
      {
        const h = H('dl0')
        const req = who()
        const out = await run(h, req, deps(realX((u) => (u.includes('/users/') ? { status: 200, body: xUser(h) } : { status: 200, body: { data: [xTweet(40, 21)], meta: {} } }))), { deadlineMs: Date.now() - 1 })
        const row = (await rowsOf(h))[0]
        check('1 out of time before a page: a scan whose time ran out before X answered one page fails ("ran out of time before a post was read"); it used to end done with "Found 0 calls in 0 posts" and take the free scan', out.kind === 'refused' && out.http === 502 && /ran out of time before a post was read/.test(out.body.reason) && row?.status === 'failed' && (await Store.scansToday(req)) === 0, `${J(out)} ${J(row)}`)
      }
      // paid, and X fails: the answers go back
      {
        const h = H('pay')
        const owner = wallet()
        await grant(owner, 150)
        // Past the free scan (none here), so the scan is one the wallet pays for.
        const [out, again] = await withEnv({ XCALLS_FREE_SCANS: '0' }, async () => [await run(h, `w:${owner}`, deps(realX(() => ({ status: 503 }))), { owner, pay: true }), await run(h, `w:${owner}`, deps(realX(() => ({ status: 503 }))), { owner, pay: true })])
        const rows = await rowsOf(h)
        check('1 paid + X down: a scan paid with answers that kept nothing gives all 100 back and says so, each time; nothing is charged twice', out.kind === 'refused' && /Your 100 answers were returned/.test(out.body.reason) && again.kind === 'refused' && (await bal(owner)) === 150 && rows.length === 2 && rows.every((r) => r.status === 'failed' && r.answersCharged === 0) && (await Store.paidScansToday(owner)) === 0, `${J(out)} bal=${await bal(owner)}`)
      }
    }

    // ── 2. A handle that is missing, protected, suspended, or silent on the market ──
    {
      const h = H('mis')
      const req = who()
      const out = await run(h, req, deps(scripted({ profile: () => null, miss: 'unknown' })))
      const again = scripted({ profile: () => null, miss: 'unknown' })
      const out2 = await run(h, req, deps(again))
      const rows = await rowsOf(h)
      check('2 no such account: the row ends refused, the visitor is told to check the spelling and that it was not counted, the free scan is kept, and the same miss is answered for a day without asking X again', out.kind === 'refused' && out.http === 404 && /no X account named/.test(out.body.reason) && /not counted as your scan/.test(out.body.reason) && rows.length === 1 && rows[0].status === 'refused' && (await Store.scansToday(req)) === 0 && (await Store.lookupsToday(req)) === 1 && out2.kind === 'refused' && out2.http === 404 && again.profiles === 0, `${J(out)} ${J(rows)}`)

      const hp = H('prt')
      const outP = await run(hp, req, deps(scripted({ profile: () => null, miss: 'protected' })))
      check('2 protected: refused 403 in words, the row refused, not counted', outP.kind === 'refused' && outP.http === 403 && /protected/.test(outP.body.reason) && (await rowsOf(hp))[0]?.status === 'refused' && (await Store.scansToday(req)) === 0, J(outP))

      const hs = H('sus')
      const outS = await run(hs, req, deps(realX(() => ({ status: 200, body: { errors: [{ title: 'Forbidden', detail: `User has been suspended: [${hs}].` }] } }))))
      check('2 suspended: the visitor is told X has suspended the account (not "check the spelling"), the row ends refused, not counted', outS.kind === 'refused' && outS.http === 404 && /X has suspended @/.test(outS.body.reason) && !/spelling/.test(outS.body.reason) && (await rowsOf(hs))[0]?.status === 'refused' && (await Store.scansToday(req)) === 0, J(outS))

      const hz = H('zro')
      const reqZ = who()
      const outZ = await run(hz, reqZ, deps(scripted({ posts: [] })))
      const rowZ = (await rowsOf(hz))[0]
      const seenZ = await look(hz, reqZ)
      const hf = H('e503'.slice(-3))
      const seenF = await look(hf, who())
      check('2 no posts on the market: the scan ends done ("Found 0 calls in 0 posts."), the record opens as a scanned record with no calls, and that is a different answer from a failed scan (unscanned, "did not finish")', outZ.kind === 'done' && rowZ?.status === 'done' && rowZ.note === 'Found 0 calls in 0 posts.' && seenZ.status === 'ready' && seenZ.record.scanned === true && seenZ.record.tally.total === 0 && /no calls found/.test(seenZ.record.words.headline) && seenF.status === 'unscanned' && /did not finish/.test(seenF.reason ?? ''), `${J(rowZ)} ${J(seenZ, 200)} ${J(seenF)}`)

      const asked = scripted({})
      const outM = await runScan({ handle: H('mkt'), symbol: 'ZZNOPE9', requester: req, internal: false }, { ...deps(asked), market: (raw) => Market.marketFor(raw, { resolve: async () => null, byName: () => null }) })
      check('2 a market the site does not have: refused 404 in words before a row opens or X is asked', outM.kind === 'refused' && outM.http === 404 && /has no chart here/.test(outM.body.reason) && asked.profiles === 0 && (await rowsOf(H('mkt'))).length === 0, J(outM))
    }

    // ── 3. A scan that dies mid-way ──
    {
      // (a) alive: the look says scanning, the day's scan is held, a second press joins
      const h = H('ded')
      const req = who()
      const opened = await Store.openScan({ handle: h, symbol: 'BTC', provider: 'x-api', requestedBy: req, isInternal: false, windowFrom: 0, windowTo: Date.now(), reserveUsd: 0, decide: () => ({ ok: true as const }) })
      const id = opened.kind === 'opened' ? opened.scan.id : ''
      const during = await look(h, req)
      const press = scripted({})
      const second = await run(h, req, deps(press))
      check('3 while a scan runs: the look says scanning with its note, the scan is held against the day (so a second market cannot start free), and a second press joins without asking X', during.status === 'scanning' && during.scanId === id && !!during.progress && (await Store.scansToday(req)) === 1 && second.kind === 'joined' && second.scan.id === id && press.profiles === 0)
      // (b) dead before a post was kept
      await age(id)
      const counted = await Store.scansToday(req)
      const after = await look(h, req)
      const row = await prisma.xScan.findUnique({ where: { id } })
      check('3 killed before a post was kept: after 2 minutes the dead row is NOT the visitor\'s free scan (it read as "used" in every look until somebody scanned again)', counted === 0, `scansToday=${counted}`)
      check('3 killed before a post was kept: the look itself settles the row (failed, "The scan stopped before it finished.") and says it can run again, with the scan button', row?.status === 'failed' && row.note === S.DEAD_NOTE && !!row.finishedAt && after.status === 'unscanned' && after.canScan === true && /did not finish \(The scan stopped before it finished\)\. It can run again\./.test(after.reason ?? ''), `${J(row)} ${J(after)}`)
      const retry = await run(h, req, deps(scripted({ posts: three(h) })))
      check('3 killed before a post was kept: the retry runs as the same day\'s free scan and ends done', retry.kind === 'done' && (await rowsOf(h)).filter((r) => r.status === 'done').length === 1 && (await Store.scansToday(req)) === 1, J(retry))

      // (c) dead after the posts were saved: the read is kept and finished for free
      const hk = H('kpt')
      const reqK = who()
      const openK = await Store.openScan({ handle: hk, symbol: 'BTC', provider: 'x-api', requestedBy: reqK, isInternal: false, windowFrom: Date.now() - 365 * DAY_MS, windowTo: Date.now(), reserveUsd: 0, decide: () => ({ ok: true as const }) })
      const idK = openK.kind === 'opened' ? openK.scan.id : ''
      await Store.saveProfile(profileOf(hk))
      await Store.savePosts(three(hk))
      await Store.updateScan(idK, { postsRead: 3, note: 'Labeling 3 posts' })
      await age(idK)
      await Store.latestScan(hk, 'BTC')
      const rowK = await prisma.xScan.findUnique({ where: { id: idK } })
      const seenK = await look(hk, reqK)
      const fin = scripted({})
      const finish = await run(hk, reqK, deps(fin))
      const seenK2 = await look(hk, reqK)
      check('3 killed after the posts were saved: the row is settled as done (the read is kept, "Open it again to finish"), the record opens and says 3 posts are still to label', rowK?.status === 'done' && rowK.note === S.DEAD_KEPT_NOTE && seenK.status === 'ready' && seenK.unlabeled === 3, `${J(rowK)} ${J(seenK, 160)}`)
      check('3 killed after the posts were saved: the next ask finishes the labels for free: X is not asked, no new row opens, the scan is counted once, and the record then shows its calls', finish.kind === 'done' && finish.scanId === idK && fin.profiles === 0 && fin.searches === 0 && (await rowsOf(hk)).length === 1 && (await Store.scansToday(reqK)) === 1 && seenK2.status === 'ready' && !seenK2.unlabeled && seenK2.record.tally.total === 2, `${J(finish)} x=${fin.profiles}/${fin.searches} ${J(seenK2, 200)}`)

      // (d) a PAID scan that died: the answers come back, by a look and by the next scan's own door
      const owner = wallet()
      await grant(owner, 250)
      const paid = async (k: string, posts = 0) => {
        const o = await Store.openScan({ handle: H(k), symbol: 'BTC', provider: 'x-api', requestedBy: `w:${owner}`, isInternal: false, windowFrom: 0, windowTo: Date.now(), reserveUsd: 0, payer: { owner, allowance: 0 }, decide: () => ({ ok: true as const, charge: 100 }) })
        const pid = o.kind === 'opened' ? o.scan.id : ''
        if (posts) await Store.updateScan(pid, { postsRead: posts })
        await age(pid)
        return pid
      }
      const p1 = await paid('pd1')
      const held = await bal(owner)
      await Store.latestScan(H('pd1'), 'BTC')
      const r1 = await prisma.xScan.findUnique({ where: { id: p1 } })
      check('3 paid and killed before a post: the 100 answers go back when the dead row is settled (they used to stay spent on a scan that produced nothing), and the row says so', held === 150 && (await bal(owner)) === 250 && r1?.status === 'failed' && r1.answersCharged === 0 && r1.paidBy === null && /Its 100 answers were returned/.test(r1.note ?? ''), `held=${held} bal=${await bal(owner)} ${J(r1)}`)
      const p2 = await paid('pd2')
      await Store.openScan({ handle: H('pd3'), symbol: 'BTC', provider: 'x-api', requestedBy: who(), isInternal: false, windowFrom: 0, windowTo: Date.now(), reserveUsd: 0, decide: () => ({ ok: false as const }) })
      const r2 = await prisma.xScan.findUnique({ where: { id: p2 } })
      check('3 paid and killed before a post: anybody\'s next scan settles it the same way under the budget lock, and a second settle returns nothing more', (await bal(owner)) === 250 && r2?.status === 'failed' && r2.answersCharged === 0 && (await Store.refundScan(p2)) === 0 && (await bal(owner)) === 250, `bal=${await bal(owner)} ${J(r2)}`)
      const p3 = await paid('pd4', 5)
      await Store.latestScan(H('pd4'), 'BTC')
      const r3 = await prisma.xScan.findUnique({ where: { id: p3 } })
      check('3 paid and killed after the posts were saved: the charge stands (the read was delivered) and the row is done, to be finished for free', (await bal(owner)) === 150 && r3?.status === 'done' && r3.answersCharged === 100, `bal=${await bal(owner)} ${J(r3)}`)

      // (e) a failure after the posts were saved (the labeler throws)
      const hl = H('lth')
      const reqL = who()
      const xl = scripted({ posts: three(hl) })
      const outL = await run(hl, reqL, deps(xl, { label: async () => { throw new Error('labeler exploded') } }))
      const rowL = (await rowsOf(hl))[0]
      const seenL = await look(hl, reqL)
      const xl2 = scripted({})
      const outL2 = await run(hl, reqL, deps(xl2))
      check('3 a failure after the posts were saved: the scan ends done with "Labeled 0 of 3 posts. Open it again to finish." (it used to end failed: the read was thrown away, the record did not open, the free scan was gone and a retry paid X again)', outL.kind === 'done' && outL.unlabeled === 3 && rowL?.status === 'done' && rowL.postsRead === 3 && rowL.note === 'Labeled 0 of 3 posts. Open it again to finish.' && seenL.status === 'ready' && seenL.unlabeled === 3, `${J(outL)} ${J(rowL)}`)
      check('3 a failure after the posts were saved: the next ask labels them for free with no read from X and no new row', outL2.kind === 'done' && xl2.profiles === 0 && xl2.searches === 0 && (await rowsOf(hl)).length === 1 && (await Store.scansToday(reqL)) === 1 && (await Store.labelsFor(hl, 'BTC')).length === 3, `${J(outL2)}`)

      // (f) the posts were read from X but could not be saved (our database): nothing kept, not counted, refunded
      const hd = H('dbx')
      const ownerD = wallet()
      await grant(ownerD, 100)
      const failing = { ...Store, savePosts: async () => { throw new Error('could not serialize access') } } as unknown as ScanDeps['store']
      const outD = await withEnv({ XCALLS_FREE_SCANS: '0' }, () => run(hd, `w:${ownerD}`, { ...deps(scripted({ posts: three(hd), spent: 0.025 })), store: failing }, { owner: ownerD, pay: true }))
      const rowD = (await rowsOf(hd))[0]
      check('3 our own failure between the read and the save: the row ends failed with nothing kept (0 posts, what X billed still on it), it is nobody\'s scan, and a paid one gets its answers back', outD.kind === 'refused' && outD.http === 502 && /Nothing was kept/.test(outD.body.reason) && /100 answers were returned/.test(outD.body.reason) && rowD?.status === 'failed' && rowD.postsRead === 0 && rowD.costUsd === 0.025 && rowD.answersCharged === 0 && (await bal(ownerD)) === 100 && (await Store.scansToday(`w:${ownerD}`)) === 0, `${J(outD)} ${J(rowD)}`)
    }

    // ── 4. Two at once ──
    {
      const slow = (h: string, ms = 400) => scripted({ profile: async (x) => (await sleep(ms), profileOf(x)), posts: three(h) })
      // the same visitor presses twice
      const h = H('two')
      const req = who()
      const x = slow(h)
      const [a, b] = await Promise.all([run(h, req, deps(x)), sleep(80).then(() => run(h, req, deps(x)))])
      check('4 one visitor, two presses: one row, one read of X, the second request joins the first; one scan counted', a.kind === 'done' && b.kind === 'joined' && (await rowsOf(h)).length === 1 && x.profiles === 1 && (await Store.scansToday(req)) === 1, `${a.kind}/${b.kind} rows=${(await rowsOf(h)).length} x=${x.profiles}`)
      // two visitors at the same instant
      const h2 = H('tw2')
      const [r1, r2] = [who(), who()]
      const x2 = slow(h2)
      const outs = await Promise.all([run(h2, r1, deps(x2)), run(h2, r2, deps(x2))])
      const counts = [await Store.scansToday(r1), await Store.scansToday(r2)]
      check('4 two visitors at the same instant: one scan runs and the other joins it; only the one whose scan it is has a scan counted', outs.filter((o) => o.kind === 'done').length === 1 && outs.filter((o) => o.kind === 'joined').length === 1 && (await rowsOf(h2)).length === 1 && x2.profiles === 1 && counts[0] + counts[1] === 1, `${outs.map((o) => o.kind)} counts=${counts}`)
      // the press that looked before the first scan opened and reached the lock after it finished
      const h3 = H('rce')
      const first = await run(h3, who(), deps(scripted({ posts: three(h3) })))
      const late = scripted({ posts: three(h3) })
      let stale = true
      const blind = { ...Store, latestScan: async (hh: string, s: string) => (stale ? ((stale = false), null) : Store.latestScan(hh, s)) } as unknown as ScanDeps['store']
      const reqLate = who()
      const second = await run(h3, reqLate, { ...deps(late), store: blind })
      check('4 a press that looked too early: a request that saw no scan, then reached the lock after that scan finished, is answered by it (the store looks again under the lock); it used to open a second scan of the same posts', first.kind === 'done' && second.kind === 'done' && second.scanId === first.scanId && (await rowsOf(h3)).length === 1 && late.profiles === 0 && (await Store.scansToday(reqLate)) === 0, `${J(second)} rows=${(await rowsOf(h3)).length} x=${late.profiles}`)
      // the same race with answers on the line
      const h4 = H('rcp')
      const owner = wallet()
      await grant(owner, 250)
      await withEnv({ XCALLS_FREE_SCANS: '0' }, async () => {
        const p1 = await run(h4, `w:${owner}`, deps(scripted({ posts: three(h4) })), { owner, pay: true })
        let staleP = true
        const blindP = { ...Store, latestScan: async (hh: string, s: string) => (staleP ? ((staleP = false), null) : Store.latestScan(hh, s)) } as unknown as ScanDeps['store']
        const p2 = await run(h4, `w:${owner}`, { ...deps(scripted({ posts: three(h4) })), store: blindP }, { owner, pay: true })
        const replay = await run(h4, `w:${owner}`, deps(scripted({ posts: three(h4) })), { owner, pay: true })
        check('4 no double charge: two paid presses for one scan (the late one, then a replayed POST) cost 100 answers once', p1.kind === 'done' && p2.kind === 'done' && replay.kind === 'done' && (await bal(owner)) === 150 && (await rowsOf(h4)).length === 1 && (await Store.paidScansToday(owner)) === 1, `bal=${await bal(owner)} rows=${(await rowsOf(h4)).length}`)
        // two paid presses at the very same instant
        const h5 = H('rc2')
        const x5 = slow(h5)
        const both = await Promise.all([run(h5, `w:${owner}`, deps(x5), { owner, pay: true }), run(h5, `w:${owner}`, deps(x5), { owner, pay: true })])
        check('4 no double charge: two paid presses at the same instant open one scan and charge once', both.filter((o) => o.kind === 'done').length === 1 && both.filter((o) => o.kind === 'joined').length === 1 && (await bal(owner)) === 50 && (await rowsOf(h5)).length === 1, `${both.map((o) => o.kind)} bal=${await bal(owner)}`)
      })
      // one free scan, two markets at once
      const h6 = H('mk2')
      const req6 = who()
      const x6 = slow(h6)
      const pair = await Promise.all([run(h6, req6, deps(x6)), runScan({ handle: h6, symbol: 'ETH', requester: req6, internal: false }, deps(x6))])
      check('4 one free scan, two markets at once: one scan opens and the other is refused 429 with somewhere to go (the count is read under the lock)', pair.filter((o) => o.kind === 'done').length === 1 && pair.filter((o) => o.kind === 'refused' && o.http === 429 && o.body.next.length > 0).length === 1 && (await rowsOf(h6)).length === 1, `${pair.map((o) => (o.kind === 'refused' ? o.http : o.kind))}`)
    }

    // ── 5. A reload mid-scan: nobody is waiting, the scan still ends, and a look follows it ──
    {
      const h = H('rld')
      const req = who()
      const going = run(h, req, deps(scripted({ profile: async (x) => (await sleep(1500), profileOf(x)), posts: three(h) })))
      // The page reloads once the scan's row is open (the first moment a fresh page could see it).
      for (let k = 0; k < 40 && (await rowsOf(h)).length === 0; k++) await sleep(50)
      const mid = await look(h, req)
      const midRow = mid.status === 'scanning' ? await Store.getScan(mid.scanId) : null
      const out = await going
      const end = await look(h, req)
      const endRow = mid.status === 'scanning' ? await Store.getScan(mid.scanId) : null
      check('5 a reload mid-scan: a look from a fresh page says scanning (the id and a note to poll), the scan runs to its end with nobody waiting on it, and the next look is the record', mid.status === 'scanning' && midRow?.status === 'running' && out.kind === 'done' && end.status === 'ready' && end.record.tally.total === 2 && endRow?.status === 'done' && !!endRow.finishedAt, `${J(mid)} ${J(endRow)}`)
    }

    // ── 6. The labeler fails, is slow, or answers junk ──
    {
      // a label for a post that was never sent
      const h = H('jnk')
      const other = H('oth')
      const victim = post(other, 30, 77, 'gm, nothing about markets')
      await Store.saveProfile(profileOf(other))
      await Store.savePosts([victim])
      const mine = three(h)
      const junk: ScanDeps['label'] = async (posts) => ({
        labels: [
          ...posts.map((p) => ({ postId: p.id, label: { stance: 'none' as const, conviction: 0 as const, quote: null } })),
          { postId: victim.id, label: { stance: 'bear' as const, conviction: 3 as const, quote: 'gm' } },
          { postId: posts[0].id, label: { stance: 'bear' as const, conviction: 3 as const, quote: 'Buying' } },
        ],
        unlabeled: [],
        model: 'pin-model',
      })
      const out = await run(h, who(), deps(scripted({ posts: mine }), { label: junk }))
      const stray = await prisma.xCall.findMany({ where: { postId: victim.id } })
      const got = await Store.labelsFor(h, 'BTC')
      check('6 a label for a post that was not sent: it is dropped (it used to be written onto whatever post carried that id, another account\'s included), and a second label for one post does not replace the first', out.kind === 'done' && stray.length === 0 && got.length === 3 && got.every((l) => l.stance === 'none'), `stray=${stray.length} ${J(got, 200)}`)

      // the real labeler over a model that answers junk
      const hj = H('mdl')
      const reqJ = who()
      const bad = (raw: string): ScanDeps['label'] => (posts, sym, d) => labelPosts(posts, sym, { ...d, model: async () => raw, minCallMs: 0 })
      const outJ = await run(hj, reqJ, deps(scripted({ posts: three(hj) }), { label: bad('I am sorry, I cannot help with that.') }))
      const rowJ = (await rowsOf(hj))[0]
      const seenJ = await look(hj, reqJ)
      check('6 a model that answers words instead of JSON: the scan ends done, the posts are kept unlabeled, the visitor is told ("Labeled 0 of 3 posts. Open it again to finish.") and the record says 3 are still to label and counts nothing', outJ.kind === 'done' && outJ.unlabeled === 3 && rowJ?.status === 'done' && rowJ.note === 'Labeled 0 of 3 posts. Open it again to finish.' && rowJ.callsFound === 0 && seenJ.status === 'ready' && seenJ.unlabeled === 3 && seenJ.record.tally.total === 0, `${J(outJ)} ${J(rowJ)}`)
      const outJ2 = await run(hj, reqJ, deps(scripted({}), { label: bad('still not json') }))
      const seenJ2 = await look(hj, reqJ)
      check('6 the same junk a second time: the posts are settled as "not a call" for good, so "finish" cannot be pressed for ever against the house\'s model', outJ2.kind === 'done' && outJ2.unlabeled === 0 && seenJ2.status === 'ready' && !seenJ2.unlabeled && (await rowsOf(hj)).length === 1, `${J(outJ2)} ${J(seenJ2, 120)}`)

      // a quote that is not in the post, and a stance for an index that was not sent
      const hq = H('qte')
      const lie = JSON.stringify([{ i: 1, stance: 'bull', conviction: 3, quote: 'to the moon, guaranteed' }, { i: 9, stance: 'bear', conviction: 3, quote: 'gm' }])
      const outQ = await run(hq, who(), deps(scripted({ posts: three(hq) }), { label: bad(lie) }))
      const gotQ = await Store.labelsFor(hq, 'BTC')
      check('6 a quote that is not in the post, and a stance for a post that was not sent: no call is made of either (the post\'s own words are the only words shown)', outQ.kind === 'done' && gotQ.length === 3 && gotQ.every((l) => l.stance === 'none'), J(gotQ, 300))

      // the model never answers: the labeler is cut off at the scan's deadline
      const ht = H('tmo')
      const hangModel: ScanDeps['label'] = (posts, sym, d) => labelPosts(posts, sym, { ...d, minCallMs: 0, model: (call) => new Promise<string>((_r, rej) => (call as { signal?: AbortSignal }).signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true })) })
      const t0 = Date.now()
      const outT = await awake(() => run(ht, who(), deps(scripted({ posts: three(ht) }), { label: hangModel }), { deadlineMs: Date.now() + 700 }))
      const took = Date.now() - t0
      check('6 a model that never answers: the call is cut off at the scan\'s deadline, the scan ends done inside its time with the posts kept to finish', outT.kind === 'done' && outT.unlabeled === 3 && took < 6_000 && (await rowsOf(ht))[0]?.status === 'done', `${took}ms ${J(outT)}`)
    }

    // ── 7. No half-written public record ──
    {
      const big = (h: string) => profileOf(h, 50_000)
      const hf = H('pub')
      await run(hf, who(), deps(scripted({ profile: (x) => big(x), search: () => { throw new XApi.XApiError('unavailable', 'X did not answer (HTTP 503).', 503) } })))
      const hu = H('pb2')
      await run(hu, who(), deps(scripted({ profile: (x) => big(x), posts: three(hu) }), { label: async () => { throw new Error('labeler exploded') } }))
      const hg = H('pb3')
      await run(hg, who(), deps(scripted({ profile: (x) => big(x), posts: three(hg) })))
      const listed = async (h: string) => (await Store.listPlotted({ limit: 50, handle: h })).length
      check('7 the public list: an account whose only scan failed is not listed, nor is one whose posts are read but not yet labeled; the same account with a finished, labeled scan is', (await listed(hf)) === 0 && (await listed(hu)) === 0 && (await listed(hg)) === 1, `${await listed(hf)}/${await listed(hu)}/${await listed(hg)}`)
      const seenF = await look(hf, who())
      check('7 the record of a failed scan is "not scanned" with the reason, never a record with a tally', seenF.status === 'unscanned' && /did not finish/.test(seenF.reason ?? ''), J(seenF))
    }

    // ── 8. A market with almost no price history ──
    {
      const M = Market as unknown as { historyFor?: (s: string, o?: { count?: (s: string) => Promise<number | null> }) => Promise<Market.HistoryDoor> }
      const h = H('thn')
      const req = who()
      const x = scripted({ posts: three(h) })
      const history = (n: number | null) => ({ history: (s: string) => M.historyFor!(s, { count: async () => n }) }) as Partial<ScanDeps>
      const out = M.historyFor ? await run(h, req, deps(x, history(7))) : null
      check('8 seven daily candles: the scan is refused 422 in words BEFORE a row opens: X is not asked, nothing is spent, the free scan is not counted, and there is somewhere to go', !!out && out.kind === 'refused' && out.http === 422 && /only 7 days of price history/.test(out.body.reason) && out.body.next.length >= 2 && x.profiles === 0 && (await rowsOf(h)).length === 0 && (await Store.scansToday(req)) === 0 && (await Store.lookupsToday(req)) === 0, J(out))
      const down = M.historyFor ? await run(h, req, deps(x, history(null))) : null
      check('8 the chart feed does not answer: the scan waits (503, "Nothing was spent") instead of spending on a record that could not be drawn', !!down && down.kind === 'refused' && down.http === 503 && x.profiles === 0 && (await rowsOf(h)).length === 0, J(down))
      const ok = M.historyFor ? await run(h, req, deps(x, history(400))) : null
      check('8 enough history: the same scan runs', !!ok && ok.kind === 'done' && x.profiles === 1, J(ok))
    }
  } finally {
    for (const o of owners) await prisma.creditLedgerEntry.deleteMany({ where: { ownerAddress: o } }).catch(() => undefined)
    const left = await clean(prisma)
    const ledger = owners.length ? await prisma.creditLedgerEntry.count({ where: { ownerAddress: { in: owners } } }) : 0
    check('db: the pins remove every row they made', left === 0 && ledger === 0, `${left}/${ledger}`)
  }
}

async function withEnv<T>(vals: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {}
  for (const k of Object.keys(vals)) {
    saved[k] = process.env[k]
    if (vals[k] === undefined) delete process.env[k]
    else process.env[k] = vals[k]
  }
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

if (process.argv[1]?.endsWith('scan-gtm-reliability-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    try {
      reliabilityPins(check)
      await reliabilityPinsAsync(check)
      await reliabilityPinsDb(check)
    } catch (e) {
      check('the pins ran to the end', false, String(e instanceof Error ? (e.stack ?? e.message) : e).slice(0, 600))
    }
    console.log(failed ? `\n${failed} of ${n} scan-gtm reliability pins failed` : `\nall ${n} scan-gtm reliability pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
