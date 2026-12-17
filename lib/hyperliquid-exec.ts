// ─────────────────────────────────────────────────────────────────────────
//  Hyperliquid execution layer — chat-side trading on HL with the USER'S OWN
//  wallet. Three intents, one discipline:
//
//    · open  ("long 0.01 eth on hyperliquid", "short $50 of btc on hl")
//    · close ("close my syrup long on hyperliquid")
//    · deposit ("deposit 20 usdc to hyperliquid") — the missing on-ramp leg
//
//  HL orders aren't EVM transactions: they're L1 actions signed as EIP-712
//  `Agent { source, connectionId }` where connectionId is the msgpack action
//  hash. The server builds the action deterministically, computes the hash
//  (via @nktkas/hyperliquid/signing), and hands the wallet ONLY the typed
//  data. The submit relay re-derives everything and re-guards before it ever
//  reaches /exchange — the signature can't be redirected onto a different
//  action.
//
//  That hash is KEY-ORDER SENSITIVE and no wire preserves key order, so
//  every hash site runs canonicalizeHlAction first — see its comment for the
//  day a Postgres jsonb round-trip made every job-borne HL order unsignable.
//
//  Deposits ARE plain EVM transfers (USDC → the official Bridge2 contract on
//  Arbitrum), so they reuse the existing SendTx artifact. The bridge address
//  is pinned from the official docs; below-minimum deposits are burned by
//  the venue, so the guard hard-refuses them.
// ─────────────────────────────────────────────────────────────────────────

import { normalizeWorth, wordDistance } from '@/lib/chain-lexicon'
import { createL1ActionHash } from '@nktkas/hyperliquid/signing'
import { encodeFunctionData, erc20Abi, parseUnits } from 'viem'
import type { Eip712TypedData } from '@/lib/eip712'
import { buildReport, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import { formatPx, formatSz } from '@/lib/hl-guardian'
import { HL_BUILDER_FEE_TENTH_BPS, HL_BUILDER_MAX_FEE_RATE, TREASURY_ADDRESS } from '@/lib/fees'
import {
  HL_BUILDER_DEXES,
  HL_BUILDER_DEX_NAMES,
  HL_PERP_TWIN_DEX,
  HL_USDC_TOKEN,
  hlAssetId,
  hlDexOf,
  hlDexPhrase,
  hlMarginModeOf,
  hlTickerOf,
  isOrderableHlDex,
  splitHlAssetId,
  type HlMarginMode,
} from '@/lib/hl-dex'
import { ROBINHOOD_COIN_PERPS, ROBINHOOD_TICKER_SET } from '@/lib/robinhood-tickers'
import { hlCancelAllAsk, hlCancelOrderAsk, hlLimitAsk, hlNum, hlStopOrderAsk, hlTargetOrderAsk } from '@/lib/hl-asks'

// ── Venue constants (verified against official docs 2026-07-13) ────────────

/** Bridge2 on Arbitrum One — mainnet USDC deposits credit the SENDING
 *  account in <1 min. https://hyperliquid.gitbook.io/hyperliquid-docs →
 *  For developers → API → Bridge2. */
export const HL_BRIDGE2_ARBITRUM = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7'
/** Deposits below this are NOT credited and are lost forever (venue rule). */
export const HL_MIN_DEPOSIT_USDC = 5
/** USDC (native) on Arbitrum One. */
export const ARBITRUM_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
export const ARBITRUM_CHAIN_ID = 42161

/** Venue-enforced minimum order notional. */
export const HL_MIN_ORDER_USD = 10
/** Aggressive-IOC slippage bound vs mark (market-style fills, bounded). */
export const HL_EXEC_SLIPPAGE_BPS = 100

export const HL_EXEC_POLICY_HOST = 'api.hyperliquid.xyz'

// ── Intent parsing ──────────────────────────────────────────────────────────

export interface HlOrderIntent {
  kind: 'open' | 'close'
  coin: string
  /** open only: buy = long, sell = short. close derives side from the live position. */
  isBuy?: boolean
  /** Exactly one of the two on open; close defaults to the full position. */
  sizeUnits?: number
  notionalUsd?: number
  /** open only: explicit leverage from the ask ("2x long …", "with 3x
   *  leverage"). The build sets it venue-side (cross mode) with a guarded
   *  updateLeverage signature BEFORE the order — never silently ignored:
   *  an ask that names leverage either sets it or refuses. */
  leverage?: number
}

export interface HlDepositIntent {
  kind: 'deposit'
  amountUsdc: number
}

/** A perp OPEN that named the coin and side (and maybe leverage) but no
 *  size — "I want to buy some HYPE and 2x long" (the funded miss of
 *  2026-08-12: it fell to the planner, which offered prose chips that
 *  parsed under nothing). The route answers with size chips whose resumes
 *  round-trip into a full HlOrderIntent; the jobs compiler refuses it by
 *  name (a step needs a size). Never reaches the builder. */
export interface HlUnsizedIntent {
  kind: 'open-unsized'
  coin: string
  isBuy: boolean
  leverage?: number
}

// ── Orders that REST on the venue (squad hyper, 2026-12-14) ────────────────
// Three more intents, each one sentence and one signature. They are their own
// KINDS on purpose: an `open` that carried an optional price would be built
// as a market order by every consumer that does not know the field (the #595
// class). A consumer that meets a kind it does not know must refuse it by
// name (the jobs compiler does).

/** A limit order that opens and RESTS: "Long $25 of ETH at 1400 on
 *  Hyperliquid". Good until cancelled, never reduce-only. */
export interface HlLimitIntent {
  kind: 'limit'
  coin: string
  isBuy: boolean
  /** The price as typed; the build rounds it to the venue's price rule. */
  limitPx: number
  /** Exactly one of the two, as on an open. */
  sizeUnits?: number
  notionalUsd?: number
  leverage?: number
}

/** A stop or a target that rests ON THE VENUE for an open position: a
 *  reduce-only trigger order that closes at the market when the mark crosses
 *  `triggerPx`. `side` is what the sentence called the position ("my ETH
 *  long"); the build reads the real one and refuses a mismatch by name. */
export interface HlTriggerIntent {
  kind: 'stop' | 'target'
  coin: string
  triggerPx: number
  side?: 'long' | 'short'
}

/** Cancel resting orders: one by the venue's order id, every one on a coin,
 *  or every one on the account. `only` narrows to one type ("my ETH stop
 *  orders"). `one` = the sentence said "order", singular, with no id. */
export interface HlCancelIntent {
  kind: 'cancel'
  coin?: string
  oid?: number
  only?: 'limit' | 'stop' | 'target'
  one?: true
}

export type HlRestingIntent = HlLimitIntent | HlTriggerIntent | HlCancelIntent

export type HlIntent = HlOrderIntent | HlDepositIntent | HlUnsizedIntent | HlRestingIntent

export function isHlRestingIntent(intent: { kind: string }): intent is HlRestingIntent {
  return intent.kind === 'limit' || intent.kind === 'stop' || intent.kind === 'target' || intent.kind === 'cancel'
}

const VENUE = String.raw`(?:on\s+)?(?:hyperliquid|hl)\b`
// Leverage words are PERP evidence on their own — spot has no "2x long".
// A leverage-worded ask without the venue word is still unambiguously ours
// (the venue-less "long eth" stays the router's: no leverage, no venue).
const LEVERAGE_RES = [
  // "2x long", "3x leveraged short", "2x buy"
  /\b(\d{1,3}(?:\.\d+)?)\s*x\s+(?:leveraged?\s+)?(?:long|short|buy|sell)\b/,
  // "long … with 3x (leverage)", "at 5x", "using 2x margin"
  /\b(?:with|at|using)\s+(\d{1,3}(?:\.\d+)?)\s*x(?:\s+(?:leverage|margin))?\b/,
  // "short 2x on BTC", "long 3x leverage"
  /\b(?:long|short)\s+(\d{1,3}(?:\.\d+)?)\s*x(?:\s+(?:leverage|margin))?\b/,
]
// Words the loose coin slot must never take for a coin: grammar, venue and
// chain words. (A nonsense coin still gets refused BY NAME by the venue
// snapshot before anything is built — this fence just keeps chips honest.)
const NOT_A_COIN = new Set([
  'the', 'a', 'an', 'my', 'some', 'it', 'all', 'every', 'more', 'position', 'positions', 'perp', 'perps', 'long', 'short',
  'and', 'then', 'now', 'me', 'this', 'that', 'in', 'on', 'to', 'of', 'with', 'at', 'for', 'into', 'usd', 'usdc', 'dollars',
  'dip', 'top', 'market', 'leverage', 'leveraged', 'margin', 'futures', 'perpetual', 'perpetuals',
  'hyperliquid', 'hl', 'base', 'ethereum', 'mainnet', 'arbitrum', 'optimism', 'robinhood', 'arc', 'chain',
])

// Loose leverage shapes — "long for 2x", "long hype x2", "5x", "2 times
// leverage". They only count beside a long/short word (checked by the
// caller): a bare "2x" next to "buy" is not perp evidence on its own.
// Live miss 2026-09-21: "buy $20 worth of HYPE and long for 2x" matched none
// of the positional shapes above, fell to the planner, and a $4,300 wallet
// was told to go use Hyperliquid's own site.
const LOOSE_LEVERAGE_RES = [
  /(?<![\w$.])(\d{1,3}(?:\.\d+)?)\s?x\b/,
  /\bx\s?(\d{1,3}(?:\.\d+)?)\b/,
  /\b(\d{1,3}(?:\.\d+)?)\s+times(?:\s+(?:leverage|margin))?\b/,
  /\bleverage\s+(?:of\s+)?(\d{1,3}(?:\.\d+)?)\b/,
]

/** The leverage named anywhere in the (normalized) message, or undefined. */
function leverageIn(m: string): number | undefined {
  const sided = /\b(?:long|short)\b/.test(m)
  for (const re of sided ? [...LEVERAGE_RES, ...LOOSE_LEVERAGE_RES] : LEVERAGE_RES) {
    const lev = m.match(re)
    const n = lev ? Number(lev[1]) : NaN
    if (Number.isFinite(n) && n > 0) return n
  }
  return undefined
}

// ── Slot reader ─────────────────────────────────────────────────────────────
// The positional grammars below read "<side> <size> <coin> <venue>" in that
// order. People don't talk in that order: "long HYPE 2x with $20", "put $20
// into a 2x HYPE long", "open a 3x short position on BTC worth $40", "Buy $20
// worth of HYPE and open a 2x long position on Hyperliquid perpetuals" (the
// planner's OWN clarify chip, which then parsed under nothing). The slot
// reader takes side, leverage, size and coin wherever they sit.
//
// It must never claim PART of an ask (the #595 class): any second action
// word — a stop, a swap, a send, a close, a "then" — sends it back to null so
// the jobs compiler / guardian / planner keep the whole sentence.
const SLOT_OTHER_ACTION_RE = /\b(?:then|after that|afterwards|close|exit|stop|stops|stop[\s-]?loss|take[\s-]?profit|tp|sl|protect|guard|swap|convert|bridge|send|transfer|stake|unstake|supply|lend|borrow|repay|withdraw|deposit|dca|every|weekly|daily|monthly|limit|alert|chart|if|when)\b/
// Condition words (security review M1, 2026-12-14). "long $25 of eth below
// 1300", "once it reaches 1300", "until friday": a condition this grammar does
// not build, so the sentence is not read. `around`, `about` and `near` are a
// condition unless they sit on the size ("about $20 of hype", "around 0.5
// eth") or NEAR is the coin ("long $25 of near", "near perp"). A later
// time said in words ("tomorrow at noon", "next week") is a condition too:
// it carries no number, so the number rule cannot see it.
const HL_CONDITION_RE =
  /~|\b(?:once|until|below|under|above|over|tomorrow|tonight|later|noon|midnight|next\s+(?:week|month|hour|day)|in\s+(?:an?|\d+)\s+(?:min(?:ute)?s?|hours?|days?|weeks?)|(?:on|by|this)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|\b(?:around|about|near)\b(?!\s+\$\s?\d)(?!\s+[\d.]+\s+[a-z])(?!\s+(?:on|perps?|perpetuals?|long|short|position)\b)(?<!\bof\s+near)(?<!\b(?:long|short|buy|sell|my|the)\s+near)/
/** The first condition word in the sentence, or null. */
function hlConditionWord(m: string): string | null {
  return m.match(HL_CONDITION_RE)?.[0] ?? null
}
// "don't long $25 of eth on hl", "never short ...": telling us NOT to trade.
const HL_NEGATED_RE = /\b(?:don['’]?t|do\s+not|never|shouldn['’]?t|should\s+not|won['’]?t|will\s+not|not)\s+(?:\w+\s+){0,3}?(?:long|short|buy|sell|open|place)\b/

// ── Money, as this grammar reads it (security review M3) ───────────────────
// A comma is a thousands separator and nothing else: "$1,250" is 1250,
// "$12,50" and "$12,5" are unreadable (a comma decimal used to come back 100
// times larger). A size or a price with a k / m suffix is unreadable too: it
// is never guessed. This reader is the Hyperliquid grammar's own; the swap
// grammars read money elsewhere and are not touched.
const HL_PLAIN_NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`
const HL_PLAIN_NUMBER_RE = new RegExp(`^${HL_PLAIN_NUMBER}$`)
const HL_MAGNITUDE = String.raw`(?:[kmb]|mm|bn)\b|\s?(?:thousand|million|billion|grand)\b`
const HL_DOLLAR_RE = new RegExp(String.raw`\$\s?(\d[\d,.]*\d|\d)(${HL_MAGNITUDE})?`, 'g')
/** A number written the plain way, or NaN. */
function hlPlainNumber(raw: string): number {
  if (!HL_PLAIN_NUMBER_RE.test(raw)) return NaN
  const n = Number(raw.replace(/,/g, ''))
  return Number.isFinite(n) && n > 0 ? n : NaN
}
/** Every dollar figure in the sentence. `bad` = the first one this grammar
 *  will not read (a comma that is not a thousands separator, a k / m suffix). */
function hlDollarsIn(m: string): { values: number[]; bad: string | null } {
  const values: number[] = []
  let bad: string | null = null
  for (const hit of m.matchAll(HL_DOLLAR_RE)) {
    const n = hlPlainNumber(hit[1])
    if (hit[2] || !Number.isFinite(n)) bad ??= hit[0].trim()
    else values.push(n)
  }
  return { values, bad }
}

/**
 * A number the open grammar did not read (security review M1). Once the size,
 * the leverage and the coin are taken out of the sentence, any number left is
 * a price, a level or a time the order would silently drop: "long $25 of eth
 * 1300 on hl", "... for 1300", "... price 1300", "... at 10:30". Returns that
 * number as typed, or null when every number was read. PURE.
 */
function hlStrayNumber(m: string, intent: { coin: string; notionalUsd?: number; sizeUnits?: number; leverage?: number }): string | null {
  let t = m
  if (intent.leverage !== undefined) {
    for (const re of [...LEVERAGE_RES, ...LOOSE_LEVERAGE_RES]) {
      t = t.replace(new RegExp(re.source, 'g'), (all: string, n: string) => (Number(n) === intent.leverage ? all.replace(n, ' ') : all))
    }
  }
  const coin = intent.coin.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (intent.notionalUsd !== undefined) t = t.replace(HL_DOLLAR_RE, ' ')
  else if (intent.sizeUnits !== undefined && coin) t = t.replace(new RegExp(String.raw`(?<![\w$.,])${HL_PLAIN_NUMBER}\s+(?=${coin}\b)`), ' ')
  if (coin) t = t.replace(new RegExp(String.raw`\b${coin}\b`, 'g'), ' ')
  // A euro or pound figure with no rate published is a SIZE nobody converted
  // (lib/chain-lexicon): the unsized answer asks for it in dollars. It is not
  // a price, and no order is built from it.
  if (intent.notionalUsd === undefined && intent.sizeUnits === undefined) t = t.replace(/[€£]\s?\d[\d.,]*/g, ' ')
  return t.match(/(?<![a-z\d])\$?\s?\d[\d.,:]*[a-z%]*/)?.[0].trim() ?? null
}

// A question about perps is a READ, not an order ("what is a 2x long?").
const SLOT_QUESTION_RE = /^(?:(?:can|could|would|will)\s+you\s+|please\s+)*(?:what|whats|what's|how|why|when|which|who|should|is|are|does|do|did|explain|tell me about)\b/
const SLOT_NOT_A_COIN = new Set([
  'i', 'id', "i'd", 'im', "i'm", 'want', 'wanna', 'would', 'like', 'need', 'lets', "let's", 'please', 'go', 'going', 'get', 'open', 'opening', 'start', 'enter',
  'take', 'make', 'place', 'put', 'do', 'buy', 'sell', 'worth', 'size', 'sized', 'trade', 'order', 'bet', 'up', 'as', 'by', 'is', 'be', 'from', 'using', 'use',
  'times', 'x', 'lev', 'levered', 'cross', 'isolated', 'about', 'around', 'roughly', 'just', 'only', 'also', 'too', 'out', 'new', 'one', 'notional', 'collateral',
  'money', 'cash', 'funds', 'wallet', 'tokens', 'token', 'coin', 'coins', 'crypto', 'price', 'exposure', 'bucks', 'dollar', 'usdt', 'usdg', 'dai', 'or', 'but', 'so',
])
function slotCoin(m: string, sideWord: string): string | null {
  const ok = (w: string | undefined): w is string => !!w && /^[a-z][a-z0-9]{1,9}$/.test(w) && !NOT_A_COIN.has(w) && !SLOT_NOT_A_COIN.has(w)
  // 1. "$20 of HYPE", "worth of hype"   2. "long HYPE" / "long on hype"
  // 3. "HYPE long" / "hype perp"        4. the one remaining candidate
  const ofTok = m.match(/\bof\s+\$?([a-z][a-z0-9]{1,9})\b/)
  if (ok(ofTok?.[1])) return ofTok![1]
  const after = m.match(new RegExp(String.raw`\b${sideWord}\s+(?:(?:on|in|into|the|a|some|position|positions)\s+)*([a-z][a-z0-9]{1,9})\b`))
  if (ok(after?.[1])) return after![1]
  const before = m.match(new RegExp(String.raw`\b([a-z][a-z0-9]{1,9})\s+(?:${sideWord}|perps?|perpetuals?)\b`))
  if (ok(before?.[1])) return before![1]
  const rest = [...new Set((m.match(/\b[a-z][a-z0-9]{1,9}\b/g) ?? []).filter(ok))]
  return rest.length === 1 ? rest[0] : null
}
/** A second action, both sides at once, or two different dollar figures —
 *  the sentence is more than one open, so no open grammar may claim it. */
function hlOpenFenced(m: string, loose = false): boolean {
  if (SLOT_OTHER_ACTION_RE.test(m)) return true
  if (/\blong\b/.test(m) && /\bshort\b/.test(m)) return true
  const dollars = hlDollarsIn(m)
  if (new Set(dollars.values).size > 1) return true
  // `loose` is the reading BEFORE the 2026-12-14 review: hlRestingNearMiss
  // uses it to tell "an order with something unread in it" from "not an order".
  if (loose) return false
  return dollars.bad !== null || hlConditionWord(m) !== null || HL_NEGATED_RE.test(m)
}
function parseHlSlots(m: string, leverage: number | undefined, venueWorded: boolean, loose = false): HlOrderIntent | HlUnsizedIntent | null {
  if (hlOpenFenced(m, loose) || SLOT_QUESTION_RE.test(m)) return null
  const hasLong = /\blong\b/.test(m)
  const hasShort = /\bshort\b/.test(m)
  const perpWorded = venueWorded || /\b(?:perps?|perpetuals?|futures)\b/.test(m)
  let sideWord: string
  let isBuy: boolean
  if (hasLong || hasShort) {
    sideWord = hasLong ? 'long' : 'short'
    isBuy = hasLong
  } else {
    // buy/sell is a perp side only when the venue or the word "perp" says so.
    const bs = perpWorded ? m.match(/\b(buy|sell)\b/) : null
    if (!bs) return null
    sideWord = bs[1]
    isBuy = bs[1] === 'buy'
  }
  if (!perpWorded && leverage === undefined) return null
  // "sell" beside "long" is a second action ("sell my eth and long hype").
  if ((hasLong || hasShort) && /\bsell\b/.test(m)) return null
  const coin = slotCoin(m, sideWord)
  if (!coin) return null
  const withLev = leverage !== undefined ? { leverage } : {}
  const dollars = hlDollarsIn(m).values
  if (dollars.length) {
    return { kind: 'open', coin: coin.toUpperCase(), isBuy, notionalUsd: dollars[0], ...withLev }
  }
  // Units: "0.5 eth", "1,000 doge" (a comma is a thousands separator only).
  const units = m.match(new RegExp(String.raw`(?<![\w$.,])(${HL_PLAIN_NUMBER})\s+${coin}\b`))
  const unitsN = units ? hlPlainNumber(units[1]) : NaN
  if (Number.isFinite(unitsN)) return { kind: 'open', coin: coin.toUpperCase(), isBuy, sizeUnits: unitsN, ...withLev }
  return { kind: 'open-unsized', coin: coin.toUpperCase(), isBuy, ...withLev }
}
// Filler tolerance (the aave-parse lesson): let "please", "for me", "now",
// "a", "my" pepper the phrase without breaking the match.
const FILLER = String.raw`(?:\s+(?:please|for me|now|right away))*`

/**
 * Parse an HL execution ask. Deliberately DEMANDS the venue word — "long eth"
 * alone is ambiguous with spot swaps and belongs to the router; "long eth on
 * hyperliquid" is unambiguous and ours. Returns null when it isn't an HL
 * execution ask (fall through to normal routing).
 */
export function parseHlIntent(message: string): HlIntent | null {
  // "$12 orth of HYPE" — a typo of the "worth" our cards print fell out of
  // this grammar entirely (squad audit 2026-09-08); shared lexicon rewrite.
  const lowered = normalizeWorth(message).toLowerCase().replace(/\s+/g, ' ').trim()
  // A builder-dex market typed the venue's way ("long $25 of xyz:SP500 on
  // hyperliquid"): the grammar reads the bare ticker, and the dex it named
  // rides back onto the coin, so the build looks on THAT dex and no other.
  const stripped = stripHlDexPrefixes(lowered)
  const dexOf = stripped.dexOf
  // A stock's perp twin spelled the chart's way ("long $25 of antperp on
  // hyperliquid", "ant-perp"): the same ride — the bare ticker is read, and
  // the twin dex is the only place the build looks.
  const text = foldPerpTwins(stripped.text, dexOf)
  const intent = parseHlIntentText(text)
  if (!intent || intent.kind === 'deposit') return intent
  if (intent.coin === undefined) return intent
  const dex = dexOf.get(intent.coin.toLowerCase())
  return dex ? { ...intent, coin: `${dex}:${intent.coin}` } : intent
}

/** `antperp` / `ant-perp` → `ant`, remembering the twin dex for it — only
 *  when the stem is a Robinhood Chain stock ticker (the twin exists for those
 *  alone, lib/charts), and never over a dex the sentence already named. A
 *  word with a space ("syrup perp") is the grammar's own and is left alone.
 *  PURE. */
export function foldPerpTwins(lowered: string, dexOf: Map<string, string>): string {
  return lowered.replace(/(?<![\w$.:/-])([a-z0-9]{1,6})-?perp(?![\w:/-])/g, (all, stem: string) => {
    // A Robinhood Chain coin's perp is on the main book under its own name
    // (PONS): there is no twin dex to fold it onto.
    if (!ROBINHOOD_TICKER_SET.has(stem.toUpperCase()) || ROBINHOOD_COIN_PERPS.has(stem.toUpperCase())) return all
    if (!dexOf.has(stem)) dexOf.set(stem, HL_PERP_TWIN_DEX)
    return stem
  })
}

/** `xyz:sp500` → `sp500`, remembering which dex each ticker named. A token
 *  must START with a letter and carry no space round the colon, so a time
 *  ("at 10:30"), a ratio or a URL is never read as a market. PURE. */
export function stripHlDexPrefixes(lowered: string): { text: string; dexOf: Map<string, string> } {
  const dexOf = new Map<string, string>()
  const text = lowered.replace(/(?<![\w$.:/])([a-z][a-z0-9]{1,9}):([a-z0-9]{1,10})(?![\w:/])/g, (_all, dex: string, ticker: string) => {
    dexOf.set(ticker, dex)
    return ticker
  })
  return { text, dexOf }
}

function parseHlIntentText(m: string, loose = false): HlIntent | null {
  const intent = parseHlIntentRaw(m, loose)
  if (loose || !intent || (intent.kind !== 'open' && intent.kind !== 'open-unsized')) return intent
  // An open is read only when every number in the sentence was read (review
  // M1): a number left over is a price or a level the order would drop.
  if (hlStrayNumber(m, intent) !== null) return null
  // A question is a read, not an order ("should i long $25 of eth on hl?").
  if (SLOT_QUESTION_RE.test(m)) return null
  return intent
}

function parseHlIntentRaw(m: string, loose: boolean): HlIntent | null {
  const venueWorded = new RegExp(VENUE).test(m)

  // Orders that rest on the venue (a limit, a stop order, a target order) and
  // cancel. Read FIRST: the open grammars below would take "long $25 of ETH at
  // 1400" for a market order and drop the price. `fenced` = the sentence names
  // a price or a resting order this layer cannot build as asked, so no grammar
  // below may claim a part of it.
  const resting = loose ? null : parseHlResting(m, venueWorded)
  if (resting === 'fenced') return null
  if (resting) return resting
  const leverage = leverageIn(m)
  // Venue word OR a leverage phrase — one of the two must be there. (A
  // long/short beside the word "perp" is the third door; only the slot
  // reader opens it.)
  if (!venueWorded && leverage === undefined) {
    return /\b(?:long|short)\b/.test(m) && /\b(?:perps?|perpetuals?)\b/.test(m) ? parseHlSlots(m, undefined, false, loose) : null
  }
  // Venue-less leverage asks: the deposit/close shapes below all demand the
  // venue word (they end in VENUE), so only the open shapes are reachable.
  const venueTail = venueWorded ? String.raw`\s*${VENUE}` : ''

  // deposit 20 usdc to hyperliquid / deposit $20 into hl
  const dep = m.match(new RegExp(String.raw`\bdeposit\s+\$?([\d.]+)\s*(?:usdc?|dollars?)?\s+(?:in|in ?to|to|on)\s+(?:hyperliquid|hl)\b`))
  if (dep) {
    const amountUsdc = Number(dep[1])
    if (Number.isFinite(amountUsdc) && amountUsdc > 0) return { kind: 'deposit', amountUsdc }
  }

  // close my syrup long on hyperliquid / exit my eth position on hl
  const close = m.match(new RegExp(String.raw`\b(?:close|exit)${FILLER}(?:\s+my)?\s+([a-z0-9]{2,10})\s*(?:long|short|position|perp)?\s*${VENUE}`))
  if (close && !['the', 'all', 'every'].includes(close[1])) {
    return { kind: 'close', coin: close[1].toUpperCase() }
  }

  // long 0.01 eth on hyperliquid / short $50 of btc on hl / buy 10 syrup perp on hyperliquid
  // Leverage rides in two spots: leading "2x long …" (the landing ask —
  // "I want a 2X Long $12 of HYPE…") or trailing "with/at 3x (leverage)".
  // Decimals are CAPTURED so the guard can refuse them by name — dropping
  // "2.5x" silently would trade at the account's setting instead.
  const withLev = leverage !== undefined ? { leverage } : {}
  // Never claim PART of an ask (the #595 class). The jobs compiler runs above
  // this gate and takes "long …, then protect it"; if it ever misses one, an
  // open that silently drops the stop is worse than no claim at all.
  if (hlOpenFenced(m, loose)) return null
  const open = m.match(
    new RegExp(
      // (A one-letter coin only right after "of", and only a listed one: "$25 of S".)
      String.raw`\b(long|short|buy|sell)${FILLER}\s+(?:\$([\d.]+)(?:\s+(?:of|worth of)\s+(?=(?:[sw]|[a-z0-9]{2,10})\b)|\s+(?=[a-z0-9]{2,10}\b))([a-z0-9]{1,10})|([\d.]+)\s+([a-z0-9]{2,10}))\s*(?:perp)?${venueTail}`,
    ),
  )
  if (open) {
    const isBuy = open[1] === 'long' || open[1] === 'buy'
    if (open[2] && open[3]) {
      const notionalUsd = Number(open[2])
      if (Number.isFinite(notionalUsd) && notionalUsd > 0) return { kind: 'open', coin: open[3].toUpperCase(), isBuy, notionalUsd, ...withLev }
    } else if (open[4] && open[5]) {
      const sizeUnits = Number(open[4])
      if (Number.isFinite(sizeUnits) && sizeUnits > 0) return { kind: 'open', coin: open[5].toUpperCase(), isBuy, sizeUnits, ...withLev }
    }
  }

  // Any order of side / leverage / size / coin. Runs BEFORE the unsized
  // fallback: that one reads "open a 2x long on HYPE for $20" as unsized and
  // asks "how much?" with the answer sitting in the sentence.
  const slots = parseHlSlots(m, leverage, venueWorded, loose)
  if (slots?.kind === 'open') return slots

  // Unsized open — side + coin, no amount: "buy some HYPE and 2x long",
  // "2x long HYPE", "long hype on hyperliquid", "go long on ETH with 3x".
  // Only when a leverage phrase or the venue word made the perp intent
  // unambiguous (checked above). The coin slot is loose on purpose (the
  // venue's own snapshot refuses unknown coins by name later); stopwords
  // are fenced so "long position" never becomes coin POSITION.
  const unsized = m.match(
    /\b(long|short|buy|sell)(?:\s+(?:some|a bit of|a little|more|into|on|in|the|a|position|positions|perps?|\d{1,3}(?:\.\d+)?\s*x|leveraged?|leverage))*\s+([a-z0-9]{2,10})\b/,
  )
  if (unsized) {
    const word = unsized[2]
    if (!NOT_A_COIN.has(word) && !/^\d/.test(word) && !/^\$?[\d.]+$/.test(word)) {
      const isBuy = unsized[1] === 'long' || unsized[1] === 'buy'
      return { kind: 'open-unsized', coin: word.toUpperCase(), isBuy, ...withLev }
    }
  }
  return slots
}

// ── Grammar for orders that rest on the venue ───────────────────────────────
// Three shapes. Each one reads the WHOLE sentence or none of it: whatever is
// left after the known pieces are taken out must be filler, or the sentence is
// not ours (a second action, a condition, a word we do not build).

/** A price as a person types it after "at" / "@": "1400", "$1,400.5", ".12".
 *  Never a leverage ("at 5x"), a percent or a clock time. */
const HL_PRICE = String.raw`\$?\s?(\d[\d,]*(?:\.\d+)?|\.\d+)(?![\d,.]*\d)(?!\s*(?:x\b|%|times\b|am\b|pm\b)|:\d)(?!${HL_MAGNITUDE})`
const HL_AT_PRICE_RE = new RegExp(String.raw`(?:\bat|@)\s*${HL_PRICE}`, 'g')
/** "limit 1400", "limit price of 1400", "limit at 1400" (the "at" form is
 *  also an at-price; the caller counts a span once). */
const HL_LIMIT_PRICE_RE = new RegExp(String.raw`\blimit(?:\s+(?:order|price|px))?(?:\s+(?:of|is|=))?\s+${HL_PRICE}`, 'g')
/** The Guardian's words. A sentence that carries one is the Guardian's (it
 *  runs before this layer in the chat) and is never a venue-side order. */
const HL_GUARDIAN_WORDS_RE = /\b(?:protect|stop[\s-]?loss|take[\s-]?profit)\b/
const HL_REST_FILLER = new Set([
  'please', 'place', 'set', 'put', 'add', 'create', 'make', 'open', 'a', 'an', 'the', 'me', 'my', 'i', 'want', 'to', 'would', 'like', 'can', 'could', 'you',
  'new', 'market', 'with', 'trigger', 'price', 'reduce', 'only', 'reduce-only', 'now', 'for', 'on', 'position', 'perp', 'id', 'number', 'resting', 'that', 'it',
])

/** Words a limit sentence may carry beside its side, size, coin and price. */
const HL_LIMIT_FILLER = new Set([
  'long', 'short', 'buy', 'sell', 'of', 'worth', 'perps', 'perpetual', 'perpetuals', 'go', 'going', 'lets', "let's", 'wanna', 'need', 'just', 'in', 'into', 'at', 'using',
  'leverage', 'leveraged', 'margin', 'x', 'times', 'usd', 'usdc', 'dollars', 'some', 'order', 'limit', 'hey', 'hi', 'ok', 'okay', 'id', "i'd", 'im', "i'm", 'do', 'get', 'take',
  'will', 'hyperliquid', 'hl', 'size', 'sized', 'exposure', 'notional',
])

function hlPriceOf(raw: string): number {
  // A comma is a thousands separator only ("1,300"); "13,00" is unreadable.
  if (raw.startsWith('.')) {
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : NaN
  }
  return hlPlainNumber(raw)
}

/** Listed tickers that are also words of this grammar, or one letter long
 *  (the venue's `meta` and its xyz dex, read 2026-12-14: S, W, ME; xyz:COIN,
 *  xyz:NOW, xyz:BE). They are read as a coin ONLY in the fixed slots the page
 *  composers write (lib/hl-asks): "$25 of S", "on my ME long", "my COIN
 *  order". Review L10. */
const HL_WORD_TICKERS = new Set(['s', 'w', 'me', 'coin', 'now', 'be'])
/** The coin in a composer's fixed slot. */
function hlSlotCoin(word: string | undefined): string | null {
  return hlRestCoin(word) ?? (word && HL_WORD_TICKERS.has(word) ? word.toUpperCase() : null)
}

function hlRestCoin(word: string | undefined): string | null {
  return word && /^[a-z0-9]{2,10}$/.test(word) && !/^\d+$/.test(word) && !NOT_A_COIN.has(word) && !SLOT_NOT_A_COIN.has(word) && !HL_REST_FILLER.has(word) && !['stop', 'target', 'limit', 'orders', 'everything', 'open'].includes(word)
    ? word.toUpperCase()
    : null
}

/** "cancel my eth order 123456 on hyperliquid", "cancel all my eth orders on
 *  hl", "cancel all my orders on hyperliquid", "cancel my eth stop orders on
 *  hyperliquid". Anchored at both ends: a cancel is the whole sentence. */
function parseHlCancel(m: string): HlCancelIntent | 'fenced' | null {
  const lead = m.match(/^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?cancel\b/)
  if (!lead) return null
  const tail = m.match(new RegExp(String.raw`\s${VENUE}(?:\s+please)?[.!]?$`))
  if (!tail) return null
  const body = m.slice(lead[0].length, m.length - tail[0].length).trim()
  const got = body.match(/^(?:(all|every|each)\s+(?:of\s+)?)?(?:(?:my|the)\s+)?(?:(?:open|resting)\s+)?(?:([a-z0-9]{1,10})\s+)?(?:(stop|target|limit)\s+)?(orders?|everything)(?:\s+(?:(?:id|number|no\.?)\s+)?#?\s?(\d+))?$/)
  if (!got) return 'fenced'
  const [, allWord, coinWord, typeWord, noun, oidRaw] = got
  let coin: string | null = null
  if (coinWord !== undefined) {
    coin = hlSlotCoin(coinWord)
    if (!coin) return 'fenced'
  }
  const out: HlCancelIntent = { kind: 'cancel' }
  if (coin) out.coin = coin
  if (typeWord) out.only = typeWord as HlCancelIntent['only']
  if (oidRaw !== undefined) {
    const oid = Number(oidRaw)
    // An order id with "all", with a plural or beyond what a number holds exactly is not one order.
    if (allWord || noun !== 'order' || !Number.isSafeInteger(oid) || oid <= 0) return 'fenced'
    out.oid = oid
    return out
  }
  if (noun === 'everything' && (coin || typeWord)) return 'fenced'
  if (noun === 'order' && !allWord) out.one = true
  return out
}

/** "place a stop order at 1300 on my eth long on hyperliquid", "set a target
 *  order at 1600 on my eth position on hl", "eth stop order at 1300 on hl". */
function parseHlTrigger(m: string): HlTriggerIntent | 'fenced' | null {
  const named = [...m.matchAll(/\b(stop|target)\s+orders?\b/g)]
  if (!named.length) return null
  // Two of them in one sentence is a bracket, which is not built yet; a side
  // with a dollar size beside it is an open with a stop attached. Neither may
  // be half-claimed.
  if (named.length > 1 || /\$\s?\d/.test(m.replace(HL_AT_PRICE_RE, ' ')) || /\b(?:then|and|if|when|cancel|close|exit|limit|buy|sell)\b/.test(m)) return 'fenced'
  const kind = named[0][1] as 'stop' | 'target'
  const prices = [...m.matchAll(HL_AT_PRICE_RE)]
  if (prices.length !== 1) return 'fenced'
  const triggerPx = hlPriceOf(prices[0][1])
  if (!Number.isFinite(triggerPx)) return 'fenced'
  let rest = m.replace(HL_AT_PRICE_RE, ' ').replace(/\b(?:stop|target)\s+orders?\b/, ' ORDER ').replace(new RegExp(String.raw`\b${VENUE}`, 'g'), ' ').replace(/\s+/g, ' ').trim()
  const sides = rest.match(/\b(?:long|short)\b/g) ?? []
  if (sides.length > 1) return 'fenced'
  const side = sides[0] as 'long' | 'short' | undefined
  // The coin: "on my ETH long", "for eth", "my eth position", "eth ORDER".
  // (The composers' own slot first: "on my S long", "on my ME position".)
  const coinAt =
    rest.match(/\b(?:on|for)\s+(?:my|the)\s+([a-z0-9]{1,10})\s+(?:long|short|position|perp)\b/) ??
    rest.match(/\b(?:on|for)\s+(?:(?:my|the)\s+)?([a-z0-9]{2,10})\b(?:\s+(?:long|short|position|perp))?/) ??
    rest.match(/\b(?:my|the)\s+([a-z0-9]{2,10})\s+(?:long|short|position|perp)\b/) ??
    rest.match(/\b([a-z0-9]{2,10})\s+ORDER\b/)
  const coin = hlSlotCoin(coinAt?.[1])
  if (!coin || !coinAt) return 'fenced'
  rest = rest.replace(coinAt[0], coinAt[0].replace(new RegExp(String.raw`\b${coinAt[1]}\b`), ' ')).replace(/\b(?:long|short)\b/, ' ').replace('ORDER', ' ')
  const left = rest.split(/[\s,.!]+/).filter((w) => w && !HL_REST_FILLER.has(w))
  if (left.length) return 'fenced'
  return { kind, coin, triggerPx, ...(side ? { side } : {}) }
}

/** Order types and lifetimes this layer does not build. A limit here is good
 *  until cancelled and nothing else: a sentence that asks for post-only, IOC,
 *  reduce-only, TWAP, scale, or an order that expires must not come back as a
 *  plain limit. */
const HL_LIMIT_TYPE = String.raw`\b(?:post[\s-]?only|alo|ioc|fok|reduce[\s-]?only|twap|scaled?|gtd|gtt|day\s+order|good\s+for|good\s+(?:un)?til+\s+(?!cancel)|expir\w*|valid\s+(?:for|(?:un)?til+))`
const HL_LIMIT_TYPE_RE = new RegExp(HL_LIMIT_TYPE, 'g')

/** "long $25 of eth at 1400 on hyperliquid", "limit long $25 of eth at 1400
 *  on hl", "buy $25 of eth perp at 1400 limit on hl", "3x short $50 of btc at
 *  48000 on hyperliquid". The price comes out, the word "limit" comes out, and
 *  what is left must be a sized open the positional grammar already reads. */
function parseHlLimit(m: string): HlLimitIntent | 'fenced' | null {
  if (!/\b(?:long|short|buy|sell)\b/.test(m) || /\b(?:close|exit|deposit)\b/.test(m)) return null
  const spans: { start: number; end: number; raw: string }[] = []
  for (const re of [HL_AT_PRICE_RE, HL_LIMIT_PRICE_RE]) {
    for (const hit of m.matchAll(re)) {
      const start = hit.index ?? 0
      const end = start + hit[0].length
      if (!spans.some((s) => start < s.end && s.start < end)) spans.push({ start, end, raw: hit[1] })
    }
  }
  if (!spans.length) return null
  if (spans.length > 1) return 'fenced'
  const limitPx = hlPriceOf(spans[0].raw)
  if (!Number.isFinite(limitPx)) return 'fenced'
  // "at 1400-1500", "at 1400 or 1450": a range is not one price.
  if (/^\s*(?:-|to\b|or\b|and\b)\s*\$?\d/.test(m.slice(spans[0].end))) return 'fenced'
  const rest = (m.slice(0, spans[0].start) + ' ' + m.slice(spans[0].end))
    .replace(/\b(?:(?:place|set|put|make|open|create)\s+)?(?:an?\s+)?(?:gtc\s+)?limit(?:\s+(?:order|price))?(?:\s+(?:to|for))?\b/g, ' ')
    .replace(/\bgtc\b|\bgood\s+(?:un)?til+\s+cancel+ed\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // An order type this layer does not build must not come back as a plain limit.
  if (new RegExp(HL_LIMIT_TYPE).test(m)) return 'fenced'
  if (SLOT_QUESTION_RE.test(m) || HL_NEGATED_RE.test(m)) return 'fenced'
  const inner = parseHlIntentText(rest)
  if (!inner || inner.kind !== 'open') return 'fenced'
  // The WHOLE sentence or none of it, like a stop, a target and a cancel: what
  // is left once the order's own words are out must be filler. "long $25 of
  // eth at 1400 on hl tomorrow" is not a plain limit.
  const coinWord = inner.coin.toLowerCase()
  const left = rest
    .replace(new RegExp(String.raw`\b${VENUE}`, 'g'), ' ')
    .split(/[\s,.!?]+/)
    .filter((w) => w && w !== coinWord && !HL_LIMIT_FILLER.has(w) && !HL_REST_FILLER.has(w) && !/^\$?[\d.,]+x?$/.test(w))
  if (left.length) return 'fenced'
  return {
    kind: 'limit',
    coin: inner.coin,
    isBuy: inner.isBuy === true,
    limitPx,
    ...(inner.notionalUsd !== undefined ? { notionalUsd: inner.notionalUsd } : { sizeUnits: inner.sizeUnits }),
    ...(inner.leverage !== undefined ? { leverage: inner.leverage } : {}),
  }
}

function parseHlResting(m: string, venueWorded: boolean): HlRestingIntent | 'fenced' | null {
  if (HL_GUARDIAN_WORDS_RE.test(m)) return null
  if (venueWorded) {
    const cancel = parseHlCancel(m)
    if (cancel) return cancel
    const trigger = parseHlTrigger(m)
    if (trigger) return trigger
  }
  return parseHlLimit(m)
}

/** A sentence this layer does NOT build as written, with the nearest
 *  sentences it does build. */
export interface HlRestingNearMiss {
  reason: 'bracket' | 'partial-trigger' | 'two-orders' | 'order-type' | 'range' | 'no-venue' | 'price-unread' | 'amount-unread' | 'condition-unread' | 'negated'
  /** Plain words: what is not built, and that nothing was. */
  reply: string
  question: string
  /** Each one reads back through `parseHlIntent` (chip = contract). */
  options: { label: string; resume: string }[]
}

const HL_TRIGGER_PHRASE = String.raw`(?:\b(?:with|and|plus)\s+)?(?:an?\s+)?\b(stop|target)\s+orders?\s+(?:at|@)\s*${HL_PRICE}`


/**
 * The fence, said out loud. `parseHlIntent` returns null for a priced or
 * bracketed order it does not build as written (a stop attached to a new
 * order, two orders in one sentence, post-only, a price range, a priced long
 * with no venue word). Left at null, a later layer of the chat can re-read the
 * sentence WITHOUT its price and build a market order (seen on the served
 * route 2026-12-14: "long $25 of eth at 1400 post only on hyperliquid" came
 * back as "I read that as Long $25 of ETH on Hyperliquid"). This names what is
 * not built and offers the sentences that are, so the turn ends here.
 *
 * Null when the sentence parses, is not a Hyperliquid order sentence, carries
 * the Guardian's words, or has no buildable sentence near it (it is then not
 * ours to answer).
 */
export function hlRestingNearMiss(message: string): HlRestingNearMiss | null {
  if (parseHlIntent(message) !== null) return null
  const m = normalizeWorth(message).toLowerCase().replace(/\s+/g, ' ').trim()
  if (m.length > 240 || HL_GUARDIAN_WORDS_RE.test(m)) return null
  const venueWorded = new RegExp(VENUE).test(m)
  if (!venueWorded && !/\b(?:long|short)\b/.test(m)) return null
  const tidy = (t: string) =>
    t
      .replace(/\s+/g, ' ')
      .replace(/\b(?:with|and|plus)\s+(?=(?:on\s+)?(?:hyperliquid|hl)\b|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[\s,]+$/, '')
      .trim()
  const read = (sentence: string) => parseHlIntent(tidy(sentence))
  const options: { label: string; resume: string }[] = []
  const add = (intent: HlIntent | null) => {
    if (!intent || !(isHlRestingIntent(intent) || intent.kind === 'open')) return
    const ask = hlCanonicalAsk(intent)
    const short = ask.replace(/ on hyperliquid$/i, '')
    const label = `${short[0].toUpperCase()}${short.slice(1)}${intent.kind === 'open' ? ' at the market' : ''}`
    if (!options.some((o) => o.resume === ask)) options.push({ label, resume: ask })
  }
  const done = (reason: HlRestingNearMiss['reason'], reply: string, question: string): HlRestingNearMiss | null =>
    options.length ? { reason, reply, question, options: options.slice(0, 4) } : null

  // 1. A stop order or a target order beside something else.
  const triggers = [...m.matchAll(new RegExp(HL_TRIGGER_PHRASE, 'g'))]
  if (triggers.length) {
    const without = (keep: number | null) =>
      triggers.reduceRight((t, hit, i) => {
        const at = hit.index ?? 0
        // The one kept loses only its joining word ("and a target order ..." → "a target order ...").
        const put = i === keep ? ` ${hit[0].replace(/^\s*(?:with|and|plus)\s+/, '')} ` : ' '
        return t.slice(0, at) + put + t.slice(at + hit[0].length)
      }, m)
    const baseText = without(null)
    const base = read(baseText)
    // A sentence about a position already held ("... on my eth long for 0.5
    // eth") asks for a stop on PART of it. That is never answered with a new
    // position (review L8): the bracket reading needs the open's own side word
    // sitting on its own size, and no "my eth long" in the sentence.
    const held = m.match(/\b(?:my|the)\s+([a-z0-9]{1,10})\s+(long|short|position)\b/)
    const ownSize = /\b(?:long|short|buy|sell)\s+(?:\$\s?\d|\d)/.test(baseText)
    if (held && triggers.length === 1) {
      const coin = hlRestCoin(held[1])
      const triggerPx = hlPriceOf(triggers[0][2])
      const sized = /\$\s?\d|(?<![a-z\d])\d[\d.,]*\s*(?:%|[a-z])|\b(?:half|part|some|quarter|third)\b/.test(baseText)
      if (!coin || !Number.isFinite(triggerPx) || !sized) return null
      add({ kind: triggers[0][1] as 'stop' | 'target', coin, triggerPx, ...(held[2] === 'position' ? {} : { side: held[2] as 'long' | 'short' }) })
      return done(
        'partial-trigger',
        '🚫 A stop order or a target order for part of a position is not built yet, so nothing was built. The one Pantessa builds covers the whole position.',
        'Place it on the whole position?',
      )
    }
    if (base && base.kind === 'open' && ownSize && !held) {
      add(base)
      for (const hit of triggers) {
        const triggerPx = hlPriceOf(hit[2])
        if (Number.isFinite(triggerPx)) add({ kind: hit[1] as 'stop' | 'target', coin: base.coin, triggerPx, side: base.isBuy ? 'long' : 'short' })
      }
      return done(
        'bracket',
        '🚫 A stop order or a target order attached to a new order is not built yet, so nothing was built. Open the position first, then place each order on it. Each is one sentence and one signature.',
        'Start with the position?',
      )
    }
    if (triggers.length > 1) {
      triggers.forEach((_, i) => add(read(without(i))))
      return done('two-orders', '🚫 That is two orders in one sentence, and each order is its own signature, so nothing was built. Place them one at a time.', 'Which one first?')
    }
    return null
  }

  if (!/\b(?:long|short|buy|sell)\b/.test(m)) return null
  // 2. An order with something in it this grammar did not read (review M1,
  // M3, N6): a number that is not the size, the leverage or a price after
  // "at"; a condition word; an amount written with a comma decimal or a k / m
  // suffix; a "don't". The reading from before the review (`loose`) says it IS
  // an order on this venue, so it is answered here, by name, with no chip: a
  // chip would be the same order with the unread part dropped.
  const pricedSpans = [...m.matchAll(HL_AT_PRICE_RE), ...m.matchAll(HL_LIMIT_PRICE_RE)]
  const perpish = venueWorded || leverageIn(m) !== undefined
  const say = (reason: HlRestingNearMiss['reason'], reply: string): HlRestingNearMiss => ({ reason, reply, question: '', options: [] })
  // (An order, not talk about one: the side word sits right on its size, the
  // sentence is short, and it asks nothing.)
  const sizedOrder = m.length <= 140 && /\b(?:long|short|buy|sell)\s+(?:\$\s?\d|\d)/.test(m) && !/\?/.test(m) && !SLOT_QUESTION_RE.test(m)
  if (perpish && HL_NEGATED_RE.test(m) && m.length <= 140) return say('negated', '🚫 That reads as telling me not to trade, so nothing was built.')
  if (perpish && sizedOrder) {
    const badAmount = hlDollarsIn(m).bad ?? pricedSpans.map((hit) => hit[1]).find((raw) => !Number.isFinite(hlPriceOf(raw))) ?? null
    if (badAmount !== null) {
      return say('amount-unread', `🚫 I could not read the figure ${badAmount}, so nothing was built. Write the full number with a point for cents and no letter after it: 12.50, or 1250, or 25000.`)
    }
  }
  if (!pricedSpans.length) {
    if (SLOT_QUESTION_RE.test(m)) return null
    // "long $25 of eth when it hits 1300 on hl": never an order here, and an
    // auto trade only when it says so (lib/hl-auto owns the word).
    const ifWord = m.match(/\b(?:if|when)\b/)?.[0]
    if (perpish && sizedOrder && ifWord && !/\bauto/.test(m)) {
      return say('condition-unread', `🚫 That order carries a condition I did not read (the word ${ifWord}), so nothing was built. Pantessa builds a market order, or a limit at one price right after the word at.`)
    }
    const loose = m.length <= 140 ? parseHlIntentText(m, true) : null
    if (!loose || (loose.kind !== 'open' && loose.kind !== 'open-unsized')) return null
    const stray = hlStrayNumber(m, loose)
    if (stray !== null) {
      return say('price-unread', `🚫 I did not read the price in that. The ${stray} is not a size, a leverage or a price right after the word at, so nothing was built. For a limit order, put one price right after the word at. For a market order, leave the number out.`)
    }
    const word = hlConditionWord(m)
    if (word !== null) {
      return say('condition-unread', `🚫 That order carries a condition I did not read (${word === '~' ? 'the ~ sign' : `the word ${word}`}), so nothing was built. Pantessa builds a market order, or a limit at one price right after the word at.`)
    }
    return null
  }
  const here = venueWorded ? '' : ' on hyperliquid'
  if (new RegExp(HL_LIMIT_TYPE).test(m)) {
    // "good for a day", "expires in 2 hours": the lifetime's own words go too.
    const plain = read(m.replace(/\b(?:good\s+for|expir\w*(?:\s+in)?|valid\s+for)\s+(?:an?\s+|\d+\s*)?(?:minutes?|hours?|days?|weeks?|m|h|d)\b/g, ' ').replace(HL_LIMIT_TYPE_RE, ' ') + here)
    if (plain?.kind === 'limit') add(plain)
    return done(
      'order-type',
      '🚫 Pantessa builds one kind of limit on Hyperliquid: it rests on the book until it fills or you cancel it. Post-only, immediate-or-cancel, reduce-only, TWAP and scale orders, and orders that expire, are not built, so nothing was built.',
      'Place a plain limit instead?',
    )
  }
  const range = new RegExp(String.raw`((?:\bat|@)\s*)${HL_PRICE}\s*(?:-|to\b|or\b|and\b)\s*\$?\s?(\d[\d,]*(?:\.\d+)?)`).exec(m)
  if (range) {
    const at = range.index
    for (const px of [range[2], range[3]]) {
      const one = read(`${m.slice(0, at)}${range[1]}${px}${m.slice(at + range[0].length)}${here}`)
      if (one?.kind === 'limit') add(one)
    }
    return done('range', '🚫 A limit needs one price, and that names two, so nothing was built. Pick one.', 'Which price?')
  }
  if (!venueWorded) {
    const one = read(`${m} on hyperliquid`)
    if (one?.kind === 'limit') add(one)
    return done('no-venue', '📈 That reads as a limit order on Hyperliquid. Nothing is built yet. Tap it and I build it for your wallet to sign.', 'Is this the order?')
  }
  // Anything else with a price in it. If the sentence without its price is a
  // market order, that is the reading a later layer would build: say no, and
  // offer the market order only under its own name.
  const bare = read(m.replace(HL_AT_PRICE_RE, ' ').replace(HL_LIMIT_PRICE_RE, ' ').replace(/\blimit(?:\s+(?:order|price))?\b/g, ' '))
  if (bare?.kind === 'open') add(bare)
  // A sized order on this venue with a price in it is ours to answer even with
  // nothing to offer: silence here is how the price gets dropped downstream.
  // (An order, not talk about one: the side word sits right on its size, the
  // sentence is short, and it asks nothing.)
  const orderShaped = m.length <= 140 && /\b(?:long|short|buy|sell)\s+(?:\$\s?\d|\d)/.test(m) && !/\?|\b(?:why|what|how|should|explain|tell me|did)\b/.test(m)
  if (!options.length && !(venueWorded && orderShaped)) return null
  return {
    reason: 'price-unread',
    reply: options.length
      ? '🚫 That names a price, and I could not read it as one limit order, so nothing was built. A market order ignores the price you named.'
      : // (No example sentence in quotes here: the chat turns a quoted ask into a chip,
        // and a chip for some other market is not what this person asked for.)
        '🚫 That names a price, and I could not read it as one limit order, so nothing was built. Say one order at one price, in a sentence of its own.',
    question: 'Build it at the market instead?',
    options: options.slice(0, 4),
  }
}

/** The size chips for an unsized open — the exact strings the HL layer
 *  parses back into a full order (chip = contract). Presets sit above the
 *  venue's $10 minimum; the leverage the user named rides every chip. */
export function hlUnsizedChips(
  intent: HlUnsizedIntent,
  /** The smallest dollar ask this market takes (hlMinOpenUsd) when it is
   *  above the first preset — a market whose size step is dollars wide
   *  (xyz:SP500) would refuse the $12 chip. The row starts there instead. */
  minUsd?: number,
): { label: string; resume: string }[] {
  const side = intent.isBuy ? 'long' : 'short'
  const lev = intent.leverage ? `${intent.leverage}x ` : ''
  const floor = minUsd !== undefined && Number.isFinite(minUsd) && minUsd > 12 ? Math.ceil(minUsd) : 12
  const sizes = [floor, ...[25, 50, 100, 250, 500, 1000].filter((usd) => usd > floor)].slice(0, 3)
  return sizes.map((usd) => ({
    label: `${lev}${side[0].toUpperCase()}${side.slice(1)} $${usd} of ${intent.coin}`,
    resume: `${lev}${side} $${usd} of ${intent.coin} on hyperliquid`,
  }))
}

/** The resting kinds, worded by the sentence contract (lib/hl-asks): the same
 *  strings the account page's buttons send. Each reads back into the same
 *  intent (scripts/hl-orders-pins.ts). */
function hlRestingAsk(intent: HlRestingIntent, coinAs?: string): string {
  if (intent.kind === 'cancel') {
    const c = coinAs ?? intent.coin
    if (intent.oid !== undefined) return c ? hlCancelOrderAsk({ coin: c, oid: intent.oid }) : `Cancel order ${intent.oid} on Hyperliquid`
    if (!intent.only && !intent.one) return hlCancelAllAsk({ coin: c })
    return `Cancel ${intent.one ? '' : 'all '}my ${c ? `${c} ` : ''}${intent.only ? `${intent.only} ` : ''}order${intent.one ? '' : 's'} on Hyperliquid`
  }
  const coin = coinAs ?? intent.coin
  if (intent.kind === 'limit') {
    const limitSide = intent.isBuy ? 'long' : 'short'
    if (intent.notionalUsd !== undefined) return hlLimitAsk({ coin, side: limitSide, usd: intent.notionalUsd, price: intent.limitPx, leverage: intent.leverage })
    const lev = intent.leverage ? `${hlNum(intent.leverage)}x ` : ''
    return `${lev}${lev ? limitSide : intent.isBuy ? 'Long' : 'Short'} ${hlNum(intent.sizeUnits ?? 0)} ${coin} at ${hlNum(intent.limitPx)} on Hyperliquid`
  }
  if (intent.side) return (intent.kind === 'stop' ? hlStopOrderAsk : hlTargetOrderAsk)({ coin, side: intent.side, price: intent.triggerPx })
  return `Place a ${intent.kind} order at ${hlNum(intent.triggerPx)} on my ${coin} position on Hyperliquid`
}

/** The one sentence the positional grammar reads back into this exact
 *  intent — what every chip that re-asks an open must carry. */
export function hlCanonicalAsk(intent: HlOrderIntent | HlUnsizedIntent | HlRestingIntent, coinAs?: string): string {
  if (isHlRestingIntent(intent)) return hlRestingAsk(intent, coinAs)
  const coin = coinAs ?? intent.coin
  const side = intent.isBuy ? 'long' : 'short'
  const lev = intent.leverage ? `${intent.leverage}x ` : ''
  if (intent.kind === 'open-unsized') return `${lev}${side} ${coin} on hyperliquid`
  if (intent.kind === 'close') return `close my ${coin} position on hyperliquid`
  return intent.notionalUsd !== undefined ? `${lev}${side} $${intent.notionalUsd} of ${coin} on hyperliquid` : `${lev}${side} ${intent.sizeUnits} ${coin} on hyperliquid`
}

/** Listed perps a mistyped coin most likely meant ("HYP" → HYPE), nearest
 *  first. PURE. A typo'd ticker used to end the turn at "HYP is not a
 *  Hyperliquid perp" (live 2026-09-21) with the fix one letter away. */
export function nearestHlCoins(coin: string, listed: Iterable<string>, max = 3): string[] {
  const c = coin.toUpperCase()
  const scored: { name: string; d: number }[] = []
  for (const name of listed) {
    const n = name.toUpperCase()
    if (n === c) return []
    // kPEPE-style names compare without the venue's k prefix too.
    const bare = /^K[A-Z]/.test(name) && name[0] === 'k' ? n.slice(1) : n
    const d = Math.min(wordDistance(c.toLowerCase(), n.toLowerCase()), wordDistance(c.toLowerCase(), bare.toLowerCase()))
    const prefix = n.startsWith(c) || c.startsWith(n) || bare.startsWith(c)
    const limit = c.length <= 3 ? 1 : 2
    if (d <= limit || (prefix && Math.abs(n.length - c.length) <= 2)) scored.push({ name, d: prefix ? Math.min(d, 1) : d })
  }
  return scored.sort((a, b) => a.d - b.d || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, max).map((x) => x.name)
}

// ── Order action build (deterministic) ──────────────────────────────────────

export interface HlMarketSnapshot {
  /** The venue's ASSET ID for the market — what an order's `a` and a leverage
   *  update's `asset` carry. A main-book coin's id is its row in `meta`; a
   *  builder-dex (HIP-3) market's is `100000 + dexIndex × 10000 + row`
   *  (lib/hl-dex hlAssetId — `xyz:SP500` is 110052 on mainnet). */
  assetIndex: number
  /** The venue's own market name — `BTC`, `kPEPE`, `xyz:SP500`. Absent on a
   *  hand-built snapshot (then the intent's coin stands in). */
  coin?: string
  /** The builder dex the market is on; null / absent = the main book. */
  dex?: string | null
  /** The dex's slot in the live `perpDexs` list (null = the main book). */
  dexIndex?: number | null
  /** The market's row in its own dex's `meta.universe`. */
  localIndex?: number
  /** `isolated` when the venue marks the market isolated-only (a cross
   *  leverage update is refused there); absent = cross, the main-book default. */
  marginMode?: HlMarginMode
  szDecimals: number
  /** The book's MID (allMids). What a market order and a limit's "does it
   *  rest" check are held to. NOT what the venue fires a trigger on. */
  markPx: number
  /** The venue's own MARK price (metaAndAssetCtxs, this market's dex): what a
   *  stop or a target order fires on. Read only when asked for
   *  (fetchHlSnapshot `venueMark`); absent otherwise. */
  venueMarkPx?: number
  /** Live signed position size for the coin (0 = flat) — close needs it. */
  positionSzi: number
  /** Venue cap for the asset — the leverage guard's upper bound. */
  maxLeverage: number
  /** The account's CURRENT venue-side leverage setting for this asset
   *  (null = no wallet or the read failed — fail-soft: we then always
   *  offer the updateLeverage step rather than guessing it's already set). */
  accountLeverage: { type: 'cross' | 'isolated'; value: number } | null
  /** The builder-fee cap this wallet has ALREADY approved for our treasury,
   *  in tenths of a bp (null = no wallet / read failed / fee disabled —
   *  fail-soft: the turn then offers the one-time approval signature rather
   *  than guessing). */
  approvedBuilderFeeTenthBps: number | null
}

export interface HlWireOrderAction {
  type: 'order'
  orders: {
    a: number
    b: boolean
    p: string
    s: string
    r: boolean
    t: { limit: { tif: 'Ioc' } }
  }[]
  grouping: 'na'
  /** Venue-native builder fee: b = the fee recipient (OUR treasury, guarded),
   *  f = the fee in tenths of a bp (venue perp cap 100 = 0.1%). Absent when
   *  the fee is env-disabled. */
  builder?: { b: string; f: number }
}

/** The venue's updateLeverage L1 action — signed exactly like an order
 *  (phantom agent over the msgpack action hash). */
export interface HlWireLeverageAction {
  type: 'updateLeverage'
  asset: number
  isCross: boolean
  leverage: number
}

/** One resting LIMIT order that opens: good until cancelled, never reduce-only. */
export interface HlWireLimitOrderAction {
  type: 'order'
  orders: { a: number; b: boolean; p: string; s: string; r: boolean; t: { limit: { tif: 'Gtc' } } }[]
  grouping: 'na'
  builder?: { b: string; f: number }
}

/** One reduce-only TRIGGER order (a stop or a target that rests on the venue).
 *  Key order inside `trigger` is the venue's: isMarket, triggerPx, tpsl (the
 *  SDK's schema, node_modules/@nktkas/hyperliquid api/exchange/_methods/order).
 *  `p` is the worst price the market order may fill at once triggered. */
export interface HlWireTriggerOrderAction {
  type: 'order'
  orders: { a: number; b: boolean; p: string; s: string; r: boolean; t: { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } } }[]
  grouping: 'na'
  builder?: undefined
}

/** The venue's cancel L1 action: (asset id, order id) pairs. */
export interface HlWireCancelAction {
  type: 'cancel'
  cancels: { a: number; o: number }[]
}

export type HlWireAction = HlWireOrderAction | HlWireLeverageAction | HlWireLimitOrderAction | HlWireTriggerOrderAction | HlWireCancelAction

/** The action shapes this layer builds, by name. */
export type HlActionShape = 'ioc' | 'gtc' | 'trigger' | 'cancel' | 'leverage'

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const hasExactKeys = (v: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean => {
  const keys = Object.keys(v).filter((k) => v[k] !== undefined)
  return required.every((k) => keys.includes(k)) && keys.every((k) => required.includes(k) || optional.includes(k))
}
// A price or a size on the wire, in the ONE spelling the SDK emits and the
// venue hashes (review L6): no leading zero, no trailing zero, no bare point.
// "1400.0", "01400" and "0.010" hash differently from "1400" and "0.01", so
// an action carrying one is not an action this layer builds.
const isWireNumber = (v: unknown): v is string => typeof v === 'string' && /^(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/.test(v) && Number(v) > 0

/**
 * Which of the shapes this layer builds is this action, EXACTLY? null = none
 * of them: a key we never write (a client order id, a fast-cancel flag, a
 * grouping other than `na`, two orders in one action, a limit trigger, a
 * time-in-force we do not build) makes the action unknown. The relay asks
 * this FIRST, before it derives typed data or consent text from the action,
 * so an unknown action is refused without being hashed (review L5). PURE.
 */
export function hlActionShape(action: unknown): HlActionShape | null {
  if (!isPlainObject(action)) return null
  if (action.type === 'updateLeverage') {
    return hasExactKeys(action, ['type', 'asset', 'isCross', 'leverage']) && Number.isInteger(action.asset) && typeof action.isCross === 'boolean' && typeof action.leverage === 'number' ? 'leverage' : null
  }
  if (action.type === 'cancel') {
    if (!hasExactKeys(action, ['type', 'cancels']) || !Array.isArray(action.cancels) || action.cancels.length === 0) return null
    const ok = action.cancels.every((c) => isPlainObject(c) && hasExactKeys(c, ['a', 'o']) && Number.isInteger(c.a) && (c.a as number) >= 0 && Number.isSafeInteger(c.o) && (c.o as number) > 0)
    return ok ? 'cancel' : null
  }
  if (action.type !== 'order') return null
  if (!hasExactKeys(action, ['type', 'orders', 'grouping'], ['builder']) || action.grouping !== 'na') return null
  if (action.builder !== undefined && !(isPlainObject(action.builder) && hasExactKeys(action.builder, ['b', 'f']) && typeof action.builder.b === 'string' && Number.isInteger(action.builder.f))) return null
  if (!Array.isArray(action.orders) || action.orders.length !== 1) return null
  const o = action.orders[0]
  if (!isPlainObject(o) || !hasExactKeys(o, ['a', 'b', 'p', 's', 'r', 't'])) return null
  if (!Number.isInteger(o.a) || typeof o.b !== 'boolean' || typeof o.r !== 'boolean' || !isWireNumber(o.p) || !isWireNumber(o.s)) return null
  const t = o.t
  if (!isPlainObject(t)) return null
  if (hasExactKeys(t, ['limit']) && isPlainObject(t.limit) && hasExactKeys(t.limit, ['tif'])) {
    return t.limit.tif === 'Ioc' ? 'ioc' : t.limit.tif === 'Gtc' ? 'gtc' : null
  }
  if (hasExactKeys(t, ['trigger']) && isPlainObject(t.trigger) && hasExactKeys(t.trigger, ['isMarket', 'triggerPx', 'tpsl'])) {
    const g = t.trigger
    return g.isMarket === true && isWireNumber(g.triggerPx) && (g.tpsl === 'tp' || g.tpsl === 'sl') ? 'trigger' : null
  }
  return null
}

/** The shape a relay must see for what the caller says it is sending. */
export function hlShapeForKind(kind: string | undefined): HlActionShape | null {
  if (kind === 'open' || kind === 'close') return 'ioc'
  if (kind === 'limit') return 'gtc'
  if (kind === 'stop' || kind === 'target') return 'trigger'
  if (kind === 'cancel') return 'cancel'
  return null
}

/**
 * Build the venue-side leverage update an explicit-leverage ask needs before
 * its order. Cross mode — the venue default and what "2x long" means without
 * further qualification — unless the venue marks the market isolated-only
 * (most builder-dex markets, a few main-book ones): there a cross update is
 * refused in the venue's words ("Cross margin is not allowed for this
 * asset."), so the update sets the isolated multiple the market allows.
 * Numbers come from the intent + live meta only.
 */
export function buildHlLeverageAction(intent: HlOrderIntent, snap: HlMarketSnapshot): HlWireLeverageAction {
  if (intent.kind !== 'open' || !intent.leverage) throw new Error('leverage action needs an open intent with explicit leverage')
  return { type: 'updateLeverage', asset: snap.assetIndex, isCross: snap.marginMode !== 'isolated', leverage: intent.leverage }
}

/** What a guard knows about WHICH market an asset id must name — read off
 *  the live snapshot, so a build and its submit re-check agree. All optional:
 *  a context without it describes a main-book market (the only kind there was
 *  before builder dexes), and a builder-dex id is then refused outright. */
export interface HlGuardMarket {
  /** The builder dex the market is on; null / absent = the main book. */
  dex?: string | null
  /** The dex's slot in the live `perpDexs` list. */
  dexIndex?: number | null
  /** The market's row in its own dex's universe. */
  localIndex?: number
  /** Testnet slots differ from mainnet's (xyz is 65 there, 1 on mainnet), so
   *  the mainnet slot pin is skipped. Absent = mainnet = the pin holds. */
  isTestnet?: boolean
}

/**
 * Is this asset id the market the snapshot named — and nothing else? Beyond
 * equality with the live id, the id's own STRUCTURE is checked against the
 * registry (lib/hl-dex): a builder-dex id is accepted only when the market
 * was resolved on a PROVEN dex, decomposes to exactly that dex's slot and
 * the market's row, and — on mainnet — that slot is the one the dex was
 * measured at. A wrong id is an order on the wrong market; every branch
 * fails closed. PURE.
 */
export function hlAssetIdentity(assetId: unknown, ctx: { assetIndex: number } & HlGuardMarket): { ok: boolean; note: string } {
  const split = splitHlAssetId(assetId)
  if (!split) return { ok: false, note: `Asset ${String(assetId)} is not a Hyperliquid perp id.` }
  const dex = ctx.dex ?? null
  if (dex === null) {
    return split.dexIndex === null
      ? { ok: true, note: 'A main-book market id.' }
      : { ok: false, note: `Asset ${String(assetId)} is a builder-dex id, and this market is on the main book.` }
  }
  const known = isOrderableHlDex(dex) ? HL_BUILDER_DEXES[dex] : null
  if (!known) return { ok: false, note: `Pantessa places no orders on the ${dex} builder dex.` }
  if (split.dexIndex === null) return { ok: false, note: `Asset ${String(assetId)} is a main-book id, and this market is on the ${known.label} builder dex.` }
  if (!Number.isInteger(ctx.dexIndex) || !Number.isInteger(ctx.localIndex)) return { ok: false, note: `The ${known.label} dex's live slot was not read — refusing.` }
  if (!ctx.isTestnet && ctx.dexIndex !== known.mainnetIndex) {
    return { ok: false, note: `The ${known.label} dex answered at slot ${ctx.dexIndex}, not the slot ${known.mainnetIndex} it was measured at — refusing.` }
  }
  let expected: number
  try {
    expected = hlAssetId(ctx.dexIndex as number, ctx.localIndex as number)
  } catch {
    return { ok: false, note: `The ${known.label} dex slot does not make a valid asset id — refusing.` }
  }
  if (split.dexIndex !== ctx.dexIndex || split.localIndex !== ctx.localIndex || expected !== assetId || expected !== ctx.assetIndex) {
    return { ok: false, note: `Asset ${String(assetId)} is not ${known.label} dex slot ${ctx.dexIndex}, market ${ctx.localIndex} (id ${expected}).` }
  }
  return { ok: true, note: `${known.label} builder dex, slot ${ctx.dexIndex}, market ${ctx.localIndex} — id ${expected} = 100000 + ${ctx.dexIndex} × 10000 + ${ctx.localIndex}.` }
}

/** Guard the leverage update (fail closed; runs at BUILD and again at
 *  SUBMIT). Not money moved — valueUsd 0 — but every field is pinned:
 *  the signature must not be redirectable onto a different asset, mode,
 *  or multiple. */
export function guardHlLeverageBuild(
  intent: HlOrderIntent,
  action: HlWireLeverageAction,
  ctx: { assetIndex: number; maxLeverage: number; marginMode?: HlMarginMode } & HlGuardMarket,
): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) =>
    checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const ticker = hlTickerOf(intent.coin)
  block('lev-shape', action.type === 'updateLeverage', 'Leverage update only — no order rides in this signature.', 'Malformed leverage action — refusing.')
  block('lev-asset-pinned', action.asset === ctx.assetIndex, `Asset pinned to ${ticker} (id ${ctx.assetIndex}).`, `Leverage asset ${action.asset} ≠ ${ticker}'s live id ${ctx.assetIndex}.`)
  const identity = hlAssetIdentity(action.asset, ctx)
  block('lev-asset-market', identity.ok, identity.note, identity.note)
  const isolatedOnly = ctx.marginMode === 'isolated'
  block(
    'lev-cross',
    action.isCross === !isolatedOnly,
    isolatedOnly ? `Isolated margin — ${ticker} is an isolated-only market on the venue.` : 'Cross margin — the venue default mode.',
    isolatedOnly ? `${ticker} is an isolated-only market — the venue refuses a cross leverage update there.` : 'Only cross-margin leverage is built here.',
  )
  block(
    'lev-integer',
    Number.isInteger(action.leverage),
    `${action.leverage}x is a whole number.`,
    `Hyperliquid only takes whole-number leverage — ${action.leverage}x isn't settable. Ask with a whole number (e.g. ${Math.max(1, Math.round(action.leverage))}x).`,
  )
  block(
    'lev-bounds',
    action.leverage >= 1 && action.leverage <= ctx.maxLeverage,
    `${action.leverage}x within ${ticker}'s 1–${ctx.maxLeverage}x venue range.`,
    `${ticker} allows 1–${ctx.maxLeverage}x — ${action.leverage}x is outside the venue's range.`,
  )
  block('lev-as-asked', action.leverage === intent.leverage, `Sets the ${intent.leverage}x you asked for.`, 'Leverage differs from the ask.')
  return buildReport(0, checks)
}

/**
 * Build the aggressive-IOC order for an intent against the live market.
 * Everything numeric is derived: size from units/notional (or the live
 * position on close), price from mark shaded by the slippage bound. Throws
 * on inconsistent inputs rather than guessing.
 */
/** The venue's builder floor: an account must hold at least this much HL
 *  perps account value to RECEIVE builder fees — below it the venue rejects
 *  the user's fee-cap approval ("Builder has insufficient balance to be
 *  approved") and every perp build used to WALL there (live 2026-08-04→11,
 *  treasury at $0.00: the flagship YeetCall ask was dead in prod). */
export const HL_BUILDER_MIN_ACCOUNT_USD = 100

/** Pure eligibility rule — split out so the self-heal decision is pinnable. */
export function builderEligibleFromAccountValue(accountValueUsd: number): boolean {
  return Number.isFinite(accountValueUsd) && accountValueUsd >= HL_BUILDER_MIN_ACCOUNT_USD
}

// ~60s cache per network: the probe runs on EVERY perp build; the treasury's
// account value doesn't move fast, and a stale "eligible" at worst re-walls
// one build a minute after a withdrawal.
const builderEligibleCache = new Map<string, { at: number; eligible: boolean }>()

/**
 * Can OUR treasury actually receive builder fees right now? (Q2 self-heal,
 * HANDOFF-gtm-bulletproof §1.2.) THROWS on probe failure — the caller keeps
 * the fee (and therefore the wall) only when the probe itself errors:
 * fail-closed on ambiguity, fee-free on a confirmed-ineligible builder, fee
 * resumes automatically once the account is funded.
 */
export async function builderFeeEligible(isTestnet = false): Promise<boolean> {
  const key = isTestnet ? 'testnet' : 'mainnet'
  const hit = builderEligibleCache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.eligible
  const { InfoClient, HttpTransport } = await import('@nktkas/hyperliquid')
  const info = new InfoClient({ transport: new HttpTransport({ isTestnet }) })
  const state = await info.clearinghouseState({ user: TREASURY_ADDRESS.toLowerCase() as `0x${string}` })
  const eligible = builderEligibleFromAccountValue(Number(state.marginSummary.accountValue))
  builderEligibleCache.set(key, { at: Date.now(), eligible })
  return eligible
}

export function buildHlOrderAction(
  intent: HlOrderIntent,
  snap: HlMarketSnapshot,
  /** builderFee: the build-time self-heal decision. Default = the env config
   *  (back-compat for every existing caller); pass false when the treasury
   *  is verifiably below the venue's builder floor. */
  opts?: { builderFee?: boolean },
): HlWireOrderAction {
  let isBuy: boolean
  let sizeUnits: number
  let reduceOnly: boolean
  if (intent.kind === 'close') {
    if (snap.positionSzi === 0) throw new Error(`no open ${intent.coin} position to close`)
    isBuy = snap.positionSzi < 0
    sizeUnits = Math.abs(snap.positionSzi)
    reduceOnly = true
  } else {
    if (intent.isBuy === undefined) throw new Error('open intent missing side')
    isBuy = intent.isBuy
    sizeUnits = intent.sizeUnits ?? (intent.notionalUsd ? intent.notionalUsd / snap.markPx : 0)
    reduceOnly = false
  }
  if (!(sizeUnits > 0)) throw new Error('order size resolves to zero')
  const limitPx = snap.markPx * (isBuy ? 1 + HL_EXEC_SLIPPAGE_BPS / 10_000 : 1 - HL_EXEC_SLIPPAGE_BPS / 10_000)
  return {
    type: 'order',
    orders: [
      {
        a: snap.assetIndex,
        b: isBuy,
        p: formatPx(limitPx, snap.szDecimals),
        s: formatSz(sizeUnits, snap.szDecimals),
        r: reduceOnly,
        t: { limit: { tif: 'Ioc' } },
      },
    ],
    grouping: 'na',
    // The venue-native interface fee (HANDOFF-yeetcall-gtm): rides inside the
    // signed action, so the guard pins recipient AND rate — the signature
    // cannot be redirected onto someone else's fee.
    ...((opts?.builderFee ?? HL_BUILDER_FEE_TENTH_BPS > 0) && HL_BUILDER_FEE_TENTH_BPS > 0
      ? { builder: { b: TREASURY_ADDRESS.toLowerCase(), f: HL_BUILDER_FEE_TENTH_BPS } }
      : {}),
  }
}

// ── L1-action typed data for the USER'S wallet ─────────────────────────────

/** The EIP-712 payload a wallet signs for any HL L1 action: the phantom
 *  agent over the canonical msgpack action hash. Domain chainId 1337 is the
 *  venue's constant, not a network the wallet must be on. */
/**
 * The venue hashes the MSGPACK of the action, and msgpack is KEY-ORDER
 * SENSITIVE: the hash is the venue's hash only when every object's keys sit
 * in the venue's own schema order. Nothing on the wire preserves that.
 * Postgres `jsonb` sorts object keys (shortest first, then bytewise), so a
 * job step's order action came back out of `job_steps.artifact` as
 * `{a,b,p,r,s,t}` — `s` and `r` swapped — while the venue re-serialized
 * `{a,b,p,s,r,t}`. We signed a hash the venue never computed, it recovered a
 * phantom address from our signature, and answered `User or API Wallet 0x…
 * does not exist` (live 2026-09-23, the 2x HYPE job: EVERY HL order that
 * round-tripped the database was unsignable, and the card's "enable trading
 * again" cure retired a perfectly good agent on each lap). The top-level
 * keys survive by luck — jsonb sorts `type`,`orders`,`grouping` by length
 * into exactly the schema order — so only the inner order object broke.
 *
 * So rebuild the action key-by-key at the HASH BOUNDARY. Both sign sites
 * (the typed data and the consent text) run it, so the client and the relay
 * converge on the same bytes however either one received the action.
 * An action shape we don't build is returned untouched: the guard refuses it
 * moments later, and a throw here would turn that refusal into a 500.
 */
const HL_ACTION_KEY_ORDER: Record<string, readonly string[]> = {
  order: ['type', 'orders', 'grouping', 'builder'],
  updateLeverage: ['type', 'asset', 'isCross', 'leverage'],
  // The SDK's CancelRequest schema: type, cancels (then the optional fast flag
  // `f`, which this layer never writes and its guard refuses).
  cancel: ['type', 'cancels', 'f'],
}
/** Inside an order's `t`. jsonb would hand a trigger back as tpsl, isMarket,
 *  triggerPx (shortest key first); the venue hashes isMarket, triggerPx, tpsl. */
const HL_ORDER_TYPE_KEY_ORDER = ['limit', 'trigger'] as const
const HL_TRIGGER_KEY_ORDER = ['isMarket', 'triggerPx', 'tpsl'] as const
const HL_LIMIT_KEY_ORDER = ['tif'] as const
const HL_CANCEL_KEY_ORDER = ['a', 'o'] as const
/** Key order INSIDE each nested object of an order action. */
const HL_ORDER_KEY_ORDER = ['a', 'b', 'p', 's', 'r', 't', 'c'] as const
const HL_BUILDER_KEY_ORDER = ['b', 'f'] as const

function reorder<T extends Record<string, unknown>>(obj: T, keys: readonly string[]): T {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k]
  // Anything the venue schema gained since this list was written still rides
  // along (in its original position) rather than being silently dropped.
  for (const k of Object.keys(obj)) if (!(k in out) && obj[k] !== undefined) out[k] = obj[k]
  return out as T
}

export function canonicalizeHlAction<T extends HlWireAction>(action: T): T {
  // An own key of the table only: `constructor`, `__proto__` or `toString` as
  // an action type must find nothing here, not a function off the prototype
  // (review L5: that threw "keys is not iterable" and made a refusal a 500).
  const type = isPlainObject(action) ? (action as { type?: unknown }).type : undefined
  const order = typeof type === 'string' && Object.hasOwn(HL_ACTION_KEY_ORDER, type) ? HL_ACTION_KEY_ORDER[type] : null
  if (!order) return action
  const top = reorder(action as unknown as Record<string, unknown>, order)
  if (Array.isArray(top.orders)) {
    top.orders = (top.orders as Record<string, unknown>[]).map((o) => {
      if (!o || typeof o !== 'object') return o
      const out = reorder(o, HL_ORDER_KEY_ORDER)
      if (isPlainObject(out.t)) {
        const t = reorder(out.t, HL_ORDER_TYPE_KEY_ORDER)
        if (isPlainObject(t.limit)) t.limit = reorder(t.limit, HL_LIMIT_KEY_ORDER)
        if (isPlainObject(t.trigger)) t.trigger = reorder(t.trigger, HL_TRIGGER_KEY_ORDER)
        out.t = t
      }
      return out
    })
  }
  if (Array.isArray(top.cancels)) {
    top.cancels = (top.cancels as Record<string, unknown>[]).map((c) => (c && typeof c === 'object' ? reorder(c, HL_CANCEL_KEY_ORDER) : c))
  }
  if (top.builder && typeof top.builder === 'object') {
    top.builder = reorder(top.builder as Record<string, unknown>, HL_BUILDER_KEY_ORDER)
  }
  return top as unknown as T
}

export function hlActionTypedData(action: HlWireAction, nonce: number, isTestnet = false): Eip712TypedData {
  const connectionId = createL1ActionHash({ action: canonicalizeHlAction(action) as unknown as Record<string, unknown>, nonce })
  return {
    domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
    types: { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] },
    primaryType: 'Agent',
    message: { source: isTestnet ? 'b' : 'a', connectionId },
  }
}

// ── Wallet-agnostic execution: delegated signing + per-action consent ──────
// The venue's chainId-1337 phantom-agent domain is exactly what MetaMask
// (and any wallet enforcing EIP-712 domain hygiene) REFUSES to sign: the
// wallet is never "on" chain 1337, so eth_signTypedData_v4 fails before a
// popup ever opens — `Provided chainId "1337" must match the active chainId
// "4663"`. Found live 2026-08-17 on the flagship "Close SYRUP" chip: every
// user-signed HL order/leverage/close was unsignable from MetaMask, on any
// chain, forever. The venue's own answer (its "Enable trading" step) is an
// approved AGENT key that signs L1 actions on the user's behalf; ours is
// the guardian's delegation, reused — one agent per wallet, venue-capped to
// trade-only, never withdraw. The user's per-action say-so becomes a
// personal_sign CONSENT over the action's own hash: chain-agnostic in every
// wallet, recovered server-side, and only then does the agent key sign the
// SAME bytes. One signature per action, same as before; a wallet that can
// sign 1337 directly still may.

export interface HlConsentInput {
  from: string
  action: HlWireAction
  nonce: number
  isTestnet: boolean
  expected: { coin: string; kind?: string; isBuy?: boolean; leverage?: number }
}

export const HL_CONSENT_HEADER = 'Pantessa · Hyperliquid'

/** How a coin reads in a consent line or a ledger note: caps, with a builder
 *  dex's prefix kept the venue's way (`sp500` → `SP500`, `XYZ:sp500` →
 *  `xyz:SP500`). The client and the relay both derive the consent text
 *  through this, so they agree byte for byte. PURE. */
export function hlCoinLabel(coin: string): string {
  const dex = hlDexOf(coin)
  return dex ? `${dex}:${hlTickerOf(coin).toUpperCase()}` : coin.toUpperCase()
}

/** One human line for the consent text, derived from the ACTION (the
 *  numbers the venue will see) plus the caller's expected coin/kind — both
 *  are re-guarded server-side, so a lie in either dies before the venue. */
export function hlActionSummary(action: HlWireAction, expected: HlConsentInput['expected']): string {
  const coin = hlCoinLabel(expected.coin)
  if (action.type === 'updateLeverage') {
    return `set ${action.leverage}x ${action.isCross ? 'cross' : 'isolated'} leverage on ${coin}`
  }
  // The three resting shapes are worded in plain ASCII, from the ACTION's own
  // numbers: what the wallet reads is what the venue will hold.
  if (action.type === 'cancel') {
    const n = action.cancels.length
    return `cancel ${n} resting order${n === 1 ? '' : 's'} on ${expected.coin === HL_ALL_COINS ? 'your Hyperliquid account' : coin}: ${action.cancels.map((c) => `oid ${c.o}`).join(', ')}`
  }
  const o = action.orders[0]
  if (!o) return `${expected.kind ?? 'order'} ${coin}`
  const t = o.t as { limit?: { tif?: string }; trigger?: { triggerPx?: string; tpsl?: string } }
  if (t.trigger) {
    const stop = t.trigger.tpsl === 'sl'
    // A sell stop and a buy target wait for the mark to FALL; the other two for it to rise.
    const falls = o.b ? !stop : stop
    return `${stop ? 'stop' : 'target'} order resting on Hyperliquid: ${o.b ? 'buy' : 'sell'} ${o.s} ${coin} at market when the mark ${falls ? 'falls' : 'rises'} to ${t.trigger.triggerPx}, reduce-only, no worse than ${o.p}`
  }
  if (t.limit?.tif === 'Gtc') {
    // The builder fee, only when it rides THIS action, from the action's own
    // numbers (f is tenths of a basis point: 100 = 0.1%). Review L3.
    const fee = (action as HlWireLimitOrderAction).builder
    const feeTo = fee ? (fee.b.toLowerCase() === TREASURY_ADDRESS.toLowerCase() ? 'Pantessa' : fee.b.toLowerCase()) : ''
    const feeNote = fee ? `, ${fee.f / 1000}% builder fee to ${feeTo} on what fills` : ''
    return `limit order resting on Hyperliquid: ${o.b ? 'buy (long)' : 'sell (short)'} ${o.s} ${coin} at ${o.p}, good until cancelled${o.r ? ', reduce-only' : ''}${feeNote}`
  }
  const verb = expected.kind === 'close' ? 'close' : o.b ? 'buy (long)' : 'sell (short)'
  const tail = o.r ? ', reduce-only' : ''
  return `${verb} ${o.s} ${coin} @ ≤${o.p} IOC${tail}`
}

/** `expected.coin` for a cancel that spans every market on the account. */
export const HL_ALL_COINS = '*'

/** What `expected.coin` may be when it reaches the relay: the all-coins mark,
 *  or a ticker with an optional builder-dex prefix. It is printed into the
 *  text a wallet signs, so no whitespace, line break, control or zero-width
 *  character may ride in on it (review L2: a coin padded with newlines pushed
 *  the order's terms below the fold of the wallet's dialog). Every market the
 *  venue lists passes (checked against `meta` and the xyz dex, 2026-12-14). */
export const HL_EXPECTED_COIN_RE = /^(?:[a-z0-9]{1,10}:)?[A-Za-z0-9]{1,12}$/
export function hlExpectedCoinOk(coin: unknown): coin is string {
  return typeof coin === 'string' && (coin === HL_ALL_COINS || HL_EXPECTED_COIN_RE.test(coin))
}

/** A limit that rests, a stop or target order, or a cancel: the shapes added
 *  2026-12-14, whose consent text is pure ASCII end to end. */
export function isHlRestingAction(action: unknown): boolean {
  const shape = hlActionShape(action)
  return shape === 'gtc' || shape === 'trigger' || shape === 'cancel'
}

export const HL_CONSENT_HEADER_ASCII = 'Pantessa - Hyperliquid'

/**
 * The exact personal_sign text the wallet shows. Line-keyed so a human can
 * read it and a server can re-derive it byte-for-byte from the action: the
 * `Hash` line is the venue's own L1 action hash over (action, nonce), so the
 * consent binds these bytes and no others.
 */
export function hlConsentMessage(input: HlConsentInput): string {
  const connectionId = createL1ActionHash({ action: canonicalizeHlAction(input.action) as unknown as Record<string, unknown>, nonce: input.nonce })
  // The resting shapes sign pure ASCII (a wallet that parses what it signs can
  // dismiss anything else without a word). The older shapes keep their text
  // byte for byte: a tab opened before a deploy derives the old words, and a
  // relay that derived new ones would refuse its signature.
  const ascii = isHlRestingAction(input.action)
  return [
    ascii ? HL_CONSENT_HEADER_ASCII : HL_CONSENT_HEADER,
    `Action: ${hlActionSummary(input.action, input.expected)}`,
    `Wallet: ${input.from.toLowerCase()}`,
    `Network: ${input.isTestnet ? 'Testnet' : 'Mainnet'}`,
    `Nonce: ${input.nonce}`,
    `Hash: ${connectionId}`,
    ascii
      ? 'Signing lets the Pantessa agent you approved submit exactly this action. Nothing else, and it can never withdraw.'
      : 'Signing lets the Pantessa agent you approved submit exactly this action — nothing else, and it can never withdraw.',
  ].join('\n')
}

/** The wallet said "wrong chain for this typed data" — MetaMask's wording
 *  (`Provided chainId "1337" must match the active chainId "4663"`) plus the
 *  generic shapes other wallets use. NOT a user rejection. */
export function isChainMismatchSignError(message: string): boolean {
  return /must match the active chainId|chain ?id.*(?:mismatch|does not match|doesn't match)|(?:mismatch|does not match).*chain ?id/i.test(message)
}

export function isUserRejectedSignError(message: string): boolean {
  return /rejected|denied|declined|cancell?ed/i.test(message)
}

export type HlSignPath = 'direct' | 'delegated'
export type HlSignFailure = 'declined' | 'switch-to-delegated' | 'error'

/**
 * Pure decision after a DIRECT typed-data sign attempt failed: a wallet that
 * enforces domain.chainId (MetaMask) gets the delegated path — silently, in
 * the same gesture, since its refusal never opened a popup; a human "no"
 * stays a "no"; anything else is an error to show.
 */
export function classifyHlSignFailure(message: string): HlSignFailure {
  if (isUserRejectedSignError(message)) return 'declined'
  if (isChainMismatchSignError(message)) return 'switch-to-delegated'
  return 'error'
}

// ── Builder-fee approval (one-time, user-signed) ────────────────────────────
// Unlike orders (phantom-agent over the msgpack hash), approveBuilderFee is a
// USER-SIGNED action: EIP-712 under the HyperliquidSignTransaction domain
// whose chainId must equal the action's signatureChainId — so the CLIENT
// builds it (it knows the wallet's chain) with this pure builder, and the
// relay re-derives the same payload FROM the action to recover the signer.
// Same never-drift discipline as the guardian's approveAgentArtifacts.

export interface HlWireApproveBuilderFeeAction {
  type: 'approveBuilderFee'
  signatureChainId: string
  hyperliquidChain: 'Mainnet' | 'Testnet'
  maxFeeRate: string
  builder: string
  nonce: number
}

/** Typed data derived from the ACTION alone — the relay's recovery source.
 *  (The uint64 nonce must be signed as a BigInt; viem serializes it back to
 *  the same bytes the venue hashes.) */
export function hlApproveBuilderFeeTypedData(action: HlWireApproveBuilderFeeAction): Eip712TypedData {
  return {
    domain: {
      name: 'HyperliquidSignTransaction',
      version: '1',
      chainId: parseInt(action.signatureChainId, 16),
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    types: {
      'HyperliquidTransaction:ApproveBuilderFee': [
        { name: 'hyperliquidChain', type: 'string' },
        { name: 'maxFeeRate', type: 'string' },
        { name: 'builder', type: 'address' },
        { name: 'nonce', type: 'uint64' },
      ],
    },
    primaryType: 'HyperliquidTransaction:ApproveBuilderFee',
    message: {
      hyperliquidChain: action.hyperliquidChain,
      maxFeeRate: action.maxFeeRate,
      builder: action.builder,
      nonce: action.nonce,
    },
  }
}

/** The exact approval the client signs: OUR treasury at OUR rate, nothing
 *  configurable from the outside but the wallet's chain. */
export function approveBuilderFeeArtifacts(input: { nonce: number; signatureChainId: number; isTestnet: boolean }): {
  action: HlWireApproveBuilderFeeAction
  typedData: Eip712TypedData
} {
  const action: HlWireApproveBuilderFeeAction = {
    type: 'approveBuilderFee',
    signatureChainId: `0x${input.signatureChainId.toString(16)}`,
    hyperliquidChain: input.isTestnet ? 'Testnet' : 'Mainnet',
    maxFeeRate: HL_BUILDER_MAX_FEE_RATE,
    builder: TREASURY_ADDRESS.toLowerCase(),
    nonce: input.nonce,
  }
  return { action, typedData: hlApproveBuilderFeeTypedData(action) }
}

/** Relay-side guard for a submitted approval (fail closed): the signature
 *  must cap fees for OUR treasury at EXACTLY our configured rate — a looser
 *  cap or a foreign recipient never reaches the venue. */
export function guardHlBuilderFeeApproval(action: HlWireApproveBuilderFeeAction, isTestnet: boolean): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) =>
    checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  block('fee-shape', action.type === 'approveBuilderFee', 'Builder-fee approval only — no order rides in this signature.', 'Malformed approval action — refusing.')
  block('fee-enabled', HL_BUILDER_FEE_TENTH_BPS > 0, 'Builder fee is enabled.', 'Builder fee is disabled — nothing to approve.')
  block(
    'fee-recipient',
    action.builder?.toLowerCase() === TREASURY_ADDRESS.toLowerCase(),
    'Fee recipient pinned to the Pantessa treasury.',
    'Approval names a different fee recipient — refusing.',
  )
  block(
    'fee-rate',
    action.maxFeeRate === HL_BUILDER_MAX_FEE_RATE,
    `Caps the fee at ${HL_BUILDER_MAX_FEE_RATE} — exactly what orders carry, within the venue's 0.1% perp cap.`,
    `Approval rate ${action.maxFeeRate} ≠ the configured ${HL_BUILDER_MAX_FEE_RATE} — refusing.`,
  )
  block(
    'fee-network',
    action.hyperliquidChain === (isTestnet ? 'Testnet' : 'Mainnet'),
    `${action.hyperliquidChain} approval matches the venue network.`,
    'Approval network does not match the venue — refusing.',
  )
  return buildReport(0, checks)
}

// ── Builder-dex collateral move (user-signed, same account) ────────────────
// A STANDARD Hyperliquid account ("default" / "disabled") keeps a separate
// balance per perp dex: USDC in the main perp account trades nothing on a
// builder dex. Measured on testnet 2026-11-09 — 999 USDC in the main account,
// `activeAssetData.availableToTrade` for xyz:NVDA `["0.0","0.0"]`, and an
// order answered "Insufficient margin to place order. asset=750024" — until a
// `sendAsset` (sourceDex "" → destinationDex "xyz") moved it: instant, free,
// no minimum. (A unified or portfolio-margin account backs every USDC dex
// from spot USDC and needs none of this.)
//
// Like approveBuilderFee it is a USER-SIGNED action: EIP-712 under the
// HyperliquidSignTransaction domain whose chainId is the wallet's own, so the
// CLIENT builds it with this pure builder (every wallet signs it — no 1337
// domain), and the relay re-derives the same payload from the action to
// recover the signer. The guard pins what makes it safe: the destination is
// the SIGNER'S OWN address, it leaves the main perp balance for a dex this
// layer builds on, and it carries USDC and nothing else. Money never leaves
// the user's Hyperliquid account.

export interface HlWireSendAssetAction {
  type: 'sendAsset'
  signatureChainId: string
  hyperliquidChain: 'Mainnet' | 'Testnet'
  destination: string
  sourceDex: string
  destinationDex: string
  token: string
  amount: string
  fromSubAccount: string
  nonce: number
}

/** What an order card carries for the move — facts only; the client builds
 *  the signable action from them and the relay re-guards the result. */
export interface HlDexTransferFacts {
  /** The builder dex the USDC moves INTO (always out of the main perp balance). */
  dex: string
  /** Whole-cent USDC amount, as the venue reads it ("8.34"). */
  amount: string
}

/** A dollar figure as the venue's `amount` string: whole cents, no trailing
 *  zeros ("8.34", "40"). PURE. */
export function hlUsdcAmount(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) throw new Error(`hlUsdcAmount: bad amount ${usd}`)
  const s = (Math.round(usd * 100) / 100).toFixed(2)
  return s.replace(/\.?0+$/, '')
}

/** Typed data derived from the ACTION alone — the relay's recovery source. */
export function hlSendAssetTypedData(action: HlWireSendAssetAction): Eip712TypedData {
  return {
    domain: {
      name: 'HyperliquidSignTransaction',
      version: '1',
      chainId: parseInt(action.signatureChainId, 16),
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    types: {
      'HyperliquidTransaction:SendAsset': [
        { name: 'hyperliquidChain', type: 'string' },
        { name: 'destination', type: 'string' },
        { name: 'sourceDex', type: 'string' },
        { name: 'destinationDex', type: 'string' },
        { name: 'token', type: 'string' },
        { name: 'amount', type: 'string' },
        { name: 'fromSubAccount', type: 'string' },
        { name: 'nonce', type: 'uint64' },
      ],
    },
    primaryType: 'HyperliquidTransaction:SendAsset',
    message: {
      hyperliquidChain: action.hyperliquidChain,
      destination: action.destination,
      sourceDex: action.sourceDex,
      destinationDex: action.destinationDex,
      token: action.token,
      amount: action.amount,
      fromSubAccount: action.fromSubAccount,
      nonce: action.nonce,
    },
  }
}

/** The exact move the client signs: the wallet's OWN main perp balance → a
 *  builder dex this layer builds on, in USDC. Nothing is configurable from
 *  the outside but the wallet's chain, the dex and the amount — and the relay
 *  re-guards all three. */
export function hlDexTransferArtifacts(input: { from: string; dex: string; amount: string; nonce: number; signatureChainId: number; isTestnet: boolean }): {
  action: HlWireSendAssetAction
  typedData: Eip712TypedData
} {
  const action: HlWireSendAssetAction = {
    type: 'sendAsset',
    signatureChainId: `0x${input.signatureChainId.toString(16)}`,
    hyperliquidChain: input.isTestnet ? 'Testnet' : 'Mainnet',
    destination: input.from.toLowerCase(),
    sourceDex: '',
    destinationDex: input.dex,
    token: input.isTestnet ? HL_USDC_TOKEN.testnet : HL_USDC_TOKEN.mainnet,
    amount: input.amount,
    fromSubAccount: '',
    nonce: input.nonce,
  }
  return { action, typedData: hlSendAssetTypedData(action) }
}

/**
 * Relay-side guard for a submitted move (fail closed). `mainWithdrawableUsd`
 * is the live free balance of the main perp account when the caller read it
 * (null = unread: the venue then has the last word on the amount).
 */
export function guardHlDexTransfer(
  action: HlWireSendAssetAction,
  ctx: { from: string; isTestnet: boolean; mainWithdrawableUsd?: number | null },
): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) =>
    checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const dex = typeof action.destinationDex === 'string' ? action.destinationDex : ''
  const known = isOrderableHlDex(dex) && HL_BUILDER_DEXES[dex]?.name === dex ? HL_BUILDER_DEXES[dex] : null
  block('xfer-shape', action.type === 'sendAsset', 'A balance move only — no order rides in this signature.', 'Malformed transfer action — refusing.')
  block(
    'xfer-own-account',
    typeof action.destination === 'string' && action.destination.toLowerCase() === ctx.from.toLowerCase(),
    'Stays in your own Hyperliquid account — the destination is the signing wallet.',
    'The transfer names a destination that is not the signing wallet — refusing.',
  )
  block('xfer-source', action.sourceDex === '', 'Leaves your main perp balance.', 'Only a move out of the main perp balance is built here.')
  block(
    'xfer-dest',
    !!known,
    known ? `Lands on the ${known.label} builder dex — where the order is placed.` : '',
    `Pantessa builds no move into "${dex}" — only into a builder dex it places orders on.`,
  )
  const token = ctx.isTestnet ? HL_USDC_TOKEN.testnet : HL_USDC_TOKEN.mainnet
  block('xfer-token', action.token === token, 'USDC — the dex\'s own collateral.', 'The transfer carries a token other than USDC — refusing.')
  block('xfer-subaccount', action.fromSubAccount === '', 'From the main account, not a sub-account.', 'Sub-account transfers are not built here.')
  const amount = typeof action.amount === 'string' && /^\d+(?:\.\d{1,2})?$/.test(action.amount) ? Number(action.amount) : NaN
  const free = ctx.mainWithdrawableUsd
  const covered = free == null || !Number.isFinite(free) || amount <= free + 0.005
  block(
    'xfer-amount',
    Number.isFinite(amount) && amount >= 0.01 && covered,
    `$${action.amount} USDC${free != null && Number.isFinite(free) ? ` of the $${free.toFixed(2)} free in your perp balance` : ''}.`,
    !Number.isFinite(amount) || amount < 0.01
      ? 'The transfer amount is not a whole-cent dollar figure — refusing.'
      : `Your main perp balance has $${(free ?? 0).toFixed(2)} free — less than the $${action.amount} this move needs.`,
  )
  block(
    'xfer-network',
    action.hyperliquidChain === (ctx.isTestnet ? 'Testnet' : 'Mainnet'),
    `${action.hyperliquidChain} transfer matches the venue network.`,
    'Transfer network does not match the venue — refusing.',
  )
  // Not money moved: the USDC changes ledgers inside the user's own account.
  return buildReport(0, checks)
}

/** Collateral a builder-dex OPEN should have behind it IN THE DEX: notional
 *  over the leverage being set (default 3 — the same yardstick the deposit
 *  plan uses, hlCollateralTargetUsd), to the cent, without the bridge floor
 *  (a move between a wallet's own ledgers has no minimum). PURE. */
export function hlDexCollateralNeedUsd(notionalUsd: number, leverage = 3): number {
  return Math.ceil((notionalUsd / leverage) * 100) / 100
}

/**
 * How much USDC to move from the main perp balance into a builder dex before
 * an open, or 0 when none is needed (or possible). PURE:
 *   · the dex already covers the yardstick → 0;
 *   · otherwise the gap, capped at what the main balance has free — the
 *     chat's funding gate runs first, so a short main balance has normally
 *     become a deposit job before this is asked.
 */
export function hlDexTransferUsd(input: { notionalUsd: number; leverage?: number; dexAvailableUsd: number; transferableUsd: number }): number {
  const need = hlDexCollateralNeedUsd(input.notionalUsd, input.leverage ?? 3)
  const gap = need - Math.max(0, input.dexAvailableUsd)
  if (!(gap > 0.005)) return 0
  const have = Math.floor(Math.max(0, input.transferableUsd) * 100) / 100
  const move = Math.min(Math.ceil(gap * 100) / 100, have)
  return move >= 0.01 ? Number(move.toFixed(2)) : 0
}

/** The smallest dollar ask that still clears the venue's minimum once the
 *  size is rounded DOWN to the market's step, with a little headroom for the
 *  mark moving — in whole dollars. On a coarse-step market the step itself
 *  is dollars wide (`xyz:SP500` trades in 0.001 = ~$7.46, so "$12 of SP500"
 *  rounds down to one step and is under the venue's $10). PURE. */
export function hlMinOpenUsd(markPx: number, szDecimals: number): number {
  const stepUsd = markPx / 10 ** szDecimals
  if (!Number.isFinite(stepUsd) || stepUsd <= 0) return HL_MIN_ORDER_USD + 1
  const steps = Math.max(1, Math.ceil(HL_MIN_ORDER_USD / stepUsd - 1e-9))
  return Math.ceil(steps * stepUsd * 1.03)
}

// ── Guard (fail closed; runs at BUILD and again at SUBMIT) ──────────────────

export interface HlExecGuardContext extends HlGuardMarket {
  markPx: number
  /** The venue's asset id for the market (HlMarketSnapshot.assetIndex). */
  assetIndex: number
  /** Collateral available to trade (hlCollateralUsd) — 0/absent blocks opens. */
  withdrawableUsd: number
  positionSzi: number
  /** The market's size decimals — lets a too-small order name the size step. */
  szDecimals?: number
  /** USDC a signed move brings into the builder dex BEFORE this order (the
   *  build's own pre-step). Counted as collateral at build; at submit the
   *  move has landed and the live figure stands alone. */
  pendingTransferUsd?: number
}

export function guardHlExecBuild(intent: HlOrderIntent, action: HlWireOrderAction, ctx: HlExecGuardContext): GuardrailReport {
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) =>
    checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })

  const order = action.orders.length === 1 ? action.orders[0] : null
  const ticker = hlTickerOf(intent.coin)
  const dexLabel = ctx.dex ? (HL_BUILDER_DEXES[ctx.dex]?.label ?? ctx.dex) : null
  block('shape', !!order && action.type === 'order' && action.grouping === 'na', 'One order, standard grouping.', 'Malformed action — refusing.')
  let notionalUsd: number | null = null
  if (order) {
    block('asset-pinned', order.a === ctx.assetIndex, `Asset pinned to ${ticker} (id ${ctx.assetIndex}).`, `Order asset ${order.a} ≠ ${ticker}'s live id ${ctx.assetIndex}.`)
    // WHICH market the id names, checked against the registry as well as the
    // live read (lib/hl-dex): a builder-dex id is only ever accepted for a
    // market resolved on a proven dex, at that dex's own slot.
    const identity = hlAssetIdentity(order.a, ctx)
    block('asset-market', identity.ok, identity.note, identity.note)
    block('ioc-only', order.t.limit?.tif === 'Ioc', 'Immediate-or-cancel — nothing rests.', 'Only IOC orders are built here.')
    // Builder fee pinned to a two-shape family: when configured the action
    // carries EITHER exactly OUR recipient at exactly OUR rate (≤ the venue's
    // 0.1% perp cap) OR no builder field at all — the Q2 self-heal builds
    // fee-free while the treasury sits under the venue's builder floor, and
    // an omitted fee costs us revenue, never the user (a stripped field also
    // breaks the phantom-agent signature, so this loosens nothing at the
    // venue). A FOREIGN address or an off rate is never ours — refuse. When
    // env-disabled no builder field may ride at all.
    const ourFee =
      action.builder?.b?.toLowerCase() === TREASURY_ADDRESS.toLowerCase() &&
      action.builder.f === HL_BUILDER_FEE_TENTH_BPS &&
      action.builder.f <= 100
    const feeOk = HL_BUILDER_FEE_TENTH_BPS > 0 ? ourFee || action.builder === undefined : action.builder === undefined
    block(
      'builder-fee',
      feeOk,
      HL_BUILDER_FEE_TENTH_BPS > 0
        ? action.builder
          ? `${HL_BUILDER_MAX_FEE_RATE} builder fee to the Pantessa treasury — venue-enforced on the fill; it funds creator kickbacks.`
          : 'Builder fee omitted this build — the treasury is below the venue\'s builder floor, so the order runs fee-free until it is funded.'
        : 'No builder fee configured — none rides the order.',
      'Order carries an unexpected builder fee (wrong recipient or rate) — refusing.',
    )
    const px = Number(order.p)
    const bound = (HL_EXEC_SLIPPAGE_BPS + 10) / 10_000
    block('price-bounded', px > 0 && Math.abs(px - ctx.markPx) / ctx.markPx <= bound, `Limit ${order.p} within ${HL_EXEC_SLIPPAGE_BPS}bps of mark ${ctx.markPx}.`, `Limit ${order.p} strays >${HL_EXEC_SLIPPAGE_BPS}bps from mark ${ctx.markPx}.`)
    const sz = Number(order.s)
    notionalUsd = Number((sz * ctx.markPx).toFixed(2))
    // On a coarse-step market the rounding is what refuses: xyz:SP500 trades
    // in 0.001 (~$7.46), so "$12 of SP500" rounds DOWN to one step. Say the
    // step and the smallest ask that works, not just "under $10".
    const stepUsd = ctx.szDecimals !== undefined ? ctx.markPx / 10 ** ctx.szDecimals : NaN
    const stepNote =
      intent.kind === 'open' && Number.isFinite(stepUsd) && stepUsd >= 0.5
        ? ` ${ticker} trades in steps of ${10 ** -(ctx.szDecimals as number)} (~$${stepUsd.toFixed(2)} each) and the size rounds down, so the smallest order here is about $${hlMinOpenUsd(ctx.markPx, ctx.szDecimals as number)}.`
        : ''
    block('min-notional', notionalUsd >= HL_MIN_ORDER_USD, `~$${notionalUsd} notional (venue min $${HL_MIN_ORDER_USD}).`, `~$${notionalUsd} is under the venue's $${HL_MIN_ORDER_USD} minimum — it would be rejected.${stepNote}`)
    if (intent.kind === 'close') {
      block('reduce-only', order.r === true, 'Reduce-only — can only shrink the position.', 'Close builds must be reduce-only.')
      block('side-opposes', ctx.positionSzi !== 0 && order.b === ctx.positionSzi < 0, 'Order opposes the open position.', 'Order does not oppose the open position.')
      block('size-bounded', sz > 0 && sz <= Math.abs(ctx.positionSzi) + 1e-12, `Size ${order.s} ≤ position ${Math.abs(ctx.positionSzi)}.`, `Size ${order.s} exceeds the position ${Math.abs(ctx.positionSzi)}.`)
    } else {
      const sideWord = intent.isBuy ? 'long' : 'short'
      block('side-as-asked', order.b === intent.isBuy, `Opens the ${sideWord} you asked for.`, 'Order side differs from the ask.')
      // A builder dex keeps its own balance on a standard account: the
      // collateral that counts is what is IN the dex, plus the move this
      // build signs first (pendingTransferUsd — at submit it has landed and
      // the live figure stands alone).
      const pending = Math.max(0, ctx.pendingTransferUsd ?? 0)
      const collateral = ctx.withdrawableUsd + pending
      block(
        'has-collateral',
        collateral > 0,
        dexLabel
          ? pending > 0
            ? `$${pending.toFixed(2)} moves into the ${dexLabel} dex first${ctx.withdrawableUsd > 0 ? `, beside the $${ctx.withdrawableUsd.toFixed(2)} already there` : ''} — a builder dex keeps its own balance.`
            : `$${ctx.withdrawableUsd.toFixed(2)} available to trade on the ${dexLabel} dex.`
          : `$${ctx.withdrawableUsd.toFixed(2)} available to trade on the account.`,
        dexLabel
          ? `No free collateral on the ${dexLabel} builder dex, and none in your Hyperliquid perp balance to move there — deposit first ("deposit 10 usdc to hyperliquid").`
          : 'No free collateral on the Hyperliquid account — deposit first ("deposit 10 usdc to hyperliquid").',
      )
      // Margin sufficiency is the venue's final call (leverage settings live
      // there); we surface it rather than double-book it. Explicit leverage
      // tightens the yardstick to the multiple being SET.
      const effLev = intent.leverage ?? 3
      const marginOk = notionalUsd <= collateral * effLev
      checks.push({ id: 'margin', level: 'warn', ok: marginOk, note: marginOk ? `Comfortably within collateral at ≤${effLev}x.` : 'Large vs collateral — the venue may reject on margin.' })
    }
  }
  return buildReport(notionalUsd, checks)
}

// ── Deposit build (plain EVM transfer → existing SendTx artifact) ──────────

export interface HlDepositBuild {
  tx: { to: string; data: string; value: string; chainId: number }
  summary: string
  guardrails: GuardrailReport
}

export function buildHlDeposit(intent: HlDepositIntent, walletUsdcArbitrum: number): HlDepositBuild {
  const checks: GuardrailCheck[] = []
  const ok = (id: string, o: boolean, okNote: string, badNote: string) => checks.push({ id, level: 'block', ok: o, note: o ? okNote : badNote })
  ok(
    'min-deposit',
    intent.amountUsdc >= HL_MIN_DEPOSIT_USDC,
    `${intent.amountUsdc} USDC ≥ the ${HL_MIN_DEPOSIT_USDC} USDC bridge minimum.`,
    `Deposits under ${HL_MIN_DEPOSIT_USDC} USDC are NOT credited by the bridge and are lost — refusing.`,
  )
  ok('balance', walletUsdcArbitrum >= intent.amountUsdc, `Wallet holds ${walletUsdcArbitrum} USDC on Arbitrum.`, `Wallet holds only ${walletUsdcArbitrum} USDC on Arbitrum — bridge funds there first (cross-chain swap).`)
  // The bridge credits the SENDING address on Hyperliquid — recipient checks
  // out by construction; the pinned contract is the verified Bridge2.
  checks.push({ id: 'recipient', level: 'block', ok: true, note: 'Bridge2 credits the sending wallet on Hyperliquid (address pinned from official docs).' })
  const atoms = parseUnits(intent.amountUsdc.toFixed(6), 6)
  return {
    tx: {
      to: ARBITRUM_USDC,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [HL_BRIDGE2_ARBITRUM, atoms] }),
      value: '0',
      chainId: ARBITRUM_CHAIN_ID,
    },
    summary: `Deposit ${intent.amountUsdc} USDC to Hyperliquid (USDC transfer to Bridge2 on Arbitrum; credited to your HL account in <1 min).`,
    guardrails: buildReport(intent.amountUsdc, checks),
  }
}

// ── Working-set detection + the chat turn builder ───────────────────────────

/** The Hyperliquid agent in the user's working set, mirroring
 *  crossChainAgentOf: `agent` = the row (or null), `usable` = it has a
 *  callable endpoint (an add-MCP shell row parses but can't be called). */
export function hlAgentOf<T extends { slug: string; name: string; endpoint?: string | null }>(
  servers: T[],
): { agent: T | null; usable: boolean } {
  const agent = servers.find((s) => s.slug === 'hyperliquid-free' || /hyperliquid/i.test(s.name)) ?? null
  return { agent, usable: !!agent?.endpoint }
}

/** The relay refuses an action whose nonce is older than this (the venue
 *  would too). */
export const HL_NONCE_MAX_AGE_MS = 120_000
/** A sign surface treats a build as stale a little EARLIER, so the wallet
 *  prompt + relay round-trip still land inside the relay's window. A job
 *  offers a sign step for 30 minutes; without this the button signs a nonce
 *  the relay must refuse. */
export const HL_NONCE_SIGNABLE_MS = 90_000
export function hlNonceStale(nonce: number, now = Date.now()): boolean {
  return !(Math.abs(now - nonce) <= HL_NONCE_SIGNABLE_MS)
}

/**
 * A nonce for a step the CLIENT signs at tap time (the builder-fee approval,
 * the move into a builder dex): the clock, unless that exact millisecond is
 * already spoken for by another action on the same card. The venue refuses a
 * repeated nonce outright — "Invalid nonce: duplicate nonce 1794237548856",
 * met on testnet 2026-11-09 when a script signed the move in the same
 * millisecond the order had been built in; the move landed and the order
 * behind it was dead. A person's tap is never that fast; an agent's is.
 * PURE given `now`.
 */
export function hlFreshNonce(taken: readonly (number | null | undefined)[], now = Date.now()): number {
  const used = new Set(taken.filter((n): n is number => typeof n === 'number'))
  let nonce = now
  while (used.has(nonce)) nonce++
  return nonce
}

/**
 * The collateral an OPEN can actually draw on. `clearinghouseState.withdrawable`
 * alone is NOT it: on a unified account (and under portfolio margin) the venue
 * keeps collateral in spot USDC and sweeps the perp ledger down to the margin
 * in use, so that field reads ~$0 — or a stale figure between sweeps — for a
 * fully funded account. A build once read $119 and its submit re-guard read
 * $0 a minute later, refusing a signed order. The venue's own per-asset
 * `availableToTrade` ([buy, sell]) is right in every mode; free spot USDC
 * covers reads that have no coin. Takes the best finite figure, never less
 * than `withdrawable`.
 */
export function hlCollateralUsd(input: {
  perpWithdrawable: number
  /** activeAssetData.availableToTrade — [buy side, sell side]. */
  availableToTrade?: readonly (string | number)[] | null
  /** The order's side; unknown reads the smaller side. */
  isBuy?: boolean
  /** userAbstraction — spot USDC backs perps only when unified. */
  abstraction?: string | null
  /** Spot USDC total − hold. */
  spotUsdcFree?: number | null
}): number {
  const out = [input.perpWithdrawable]
  const att = (input.availableToTrade ?? []).map(Number).filter((n) => Number.isFinite(n))
  if (att.length === 2) out.push(input.isBuy === undefined ? Math.min(att[0], att[1]) : input.isBuy ? att[0] : att[1])
  if (hlSpotBacksPerps(input.abstraction) && Number.isFinite(input.spotUsdcFree ?? NaN)) out.push(input.spotUsdcFree as number)
  return Math.max(0, ...out.filter((n) => Number.isFinite(n)))
}

export function hlSpotBacksPerps(abstraction: string | null | undefined): boolean {
  return abstraction === 'unifiedAccount' || abstraction === 'portfolioMargin'
}

/** Coin-less collateral read (the deposit-arrival wait): perp withdrawable,
 *  plus free spot USDC when the account's mode lets spot back perps. */
export async function readHlCollateralUsd(wallet: string, isTestnet = false): Promise<number> {
  const { InfoClient, HttpTransport } = await import('@nktkas/hyperliquid')
  const info = new InfoClient({ transport: new HttpTransport({ isTestnet }) })
  const user = wallet as `0x${string}`
  const [state, abstraction, spot] = await Promise.all([
    info.clearinghouseState({ user }),
    info.userAbstraction({ user }).catch(() => null),
    info.spotClearinghouseState({ user }).catch(() => null),
  ])
  const usdc = spot?.balances.find((b) => b.coin === 'USDC')
  return hlCollateralUsd({
    perpWithdrawable: Number(state.withdrawable),
    abstraction: typeof abstraction === 'string' ? abstraction : null,
    spotUsdcFree: usdc ? Number(usdc.total) - Number(usdc.hold) : null,
  })
}

/** One row of a dex's `meta.universe`, as far as this layer reads it. */
interface HlUniverseRow {
  name: string
  szDecimals: number
  maxLeverage: number
  onlyIsolated?: boolean
  marginMode?: string
  isDelisted?: boolean
}

/** A market as the venue lists it right now. */
export interface HlLiveMarket {
  /** The venue's own name — `BTC`, `kPEPE`, `xyz:SP500`. */
  coin: string
  /** null = the main book. */
  dex: string | null
  /** The dex's slot in the live `perpDexs` list; null on the main book. */
  dexIndex: number | null
  /** The market's row in its dex's universe. */
  localIndex: number
  row: HlUniverseRow
}

/** The reads `pickHlMarket` decides from — the venue's own answers, nothing
 *  cached: the main book's universe (skipped when the ask named a dex), the
 *  `perpDexs` list, and each consulted builder dex's meta (null = that read
 *  failed). */
export interface HlMarketReads {
  main: readonly HlUniverseRow[] | null
  perpDexs: readonly ({ name?: string; deployer?: string } | null)[] | null
  dexes: Readonly<Record<string, { universe: readonly HlUniverseRow[]; collateralToken?: number } | null>>
}

/**
 * Which market does this coin name, and what is its asset id made of? PURE
 * on the reads it is handed (the pins feed it the venue's real responses).
 *   · the MAIN book first for a bare ticker — it wins a collision, as on the
 *     chart; a `dex:` prefix names that dex and nothing else;
 *   · then each proven builder dex (lib/hl-dex), where the build fails
 *     CLOSED on anything that is not the venue this layer was measured
 *     against: the dex missing from `perpDexs`, a mainnet slot or deployer
 *     other than the registry's, a collateral token that is not USDC;
 *   · a market delisted where it was found is used only when nothing lists
 *     it live (the caller's "no live mark" refusal, as before).
 * Matching ignores case and returns the venue's own casing (`kPEPE`).
 */
export function pickHlMarket(coinInput: string, reads: HlMarketReads, isTestnet = false): HlLiveMarket {
  const prefix = hlDexOf(coinInput)
  const ticker = hlTickerOf(coinInput).trim()
  const label = ticker.toUpperCase()
  const at = (rows: readonly HlUniverseRow[], want: string) => rows.findIndex((u) => typeof u?.name === 'string' && u.name.toUpperCase() === want.toUpperCase())
  let delistedOnMain: HlLiveMarket | null = null
  if (prefix === null) {
    if (coinInput.includes(':') || !ticker) throw new Error(`${coinInput} is not a Hyperliquid perp`)
    if (!reads.main) throw new Error('Hyperliquid did not answer with its market list — try again')
    const i = at(reads.main, ticker)
    if (i >= 0) {
      const hit: HlLiveMarket = { coin: reads.main[i].name, dex: null, dexIndex: null, localIndex: i, row: reads.main[i] }
      if (reads.main[i].isDelisted !== true) return hit
      delistedOnMain = hit
    }
  } else if (!isOrderableHlDex(prefix)) {
    throw new Error(`${label} is on Hyperliquid's ${prefix} builder dex — Pantessa places orders on the main book and the ${HL_BUILDER_DEX_NAMES.join(', ')} dex only`)
  }
  let unread: string | null = null
  for (const dex of prefix ? [prefix] : HL_BUILDER_DEX_NAMES) {
    const known = HL_BUILDER_DEXES[dex]
    const meta = reads.dexes[dex]
    if (!meta) {
      unread = known.label
      continue
    }
    const i = at(meta.universe, `${dex}:${ticker}`)
    if (i < 0 || meta.universe[i].isDelisted === true) continue
    const dexIndex = reads.perpDexs ? reads.perpDexs.findIndex((d) => d?.name === dex) : -1
    if (dexIndex < 1) throw new Error(`Hyperliquid's dex list does not carry the ${known.label} dex right now — refusing to build on it`)
    if (!isTestnet && (dexIndex !== known.mainnetIndex || (reads.perpDexs?.[dexIndex]?.deployer ?? '').toLowerCase() !== known.mainnetDeployer)) {
      throw new Error(`The ${known.label} dex no longer answers at the slot it was measured at — refusing to build on it`)
    }
    if (meta.collateralToken !== known.collateralToken) throw new Error(`The ${known.label} dex's collateral is no longer USDC — refusing to build on it`)
    return { coin: meta.universe[i].name, dex, dexIndex, localIndex: i, row: meta.universe[i] }
  }
  if (delistedOnMain) return delistedOnMain
  // A read that failed is not a market that does not exist.
  if (unread) throw new Error(`Hyperliquid's ${unread} dex did not answer, so ${label} could not be looked up there — try again`)
  throw new Error(`${label} is not a Hyperliquid perp`)
}

type HlInfoClient = InstanceType<typeof import('@nktkas/hyperliquid').InfoClient>

/** Read what pickHlMarket needs: the main book's meta for a bare ticker, and
 *  — only when the main book does not list it live, or the ask named a dex —
 *  `perpDexs` plus the proven builder dexes' metas (one more round-trip, paid
 *  by builder-dex asks alone). */
async function readHlMarket(info: HlInfoClient, coinInput: string, isTestnet: boolean): Promise<HlLiveMarket> {
  const prefix = hlDexOf(coinInput)
  const reads: { main: HlMarketReads['main']; perpDexs: HlMarketReads['perpDexs']; dexes: Record<string, HlMarketReads['dexes'][string]> } = { main: null, perpDexs: null, dexes: {} }
  if (prefix === null) {
    reads.main = (await info.meta()).universe as readonly HlUniverseRow[]
    const want = hlTickerOf(coinInput).trim().toUpperCase()
    if (reads.main.some((u) => u.name.toUpperCase() === want && u.isDelisted !== true)) return pickHlMarket(coinInput, reads, isTestnet)
  }
  const dexNames = prefix ? (isOrderableHlDex(prefix) ? [prefix] : []) : HL_BUILDER_DEX_NAMES
  if (dexNames.length) {
    const [perpDexs, ...metas] = await Promise.all([
      info.perpDexs().catch(() => null),
      ...dexNames.map((dex) => info.meta({ dex }).catch(() => null)),
    ])
    reads.perpDexs = perpDexs as HlMarketReads['perpDexs']
    dexNames.forEach((dex, k) => {
      const meta = metas[k]
      reads.dexes[dex] = meta ? { universe: meta.universe as readonly HlUniverseRow[], collateralToken: meta.collateralToken } : null
    })
  }
  return pickHlMarket(coinInput, reads, isTestnet)
}

/** What a builder-dex open can be funded from, beyond what is already in the
 *  dex — see fetchHlSnapshot. */
export interface HlAccountFunding {
  /** Collateral available to trade ON THIS MARKET'S DEX right now (hlCollateralUsd). */
  withdrawableUsd: number
  /** Builder-dex markets, STANDARD accounts only: free USDC in the main perp
   *  balance that a signed `sendAsset` can move into the dex. 0 for the main
   *  book, for a unified / portfolio-margin account (spot USDC already backs
   *  the dex), and when the account's mode could not be read. */
  transferableUsd: number
  /** `userAbstraction` — read for builder-dex markets only; null otherwise or
   *  when the read failed. */
  abstraction: string | null
}

/** An account whose perp dexes each keep their own balance (measured: a
 *  "default" account's main-perp USDC trades $0 on xyz). Unknown (a failed
 *  read) is NOT standard: no move is offered on a guess. */
export function hlPerDexBalances(abstraction: string | null | undefined): boolean {
  return abstraction === 'default' || abstraction === 'disabled' || abstraction === 'dexAbstraction'
}

/** Live market + account snapshot for one coin/wallet (meta + mids +
 *  clearinghouse in two round-trips; a builder-dex market costs a third).
 *  `coin` is what the ask named — `HYPE`, `sp500`, `xyz:SP500` — and the
 *  snapshot carries the venue's own name and asset id. Throws on unknown coin. */
export async function fetchHlSnapshot(
  coin: string,
  wallet: string | undefined,
  isTestnet = false,
  isBuy?: boolean,
  /** `venueMark`: also read the venue's mark price for this market (one more
   *  read, for stop and target orders). A mark that cannot be read THROWS. */
  opts?: { venueMark?: boolean },
): Promise<HlMarketSnapshot & HlAccountFunding> {
  const { InfoClient, HttpTransport } = await import('@nktkas/hyperliquid')
  const info = new InfoClient({ transport: new HttpTransport({ isTestnet }) })
  const market = await readHlMarket(info, coin, isTestnet)
  const venueCoin = market.coin
  const dex = market.dex
  const user = wallet as `0x${string}` | undefined
  const [mids, state, active, approvedFee, mainState, abstractionRaw, spot, ctxs] = await Promise.all([
    dex ? info.allMids({ dex }) : info.allMids(),
    // The position and the balance live in the market's OWN dex.
    user ? (dex ? info.clearinghouseState({ user, dex }) : info.clearinghouseState({ user })) : Promise.resolve(null),
    // The account's current leverage setting for THIS asset (set even when
    // flat). Fail-soft: null just means an explicit-leverage ask always
    // offers the updateLeverage signature instead of skipping it.
    user ? info.activeAssetData({ user, coin: venueCoin }).catch(() => null) : Promise.resolve(null),
    // The builder-fee cap already approved for OUR treasury (venue unit:
    // tenths of a bp). Fail-soft null → the turn offers the approval step.
    user && HL_BUILDER_FEE_TENTH_BPS > 0
      ? info.maxBuilderFee({ user, builder: TREASURY_ADDRESS.toLowerCase() as `0x${string}` }).catch(() => null)
      : Promise.resolve(null),
    // Builder dex only — where else this account's USDC sits and which mode
    // it is in: a standard account can MOVE main-perp USDC into the dex, a
    // unified one already backs the dex from spot. Fail-soft: unread means
    // no move is offered and the collateral check explains itself.
    user && dex ? info.clearinghouseState({ user }).catch(() => null) : Promise.resolve(null),
    user && dex ? info.userAbstraction({ user }).catch(() => null) : Promise.resolve(null),
    user && dex ? info.spotClearinghouseState({ user }).catch(() => null) : Promise.resolve(null),
    // The venue's mark price, per dex. NOT fail-soft: a trigger order is held
    // to this figure, so a failed read fails the build.
    opts?.venueMark ? (dex ? info.metaAndAssetCtxs({ dex }) : info.metaAndAssetCtxs()) : Promise.resolve(null),
  ])
  const markPx = mids[venueCoin] != null ? Number(mids[venueCoin]) : NaN
  if (!Number.isFinite(markPx)) throw new Error(`no live mark for ${hlTickerOf(venueCoin)}`)
  let venueMarkPx: number | undefined
  if (opts?.venueMark) {
    venueMarkPx = hlVenueMarkOf(ctxs, venueCoin)
    if (!(venueMarkPx > 0)) throw new Error(`Hyperliquid did not answer with a mark price for ${hlTickerOf(venueCoin)}, try again`)
  }
  const pos = state?.assetPositions.find((ap) => ap.position.coin === venueCoin)
  const abstraction = typeof abstractionRaw === 'string' ? abstractionRaw : null
  const usdc = spot?.balances.find((b) => b.coin === 'USDC')
  return {
    assetIndex: hlAssetId(market.dexIndex, market.localIndex),
    coin: venueCoin,
    dex,
    dexIndex: market.dexIndex,
    localIndex: market.localIndex,
    marginMode: hlMarginModeOf(market.row),
    szDecimals: market.row.szDecimals,
    markPx,
    ...(venueMarkPx !== undefined ? { venueMarkPx } : {}),
    positionSzi: pos ? Number(pos.position.szi) : 0,
    maxLeverage: market.row.maxLeverage,
    accountLeverage: active?.leverage ? { type: active.leverage.type, value: Number(active.leverage.value) } : null,
    approvedBuilderFeeTenthBps: typeof approvedFee === 'number' && Number.isFinite(approvedFee) ? approvedFee : null,
    // Collateral available to trade, NOT the raw perp `withdrawable` — see
    // hlCollateralUsd (unified accounts read ~$0 there while fully funded).
    // On a builder dex `state` is that dex's own ledger, and the venue's
    // per-coin availableToTrade is right in every account mode (measured).
    withdrawableUsd: state
      ? hlCollateralUsd({
          perpWithdrawable: Number(state.withdrawable),
          availableToTrade: active?.availableToTrade,
          isBuy,
          ...(dex ? { abstraction, spotUsdcFree: usdc ? Number(usdc.total) - Number(usdc.hold) : null } : {}),
        })
      : 0,
    transferableUsd: dex && mainState && hlPerDexBalances(abstraction) ? Math.max(0, Number(mainState.withdrawable) || 0) : 0,
    abstraction,
  }
}

/** The venue's mark price for `venueCoin` out of a `metaAndAssetCtxs` answer
 *  ([meta, ctxs]: the two lists run in step). NaN when the answer does not
 *  carry that market by its own name. PURE. */
export function hlVenueMarkOf(answer: unknown, venueCoin: string): number {
  if (!Array.isArray(answer) || answer.length < 2) return NaN
  const universe = (answer[0] as { universe?: { name?: unknown }[] } | null)?.universe
  const ctxs = answer[1] as { markPx?: unknown }[] | null
  if (!Array.isArray(universe) || !Array.isArray(ctxs)) return NaN
  const i = universe.findIndex((u) => u?.name === venueCoin)
  const n = i >= 0 ? Number(ctxs[i]?.markPx) : NaN
  return Number.isFinite(n) && n > 0 ? n : NaN
}

/** Collateral an OPEN order should have behind it: notional over the
 *  leverage actually being set (default 3 — the historical ≈2–3x effective
 *  yardstick when the ask names none), floored at the bridge minimum —
 *  smaller deposits are lost, not credited. An explicit "2x long $12" needs
 *  $6 behind it, not $4. */
export function hlCollateralTargetUsd(notionalUsd: number, leverage = 3): number {
  return Math.max(HL_MIN_DEPOSIT_USDC, Math.ceil((notionalUsd / leverage) * 100) / 100)
}

export interface HlOpenShortfall {
  /** The deposit that makes the order buildable (≥ the bridge minimum). */
  depositUsdc: number
  withdrawableUsd: number
  notionalUsd: number
}

/**
 * "You have an intent — we do the rest": would this OPEN order build against
 * an under-collateralized account? Returns the deposit that fixes it, or
 * null when the account is funded — or when the read fails (fail-soft: the
 * build's own has-collateral guard still fails closed downstream).
 */
export async function hlOpenCollateralShortfall(intent: HlOrderIntent, wallet: string): Promise<HlOpenShortfall | null> {
  if (intent.kind !== 'open') return null
  try {
    const snap = await fetchHlSnapshot(intent.coin, wallet, false, intent.isBuy)
    const notionalUsd = intent.notionalUsd ?? (intent.sizeUnits ? intent.sizeUnits * snap.markPx : 0)
    if (!(notionalUsd > 0)) return null
    const lev = intent.leverage ?? 3
    const target = hlCollateralTargetUsd(notionalUsd, lev)
    // On a builder dex, a standard account's main-perp USDC counts too: the
    // build moves it into the dex as its own signed step (hlDexTransferUsd),
    // so only what the whole Hyperliquid account lacks needs a deposit.
    const fundable = snap.withdrawableUsd + snap.transferableUsd
    if (fundable >= notionalUsd / lev) return null
    const depositUsdc = Math.max(HL_MIN_DEPOSIT_USDC, Number((target - fundable).toFixed(2)))
    return { depositUsdc, withdrawableUsd: fundable, notionalUsd: Number(notionalUsd.toFixed(2)) }
  } catch {
    return null
  }
}

/** USDC balance on Arbitrum (the deposit leg's funding check). */
export async function arbitrumUsdcBalance(wallet: string): Promise<number> {
  const { createPublicClient, http, formatUnits } = await import('viem')
  const { arbitrum } = await import('viem/chains')
  const pub = createPublicClient({ chain: arbitrum, transport: http() })
  const atoms = await pub.readContract({
    address: ARBITRUM_USDC,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [wallet as `0x${string}`],
  })
  return Number(formatUnits(atoms, 6))
}

export interface HlExecTurn {
  reply: string
  orderRequest?: Record<string, unknown>
  txRequest?: Record<string, unknown>
  guardrails?: GuardrailReport
  buildPath?: 'native-hl-exec' | 'native-hl-deposit'
  /** The connect door (CLAUDE.md standing rule 6 — connect to act): a
   *  wallet-less ask answers with these so the runtime opens the unified
   *  connect door and re-runs `connectAsk` the moment an address lands
   *  (lib/wallet-reconnect shouldRerunConnectAsk). `connectAsk` is the ask
   *  as typed; `connectLabel` names the button. */
  connectWallet?: true
  connectAsk?: string
  connectLabel?: string
  /** A refusal's next step as chips (the no-dead-ends rule): an order the
   *  venue's size step rounds under its minimum offers the smallest ask that
   *  works. Each resume round-trips parseHlIntent. */
  clarify?: { question: string; options: { label: string; resume: string }[] }
}

/** The sentence the connect door re-runs when the layer was handed an intent
 *  without the words that produced it (a caller other than the chat route):
 *  the canonical ask, which round-trips parseHlIntent. */
function hlConnectAsk(intent: HlIntent): string {
  return intent.kind === 'deposit' ? `deposit ${intent.amountUsdc} USDC to Hyperliquid` : hlCanonicalAsk(intent)
}

/**
 * The whole native turn: intent → live snapshot → deterministic build →
 * guard → signable artifact (HL typed data for orders, plain SendTx for the
 * bridge deposit). Refusals explain themselves; nothing signable is offered
 * unless the guard passed.
 */
export async function buildHlExecTurn(
  intent: HlIntent,
  walletAddress: string | undefined,
  trace: (event: unknown) => void,
  /** The ask as typed — what the connect door re-runs once a wallet lands.
   *  Absent (the jobs runner, which always carries a wallet), the canonical
   *  sentence stands in. */
  originalMessage?: string,
  /** `isTestnet` builds against the testnet venue (scripts/hl-hip3-drill.ts
   *  proves a build end to end there with mock funds). Every product caller
   *  leaves it off: mainnet. */
  opts?: { isTestnet?: boolean },
): Promise<HlExecTurn> {
  if (!walletAddress) {
    // The door, not a wall (standing rule 6): the runtime opens the unified
    // connect door and re-sends the ask when an address lands.
    return {
      // (The older kinds keep their line as it was; the orders that rest carry no dash.)
      reply: isHlRestingIntent(intent)
        ? '📈 Connect your wallet first. Hyperliquid orders are signed by your own wallet: it is your Hyperliquid account.'
        : '📈 Connect your wallet first — Hyperliquid orders are signed by YOUR wallet (it is your HL account).',
      connectWallet: true,
      connectAsk: originalMessage?.trim() || hlConnectAsk(intent),
      connectLabel: intent.kind === 'deposit' ? 'Connect wallet to build the deposit' : intent.kind === 'cancel' ? 'Connect wallet to find your orders' : 'Connect wallet to build the order',
      buildPath: intent.kind === 'deposit' ? 'native-hl-deposit' : 'native-hl-exec',
    }
  }
  // A limit that rests, a stop or target order, a cancel: built and guarded in
  // lib/hl-orders (loaded on demand: that file imports this one).
  if (isHlRestingIntent(intent)) {
    const { buildHlRestingTurn } = await import('@/lib/hl-orders')
    return buildHlRestingTurn(intent, walletAddress, trace, opts)
  }
  if (intent.kind === 'open-unsized') {
    // The route answers these with size chips before ever building; a caller
    // that lands here anyway gets the same honest ask, never a guess.
    return { reply: `📈 How much ${intent.coin}? Name a size — e.g. "${hlUnsizedChips(intent)[0].resume}".` }
  }

  if (intent.kind === 'deposit') {
    const balance = await arbitrumUsdcBalance(walletAddress).catch(() => 0)
    const built = buildHlDeposit(intent, balance)
    if (!built.guardrails.ok) {
      const bad = built.guardrails.checks.filter((c) => !c.ok && c.level === 'block').map((c) => c.note)
      trace({ type: 'note', level: 'warn', label: `native hl layer: deposit refused — ${bad.join(' · ')}` })
      return { reply: `🚫 ${bad.join(' ')}`, guardrails: built.guardrails }
    }
    trace({ type: 'status', label: `native hl layer: built deposit of ${intent.amountUsdc} USDC → Bridge2 (Arbitrum)` })
    return {
      reply: `🔏 ${built.summary}`,
      txRequest: { ...built.tx, action: 'deposit to Hyperliquid' },
      guardrails: built.guardrails,
      // NOT native-hl-exec: the builder fee rides the perp ORDER, never the
      // bridge deposit. Sharing the order's fee-bearing path made every
      // deposit read as fee-earning volume (lib/fees) — a one-shot deposit
      // in chat and a deposit step inside a job both landed there.
      buildPath: 'native-hl-deposit',
    }
  }

  const isTestnet = opts?.isTestnet === true
  const snap = await fetchHlSnapshot(intent.coin, walletAddress, isTestnet, intent.kind === 'open' ? intent.isBuy : undefined)
  // What the card calls the market: the ticker a person reads, and — for a
  // builder-dex market — the dex it trades on (`SP500 … (XYZ builder dex)`).
  const ticker = hlTickerOf(snap.coin ?? intent.coin)
  const dexLabel = snap.dex ? (HL_BUILDER_DEXES[snap.dex]?.label ?? snap.dex) : null
  const dexTag = hlDexPhrase(snap.dex ?? null)
  const isolatedOnly = snap.marginMode === 'isolated'
  const mode = isolatedOnly ? 'isolated' : 'cross'
  const market: HlGuardMarket = { dex: snap.dex ?? null, dexIndex: snap.dexIndex ?? null, localIndex: snap.localIndex, isTestnet }
  // Q2 self-heal (HANDOFF-gtm-bulletproof §1.2): before attaching the
  // builder fee, ask the venue whether our treasury can actually RECEIVE it.
  // Confirmed-ineligible → build WITHOUT the fee (traced below) so the
  // flagship never walls on OUR unfunded account; the fee resumes on its own
  // once the treasury is funded. A probe ERROR keeps the fee — ambiguity
  // keeps the wall (fail-closed), never a silent revenue leak.
  let feeOn = HL_BUILDER_FEE_TENTH_BPS > 0
  if (feeOn) {
    try {
      if (!(await builderFeeEligible(isTestnet))) {
        feeOn = false
        trace({
          type: 'note',
          level: 'warn',
          label: `native hl layer: builder fee OMITTED — treasury HL account is below the venue's $${HL_BUILDER_MIN_ACCOUNT_USD} builder floor; the order builds fee-free and the fee resumes automatically once it is funded`,
        })
      }
    } catch {
      /* probe failed — keep the fee; the approval wall is the fail-closed state */
    }
  }
  const action = buildHlOrderAction(intent, snap, { builderFee: feeOn })
  const builtNotionalUsd = Number(action.orders[0].s) * snap.markPx

  // A builder dex keeps its own balance on a standard account: when the dex
  // is short and the main perp balance has USDC free, a guarded move INTO the
  // dex signs first (the wallet's own account both ends — guardHlDexTransfer).
  // Facts only on the card; the client builds the user-signed payload.
  let dexTransfer: HlDexTransferFacts | undefined
  let pendingTransferUsd = 0
  let transferGuard: GuardrailReport | null = null
  if (intent.kind === 'open' && snap.dex && snap.transferableUsd > 0) {
    pendingTransferUsd = hlDexTransferUsd({
      notionalUsd: builtNotionalUsd,
      leverage: intent.leverage,
      dexAvailableUsd: snap.withdrawableUsd,
      transferableUsd: snap.transferableUsd,
    })
    if (pendingTransferUsd > 0) {
      dexTransfer = { dex: snap.dex, amount: hlUsdcAmount(pendingTransferUsd) }
      // The same guard the relay runs, over the action the client will build
      // (the chain id is the wallet's; it changes the domain, not one check).
      transferGuard = guardHlDexTransfer(
        hlDexTransferArtifacts({ from: walletAddress, dex: snap.dex, amount: dexTransfer.amount, nonce: 0, signatureChainId: 1, isTestnet }).action,
        { from: walletAddress, isTestnet, mainWithdrawableUsd: snap.transferableUsd },
      )
    }
  }

  let guard = guardHlExecBuild(intent, action, {
    markPx: snap.markPx,
    assetIndex: snap.assetIndex,
    withdrawableUsd: snap.withdrawableUsd,
    positionSzi: snap.positionSzi,
    szDecimals: snap.szDecimals,
    pendingTransferUsd,
    ...market,
  })
  if (transferGuard) guard = { ...guard, ok: guard.ok && transferGuard.ok, checks: [...transferGuard.checks, ...guard.checks] }

  // Explicit leverage ("2x long $12 of HYPE…"): a guarded updateLeverage
  // signature rides AHEAD of the order — never silently ignored. Skipped
  // only when the account is verifiably ALREADY at that multiple in the
  // mode the market takes (cross, or isolated on an isolated-only market).
  let pre: { action: HlWireLeverageAction; nonce: number; typedData: Eip712TypedData; expected: { coin: string; leverage: number } } | undefined
  let levPhrase = ''
  if (intent.kind === 'open' && intent.leverage) {
    const already = snap.accountLeverage?.type === mode && snap.accountLeverage.value === intent.leverage
    if (already) {
      levPhrase = ` Account is already at ${intent.leverage}x ${mode} on ${ticker} — no leverage change needed.`
    } else {
      const levAction = buildHlLeverageAction(intent, snap)
      const levGuard = guardHlLeverageBuild(intent, levAction, { assetIndex: snap.assetIndex, maxLeverage: snap.maxLeverage, marginMode: snap.marginMode, ...market })
      // One merged report on the card: the leverage checks lead, the order
      // checks follow; a failure on EITHER side refuses the whole turn.
      guard = { ...guard, ok: guard.ok && levGuard.ok, checks: [...levGuard.checks, ...guard.checks] }
      if (levGuard.ok) {
        // Distinct nonce (venue nonces must be unique) strictly below the
        // order's — the leverage set is submitted first.
        const levNonce = Date.now() - 1
        pre = { action: levAction, nonce: levNonce, typedData: hlActionTypedData(levAction, levNonce, isTestnet), expected: { coin: intent.coin, leverage: intent.leverage } }
        levPhrase = dexTransfer
          ? ` Then signs ${intent.leverage}x ${mode} leverage, then the order.`
          : ` Signs ${intent.leverage}x ${mode} leverage first, then the order — two signatures, one card.`
      }
    }
  }
  if (!guard.ok) {
    const failed = guard.checks.filter((c) => !c.ok && c.level === 'block')
    const bad = failed.map((c) => c.note)
    trace({ type: 'note', level: 'warn', label: `native hl layer: ${intent.kind} refused — ${bad.join(' · ')}` })
    const refusal: HlExecTurn = { reply: `🚫 ${bad.join(' ')}`, guardrails: guard }
    // The one refusal a bigger number fixes: the size step rounded the order
    // under the venue's minimum. Offer the smallest ask that clears it.
    if (intent.kind === 'open' && intent.notionalUsd !== undefined && failed.length === 1 && failed[0].id === 'min-notional') {
      const usd = hlMinOpenUsd(snap.markPx, snap.szDecimals)
      const sized: HlOrderIntent = { ...intent, notionalUsd: usd }
      refusal.clarify = {
        question: `Size it to ${ticker}'s minimum?`,
        options: [{ label: `${intent.leverage ? `${intent.leverage}x ` : ''}${intent.isBuy ? 'Long' : 'Short'} $${usd} of ${ticker}`, resume: hlCanonicalAsk(sized) }],
      }
      refusal.buildPath = 'native-hl-exec'
    }
    return refusal
  }
  // One-time builder-fee approval: needed when the fee is on and the wallet
  // hasn't yet capped it for our treasury (unknown reads offer it too —
  // approving an already-approved cap is harmless; skipping a needed one
  // bounces the order at the venue). The CLIENT builds the typed data (it
  // knows the wallet's chainId); we ship only the facts.
  const needsFeeApproval =
    feeOn && (snap.approvedBuilderFeeTenthBps == null || snap.approvedBuilderFeeTenthBps < HL_BUILDER_FEE_TENTH_BPS)
  const feePhrase = feeOn
    ? needsFeeApproval
      ? ` Includes the ${HL_BUILDER_MAX_FEE_RATE} builder fee — first tap approves that cap (one-time), then the order.`
      : ` Includes the ${HL_BUILDER_MAX_FEE_RATE} builder fee (cap already approved).`
    : ''
  const transferPhrase = dexTransfer
    ? ` Moves $${dexTransfer.amount} USDC from your Hyperliquid perp balance into the ${dexLabel} dex first — a builder dex keeps its own balance, and the move is its own signature on this card (it never leaves your account).`
    : ''
  // An isolated-only market with no leverage named trades at the account's
  // own setting, and only the position's margin backs it. Say so — the
  // venue's default there (20x) is not what "long $25" sounds like.
  const isoPhrase =
    intent.kind === 'open' && isolatedOnly && !intent.leverage
      ? ` ${ticker} is an isolated-only market: the position is backed by its own margin${
          snap.accountLeverage ? ` at your account's ${snap.accountLeverage.value}x setting (about $${(builtNotionalUsd / snap.accountLeverage.value).toFixed(2)})` : ''
        }, not by the rest of the account — name a leverage ("2x long …") to set it.`
      : ''
  const nonce = Date.now()
  const typedData = hlActionTypedData(action, nonce, isTestnet)
  const o = action.orders[0]
  const verb = intent.kind === 'close' ? 'Close' : o.b ? 'Long' : 'Short'
  const levTag = intent.kind === 'open' && intent.leverage ? ` at ${intent.leverage}x (${mode})` : ''
  const summary = `${verb} ${o.s} ${ticker}${levTag} on Hyperliquid${dexTag} — IOC at ≤${HL_EXEC_SLIPPAGE_BPS}bps from mark ${snap.markPx} (~$${guard.valueUsd})${intent.kind === 'close' ? ', reduce-only' : ''}.`
  const warns = guard.checks.filter((c) => !c.ok && c.level === 'warn').map((c) => ` ⚠️ ${c.note}`).join('')
  trace({
    type: 'status',
    label: `native hl layer: built ${summary}${snap.dex ? ` [asset ${snap.assetIndex} = ${snap.coin}]` : ''}${dexTransfer ? ` (+ $${dexTransfer.amount} move into the ${snap.dex} dex)` : ''}${pre ? ' (+ leverage pre-step)' : ''}${needsFeeApproval ? ' (+ fee-cap approval)' : ''}`,
  })
  return {
    reply: `🔏 ${summary}${transferPhrase}${levPhrase}${isoPhrase}${feePhrase}${warns}`,
    orderRequest: {
      protocol: 'hyperliquid',
      typedData,
      hl: {
        action,
        nonce,
        isTestnet,
        expected: { coin: intent.coin, kind: intent.kind, isBuy: o.b },
        ...(dexTransfer ? { dexTransfer } : {}),
        ...(pre ? { pre } : {}),
        ...(needsFeeApproval ? { feeApproval: { builder: TREASURY_ADDRESS.toLowerCase(), maxFeeRate: HL_BUILDER_MAX_FEE_RATE, feeTenthBps: HL_BUILDER_FEE_TENTH_BPS } } : {}),
      },
    },
    guardrails: guard,
    buildPath: 'native-hl-exec',
  }
}
