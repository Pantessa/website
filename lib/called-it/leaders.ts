// THE LEADERBOARD's rules (2026-12-04, Nate: "a leaderboard for our scanned
// twitter people … its own page, and on /x the top 8 best scores"). Pure: no
// store, no React, so the pin file imports it.
//
// ONE ROW IS ONE ACCOUNT, across every market it is scanned on: the row's
// tally is the sum of its records' own tallies (lib/called-it/board entries),
// never a number counted here from posts.
//
// THE SCORE. The hit rate (calls that read "called it" out of the calls judged
// either way) marked down for a short record: the low end of the 95% Wilson
// interval on that rate, times 100, rounded. 3 of 3 scores 44; 15 of 20
// scores 53. A plain hit rate would put every three-call account above every
// long record, and a count of hits would rank whoever posts most.
//
// HONESTY (the called-gtm contract, kept):
//   - a score is never printed without `N of M judged calls` beside it;
//   - under MIN_JUDGED judged calls an account has NO score and NO rank: it is
//     listed apart, in the words "not ranked yet";
//   - misses count: the score falls with every one of them.
import { MIN_JUDGED, hitRateWords, judgedOf, type BoardEntry } from './gtm'
import type { CalledTally } from './spec'

/** z for a 95% interval. */
const Z = 1.96

/** The score: 0 to 100, or null under MIN_JUDGED judged calls. */
export function scoreOf(tally: Pick<CalledTally, 'right' | 'wrong'>): number | null {
  const n = judgedOf(tally)
  if (n < MIN_JUDGED) return null
  const p = tally.right / n
  const low = (p + (Z * Z) / (2 * n) - Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / (1 + (Z * Z) / n)
  return Math.max(0, Math.min(100, Math.round(low * 100)))
}

export interface LeaderMarket {
  symbol: string
  tally: CalledTally
}

/** One account on the leaderboard. */
export interface LeaderRow {
  /** 1 is the best score. Null when the account is not ranked yet. */
  rank: number | null
  /** Null under MIN_JUDGED judged calls. */
  score: number | null
  handle: string
  name: string | null
  avatarUrl: string | null
  followers: number | null
  verified: boolean
  /** The newest of its scans. */
  scannedAt: number
  /** The sum of its records' tallies. */
  tally: CalledTally
  /** `15 of 20 judged calls`. Null under MIN_JUDGED. */
  hitRate: string | null
  /** The markets it is scanned on, the most calls first. */
  markets: LeaderMarket[]
}

export interface Leaders {
  /** Accounts with a score, the best first. */
  ranked: LeaderRow[]
  /** Accounts with too few judged calls for a score, the most calls first. */
  unranked: LeaderRow[]
}

type Entry = Pick<BoardEntry, 'handle' | 'symbol' | 'name' | 'avatarUrl' | 'followers' | 'verified' | 'scannedAt' | 'tally'>

const sumTally = (a: CalledTally, b: CalledTally): CalledTally => ({ total: a.total + b.total, right: a.right + b.right, wrong: a.wrong + b.wrong, flat: a.flat + b.flat, open: a.open + b.open })

/**
 * Board entries (one account on one market each) → the leaderboard. Ranked
 * by score, then by more judged calls, then more hits, then more followers,
 * then the handle (so the order never depends on the order read).
 */
export function leadersOf(entries: readonly Entry[]): Leaders {
  const by = new Map<string, LeaderRow>()
  for (const e of entries) {
    const row = by.get(e.handle)
    if (!row) {
      by.set(e.handle, { rank: null, score: null, handle: e.handle, name: e.name, avatarUrl: e.avatarUrl, followers: e.followers, verified: e.verified, scannedAt: e.scannedAt, tally: { ...e.tally }, hitRate: null, markets: [{ symbol: e.symbol, tally: e.tally }] })
      continue
    }
    if (row.markets.some((m) => m.symbol === e.symbol)) continue
    row.tally = sumTally(row.tally, e.tally)
    row.markets.push({ symbol: e.symbol, tally: e.tally })
    row.scannedAt = Math.max(row.scannedAt, e.scannedAt)
    row.followers = row.followers == null ? e.followers : Math.max(row.followers, e.followers ?? 0)
    row.verified = row.verified || e.verified
    row.name = row.name ?? e.name
    row.avatarUrl = row.avatarUrl ?? e.avatarUrl
  }
  const rows = [...by.values()].map((r) => ({ ...r, score: scoreOf(r.tally), hitRate: hitRateWords(r.tally), markets: [...r.markets].sort((a, b) => b.tally.total - a.tally.total || a.symbol.localeCompare(b.symbol)) }))
  const tail = (a: LeaderRow, b: LeaderRow) => (b.followers ?? 0) - (a.followers ?? 0) || a.handle.localeCompare(b.handle)
  const ranked = rows
    .filter((r) => r.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || judgedOf(b.tally) - judgedOf(a.tally) || b.tally.right - a.tally.right || tail(a, b))
    .map((r, i) => ({ ...r, rank: i + 1 }))
  const unranked = rows.filter((r) => r.score === null).sort((a, b) => b.tally.total - a.tally.total || tail(a, b))
  return { ranked, unranked }
}

/** The account's own page. */
export function leaderHref(handle: string): string {
  return `/x/${encodeURIComponent(handle)}`
}

export const LEADERBOARD_PATH = '/x/leaderboard'
/** Rows /x shows under "Recently scanned". */
export const TOP_SHOWN = 8
