// ─────────────────────────────────────────────────────────────────────────
//  Clarify-question artifact (RR17) — §1b's "one missing primitive".
//
//  Mid-route, the PLANNER may decide the request's target is ambiguous
//  ("which of these 3 DAOs?", "which token?"). Instead of guessing on a
//  money/governance action, it returns a clarify payload; the route breaks
//  (exactly like signable artifacts), the chat renders CHIPS, and the
//  user's pick RESUMES the flow — each option carries the user's request
//  fully resolved, sent as the next message, so the working context and
//  every downstream stage see a normal turn.
//
//  The policy (decided 2026-07-03, cost-of-being-wrong): read-only + cheap
//  → best-guess and SAY which was picked, never ask; MONEY or GOVERNANCE +
//  ambiguous target → always ask. The prompt line below encodes it; the
//  model decides per turn.
// ─────────────────────────────────────────────────────────────────────────

/** A chip that must put money in the wallet BEFORE its resume can succeed.
 *  Set only by lib/onramp (server-side); a planner can emit the shape too, so
 *  clarifyOf clamps every field rather than trusting it. */
export interface ClarifyFundAction {
  /** Dollars to preset in the hosted on-ramp. */
  presetFiatUsd: number
  /** Ticker the on-ramp delivers — ETH today, since the wallet being funded
   *  has no gas and a stable would land unable to move itself. */
  asset: string
  /** Destination chain — must be one our funding scan can confirm arrival on
   *  AND one the provider can deliver to. Mirrors lib/onramp's OnrampNetwork
   *  (kept as a literal here so clarify stays free of a runtime import; the
   *  harness pins the two together). */
  network: 'base' | 'ethereum'
  /** The delivery IS the ask ("Buy $50 of ETH" and the on-ramp delivers ETH):
   *  on arrival the surface confirms the landing and fires nothing. Firing
   *  the resume would re-buy what just landed. Absent on every chip whose
   *  ask still has steps left after the money arrives. */
  completes?: true
}

export interface ClarifyOption {
  /** The choice as the user would say it — the chip label. */
  label: string
  /** The user's request fully resolved with this choice — sent as the next
   *  user message when the chip is clicked. */
  resume: string
  /** When present the chip opens the on-ramp FIRST and fires `resume` on
   *  return, so the ask survives the trip off-site. The resume is still a
   *  normal message — nothing downstream knows funding happened. */
  fund?: ClarifyFundAction
}

/** Arbitrum left this list on 2026-09-04 with the switch to Stripe, whose
 *  destination_network enum has no arbitrum. A chip naming a network the
 *  provider will reject is a button that fails at their door, so it degrades
 *  to a plain resume here instead. */
const FUND_NETWORKS = ['base', 'ethereum'] as const
/** Ceiling on a preset. A clamp, not a product limit: it exists so a bad
 *  payload can never render a chip offering to charge someone thousands.
 *  Mirrors lib/onramp's ONRAMP_MAX_USD; the harness pins them together. */
const MAX_FUND_USD = 500

/** Narrow an option's fund action, or undefined. Fails closed on anything
 *  unexpected — a dropped fund field degrades the chip to a plain resume,
 *  which is the pre-on-ramp behaviour and always safe. */
function fundActionOf(raw: unknown): ClarifyFundAction | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const f = raw as Record<string, unknown>
  const usd = typeof f.presetFiatUsd === 'number' ? f.presetFiatUsd : NaN
  if (!Number.isFinite(usd) || usd <= 0 || usd > MAX_FUND_USD) return undefined
  const network = FUND_NETWORKS.find((n) => n === f.network)
  if (!network) return undefined
  const asset = typeof f.asset === 'string' ? f.asset.trim().slice(0, 12) : ''
  if (!asset) return undefined
  // Only a literal true: anything else keeps the resume firing on arrival,
  // which is what every chip did before the flag existed.
  return { presetFiatUsd: Math.round(usd), asset, network, ...(f.completes === true ? { completes: true as const } : {}) }
}

export interface ClarifyRequest {
  question: string
  /** 1–4 options, best guess first. A PLANNER asks with 2–4 (the prompt
   *  rule below); a native layer may offer ONE — a confirm button, the
   *  next step after a build failure ("Try again"), the intent net's single
   *  reading on a re-entered turn. Until 2026-10-20 a one-option clarify was
   *  dropped here as "not a question", so every reply that said "tap it"
   *  over a single option pointed at a button that never rendered. */
  options: ClarifyOption[]
  /** The question is "which of your chains pays for this buy" (2026-12-09):
   *  the chat draws the asset page's Ways picture for this symbol and size
   *  above the same options. Set only by the funding layer; the picture reads
   *  our own routes API, so a planner emitting the shape gains nothing. */
  ways?: ClarifyWays
}

export interface ClarifyWays {
  symbol: string
  usd: number
}

/** Narrow a `ways` hint, or undefined: a plain ticker and a sane size. */
function waysOf(raw: unknown): ClarifyWays | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const w = raw as Record<string, unknown>
  const symbol = typeof w.symbol === 'string' ? w.symbol.trim().toUpperCase() : ''
  const usd = typeof w.usd === 'number' ? w.usd : NaN
  if (!/^[A-Z0-9.]{1,12}$/.test(symbol) || !Number.isFinite(usd) || usd < 1 || usd > 1_000_000) return undefined
  return { symbol, usd }
}

const MAX_OPTIONS = 4
const MAX_CHARS = 200

/** The shared prompt rule — appended to BOTH planner prompts (invariant 6). */
export function clarifyPromptLine(): string {
  return `CLARIFY RULE: when the request would move MONEY or cast a GOVERNANCE action (swap, order, send, transfer, vote, delegate) and its TARGET is genuinely ambiguous from the conversation (which token, which DAO, which proposal), do NOT guess and do NOT pick any endpoint — respond with ONLY {"picks":[],"clarify":{"question":"<one short question>","options":[{"label":"<the choice as the user would say it>","resume":"<the user's request restated with this choice resolved>"}]}} using 2-4 options with your best guess FIRST. For read-only data requests, NEVER ask a clarifying question — take the best interpretation, proceed, and let the answer say which was chosen.`
}

/** Narrow a model reply's (or persisted meta's) clarify payload, or null. */
export function clarifyOf(raw: unknown): ClarifyRequest | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Record<string, unknown>
  if (typeof d.question !== 'string' || !d.question.trim() || !Array.isArray(d.options)) return null
  const options: ClarifyOption[] = []
  for (const o of d.options) {
    if (!o || typeof o !== 'object') continue
    const opt = o as Record<string, unknown>
    if (typeof opt.label !== 'string' || typeof opt.resume !== 'string') continue
    const label = opt.label.trim().slice(0, MAX_CHARS)
    const resume = opt.resume.trim().slice(0, MAX_CHARS * 2)
    if (label && resume) {
      const fund = fundActionOf(opt.fund)
      options.push(fund ? { label, resume, fund } : { label, resume })
    }
    if (options.length >= MAX_OPTIONS) break
  }
  if (options.length < 1) return null // nothing to tap is not a clarify; ONE option is a button
  const ways = waysOf(d.ways)
  return { question: d.question.trim().slice(0, MAX_CHARS * 2), options, ...(ways ? { ways } : {}) }
}

/** Extract a clarify payload from a raw planner reply (JSON-in-text). */
export function parseClarify(text: string): ClarifyRequest | null {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return null
  try {
    const parsed = JSON.parse(match[0]) as { clarify?: unknown }
    return clarifyOf(parsed.clarify)
  } catch {
    return null
  }
}

/** Read a persisted Message.meta's clarify payload (ClarifyChips renders it). */
export function clarifyRequestOf(meta: unknown): ClarifyRequest | null {
  if (!meta || typeof meta !== 'object') return null
  return clarifyOf((meta as Record<string, unknown>).clarify)
}
