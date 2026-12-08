// lib/desk-public.ts — the PUBLIC desk log: the trades agents brought to the desk that a
// wallet signed and a receipt verified. Read by /desk and GET /api/desk/log.
//
// The admin log (lib/desk-activity) shows everything, to the owner. This fold shows a
// stranger as little as proves the trade happened, and it is built so the rest CANNOT
// leak, whatever the rows hold:
//
//   · A row exists only for money a RECEIPT VERIFIED (`verified`, never `attested`, never a
//     legacy null). An agent's own claim, an open, a handoff nobody signed: no row. Opening
//     an intent is free and anonymous, so a log of opens would be a wall anyone could write
//     on; a row here costs a real signed trade.
//   · Our own traffic never shows: an internal intent, a job or money row stamped internal,
//     a team wallet.
//   · NO text an agent or a person wrote is ever returned: not the ask, not the agent's
//     name, not its claimed origin, not a step title (a title can carry a token's own
//     symbol). Every word in a row comes from a closed table in this file or from the chain
//     registry.
//   · NO capability is returned. An intent id drives broker_status / broker_choose /
//     broker_close for an anonymous intent, a link slug is somebody's sign link, a job id is
//     half of a job token: none of them are in the output type, so none can be serialized.
//   · NO wallet, and NO transaction hash (a hash names the wallet that signed it).
//
// Pure: no DB, no fetch. The I/O is lib/desk-public-read.ts; the harness pins this file on
// fixtures in-process.

import { chainById } from '@/lib/chains'
import { venueOfBuildPath } from '@/lib/build-path'
import { jobStepBuildPath } from '@/lib/job-step-telemetry'
import { isInternalTurn } from '@/lib/value-origin'
import { legSeqOfSession, stepChainId, type DeskJobRaw, type DeskLinkEventRaw, type DeskTurnRaw } from '@/lib/desk-activity'

/** How far back the public log reads, and how many rows it shows. */
export const PUBLIC_DESK_WINDOW_DAYS = 90
export const PUBLIC_DESK_ROWS = 25

/** The only receipt verdict that earns a public row. */
export const PUBLIC_DESK_VERDICT = 'verified'

/** Who signed: the agent's own key, or the person the agent handed a sign link to. */
export type PublicDeskLane = 'agent' | 'human'

/** What the public fold reads of an intent. Deliberately NOT DeskIntentRaw: the ask, the
 *  agent's name and its origin are not here, so the loader never selects them. */
export interface PublicDeskIntentRaw {
  wallet: string | null
  agentKeyHash: string | null
  isInternal: boolean
  linkSlug: string | null
  jobId: string | null
}

/** A link event as the public fold reads it: the admin shape plus the row's own internal stamp. */
export type PublicDeskLinkEvent = DeskLinkEventRaw & { isInternal?: boolean | null }

export interface PublicDeskRow {
  /** The minute the last verified receipt was booked (ISO, seconds zeroed). */
  at: string
  lane: PublicDeskLane
  /** `settled`: the whole job finished, or the link recorded settlement. Else `signed`. */
  stage: 'signed' | 'settled'
  /** What was done, from ACTION_OF_VENUE. `Trade` when the venue is not known. */
  action: string
  /** The venue's display name, from VENUE_NAME; null when not known. */
  venue: string | null
  /** The chain's registry name; null for a venue with no chain of ours (a perp venue). */
  chain: string | null
  /** Receipt-verified dollars, to the cent. */
  usd: number
  /** Signed legs whose receipt verified. */
  legs: number
  /** The agent's public track-record handle (a hash prefix), or null. */
  agent: string | null
}

export interface PublicDeskLog {
  rows: PublicDeskRow[]
  /** Verified rows in the window (may exceed rows.length). */
  count: number
  /** Their verified dollars. */
  verifiedUsd: number
  windowDays: number
}

/* ── the closed vocabulary ───────────────────────────────────────────────────────────── */

/** Display names for the venues lib/build-path knows. A venue missing here reads as null. */
export const VENUE_NAME: Record<string, string> = {
  uniswap: 'Uniswap',
  cow: 'CoW Swap',
  hyperliquid: 'Hyperliquid',
  aave: 'Aave',
  morpho: 'Morpho',
  lido: 'Lido',
  lifi: 'LI.FI',
  'near-intents': 'NEAR Intents',
  opensea: 'OpenSea',
  snapshot: 'Snapshot',
  transfer: 'Transfer',
}

export const ACTION_OF_VENUE: Record<string, string> = {
  uniswap: 'Swap',
  cow: 'Swap',
  hyperliquid: 'Perp order',
  aave: 'Lend',
  morpho: 'Lend',
  lido: 'Stake',
  lifi: 'Cross-chain move',
  'near-intents': 'Cross-chain move',
  opensea: 'NFT',
  snapshot: 'Vote',
  transfer: 'Send',
}

export const UNKNOWN_ACTION = 'Trade'

/* ── helpers ─────────────────────────────────────────────────────────────────────────── */

const ms = (d: Date | string): number => (typeof d === 'string' ? new Date(d) : d).getTime()
const cents = (n: number) => Math.round(n * 100) / 100

/** The minute, never the second: a row is not a timestamp to match against a block. */
export function minuteOf(d: Date | string): string {
  const t = ms(d)
  return new Date(t - (t % 60_000)).toISOString()
}

/** A handle is a hash prefix. Anything else in that column is not printed. */
export function publicHandle(v: unknown): string | null {
  return typeof v === 'string' && /^[a-z0-9]{6,32}$/i.test(v) ? v.toLowerCase() : null
}

const chainName = (id: number | null | undefined): string | null => chainById(id ?? null)?.name ?? null
const posUsd = (v: number | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

export interface PublicDeskFoldInput {
  intent: PublicDeskIntentRaw
  job?: DeskJobRaw | null
  linkEvents?: PublicDeskLinkEvent[]
  turns?: DeskTurnRaw[]
  /** Lowercased team wallets (lib/admin TEST_WALLETS). */
  testers?: ReadonlySet<string>
}

/** One intent → its public row, or null when nothing about it is public. */
export function foldPublicDesk(input: PublicDeskFoldInput): PublicDeskRow | null {
  const { intent } = input
  const job = input.job ?? null
  if (intent.isInternal || job?.isInternal) return null
  const wallet = intent.wallet?.toLowerCase() ?? null
  if (wallet && input.testers?.has(wallet)) return null
  const agent = publicHandle(intent.agentKeyHash)

  if (job) {
    const turnBySeq = new Map<number, DeskTurnRaw>()
    for (const t of input.turns ?? []) {
      const seq = legSeqOfSession(t.sessionId, job.id)
      if (seq != null) turnBySeq.set(seq, t)
    }
    let usd = 0
    let legs = 0
    let last = 0
    let top: { usd: number; venue: string | null; chain: string | null } | null = null
    for (const step of job.steps) {
      if (step.kind !== 'sign' || step.status !== 'done') continue
      const turn = turnBySeq.get(step.seq)
      if (!turn || turn.verification !== PUBLIC_DESK_VERDICT) continue
      if (isInternalTurn({ origin: turn.origin, isInternal: turn.isInternal })) continue
      const legUsd = posUsd(turn.valueUsd)
      if (legUsd <= 0) continue
      usd += legUsd
      legs += 1
      last = Math.max(last, ms(turn.createdAt))
      // The row is named after its biggest verified leg (the trade, not the approval or the bridge).
      if (!top || legUsd > top.usd) {
        const venue = venueOfBuildPath(jobStepBuildPath(step.builder, step.artifact) ?? step.builder)
        top = { usd: legUsd, venue: venue && VENUE_NAME[venue] ? venue : null, chain: chainName(stepChainId(step)) }
      }
    }
    if (!top || legs === 0) return null
    return {
      at: minuteOf(new Date(last)),
      lane: 'agent',
      stage: job.status === 'done' ? 'settled' : 'signed',
      action: top.venue ? ACTION_OF_VENUE[top.venue] ?? UNKNOWN_ACTION : UNKNOWN_ACTION,
      venue: top.venue ? VENUE_NAME[top.venue] : null,
      chain: top.chain,
      usd: cents(usd),
      legs,
      agent,
    }
  }

  if (intent.linkSlug) {
    let usd = 0
    let legs = 0
    let last = 0
    let chain: string | null = null
    let topUsd = 0
    for (const ev of input.linkEvents ?? []) {
      if (ev.kind !== 'signed' || ev.verification !== PUBLIC_DESK_VERDICT || ev.isInternal) continue
      // A team wallet that signed somebody's link is still our own traffic.
      if (ev.wallet && input.testers?.has(ev.wallet.toLowerCase())) continue
      const evUsd = posUsd(ev.valueUsd)
      if (evUsd <= 0) continue
      usd += evUsd
      legs += 1
      last = Math.max(last, ms(ev.createdAt))
      if (evUsd > topUsd) {
        topUsd = evUsd
        chain = chainName(ev.chainId)
      }
    }
    if (legs === 0) return null
    const settled = (input.linkEvents ?? []).some((e) => e.kind === 'settled' && !e.isInternal)
    return { at: minuteOf(new Date(last)), lane: 'human', stage: settled ? 'settled' : 'signed', action: UNKNOWN_ACTION, venue: null, chain, usd: cents(usd), legs, agent }
  }

  return null
}

/** Rows newest first, capped; the count and the dollars cover every verified row given. */
export function publicDeskLog(rows: (PublicDeskRow | null)[], cap = PUBLIC_DESK_ROWS, windowDays = PUBLIC_DESK_WINDOW_DAYS): PublicDeskLog {
  const live = rows.filter((r): r is PublicDeskRow => !!r).sort((a, b) => ms(b.at) - ms(a.at))
  return { rows: live.slice(0, cap), count: live.length, verifiedUsd: cents(live.reduce((s, r) => s + r.usd, 0)), windowDays }
}
