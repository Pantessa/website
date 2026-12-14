// AUTO TRADES from the chat (squad hyper, lane `auto`). The chat route calls
// this before every other money layer; null means "not an auto trade ask".
// The seat: the route's call site is fixed; this lane fills the body.
//
// What a turn does: it reads the sentence with the strict grammar
// (lib/hl-auto parseHlAutoAsk), checks it against the live market, and
// answers with what the rule would do and its limits. It ARMS NOTHING. A rule
// is armed only by the wallet's signature over the rule's own text, and that
// signature is asked for in one place: the Auto trades panel on the
// Hyperliquid page (components/apps/hl/AutoTrades.tsx). The reply's "Review
// and sign it" link opens that panel's form prefilled with this sentence
// (a URL fragment, read in the browser, sent nowhere).
//
// A sentence that opens with "Auto" and names Hyperliquid (or a perp side) is
// OURS whatever else it says: it parses, or it is refused by name with
// sentences that do. It never falls through to become a one-shot order, a
// spot schedule or a planner guess.

import type { McpServer } from '@/lib/store'
import { hlAgentOf } from '@/lib/hyperliquid-exec'
import { hlAutoAsk, hlAutoDefaultExpiry, hlAutoExamples, hlAutoSummaryLines, parseHlAutoAsk, type HlAutoMode, type HlAutoTerms } from '@/lib/hl-auto'

export interface HlAutoChatInput {
  message: string
  walletAddress: string | null | undefined
  /** True when the session owns the asserted wallet (lib/chat-mutation-gate). */
  walletProven: boolean
  activeServers: McpServer[]
  internalRun: boolean
  trace: (event: unknown) => void
}

/** The reads a turn makes, injectable so the pins run with no venue and no
 *  database. */
export interface HlAutoChatDeps {
  check: (terms: HlAutoTerms) => Promise<{ ok: true; terms: HlAutoTerms; market: { markPx: number | null } } | { ok: false; status: number; error: string }>
  delegationActive: (wallet: string) => Promise<boolean>
  mode: () => HlAutoMode
  now: () => number
}

export const HL_AUTO_BUILD_PATH = 'native-hl-auto'
export const HL_AUTO_APP_SLUG = 'hyperliquid-free'

/** Where "Review and sign it" goes: the Hyperliquid app page (`tab=mcps` is
 *  the apps page on a desktop and the APPS screen on a phone, where a bare
 *  /chat is the conversation), with the sentence in the fragment for the
 *  panel to read. */
export function hlAutoPanelHref(sentence: string): string {
  return `/chat?tab=mcps&mcps=${HL_AUTO_APP_SLUG}#auto=${encodeURIComponent(sentence)}`
}

const exampleChips = () => hlAutoExamples().map((t) => ({ label: hlAutoAsk(t).replace(' on Hyperliquid', ''), resume: hlAutoAsk(t) }))

const PRACTICE = 'Practice mode: it runs on real prices and records what it would have done. Nothing is sent to Hyperliquid.'

/** The rule in a few plain lines: the same lines the panel shows above its
 *  button, from the same function. */
export function hlAutoChatSummary(terms: HlAutoTerms, opts: { mode: HlAutoMode; markPx: number | null; now: number }): string {
  const lines = hlAutoSummaryLines(terms, hlAutoDefaultExpiry(terms, opts.now))
  const mark = terms.kind === 'price' && opts.markPx ? ` ${terms.coin} is at ${opts.markPx} now.` : ''
  return [
    `\`${hlAutoAsk(terms)}\``,
    '',
    `- ${lines.what}${mark}`,
    `- ${lines.most}`,
    `- ${lines.leverage}`,
    `- ${lines.until}`,
    `- ${lines.stop}`,
    ...(opts.mode === 'practice' ? [`- ${PRACTICE}`] : ['- Live: these are real orders, placed with real money, while you are away.']),
  ].join('\n')
}

async function defaultDeps(): Promise<HlAutoChatDeps> {
  const [store, guardian] = await Promise.all([import('@/lib/hl-auto-store'), import('@/lib/hl-guardian-store')])
  return {
    // A preview: the short-lived shared read. Arming reads fresh.
    check: async (terms) => store.checkHlAutoTerms(terms, await store.readHlAutoMarketsCached().catch(() => undefined)),
    delegationActive: async (wallet) => !!(await guardian.getActiveDelegation(wallet, guardian.guardianIsTestnet())),
    mode: store.hlAutoMode,
    now: Date.now,
  }
}

/** The whole JSON body of the chat reply, or null to let the turn fall through. */
export async function hlAutoChatTurn(input: HlAutoChatInput, injected?: Partial<HlAutoChatDeps>): Promise<Record<string, unknown> | null> {
  const parsed = parseHlAutoAsk(input.message)
  if (!parsed) return null
  const { trace } = input

  if (!parsed.ok) {
    trace({ type: 'note', level: 'warn', label: `auto trades layer: an "Auto ..." ask that does not fit the grammar, answered by name, nothing armed (${parsed.problem.slice(0, 120)})` })
    return {
      reply: parsed.problem,
      clarify: { question: 'Try one of these', options: exampleChips() },
      buildPath: HL_AUTO_BUILD_PATH,
    }
  }

  // The add-the-dapp door, as the Guardian's: the panel that takes the
  // signature lives in the Hyperliquid app.
  if (!hlAgentOf(input.activeServers).agent) {
    trace({ type: 'note', level: 'warn', label: 'auto trades layer: ask parsed but no Hyperliquid app in the set, answering the add-the-app door' })
    return {
      reply: `Auto trades run on Hyperliquid, and this chat does not have the **Hyperliquid** app open. **[Add Hyperliquid with this ask ready](/chat?mcps=${HL_AUTO_APP_SLUG}&prompt=${encodeURIComponent(input.message)})** (it prefills, you press send).`,
      door: { mcps: HL_AUTO_APP_SLUG },
      buildPath: HL_AUTO_BUILD_PATH,
    }
  }

  const deps: HlAutoChatDeps = { ...(injected && injected.check && injected.delegationActive && injected.mode && injected.now ? ({} as HlAutoChatDeps) : await defaultDeps()), ...injected }
  const checked = await deps.check(parsed.terms)
  if (!checked.ok) {
    trace({ type: 'note', level: 'warn', label: `auto trades layer: ${hlAutoAsk(parsed.terms)} refused at the live check, nothing armed (${checked.error.slice(0, 120)})` })
    // The venue not answering is not a fault in the sentence: offer the same
    // sentence again, not three others.
    const retry = checked.status >= 500
    return {
      reply: checked.error,
      clarify: retry ? { question: 'When you are ready', options: [{ label: 'Try again', resume: hlAutoAsk(parsed.terms) }] } : { question: 'Try one of these', options: exampleChips() },
      buildPath: HL_AUTO_BUILD_PATH,
    }
  }

  const terms = checked.terms
  const sentence = hlAutoAsk(terms)
  const mode = deps.mode()
  const summary = hlAutoChatSummary(terms, { mode, markPx: checked.market.markPx, now: deps.now() })
  trace({ type: 'status', label: `auto trades layer claimed the turn: ${sentence} (${mode}). Planner bypassed; nothing is armed by a chat turn` })

  if (!input.walletAddress) {
    return {
      reply: `**An auto trade, as you wrote it**\n\n${summary}\n\nConnect a wallet to arm it. A rule belongs to one Hyperliquid account.`,
      connectWallet: true,
      buildPath: HL_AUTO_BUILD_PATH,
    }
  }

  // Arming needs the session that owns the wallet (and then the wallet's
  // signature over the rule). A connected wallet alone is a claim.
  if (!input.walletProven) {
    return {
      reply: `**An auto trade, as you wrote it**\n\n${summary}\n\nA rule trades later with no further signature, so arming it needs you **signed in as this wallet**. A connected wallet alone is not proof it is yours. It is one free signature: nothing moves, and this ask is held right where it is. Nothing was armed.`,
      signInGate: { kind: 'hl-auto-arm', signInLifts: true },
      buildPath: HL_AUTO_BUILD_PATH,
    }
  }

  const delegated = await deps.delegationActive(input.walletAddress).catch(() => false)
  const first = delegated ? '' : ' First time only, you approve the Pantessa agent on Hyperliquid there before you sign the rule.'
  return {
    reply: `**An auto trade, ready for your signature**\n\n${summary}\n\n**[Review and sign it](${hlAutoPanelHref(sentence)})**. One signature arms it, in Auto trades on the Hyperliquid page.${first} Nothing is armed until you sign.`,
    hlAuto: { sentence, terms, mode, href: hlAutoPanelHref(sentence), delegated },
    buildPath: HL_AUTO_BUILD_PATH,
  }
}
