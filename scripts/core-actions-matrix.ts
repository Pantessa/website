// scripts/core-actions-matrix.ts — the live gate for squad chain-actions'
// invariant: a core chain action (send, wrap/unwrap, allowance, wallet read)
// answers the SAME way whatever working set, wallet state, Auto-Router mode
// or origin the turn arrived with.
//
//   BASE=http://localhost:<port> npm run drive:core-actions [-- flags]
//
// Posts every ask in scripts/core-actions-corpus.ts to /api/chat across
//   working sets × wallet states × origins, and fails unless:
//   (a) the outcome (and buildPath, and for builds the pinned fields) matches the corpus,
//   (b) INVARIANCE: buildPath and, for builds, txRequest.{to,data,value,chainId}
//       are identical across every working set (sized builds: to, chain,
//       selector, recipient, and the amount within a tolerance),
//   (c) no reply says a capability is missing (FORBIDDEN_REPLY),
//   (d) a core ask never lands on the planner.
// Not-core rows (every lane's MUST NOT list) only check no core layer took them.
//
// Flags:
//   --only <substr>     rows whose id or ask contains it (comma = any of)
//   --sets a,b,c        working sets to drive (default: all; names below)
//   --strict            pending reds fail too (the coordinator's final pass)
//   --json <file>       every cell, machine readable
//   --concurrency N     parallel turns (default 2; 1 while another harness runs)
//   --no-guest-ar       skip Auto-Router cells with no wallet (on a build where
//                       core asks still reach the Auto-Router, those cells can
//                       spend house money; the baseline on main uses this)
//   --no-origins        skip the link/embed cells
//   --quiet             print tables only for rows with a red
//   --dry               print the cell plan and exit (posts nothing)
//
// Read-only in effect: the route builds artifacts for a wallet to sign; this
// script holds no key that could sign them (the funded wallet is an ADDRESS),
// signs nothing and sends nothing. Every turn carries x-yf-internal-run: 1 and
// x-yf-no-ask-log: 1. Funded-wallet turns ride a throwaway SIWE session so the
// unsigned-turn fence (60/h per wallet) never walls the run; no-wallet turns
// carry no session (a stranger), which loopback traffic leaves unfenced.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'
import { DEFAULT_CHAT_FLEET_SLUGS } from '../lib/free-fleet'
import {
  CORE_ACTIONS_CORPUS,
  CORE_BUILD_PATHS,
  DECLINE_PATHS,
  FORBIDDEN_REPLY,
  FUNDED_WALLET,
  PLANNER_PATHS,
  READ_PATHS,
  corpusByAction,
  type CellKind,
  type CorpusRow,
  type Expect,
  type Lane,
  type Outcome,
} from './core-actions-corpus'

const BASE = (process.env.BASE ?? 'http://localhost:3000').replace(/\/$/, '')
const argv = process.argv.slice(2)
const flag = (k: string) => argv.includes(`--${k}`)
const opt = (k: string): string | undefined => {
  const i = argv.findIndex((a) => a === `--${k}` || a.startsWith(`--${k}=`))
  if (i === -1) return undefined
  const a = argv[i]
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[i + 1]
}

// ── Working sets ─────────────────────────────────────────────────────────────
interface WorkingSet {
  name: string
  slugs: readonly string[]
  autoRouter?: boolean
}
const ALL_SETS: WorkingSet[] = [
  { name: 'none', slugs: [] },
  { name: 'uniswap', slugs: ['uniswap-free'] },
  { name: 'near', slugs: ['near-intents-mcp-yeetful'] },
  { name: 'robinhood', slugs: ['robinhood-free'] },
  { name: 'hyperliquid', slugs: ['hyperliquid-free'] },
  { name: 'snapshot', slugs: ['snapshot-free'] },
  { name: 'wallet-tool', slugs: ['yeetful-tool-wallet'] },
  { name: 'share', slugs: ['robinhood-free', 'near-intents-mcp-yeetful', 'uniswap-free'] },
  { name: 'fleet', slugs: DEFAULT_CHAT_FLEET_SLUGS },
  { name: 'autoRouter', slugs: [], autoRouter: true },
]
/** Not-core rows are only checked for "no core layer took it": three sets prove that. */
const NOT_CORE_SETS = ['none', 'share', 'autoRouter']
/** link/embed cells: the empty set and the share's three. */
const ORIGIN_SETS = ['none', 'share']

type WalletState = 'funded' | 'none'
type Origin = 'first-party' | 'link' | 'embed'
interface Cell {
  row: CorpusRow
  set: WorkingSet
  wallet: WalletState
  origin: Origin
  expect: Expect
}

// ── One turn ─────────────────────────────────────────────────────────────────
interface TxReq {
  to?: string
  data?: string
  value?: string
  chainId?: number
}
interface Got {
  status: number
  ms: number
  layer: string
  buildPath?: string
  outcome: Outcome | 'other'
  reply: string
  tx?: TxReq
  jobId?: string
  chips: string[]
  error?: string
}

let sessionCookie: string | null = null

async function signInThrowaway(): Promise<string> {
  const acct = privateKeyToAccount(generatePrivateKey())
  const nonceRes = await fetch(`${BASE}/api/auth/nonce`, { headers: { 'x-yf-internal-run': '1' } })
  const nonceCookie = (nonceRes.headers.getSetCookie?.() ?? []).map((c) => c.match(/^yf_siwe_nonce=([^;]+)/)?.[0]).find(Boolean)
  const { nonce } = (await nonceRes.json()) as { nonce: string }
  const message = createSiweMessage({ address: acct.address, chainId: 8453, domain: new URL(BASE).host, nonce, uri: BASE, version: '1' })
  const signature = await acct.signMessage({ message })
  const res = await fetch(`${BASE}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yf-internal-run': '1', ...(nonceCookie ? { cookie: nonceCookie } : {}) },
    body: JSON.stringify({ message, signature }),
  })
  const session = (res.headers.getSetCookie?.() ?? []).map((c) => c.match(/^yf_session=([^;]+)/)?.[0]).find(Boolean)
  if (!session) throw new Error(`SIWE sign-in failed (${res.status})`)
  return session
}

function optionsOf(clarify: unknown): string[] {
  const opts = (clarify as { options?: unknown[] } | undefined)?.options
  if (!Array.isArray(opts)) return []
  return opts
    .map((o) => (typeof o === 'string' ? o : String((o as { resume?: unknown; label?: unknown }).resume ?? (o as { label?: unknown }).label ?? '')))
    .filter(Boolean)
    .sort()
}

function classify(j: Record<string, unknown>): Pick<Got, 'layer' | 'buildPath' | 'outcome'> {
  const bp = typeof j.buildPath === 'string' ? j.buildPath : undefined
  if (j.rateGate) return { layer: 'rate-gate', buildPath: bp, outcome: 'other' }
  if (j.planGate) return { layer: 'house-gate (planner-bound)', buildPath: bp, outcome: 'not-core' }
  // The planner's prose answer carries receipts/payer; a wallet-mode plan carries `plan`.
  const planner = 'receipts' in j || 'payer' in j || Array.isArray(j.plan)
  const layer = bp
    ? `${bp}${planner ? ' (planner)' : ''}`
    : j.connectWallet
      ? 'connect-door'
      : j.voteRequest || j.voteProposal
        ? 'vote-gate'
        : planner
          ? 'planner'
          : 'no-buildPath'
  if (j.txRequest || j.jobId) return { layer, buildPath: bp, outcome: 'build' }
  if (j.connectWallet === true) return { layer, buildPath: bp, outcome: 'connect' }
  if (bp && READ_PATHS.has(bp)) return { layer, buildPath: bp, outcome: 'read' }
  if (bp && DECLINE_PATHS.has(bp)) return { layer, buildPath: bp, outcome: 'decline' }
  if (bp && (CORE_BUILD_PATHS.has(bp) || bp === 'native-job')) return { layer, buildPath: bp, outcome: 'problem' }
  return { layer, buildPath: bp, outcome: 'not-core' }
}

async function post(cell: Cell): Promise<Got> {
  const { row, set, wallet, origin } = cell
  const body: Record<string, unknown> = {
    message: row.ask,
    history: [],
    activeServers: set.slugs.map((slug) => ({ slug })),
    ...(set.autoRouter ? { autoRouter: true } : {}),
    ...(wallet === 'funded' ? { walletAddress: FUNDED_WALLET } : {}),
    ...(row.selectedChainId ? { selectedChainId: row.selectedChainId } : {}),
    ...(origin === 'embed' ? { embedOrigin: 'https://matrix-host.invalid' } : {}),
    ...(origin === 'link' ? { intentLinkSlug: 'core-matrix-probe' } : {}),
  }
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-yf-no-ask-log': '1', 'x-yf-internal-run': '1' }
  if (wallet === 'funded' && sessionCookie) headers.cookie = sessionCookie
  const t0 = Date.now()
  let lastErr = ''
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`${BASE}/api/chat`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) })
      const ct = res.headers.get('content-type') ?? ''
      if (ct.includes('text/event-stream')) {
        const events = (await res.text())
          .split('\n\n')
          .map((b) => b.trim())
          .filter((b) => b.startsWith('data:'))
          .map((b) => {
            try {
              return JSON.parse(b.slice(5).trim()) as { type?: string; content?: string }
            } catch {
              return {}
            }
          })
        const reply = events.find((e) => e.type === 'reply')?.content ?? ''
        return { status: res.status, ms: Date.now() - t0, layer: 'auto-router (stream)', outcome: 'not-core', reply: String(reply), chips: [] }
      }
      const text = await res.text()
      let j: Record<string, unknown>
      try {
        j = JSON.parse(text) as Record<string, unknown>
      } catch {
        lastErr = `HTTP ${res.status} non-JSON: ${text.slice(0, 80)}`
        if (res.status >= 500 && attempt === 1) continue
        return { status: res.status, ms: Date.now() - t0, layer: 'error', outcome: 'other', reply: text.slice(0, 200), chips: [], error: lastErr }
      }
      if (res.status >= 500 && attempt === 1) {
        lastErr = `HTTP ${res.status}`
        continue
      }
      const c = classify(j)
      const tx = j.txRequest && typeof j.txRequest === 'object' ? (j.txRequest as TxReq) : undefined
      return {
        status: res.status,
        ms: Date.now() - t0,
        ...c,
        reply: typeof j.reply === 'string' ? j.reply : String(j.error ?? ''),
        tx,
        jobId: typeof j.jobId === 'string' ? j.jobId : undefined,
        chips: optionsOf(j.clarify),
        ...(res.status !== 200 ? { error: `HTTP ${res.status}` } : {}),
      }
    } catch (e) {
      lastErr = (e as Error).message
      if (attempt === 1) await new Promise((r) => setTimeout(r, 1500))
    }
  }
  return { status: 0, ms: Date.now() - t0, layer: 'error', outcome: 'other', reply: '', chips: [], error: lastErr }
}

// ── Assertions ───────────────────────────────────────────────────────────────
const asArr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x])
const lc = (s: string | undefined) => (s ?? '').toLowerCase()

interface TxNorm {
  to: string
  chainId: number
  selector: string
  recipient: string
  atoms: bigint
  data: string
  value: string
}
function normTx(tx: TxReq): TxNorm {
  const data = lc(tx.data && tx.data !== '0x' ? tx.data : '')
  const selector = data ? data.slice(0, 10) : '0x'
  const word = (i: number) => (data.length >= 10 + 64 * (i + 1) ? data.slice(10 + 64 * i, 10 + 64 * (i + 1)) : '')
  let recipient = lc(tx.to)
  let atoms = BigInt(tx.value ?? '0')
  if (selector === '0xa9059cbb' || selector === '0x095ea7b3') {
    recipient = `0x${word(0).slice(24)}`
    atoms = BigInt(`0x${word(1) || '0'}`)
  } else if (selector === '0x2e1a7d4d') {
    recipient = ''
    atoms = BigInt(`0x${word(0) || '0'}`)
  } else if (selector === '0xd0e30db0') {
    recipient = ''
  }
  return { to: lc(tx.to), chainId: Number(tx.chainId ?? 0), selector, recipient, atoms, data, value: String(tx.value ?? '0') }
}

function checkPin(row: CorpusRow, tx: TxReq): string | null {
  const pin = row.pin
  if (!pin) return null
  const n = normTx(tx)
  if (n.chainId !== pin.chainId) return `chainId ${n.chainId} ≠ ${pin.chainId}`
  if (n.to !== lc(pin.target)) return `to ${n.to} ≠ ${lc(pin.target)}`
  if ((pin.selector ?? '0x') !== n.selector) return `selector ${n.selector} ≠ ${pin.selector ?? '0x (native)'}`
  if (pin.recipient && n.recipient !== lc(pin.recipient)) return `recipient ${n.recipient} ≠ ${lc(pin.recipient)}`
  if (pin.atoms !== undefined && n.atoms !== BigInt(pin.atoms)) return `amount ${n.atoms} ≠ ${pin.atoms} atoms`
  if (pin.sized && n.atoms <= BigInt(0) && pin.selector !== '0x095ea7b3') return 'sized amount is 0'
  return null
}

function cellKinds(c: Cell): CellKind[] {
  const k: CellKind[] = []
  if (c.set.autoRouter) k.push('autoRouter')
  if (c.wallet === 'none') k.push('noWallet')
  if (c.origin !== 'first-party') k.push('origin')
  if (k.length === 0) k.push('set')
  return k
}
function pendingLane(c: Cell): Lane | null {
  const p = c.row.pending
  if (!p) return null
  if (typeof p === 'string') return p
  return p.cells.some((k) => cellKinds(c).includes(k)) ? p.lane : null
}

/** null = green, else the reason. */
/** The answer itself, without the diagnostics footer the route appends
 *  ("No inference agent selected…" is a fact about the engine, not a
 *  capability the reply says is missing). */
const answerOf = (reply: string) => reply.split(/\n\s*(?:ℹ️|⚙️)/)[0]

function judge(c: Cell, g: Got): string | null {
  const { row, expect } = c
  if (g.outcome === 'other') return g.error ?? `${g.layer}`
  const outs = asArr(expect.outcome)
  const corePath = !!g.buildPath && CORE_BUILD_PATHS.has(g.buildPath)
  if (outs.length === 1 && outs[0] === 'not-core') {
    if (corePath) return `a core layer took a MUST NOT ask (${g.buildPath})`
    if (row.checkCopy && FORBIDDEN_REPLY.test(answerOf(g.reply))) return 'reply says a capability is missing'
    return null
  }
  if (outs.includes('not-core') && !corePath && g.outcome !== 'build') {
    if (FORBIDDEN_REPLY.test(answerOf(g.reply))) return 'reply says a capability is missing'
    return null
  }
  if (g.buildPath && PLANNER_PATHS.has(g.buildPath)) return `core ask reached the planner (${g.buildPath})`
  if (!outs.includes(g.outcome)) return `outcome ${g.outcome} ≠ ${outs.join('|')}`
  const paths = asArr(expect.buildPath)
  if (g.outcome !== 'connect' && paths.length && !(g.buildPath && paths.includes(g.buildPath))) return `buildPath ${g.buildPath ?? '(none)'} ≠ ${paths.join('|')}`
  if (FORBIDDEN_REPLY.test(answerOf(g.reply))) return 'reply says a capability is missing'
  if (row.forbidSingleTx && g.tx && g.buildPath === 'native-transfer') return 'built ONE send for a two-recipient ask'
  if (g.outcome === 'build' && g.tx && c.wallet === 'funded') {
    const bad = checkPin(row, g.tx)
    if (bad) return `pin: ${bad}`
  }
  return null
}

/** The invariance signature of one cell (sized builds compared separately). */
function signature(row: CorpusRow, g: Got): string {
  const base = `${g.outcome}|${g.buildPath ?? '-'}`
  if (g.outcome === 'build' && g.tx) {
    const n = normTx(g.tx)
    if (row.pin?.sized) return `${base}|${n.to}|${n.chainId}|${n.selector}|${n.recipient}`
    return `${base}|${n.to}|${n.chainId}|${n.data}|${n.value}`
  }
  if (g.outcome === 'build' && g.jobId) return `${base}|job`
  return `${base}|${g.chips.join(',')}`
}
const AMOUNT_TOLERANCE = 0.03

interface Result {
  cell: Cell
  got: Got
  red: string | null
  pending: Lane | null
}

/** Rows whose answer differs across working sets (any cell, red or not). */
const VARIES = new Set<string>()
function checkInvariance(results: Result[]): void {
  const groups = new Map<string, Result[]>()
  for (const r of results) {
    // A row that may fall through to a model (not-core allowed) has no invariance claim.
    if (asArr(r.cell.expect.outcome).includes('not-core')) continue
    if (r.got.outcome === 'other') continue
    const k = `${r.cell.row.id}|${r.cell.wallet}|${r.cell.origin}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  for (const rs of groups.values()) {
    if (rs.length < 2) continue
    const counts = new Map<string, number>()
    for (const r of rs) counts.set(signature(r.cell.row, r.got), (counts.get(signature(r.cell.row, r.got)) ?? 0) + 1)
    const [major] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
    if (counts.size > 1) VARIES.add(rs[0].cell.row.id)
    for (const r of rs) {
      const sig = signature(r.cell.row, r.got)
      if (sig !== major) {
        // A cell already red for its outcome says enough; a GREEN cell that
        // differs from its siblings is the invariance failure itself.
        if (!r.red) r.red = `varies across sets: ${sig.slice(0, 70)} vs most ${major.slice(0, 70)}`
        continue
      }
      // Sized builds: amounts within the tolerance of the group's median.
      if (r.cell.row.pin?.sized && r.got.tx) {
        const amts = rs.filter((x) => x.got.tx && signature(x.cell.row, x.got) === major).map((x) => normTx(x.got.tx!).atoms).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        const mid = amts[Math.floor(amts.length / 2)]
        const a = normTx(r.got.tx).atoms
        if (mid > BigInt(0)) {
          const diff = Number(a > mid ? a - mid : mid - a) / Number(mid)
          if (diff > AMOUNT_TOLERANCE) r.red = `${r.red ? `${r.red}; ` : ''}amount ${a} is ${(diff * 100).toFixed(1)}% off the sets' ${mid}`
        }
      }
    }
  }
}

// ── Plan the cells ───────────────────────────────────────────────────────────
function planCells(rows: readonly CorpusRow[], sets: WorkingSet[], o: { guestAr: boolean; origins: boolean }): Cell[] {
  const cells: Cell[] = []
  for (const row of rows) {
    const notCore = asArr(row.outcome).every((x) => x === 'not-core')
    const rowSets = notCore ? sets.filter((s) => NOT_CORE_SETS.includes(s.name)) : sets
    for (const set of rowSets) cells.push({ row, set, wallet: 'funded', origin: 'first-party', expect: set.autoRouter && row.autoRouter ? row.autoRouter : row })
    if (row.noWallet) {
      for (const set of sets) {
        if (set.autoRouter && !o.guestAr) continue
        cells.push({ row, set, wallet: 'none', origin: 'first-party', expect: row.noWallet })
      }
    }
    if (row.origins && o.origins) {
      for (const set of sets.filter((s) => ORIGIN_SETS.includes(s.name))) {
        for (const origin of ['link', 'embed'] as const) cells.push({ row, set, wallet: 'funded', origin, expect: row.thirdParty ?? row })
      }
    }
  }
  return cells
}

async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>, gapMs: number): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
      if (gapMs) await new Promise((r) => setTimeout(r, gapMs))
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, n) }, worker))
  return out
}

function otherHarnessRunning(): boolean {
  try {
    return execSync('pgrep -f "[t]sx.*scripts/test-api"', { encoding: 'utf8' }).trim().length > 0
  } catch {
    return false
  }
}

const cellLabel = (c: Cell) => `${c.set.name}${c.wallet === 'none' ? ' · no wallet' : ''}${c.origin !== 'first-party' ? ` · ${c.origin}` : ''}`
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 100)

async function main() {
  const only = opt('only')
  const onlyParts = only ? only.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : []
  const rows = CORE_ACTIONS_CORPUS.filter((r) => !onlyParts.length || onlyParts.some((p) => r.id.toLowerCase().includes(p) || r.ask.toLowerCase().includes(p)))
  const setNames = opt('sets')?.split(',').map((s) => s.trim()).filter(Boolean)
  const sets = setNames ? ALL_SETS.filter((s) => setNames.includes(s.name)) : ALL_SETS
  if (setNames && sets.length !== setNames.length) {
    console.error(`unknown set in --sets; known: ${ALL_SETS.map((s) => s.name).join(', ')}`)
    process.exit(2)
  }
  const strict = flag('strict')
  const quiet = flag('quiet')
  const busy = otherHarnessRunning()
  const conc = Number(opt('concurrency') ?? (busy ? 1 : 2))
  const cells = planCells(rows, sets, { guestAr: !flag('no-guest-ar'), origins: !flag('no-origins') })

  console.log(`\ncore-actions matrix @ ${BASE}`)
  console.log(`corpus: ${rows.length} asks (${Object.entries(corpusByAction(rows)).map(([k, v]) => `${k} ${v}`).join(', ')})`)
  console.log(`sets: ${sets.map((s) => s.name).join(', ')} · wallets: funded ${FUNDED_WALLET.slice(0, 8)}… + none (rows with a noWallet expectation) · origins: first-party${flag('no-origins') ? '' : ' + link/embed (flagged rows)'}`)
  console.log(`cells: ${cells.length} · concurrency ${conc}${busy ? ' (another harness is running)' : ''}${strict ? ' · STRICT' : ''}\n`)
  if (flag('dry')) {
    const kinds = new Map<string, number>()
    for (const c of cells) kinds.set(cellLabel(c).replace(/^[^ ]+/, '*'), (kinds.get(cellLabel(c).replace(/^[^ ]+/, '*')) ?? 0) + 1)
    console.log([...kinds.entries()].map(([k, v]) => `${k}: ${v}`).join('\n'))
    process.exit(0)
  }
  if (cells.length === 0) {
    console.error('nothing to drive')
    process.exit(2)
  }

  if (cells.some((c) => c.wallet === 'funded')) {
    try {
      sessionCookie = await signInThrowaway()
    } catch (e) {
      console.error(`cannot open the throwaway session (the unsigned-turn fence would wall the run): ${(e as Error).message}`)
      process.exit(2)
    }
  }

  const t0 = Date.now()
  let done = 0
  const gots = await pool(
    cells,
    conc,
    async (c) => {
      const g = await post(c)
      done++
      if (done % 25 === 0) process.stderr.write(`  … ${done}/${cells.length} (${Math.round((Date.now() - t0) / 1000)}s)\n`)
      return g
    },
    150,
  )
  const elapsed = (Date.now() - t0) / 1000
  const results: Result[] = cells.map((cell, i) => ({ cell, got: gots[i], red: judge(cell, gots[i]), pending: pendingLane(cell) }))
  checkInvariance(results)

  // ── Tables ──
  const byRow = new Map<string, Result[]>()
  for (const r of results) byRow.set(r.cell.row.id, [...(byRow.get(r.cell.row.id) ?? []), r])
  for (const row of rows) {
    const rs = byRow.get(row.id) ?? []
    const reds = rs.filter((r) => r.red)
    if (quiet && reds.length === 0) continue
    const exp = `${asArr(row.outcome).join('|')}${row.buildPath ? ` · ${asArr(row.buildPath).join('|')}` : ''}`
    const pend = row.pending ? ` · pending ${typeof row.pending === 'string' ? row.pending : `${row.pending.lane} (${row.pending.cells.join(',')})`}` : ''
    console.log(`── ${row.id} [${row.action}] "${row.ask}"  expect ${exp}${pend}  ${reds.length ? `${reds.length}/${rs.length} red` : 'green'}${VARIES.has(row.id) ? ' · VARIES across sets' : ''}`)
    for (const r of rs) {
      const mark = !r.red ? '✅' : r.pending ? '⏳' : '❌'
      const tail = r.red ? ` — ${r.red} — "${oneLine(r.got.reply)}"` : ''
      console.log(`   ${mark} ${cellLabel(r.cell).padEnd(28)} ${r.got.layer.padEnd(26)} ${String(r.got.outcome).padEnd(9)} ${String(r.got.ms).padStart(6)}ms${tail}`)
    }
  }

  // ── Summary ──
  const green = results.filter((r) => !r.red).length
  const pendingRed = results.filter((r) => r.red && r.pending)
  const unexpected = results.filter((r) => r.red && !r.pending)
  const infra = results.filter((r) => r.got.outcome === 'other')
  const rowsGreen = rows.filter((row) => (byRow.get(row.id) ?? []).every((r) => !r.red)).length
  console.log(`\n${rows.length} asks × ${sets.length} sets (${results.length} cells): ${green} green, ${results.length - green} red (${pendingRed.length} pending, ${unexpected.length} unexpected)`)
  console.log(`rows fully green: ${rowsGreen}/${rows.length} · rows that vary across sets: ${VARIES.size} · ${elapsed.toFixed(0)}s`)
  const byLane = new Map<string, number>()
  for (const r of pendingRed) byLane.set(r.pending!, (byLane.get(r.pending!) ?? 0) + 1)
  if (byLane.size) console.log(`pending reds by lane: ${[...byLane.entries()].map(([k, v]) => `${k} ${v}`).join(', ')}`)
  const layerOfReds = new Map<string, number>()
  for (const r of results.filter((x) => x.red)) layerOfReds.set(r.got.layer, (layerOfReds.get(r.got.layer) ?? 0) + 1)
  if (layerOfReds.size) console.log(`who answered the reds: ${[...layerOfReds.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`)
  if (infra.length) console.log(`⚠️  ${infra.length} cells hit an error or a rate wall (not a verdict on the product): ${[...new Set(infra.map((r) => r.got.error ?? r.got.layer))].slice(0, 4).join(' | ')}`)
  if (unexpected.length) {
    console.log('\nUNEXPECTED reds:')
    for (const r of unexpected) console.log(`  ❌ ${r.cell.row.id} · ${cellLabel(r.cell)} · ${r.got.layer} — ${r.red} — "${oneLine(r.got.reply)}"`)
  }
  if (pendingRed.length && !quiet) {
    console.log(`\npending reds (the squad's to-do${strict ? '; --strict counts them' : ''}): ${[...new Set(pendingRed.map((r) => r.cell.row.id))].length} rows`)
  }

  const jsonPath = opt('json')
  if (jsonPath) {
    writeFileSync(
      jsonPath,
      JSON.stringify(
        {
          base: BASE,
          at: new Date().toISOString(),
          sets: sets.map((s) => s.name),
          strict,
          elapsedSec: Math.round(elapsed),
          totals: { cells: results.length, green, pendingRed: pendingRed.length, unexpectedRed: unexpected.length, rows: rows.length, rowsGreen },
          cells: results.map((r) => ({
            id: r.cell.row.id,
            action: r.cell.row.action,
            ask: r.cell.row.ask,
            set: r.cell.set.name,
            wallet: r.cell.wallet,
            origin: r.cell.origin,
            expect: { outcome: r.cell.expect.outcome, buildPath: r.cell.expect.buildPath },
            got: { status: r.got.status, layer: r.got.layer, outcome: r.got.outcome, buildPath: r.got.buildPath, tx: r.got.tx, jobId: r.got.jobId, chips: r.got.chips, ms: r.got.ms, reply: r.got.reply.slice(0, 300), error: r.got.error },
            red: r.red,
            pending: r.pending,
          })),
        },
        null,
        2,
      ),
    )
    console.log(`json → ${jsonPath}`)
  }
  process.exit(unexpected.length > 0 || (strict && pendingRed.length > 0) ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
