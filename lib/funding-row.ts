// How one option of a funding question reads as a list row, PURE (2026-12-09).
//
// Nate, after the Ways picture went into the chat: "go back to the native
// view ... the multiple options was the way to go, but make the 'from X chain
// this much' options clean and simple". So a chain option says three things
// and nothing else: which chain, how much leaves it, what happens next.
// Derived from the resume, like the path it replaces (lib/funding-path), so a
// row can never say something the press does not send.
//
// Only the plain shape gets the short row: money leaves ONE chain, lands on
// ONE other, then the ask runs. A longer job (a gas top-up from a third
// chain, two origins) keeps the full path strip, because a short row would
// hide a leg the user signs.

import type { ClarifyOption } from '@/lib/clarify'
import { fundingPathOf, NEVER_MIND_RESUME_RE } from '@/lib/funding-path'

export type FundingRow =
  /** "From Base · $11.50 USDC · Bridge to Robinhood Chain, then buy $12 of ANT". */
  | { kind: 'chain'; chainKey: string | null; from: string; amount: string; then: string }
  /** The card door, reached by a plain resume ("Buy $12 of ANT with a card"). */
  | { kind: 'card' }
  /** "Not now": a way out, not a way to pay. */
  | { kind: 'decline' }

/** lib/card-buy cardBuyResume ends every card ask with these words. */
const CARD_RESUME_RE = /\bwith a card\s*$/i

/** Display title → components/chain-marks key (lib/chains `key`). */
const MARK_KEY: Record<string, string> = {
  Ethereum: 'ethereum',
  Base: 'base',
  Arbitrum: 'arbitrum',
  Optimism: 'optimism',
  Arc: 'arc',
  'Robinhood Chain': 'robinhood',
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)
const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

export function fundingRowOf(option: Pick<ClarifyOption, 'resume' | 'fund'>): FundingRow | null {
  if (option.fund) return null // the on-ramp chip keeps its own cell: it signs, opens a tab and waits
  if (NEVER_MIND_RESUME_RE.test(option.resume.trim())) return { kind: 'decline' }
  if (CARD_RESUME_RE.test(option.resume.trim())) return { kind: 'card' }
  const path = fundingPathOf(option.resume)
  if (!path) return null
  const chains = path.nodes.filter((n) => n.kind === 'chain')
  const [origin, dest] = path.nodes
  if (chains.length !== 2 || origin.kind !== 'chain' || dest.kind !== 'chain' || !origin.detail) return null
  if (origin.title === dest.title) return null // a same-chain swap is not "from another chain"
  const action = path.nodes[2]?.kind === 'action' ? path.nodes[2].title : null
  const steps = [`bridge to ${dest.title}`, ...(action ? [lowerFirst(action)] : [])]
  return { kind: 'chain', chainKey: MARK_KEY[origin.title] ?? null, from: origin.title, amount: origin.detail, then: upperFirst(steps.join(', then ')) }
}
