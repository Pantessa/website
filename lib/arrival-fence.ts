// Arrival fence — the pure verdict on whether a handed-off intent may RUN on
// arrival. Fails CLOSED: anything this file does not explicitly allow is
// dropped, and the receiver then behaves like a plain /chat load.
//
// Squad ARRIVAL (2026-09-16) — SECURITY owns this file (CORE imports it from
// `takeArrivalIntent`). The attack class it answers is "content authored by a
// stranger" (SECURITY-AUDIT-2026-09-08): the record lives in same-tab
// sessionStorage, but sessionStorage is writable by any script on the origin
// and survives a bfcache restore, a same-tab redirect through a third-party
// OAuth page, and a reload — so the RECEIVER never trusts the record's shape,
// age, origin page or text. Every refusal names its reason so a pin (and a
// log line) can say WHY a handoff didn't fire.
//
// What a passing record is:
//   • a plain object, version byte 1;
//   • `at` (ms) no older than ARRIVAL_TTL_MS and no further in the future
//     than ARRIVAL_FUTURE_SKEW_MS (a forged `at` far ahead would otherwise be
//     "fresh" forever);
//   • `from` = a public front door's PATHNAME ('/markets', a symbol page
//     '/t/<SYM>', a Called it page '/x/<handle>/<SYM>' or '/pricing', or a path under one) — never a query, hash, or another surface (/i, /embed, /chat…);
//   • `text` = one line, 1..ARRIVAL_MAX_TEXT chars, no control characters,
//     NOT transfer-shaped (lib/intent-links isTransferShaped — the /i door's
//     own phishing fence), carrying no 0x address, no .eth name, no URL (the
//     AI lane's fence family, shared here so the two can never drift), and no
//     verb that moves money to a counterparty or out of the wallet
//     (ARRIVAL_DENIED_VERB_RE — no /markets chip composes one);
//   • `mcps` absent, or ≤ ARRIVAL_MAX_MCPS slug-shaped strings.
//
// Zero side effects; zero browser APIs — the harness imports it in node.

import { isTransferShaped } from './intent-links'
// The TTL is the intent module's (CORE's) constant; the fence reads it so the
// two can never disagree about what "fresh" means. The two modules import
// each other, and neither reads the other at module-evaluation time (only
// inside a function body), which is the one shape an ES-module cycle is safe in.
import { ARRIVAL_TTL_MS } from './arrival-intent'

export type ArrivalRefusal = 'malformed' | 'version' | 'stale' | 'future' | 'source' | 'text'
export type ArrivalVerdict = { ok: true } | { ok: false; reason: ArrivalRefusal }

/** Public front doors allowed to hand an intent to the app (pathname prefixes). */
// `/x` (squad called-gtm, 2026-11-16): the Called it pages are public doors too. Their only chips are
// components/called/CallActs', composed from the market's own symbol by the app's composers (never from
// a post's text), and every text rule below still applies to what arrives.
// `/pricing` (2026-12-17): its one sender is components/pay/FundFromWallet, whose sentence is a swap composed by
// lib/crypto-pay/fund-ask from the wallet's own holdings into the token a payment needs. No word of it comes from the
// address bar or from anybody's text, and every text rule below still applies to what arrives.
// `/pay` (2026-12-18, Checkout step 3): its one sender is components/checkout/FundOrder, and the sentence it hands over
// is not the page's: the SERVER composed it (lib/checkout/fund-server) from its own read of the wallet and the order's
// row. It is conversions into USDC in the wallet's own hands, then the order's pay step (see ORDER_TAIL_RE).
export const ARRIVAL_SOURCES: readonly string[] = ['/', '/markets', '/t', '/x', '/pricing', '/pay']

/** Longest ask a handoff may carry. */
export const ARRIVAL_MAX_TEXT = 280

/** How far ahead of the receiver's clock a record's `at` may sit before it
 *  reads as forged rather than skewed (two clocks in one browser tab agree;
 *  this only absorbs a write-then-read straddling a clock adjustment). */
export const ARRIVAL_FUTURE_SKEW_MS = 5_000

/** Most MCP slugs a handoff may ask the app to activate. */
export const ARRIVAL_MAX_MCPS = 6

/** The ask fence's regex family — ONE definition, shared with the AI lane's
 *  `fenceAsk` (lib/markets-ai.ts) so an arrival text and a model-proposed
 *  chip are refused by the same rule. */
export const ASK_ADDRESS_RE = /0x[0-9a-fA-F]{4,}/
export const ASK_ENS_RE = /\.eth\b/i
export const ASK_URL_RE = /https?:\/\/|www\./i

/** Verbs that move value to a counterparty or out of the wallet. No chip a
 *  public page composes carries one (pinned by the ladder proof in the
 *  harness), so a handoff that does was not composed by our page. */
export const ARRIVAL_DENIED_VERB_RE = /\b(send|sent|transfer|pay|give|tip|airdrop|withdraw|bridge|move|approve|approval|revoke|delegate|export|import)\b/i

/**
 * The one "pay" a public page hands over: the last segment of a Checkout plan, ", then pay order co_<24>" (lib/checkout/
 * order-step). It names an order by its id and nothing else: no amount, no counterparty, no address. What the order
 * costs and who is paid are read from the order's row by the server, and the payment is its own signature in the
 * wallet, on a card that shows the shop and the amount. Only this exact tail is set aside before the verb rule; every
 * other rule reads the whole text, and the verb rule still reads everything before the tail.
 */
export const ORDER_TAIL_RE = /, then pay order co_[a-z0-9]{24}$/

/** Control characters, C1 controls, and the Unicode line/paragraph separators
 *  — a handoff is ONE line of plain text. */
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/** MCP slugs are lower-case kebab: `uniswap-free`, `yeetful-tool-wallet`. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A source and paths UNDER it (`/markets/…`, `/t/AMAT`) count; `/marketsX`,
 *  `/tx`, a query or a hash do not — `from` is a pathname, and a pathname carries neither. */
export function arrivalSourceAllowed(from: string): boolean {
  // `/` (the splash, squad front-door 2026-10-06) matches EXACTLY: as a prefix
  // it would read `${src}/` as `//`, and `//evil.example` would pass (QA S1).
  return ARRIVAL_SOURCES.some((src) => (src === '/' ? from === '/' : from === src || from.startsWith(`${src}/`)))
}

/** Why a text may not run on arrival, or null when it may. Exported so a
 *  sender can refuse to WRITE what the receiver would drop. */
export function arrivalTextProblem(text: string): string | null {
  if (text.length === 0 || text.trim().length === 0) return 'empty'
  if (text.length > ARRIVAL_MAX_TEXT) return `over ${ARRIVAL_MAX_TEXT} chars`
  if (CONTROL_RE.test(text)) return 'carries a newline or control character'
  if (ASK_ADDRESS_RE.test(text)) return 'carries an address'
  if (ASK_ENS_RE.test(text)) return 'carries a name'
  if (ASK_URL_RE.test(text)) return 'carries a URL'
  if (isTransferShaped(text)) return 'transfer-shaped'
  if (ARRIVAL_DENIED_VERB_RE.test(text.replace(ORDER_TAIL_RE, ''))) return 'names a counterparty or leaves the wallet'
  return null
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

export function arrivalAllowed(i: unknown, now: number = Date.now()): ArrivalVerdict {
  if (!isPlainObject(i)) return { ok: false, reason: 'malformed' }
  if (i.v !== 1) return { ok: false, reason: 'version' }
  const at = i.at
  if (typeof at !== 'number' || !Number.isFinite(at)) return { ok: false, reason: 'malformed' }
  if (at > now + ARRIVAL_FUTURE_SKEW_MS) return { ok: false, reason: 'future' }
  if (now - at > ARRIVAL_TTL_MS) return { ok: false, reason: 'stale' }
  const from = i.from
  if (typeof from !== 'string') return { ok: false, reason: 'malformed' }
  if (!arrivalSourceAllowed(from)) return { ok: false, reason: 'source' }
  const text = i.text
  if (typeof text !== 'string') return { ok: false, reason: 'malformed' }
  if (arrivalTextProblem(text)) return { ok: false, reason: 'text' }
  if (i.mcps !== undefined) {
    const mcps = i.mcps
    if (!Array.isArray(mcps) || mcps.length > ARRIVAL_MAX_MCPS || !mcps.every((s) => typeof s === 'string' && SLUG_RE.test(s))) return { ok: false, reason: 'malformed' }
  }
  return { ok: true }
}
