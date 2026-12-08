// Scan a list of X accounts, one market each, for the outreach desk (squad called-gtm, lane OUTREACH).
//
//   DATABASE_URL=... npx tsx scripts/called-batch-scan.ts <handles.csv>                       (dry run: the default)
//   DATABASE_URL=... npx tsx scripts/called-batch-scan.ts <handles.csv> --apply --max-usd=5   (spends real money on X)
//   ... --public                                                                               (lists every finished scan at once; see below)
//   ... --deep [--deep-days=365] [--deep-posts=800]                                            (THE DEEP SETTING; see below)
//
// The CSV is `handle,symbol` (more columns are ignored; a `handle` header line and `#` lines are skipped).
//
// DRY RUN (default): per pair, whether it is already scanned on the database in DATABASE_URL, the most a scan
// can cost (budget maxScanCostUsd), and the total. Nothing is read from X, nothing is written.
//
// --apply --max-usd=<N>: runs the MISSING scans one at a time through the SAME function the scan route uses
// (lib/called-it/scan runScan), as an INTERNAL run by default (review B2): the record exists and can be read by
// address, but it is on no list and no board (/x, /t/<SYM> Community, the outreach desk) until a person has read
// every call on it, hits and misses, and published it with `scripts/called-publish.ts <handle> <symbol> --apply`.
// `--public` makes the runs public at once (a one-line warning says so); it is never the default. Its own requester is `ip:outreach-batch`.
// It stops before the total of worst cases could pass --max-usd. The house's own daily caps
// (lib/called-it/budget, decided under the scan lock) still apply to every scan; a refusal stops the batch.
// NOTE: `ip:` is a guest requester, and a guest gets XCALLS_GUEST_SCANS free scans a day (0 unless set), so an
// --apply run needs XCALLS_GUEST_SCANS=<n> in THIS process's environment, and the house's free pool
// (XCALLS_DAILY_USD_CAP, $5 a day) bounds it too. Only Nate runs --apply: it is his money.
//
// --deep (2026-12-07; ONE YEAR since 2026-12-08, Nate: "1 year limit for all"): for accounts about to be written to. A
// scan reads the whole year under a cap of 800 posts (spec DEEP_SCAN_*; --deep-days shortens it, never past a year;
// --deep-posts changes the cap inside spec's outer bound), where a scan made before 2026-12-08 stopped at 150 posts (every scan reads up to 800 since), which a
// prolific account fills in five months. A pair ALREADY scanned is not
// skipped: its newer posts are topped up by an ordinary scan when the record is a day old, then ONE deep pass reads
// only the stretch older than what the finished scans reached. A deep pass that stops at its cap leaves the rest
// for the next --deep run. The worst case of one deep pass is $4.01 at the defaults, so an --apply --deep run needs
// XCALLS_DAILY_USD_CAP raised in THIS process's environment too (the day's pool must hold a whole worst case), and
// the requester's lookup limit (spec GUEST_LOOKUPS_PER_DAY rows a day) bounds how many pairs one day can take.
//
// It prints the database host first and refuses any host that is not the TEST one unless --host-ok=<host>
// names it (the fence of scripts/run-ddl.ts).
import { readFileSync } from 'node:fs'
import { DEEP_SCAN_POST_CAP, DEEP_SCAN_WINDOW_DAYS, cleanDeep } from '../lib/called-it/spec'

export const BATCH_REQUESTER = 'ip:outreach-batch'

export interface BatchArgs {
  file: string | null
  apply: boolean
  maxUsd: number | null
  hostOk: string | null
  /** Run the scans as public (listed at once). Off unless asked for (review B2). */
  publicRun: boolean
  /** The deep setting (spec DEEP_SCAN_*), or null for an ordinary batch. */
  deep: { windowDays: number; postCap: number } | null
}

/** Pure: the command line. `--apply` without a positive `--max-usd` is an error, never a default. */
export function parseBatchArgs(argv: readonly string[]): BatchArgs | { error: string } {
  const val = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? null
  const file = argv.find((a) => !a.startsWith('--')) ?? null
  const apply = argv.includes('--apply')
  const raw = val('max-usd')
  const maxUsd = raw !== null && /^\d+(\.\d+)?$/.test(raw) && Number(raw) > 0 ? Number(raw) : null
  if (!file) return { error: 'usage: tsx scripts/called-batch-scan.ts <handles.csv> [--apply --max-usd=<N>] [--host-ok=<host>]' }
  if (apply && maxUsd === null) return { error: '--apply needs --max-usd=<dollars> (a positive number): the most this batch may spend on X.' }
  if (raw !== null && maxUsd === null) return { error: '--max-usd must be a positive number of dollars.' }
  const days = val('deep-days')
  const posts = val('deep-posts')
  const wantsDeep = argv.includes('--deep')
  if ((days !== null || posts !== null) && !wantsDeep) return { error: '--deep-days and --deep-posts only mean something with --deep.' }
  const whole = (v: string | null) => v === null || /^\d{1,5}$/.test(v)
  if (!whole(days) || !whole(posts)) return { error: '--deep-days and --deep-posts must be whole numbers.' }
  const deep = wantsDeep ? cleanDeep({ windowDays: days === null ? DEEP_SCAN_WINDOW_DAYS : Number(days), postCap: posts === null ? DEEP_SCAN_POST_CAP : Number(posts) }) : null
  if (wantsDeep && !deep) return { error: '--deep-days must be at least 1 and --deep-posts at least 10.' }
  return { file, apply, maxUsd, hostOk: val('host-ok'), publicRun: argv.includes('--public'), deep }
}

/** Pure: `handle,symbol` rows from a CSV, cleaned and de-duplicated. Bad rows come back with the reason. */
export function parseBatchCsv(text: string): { pairs: { handle: string; symbol: string }[]; bad: string[] } {
  const pairs: { handle: string; symbol: string }[] = []
  const bad: string[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim()
    if (!l || l.startsWith('#')) continue
    const [h, s] = l.split(',').map((c) => c.trim())
    if (h?.toLowerCase() === 'handle') continue
    const handle = (h ?? '').replace(/^@/, '').toLowerCase()
    const symbol = (s ?? '').toUpperCase()
    if (!/^[a-z0-9_]{1,15}$/.test(handle)) {
      bad.push(`${l}: not an X handle (1 to 15 letters, numbers or underscores)`)
      continue
    }
    if (!/^[A-Z0-9.:_-]{1,20}$/.test(symbol)) {
      bad.push(`${l}: no market`)
      continue
    }
    const key = `${handle}|${symbol}`
    if (seen.has(key)) continue
    seen.add(key)
    pairs.push({ handle, symbol })
  }
  return { pairs, bad }
}

/** Pure: how many of the missing scans fit under the batch's cap, each at its worst case. */
export function scansThatFit(missing: number, worstUsd: number, maxUsd: number): number {
  if (worstUsd <= 0) return missing
  return Math.min(missing, Math.floor((maxUsd + 1e-9) / worstUsd))
}

/** Pure: how many pairs, taken in order, fit under the batch's cap when each has its own worst case. */
export function pairsThatFit(worsts: readonly number[], maxUsd: number): number {
  let left = maxUsd + 1e-9
  let n = 0
  for (const w of worsts) {
    if (w > left) break
    left -= w
    n++
  }
  return n
}

/** How long one pass of a deep batch may work. Under the store's SCAN_JOIN_MS (2 min), so a live row is never retired as dead. */
export const DEEP_PASS_MS = 100_000
/** Free label-finishing passes one pair may take after its read (each labels what the last left). */
export const DEEP_FINISH_PASSES = 40

function hostOf(url: string): string {
  try {
    return new URL(url.replace(/^"|"$/g, '')).host
  } catch {
    return ''
  }
}

async function main() {
  const args = parseBatchArgs(process.argv.slice(2))
  if ('error' in args) throw new Error(args.error)
  const host = hostOf(process.env.DATABASE_URL ?? '')
  if (!host) throw new Error('DATABASE_URL is not set (pass it inline; prisma reads .env, not .env.local)')
  const isTest = /^ep-tiny-butterfly/.test(host)
  console.log(`host: ${host}${isTest ? ' (TEST)' : ''}  ${args.apply ? `APPLY, at most $${args.maxUsd!.toFixed(2)}` : 'dry run (nothing is read from X, nothing is written)'}`)
  if (!isTest && args.hostOk !== host) throw new Error(`not the TEST host. Re-run with --host-ok=${host} if this database is meant.`)

  const { pairs, bad } = parseBatchCsv(readFileSync(args.file!, 'utf8'))
  for (const b of bad) console.log(`  skip  ${b}`)
  // Imported here so a bad command line fails before the database is touched.
  const Store = await import('../lib/called-it/store')
  const { maxScanCostUsd, scanPostCap, dailyUsdCap } = await import('../lib/called-it/budget')
  if (args.deep) return deepBatch({ ...args, deep: args.deep }, pairs)
  const worst = maxScanCostUsd(scanPostCap())
  const missing: { handle: string; symbol: string }[] = []
  for (const p of pairs) {
    const last = await Store.latestScan(p.handle, p.symbol)
    const state = !last ? 'not scanned' : last.status === 'done' ? `scanned ${new Date(last.finishedAt ?? last.startedAt).toISOString().slice(0, 10)} (${last.callsFound ?? 0} calls)` : `last scan ${last.status}`
    const need = !last || last.status !== 'done'
    if (need) missing.push(p)
    console.log(`  ${need ? 'SCAN' : 'have'}  @${p.handle.padEnd(15)} ${p.symbol.padEnd(8)} ${state}${need ? `  at most $${worst.toFixed(2)}` : ''}`)
  }
  const total = Math.round(missing.length * worst * 100) / 100
  const spent = await Store.spentTodayUsd()
  console.log(`\n${pairs.length} pairs, ${missing.length} to scan, at most $${total.toFixed(2)} on X (${scanPostCap()} posts a scan, $${worst.toFixed(2)} each at worst).`)
  console.log(`House free pool today: $${spent.toFixed(2)} spent of $${dailyUsdCap().toFixed(2)}; every scan is still decided against it under the scan lock.`)
  console.log(
    args.publicRun
      ? 'WARNING --public: every scan this batch finishes is listed at once (/x, the market\'s Community board, the desk) before anybody has read it.'
      : 'Internal runs (the default): nothing is listed until scripts/called-publish.ts <handle> <symbol> --apply publishes a pair you have read.',
  )
  if (!args.apply) {
    if (args.maxUsd !== null) console.log(`Under --max-usd=${args.maxUsd}: ${scansThatFit(missing.length, worst, args.maxUsd)} of ${missing.length} would run.`)
    console.log('Dry run: nothing was read from X and nothing was written. --apply --max-usd=<N> runs it (Nate only).')
    return
  }

  const fit = scansThatFit(missing.length, worst, args.maxUsd!)
  if (!process.env.X_BEARER_TOKEN) throw new Error('X_BEARER_TOKEN is not set: no scan can read X.')
  const { runScan } = await import('../lib/called-it/scan')
  let budgetLeft = args.maxUsd!
  for (const p of missing.slice(0, fit)) {
    if (budgetLeft + 1e-9 < worst) break
    const outcome = await runScan({ handle: p.handle, symbol: p.symbol, requester: BATCH_REQUESTER, internal: !args.publicRun })
    if (outcome.kind === 'refused') {
      console.log(`  STOP  @${p.handle} ${p.symbol}: ${outcome.body.reason}`)
      break
    }
    if (outcome.kind === 'joined') {
      console.log(`  join  @${p.handle} ${p.symbol}: a scan is already running`)
      continue
    }
    const row = outcome.scanId ? await Store.getScan(outcome.scanId) : null
    const cost = row?.costUsd ?? worst
    budgetLeft -= cost
    console.log(`  done  @${p.handle} ${p.symbol}: ${row?.note ?? 'done'} ($${cost.toFixed(3)})`)
  }
  if (fit < missing.length) console.log(`${missing.length - fit} pairs left: they would pass --max-usd.`)
  console.log(`Spent at most $${(args.maxUsd! - budgetLeft).toFixed(2)} of $${args.maxUsd!.toFixed(2)}.`)
}

async function deepBatch(args: BatchArgs & { deep: NonNullable<BatchArgs['deep']> }, pairs: { handle: string; symbol: string }[]) {
  const Store = await import('../lib/called-it/store')
  const { maxScanCostUsd, scanPostCap, dailyUsdCap } = await import('../lib/called-it/budget')
  const { runScan, deepPlan } = await import('../lib/called-it/scan')
  const { GUEST_LOOKUPS_PER_DAY } = await import('../lib/called-it/spec')
  const { deep } = args
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  const startedMs = Date.now()
  const deepFrom = Math.floor(startedMs / 86_400_000) * 86_400_000 - deep.windowDays * 86_400_000
  const deepWorst = maxScanCostUsd(deep.postCap)
  const topUpWorst = maxScanCostUsd(scanPostCap())
  console.log(`DEEP: back to ${day(deepFrom)} (${deep.windowDays} days), at most ${deep.postCap} posts a pass ($${deepWorst.toFixed(2)}).`)

  const todo: { handle: string; symbol: string; worst: number; hasPrior: boolean }[] = []
  for (const p of pairs) {
    const prior = await Store.finishedScans(p.handle, p.symbol)
    const plan = deepPlan(prior, deepFrom, startedMs)
    // A pair already scanned may first top up its newer posts with an ordinary scan (nothing when the record is a day old or less).
    const worst = plan ? deepWorst + (prior.length ? topUpWorst : 0) : 0
    if (plan) todo.push({ ...p, worst, hasPrior: prior.length > 0 })
    const state = !prior.length ? 'not scanned' : plan ? `read back to ${day(plan.toMs)}; older posts to read` : 'already reads that far back'
    console.log(`  ${plan ? 'DEEP' : 'have'}  @${p.handle.padEnd(15)} ${p.symbol.padEnd(8)} ${state}${plan ? `  at most $${worst.toFixed(2)}` : ''}`)
  }
  const total = Math.round(todo.reduce((n, t) => n + t.worst, 0) * 100) / 100
  const spent = await Store.spentTodayUsd()
  const pool = dailyUsdCap()
  console.log(`\n${pairs.length} pairs, ${todo.length} to read deeper, at most $${total.toFixed(2)} on X.`)
  console.log(`House free pool today: $${spent.toFixed(2)} spent of $${pool.toFixed(2)}; every pass is still decided against it under the scan lock.`)
  if (pool - spent < deepWorst) console.log(`  The pool has less than one deep pass left ($${deepWorst.toFixed(2)}): set XCALLS_DAILY_USD_CAP for this run, or the first pass is refused.`)
  console.log(`  This requester may open ${GUEST_LOOKUPS_PER_DAY} scan rows a UTC day (a pair takes one, or two with a top-up), and needs XCALLS_GUEST_SCANS set that high.`)
  console.log(
    args.publicRun
      ? 'WARNING --public: every scan this batch finishes is listed at once (/x, the market\'s Community board, the desk) before anybody has read it.'
      : 'Internal runs (the default): a pair never published stays unlisted until scripts/called-publish.ts <handle> <symbol> --apply.',
  )
  if (!args.apply) {
    if (args.maxUsd !== null) console.log(`Under --max-usd=${args.maxUsd}: ${pairsThatFit(todo.map((t) => t.worst), args.maxUsd)} of ${todo.length} would run.`)
    console.log('Dry run: nothing was read from X and nothing was written. --apply --max-usd=<N> runs it (Nate only).')
    return
  }

  if (!process.env.X_BEARER_TOKEN) throw new Error('X_BEARER_TOKEN is not set: no scan can read X.')
  const fit = pairsThatFit(todo.map((t) => t.worst), args.maxUsd!)
  let budgetLeft = args.maxUsd!
  let stopped = false
  for (const p of todo.slice(0, fit)) {
    if (budgetLeft + 1e-9 < p.worst) break
    const base = { handle: p.handle, symbol: p.symbol, requester: BATCH_REQUESTER, internal: !args.publicRun }
    const counted = new Set<string>()
    let cost = 0
    let note = 'done'
    // One pass; its row's cost is counted once, and only when this run opened it.
    const pass = async (withDeep: boolean): Promise<{ unlabeled: number } | null> => {
      const outcome = await runScan({ ...base, deadlineMs: Date.now() + DEEP_PASS_MS, ...(withDeep ? { deep } : {}) })
      if (outcome.kind === 'refused') {
        console.log(`  STOP  @${p.handle} ${p.symbol}: ${outcome.body.reason}`)
        stopped = true
        return null
      }
      if (outcome.kind === 'joined') {
        console.log(`  join  @${p.handle} ${p.symbol}: a scan is already running`)
        return null
      }
      const row = outcome.scanId ? await Store.getScan(outcome.scanId) : null
      if (row && row.startedAt >= startedMs && !counted.has(row.id)) {
        counted.add(row.id)
        cost += row.costUsd
        note = row.note ?? note
      }
      return { unlabeled: outcome.unlabeled }
    }
    // Finish whatever an earlier pass left unlabeled (free: an ordinary ask reads nothing while the record is fresh).
    const drain = async (from: { unlabeled: number } | null) => {
      let at = from
      for (let i = 0; at && at.unlabeled > 0 && i < DEEP_FINISH_PASSES; i++) at = await pass(false)
      return at
    }
    // 1. The newer posts, for a pair already scanned. 2. The one deep pass. 3. The labels it had no time for.
    let ok: { unlabeled: number } | null = p.hasPrior ? await drain(await pass(false)) : { unlabeled: 0 }
    if (ok) ok = await drain(await pass(true))
    budgetLeft -= cost
    if (ok) {
      const after = await Store.finishedScans(p.handle, p.symbol)
      const left = deepPlan(after, deepFrom, Date.now())
      console.log(`  done  @${p.handle} ${p.symbol}: ${note} ($${cost.toFixed(3)})${left ? `  Reads back to ${day(left.toMs)}; run --deep again for the rest.` : ''}${ok.unlabeled > 0 ? `  ${ok.unlabeled} posts still unlabeled: opening the record finishes them.` : ''}`)
    }
    if (stopped) break
  }
  if (fit < todo.length) console.log(`${todo.length - fit} pairs left: they would pass --max-usd.`)
  console.log(`Spent $${(args.maxUsd! - budgetLeft).toFixed(2)} of $${args.maxUsd!.toFixed(2)}.`)
}

if (process.argv[1]?.endsWith('called-batch-scan.ts')) {
  main()
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e)
      process.exitCode = 1
    })
    .finally(async () => {
      try {
        const { default: prisma } = await import('../lib/db')
        await prisma.$disconnect()
      } catch {
        /* never connected */
      }
    })
}
