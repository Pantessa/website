// The leaderboard's read (2026-12-04): every account on the PUBLIC list
// (lib/called-it/board readBoard: finished scans with a call, never an
// internal run, never a hidden or protected account), ranked by
// lib/called-it/leaders.
//
// Held five minutes as a whole, so the cached /x page and the leaderboard's
// own page read one answer. A list that did not load is never held: the read
// throws inside the hold and the caller gets `failed`, to say so in words.
import { unstable_cache } from 'next/cache'
import { readBoard } from './board'
import { leadersOf, type Leaders } from './leaders'

/** The store's own ceiling on the list (store listPlotted). */
const ROWS = 200

const held = unstable_cache(
  async (): Promise<Leaders> => {
    const board = await readBoard({ limit: ROWS, max: ROWS })
    if (board.failed) throw new Error('called-it list did not load')
    return leadersOf(board.entries)
  },
  ['called-leaders-v1'],
  { revalidate: 300 },
)

export interface LeadersAnswer extends Leaders {
  /** The list did not load. A page says so; it never invents rows. */
  failed: boolean
}

/** Never throws. */
export async function readLeaders(): Promise<LeadersAnswer> {
  try {
    return { ...(await held()), failed: false }
  } catch {
    return { ranked: [], unranked: [], failed: true }
  }
}
