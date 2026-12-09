// Which of a chat turn's own options the Ways picture stands for, PURE (2026-12-09, WaysInChat).
// The picture only chooses; what is sent is the turn's option for that choice when it has one.

import type { ClarifyOption } from '@/lib/clarify'
import { fundingPathOf } from '@/lib/funding-path'
import type { WayPlan } from './ways-plan'

const CARD_RESUME_RE = /\bwith a card\s*$/i

/** The clarify option a plan stands for, or null: the card chip for the card way in, else the
 *  option whose money leaves from the chain the line starts on. */
export function optionForPlan(plan: Pick<WayPlan, 'mode' | 'nodes' | 'path'>, options: readonly ClarifyOption[]): ClarifyOption | null {
  if (plan.mode === 'card') return options.find((o) => !o.fund && CARD_RESUME_RE.test(o.resume)) ?? null
  const lead = plan.nodes.find((n) => n.key === plan.path[0])
  if (!lead) return null
  const from = lead.title.toLowerCase()
  return options.find((o) => !o.fund && originOf(o) === from) ?? null
}

const originOf = (o: ClarifyOption): string | null => fundingPathOf(o.resume)?.nodes[0]?.title.toLowerCase() ?? null

/** The options the picture does not draw: a "Not now", and a second plan from a chain the picture
 *  already stands for ("All my Base USDC"). They stay as plain buttons under it, so the picture
 *  never hides a choice the turn offered. */
export function optionsBesidePicture(options: readonly ClarifyOption[]): ClarifyOption[] {
  const seen = new Set<string>()
  return options.filter((o) => {
    if (o.fund || CARD_RESUME_RE.test(o.resume)) return false
    const from = originOf(o)
    if (!from) return true
    if (seen.has(from)) return true
    seen.add(from)
    return false
  })
}
