// ─────────────────────────────────────────────────────────────────────────
//  Hyperliquid AUTO TRADES: the PURE half (squad hyper, lane `auto`).
//
//  A rule the wallet signs once ("Auto long $50 of ETH on Hyperliquid when it
//  falls to 1300"), carried out later by the wallet's approved agent while
//  nobody is watching. That is the most dangerous thing this codebase does
//  with a perp account, so everything that decides whether money moves lives
//  HERE, with no I/O: the grammar, every hard limit, the trigger evaluation,
//  the order request, the fail-closed guard, the consent text and its
//  signature check, and the one branch between practice and live. The I/O
//  half (lib/hl-auto-store.ts) reads the venue and the database and hands
//  this file facts; it decides nothing.
//
//  Trust model:
//    - No model writes an order. The sentence is parsed by a strict grammar;
//      the order is built by the order layer's own builder
//      (lib/hyperliquid-exec buildHlOrderAction: an IOC at the mark, at most
//      1% away) and re-checked by its guard plus the checks below.
//    - Consent is a SIGNATURE, not a row. The wallet personal_signs the
//      rule's exact terms; the text is re-derived from the stored row and the
//      signer recovered before EVERY fire. Change one stored term and the
//      rule never trades again.
//    - The agent key can trade and can never withdraw (venue-enforced). The
//      guard narrows "can trade" to "can open this one order, this size, on
//      this market, inside these limits".
//    - Practice mode is the default: the same path runs to the submit line
//      and stops there.
// ─────────────────────────────────────────────────────────────────────────

import { recoverMessageAddress } from 'viem'
import { hlNum } from '@/lib/hl-asks'
import { formatPx } from '@/lib/hl-guardian'
import { buildReport, type GuardrailCheck, type GuardrailReport } from '@/lib/tx-guardrails'
import {
  HL_EXEC_SLIPPAGE_BPS,
  buildHlLeverageAction,
  buildHlOrderAction,
  guardHlExecBuild,
  guardHlLeverageBuild,
  hlMinOpenUsd,
  type HlMarketSnapshot,
  type HlOrderIntent,
  type HlWireLeverageAction,
  type HlWireOrderAction,
} from '@/lib/hyperliquid-exec'

// ── Hard limits (named in the consent text, enforced in the guard, pinned) ──

/** One fire opens at least this much notional (the venue's own minimum). */
export const HL_AUTO_MIN_USD = 10
/** One fire opens at most this much notional. */
export const HL_AUTO_MAX_USD = 1_000
/** Leverage a rule may set or trade at, whatever the coin allows. */
export const HL_AUTO_MAX_LEVERAGE = 5
/** A rule stops for good at most this long after it was signed. */
export const HL_AUTO_MAX_DAYS = 30
/** A schedule fires at most this many times in all. */
export const HL_AUTO_MAX_TIMES = 30
/** A weekly schedule has to finish inside HL_AUTO_MAX_DAYS. */
export const HL_AUTO_MAX_WEEKLY_TIMES = 4
/** Rules a wallet may hold that are watching, paused or mid-fire. */
export const HL_AUTO_MAX_RULES = 10
/** Auto-trade notional one wallet may open in one UTC day, every rule together. */
export const HL_AUTO_DAILY_CAP_USD = 2_500
/** A coin must have traded this much today (the venue's 24h notional) to fire. */
export const HL_AUTO_MIN_DAY_VOLUME_USD = 1_000_000
/** The mark (and the mid the order is priced from) may differ from the oracle
 *  price by at most this: a wick on a thin book must not fire a rule. */
export const HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT = 2
/** The order is priced from the MARK. When the book's mid sits further than
 *  this from the mark, an order at the mark would either miss or pay a wide
 *  book, so the rule waits. */
export const HL_AUTO_MARK_MID_MAX_PCT = 1
/** The most an auto order may carry as Pantessa's builder fee, in tenths of a
 *  basis point (100 = 0.1%, the venue's own cap for perps). The consent text
 *  names this figure; it is a constant on purpose, never an env value, so the
 *  browser and the server always write the same text. */
export const HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS = 100
/** The same venue rejection this many times in a row stops the rule. */
export const HL_AUTO_MAX_SAME_REJECTIONS = 3
/** "with a N% stop": the Guardian stop armed after a fill. */
export const HL_AUTO_STOP_MIN_PCT = 1
export const HL_AUTO_STOP_MAX_PCT = 50
/** A consent signature arms a rule only while it is this fresh (issuedAt is
 *  checked both ways: not older than this, not from the future). */
export const HL_AUTO_CONSENT_MAX_AGE_MS = 10 * 60_000
export const HL_AUTO_CONSENT_FUTURE_SKEW_MS = 2 * 60_000

const DAY_MS = 86_400_000

// ── Terms ──────────────────────────────────────────────────────────────────

export type HlAutoSide = 'long' | 'short'
export type HlAutoNetwork = 'Mainnet' | 'Testnet'
export type HlAutoMode = 'practice' | 'live'

/** What a rule does. Everything here is named in the consent text. */
export interface HlAutoTerms {
  kind: 'price' | 'schedule'
  /** Main-book perp, as the venue names it (`ETH`, `kPEPE`). */
  coin: string
  side: HlAutoSide
  /** Notional of ONE fire, in dollars. */
  usd: number
  /** Whole-number leverage the rule sets before it trades; null = the
   *  account's current setting on that market (refused above the cap). */
  leverage: number | null
  /** price: fires the first time the mark is at or below (falls) / at or
   *  above (rises) `triggerPx`. Null on a schedule. */
  direction: 'falls' | 'rises' | null
  triggerPx: number | null
  /** schedule: one fire per UTC day or ISO week. Null on a price rule. */
  period: 'day' | 'week' | null
  /** Fires in all. A price rule fires once. */
  times: number
  /** After a fill, arm the Guardian's stop this many percent from entry. */
  stopPct: number | null
}

/** The signed record: the terms plus who, where and until when. The consent
 *  text is a function of exactly these fields. */
export interface HlAutoRecord {
  wallet: string
  network: HlAutoNetwork
  /** Signed with the rest: a rule signed as practice can never send an order,
   *  whatever the server's switch says later. */
  mode: HlAutoMode
  terms: HlAutoTerms
  /** ms. When the wallet was shown the text. */
  issuedAt: number
  /** ms. The rule never trades at or after this. */
  expiresAt: number
  /** Random hex, unique per rule: one signature arms one rule, once. */
  nonce: string
  signature: string | null
}

// ── Grammar ────────────────────────────────────────────────────────────────

const NUM = String.raw`\$?\s*(\d[\d,]*(?:\.\d+)?)`
const AUTO_RE = new RegExp(
  String.raw`^auto\s+(?:(\d+(?:\.\d+)?)\s*x\s+)?(long|short)\s+` +
    NUM +
    String.raw`\s+(?:of\s+)?([a-z0-9:]{1,20})\s+on\s+(?:hyperliquid|hl)\s+` +
    String.raw`(?:when\s+it\s+(falls|rises)\s+to\s+` +
    NUM +
    String.raw`|every\s+(day|week)\s*,?\s*(\d+)\s+times?)` +
    String.raw`(?:\s+with\s+an?\s+(\d+(?:\.\d+)?)\s*%\s+stop)?\s*\.?$`,
  'i',
)

const num = (s: string): number => Number(s.replace(/,/g, ''))

export type HlAutoParse = { ok: true; terms: HlAutoTerms } | { ok: false; problem: string }

/** The three sentences an empty panel and a refused ask offer. Real markets,
 *  no promise: an example of the shape, not a suggestion of what to trade. */
export function hlAutoExamples(): HlAutoTerms[] {
  return [
    { kind: 'price', coin: 'ETH', side: 'long', usd: 50, leverage: null, direction: 'falls', triggerPx: 1300, period: null, times: 1, stopPct: null },
    { kind: 'schedule', coin: 'HYPE', side: 'long', usd: 20, leverage: null, direction: null, triggerPx: null, period: 'day', times: 7, stopPct: null },
    { kind: 'price', coin: 'BTC', side: 'short', usd: 100, leverage: 3, direction: 'rises', triggerPx: 52000, period: null, times: 1, stopPct: 10 },
  ]
}

/** Does this message belong to the auto-trade grammar at all? True for
 *  anything that opens with the word "auto" and either names the venue or
 *  goes on to a perp side. Such a message is OURS: it parses, or it is
 *  refused by name. It never falls through to become a one-shot order. */
export function isHlAutoAsk(message: string): boolean {
  const m = message.replace(/\s+/g, ' ').trim().toLowerCase()
  // "auto " as a word of its own: a question about auto-deleveraging is not a rule.
  if (!/^auto\s/.test(m)) return false
  return /\b(?:hyperliquid|hl)\b/.test(m) || /^auto\s+(?:\d+(?:\.\d+)?\s*x\s+)?(?:long|short)\b/.test(m)
}

/**
 * Parse an auto-trade sentence. null = not an auto-trade ask (the turn falls
 * through). A message that IS one but does not fit the grammar comes back as
 * a problem that says the shape, never as a guess.
 *
 *   Auto [3x] long|short $50 of ETH on Hyperliquid when it falls|rises to 1300 [with a 10% stop]
 *   Auto [3x] long|short $20 of HYPE on Hyperliquid every day|week, 7 times [with a 10% stop]
 */
export function parseHlAutoAsk(message: string): HlAutoParse | null {
  if (!isHlAutoAsk(message)) return null
  const m = message.replace(/\s+/g, ' ').trim()
  const hit = AUTO_RE.exec(m)
  if (!hit) {
    return {
      ok: false,
      problem:
        'An auto trade is one sentence in one of two shapes: "Auto long $50 of ETH on Hyperliquid when it falls to 1300" or "Auto long $20 of HYPE on Hyperliquid every day, 7 times". It opens a long or a short, names the dollar amount, and names Hyperliquid.',
    }
  }
  const [, lev, side, usd, coin, direction, px, period, times, stop] = hit
  const terms: HlAutoTerms = {
    kind: direction ? 'price' : 'schedule',
    coin,
    side: side.toLowerCase() as HlAutoSide,
    usd: num(usd),
    leverage: lev ? Number(lev) : null,
    direction: direction ? (direction.toLowerCase() as 'falls' | 'rises') : null,
    triggerPx: direction ? num(px) : null,
    period: period ? (period.toLowerCase() as 'day' | 'week') : null,
    times: period ? Number(times) : 1,
    stopPct: stop ? Number(stop) : null,
  }
  const problem = hlAutoTermsProblem(terms)
  return problem ? { ok: false, problem } : { ok: true, terms }
}

/** The sentence for a set of terms. The panel, the chat chips and the consent
 *  text all carry this exact string; parseHlAutoAsk reads it back. */
export function hlAutoAsk(t: HlAutoTerms): string {
  const lev = t.leverage ? `${hlNum(t.leverage)}x ` : ''
  const cond = t.kind === 'price' ? `when it ${t.direction} to ${hlNum(t.triggerPx ?? 0)}` : `every ${t.period}, ${t.times} times`
  const stop = t.stopPct ? ` with a ${hlNum(t.stopPct)}% stop` : ''
  return `Auto ${lev}${t.side} $${hlNum(t.usd)} of ${t.coin} on Hyperliquid ${cond}${stop}`
}

// ── Limits on the terms themselves ─────────────────────────────────────────

/** What the venue says about a coin, as far as the limits read it. */
export interface HlAutoCoinFacts {
  maxLeverage: number
  /** Mid or mark right now, for the smallest-order rule. */
  px?: number | null
  szDecimals?: number
}

/**
 * Why these terms may not be a rule, in words a trader can act on, or null.
 * Runs at parse, at arm and inside the guard before every fire: a row edited
 * past a limit refuses exactly as a sentence asking for it does.
 */
export function hlAutoTermsProblem(t: HlAutoTerms, coin?: HlAutoCoinFacts | null): string | null {
  if (t.kind !== 'price' && t.kind !== 'schedule') return 'An auto trade fires at a price or on a schedule.'
  if (t.side !== 'long' && t.side !== 'short') return 'An auto trade opens a long or a short.'
  if (typeof t.coin !== 'string' || !/^[A-Za-z0-9]{1,20}$/.test(t.coin)) {
    return t.coin?.includes(':')
      ? 'Auto trades run on the main Hyperliquid book only. Builder-dex markets (the ones written with a prefix, like xyz:TSLA) are not included.'
      : 'Name one Hyperliquid perp, like ETH or HYPE.'
  }
  if (!Number.isFinite(t.usd) || t.usd < HL_AUTO_MIN_USD) return `One auto trade is at least $${HL_AUTO_MIN_USD} (Hyperliquid's own minimum).`
  if (t.usd > HL_AUTO_MAX_USD) return `One auto trade is at most $${hlNum(HL_AUTO_MAX_USD)}. Ask for $${hlNum(HL_AUTO_MAX_USD)} or less.`
  if (t.leverage !== null) {
    if (!Number.isInteger(t.leverage) || t.leverage < 1) return 'Hyperliquid takes whole-number leverage. Ask with 1x, 2x, 3x and so on.'
    if (t.leverage > HL_AUTO_MAX_LEVERAGE) return `An auto trade uses at most ${HL_AUTO_MAX_LEVERAGE}x leverage. Ask for ${HL_AUTO_MAX_LEVERAGE}x or less.`
    if (coin && t.leverage > coin.maxLeverage) return `${t.coin} allows at most ${coin.maxLeverage}x on Hyperliquid.`
  }
  if (t.kind === 'price') {
    if (t.direction !== 'falls' && t.direction !== 'rises') return 'Say "when it falls to" or "when it rises to" a price.'
    if (!Number.isFinite(t.triggerPx) || (t.triggerPx as number) <= 0) return 'The price has to be a number above zero.'
    if (t.times !== 1 || t.period !== null) return 'A price rule fires once.'
  } else {
    if (t.period !== 'day' && t.period !== 'week') return 'A schedule is "every day" or "every week".'
    if (t.direction !== null || t.triggerPx !== null) return 'A schedule has no price condition.'
    if (!Number.isInteger(t.times) || t.times < 1) return 'Say how many times, like "7 times".'
    if (t.times > HL_AUTO_MAX_TIMES) return `A schedule runs at most ${HL_AUTO_MAX_TIMES} times.`
    if (t.period === 'week' && t.times > HL_AUTO_MAX_WEEKLY_TIMES) {
      return `A rule ends at most ${HL_AUTO_MAX_DAYS} days after you sign it, so a weekly schedule runs at most ${HL_AUTO_MAX_WEEKLY_TIMES} times.`
    }
  }
  if (t.stopPct !== null) {
    if (!Number.isFinite(t.stopPct) || t.stopPct < HL_AUTO_STOP_MIN_PCT || t.stopPct > HL_AUTO_STOP_MAX_PCT) {
      return `The stop is between ${HL_AUTO_STOP_MIN_PCT}% and ${HL_AUTO_STOP_MAX_PCT}% from entry.`
    }
  }
  if (coin && coin.px && coin.szDecimals !== undefined) {
    // The size rounds DOWN to the market's step, so an ask right at the
    // venue's $10 lands under it and would be rejected on every fire.
    const floorPx = t.kind === 'price' ? Math.min(coin.px, t.triggerPx as number) : coin.px
    const min = hlMinOpenUsd(floorPx, coin.szDecimals)
    if (t.usd < min) return `The smallest order that clears Hyperliquid's $${HL_AUTO_MIN_USD} minimum on ${t.coin} is about $${min}, because the size rounds down. Ask for $${min} or more.`
  }
  return null
}

/** The most a rule can open over its whole life. */
export function hlAutoLifetimeUsd(t: HlAutoTerms): number {
  return Number((t.usd * t.times).toFixed(2))
}

/** When a rule signed at `issuedAt` stops for good: 30 days for a price rule,
 *  a day past its last period for a schedule, never past the 30-day cap. */
export function hlAutoDefaultExpiry(t: HlAutoTerms, issuedAt: number): number {
  const days = t.kind === 'price' ? HL_AUTO_MAX_DAYS : Math.min(HL_AUTO_MAX_DAYS, (t.period === 'week' ? t.times * 7 : t.times) + 1)
  return issuedAt + days * DAY_MS
}

/** Why this (issuedAt, expiresAt, nonce) cannot arm a rule now, or null. */
export function hlAutoWindowProblem(r: Pick<HlAutoRecord, 'issuedAt' | 'expiresAt' | 'nonce'>, now: number, opts: { fresh: boolean }): string | null {
  if (!Number.isSafeInteger(r.issuedAt) || !Number.isSafeInteger(r.expiresAt)) return 'The rule carries no valid dates.'
  if (!/^[0-9a-f]{16,64}$/.test(r.nonce)) return 'The rule carries no valid nonce.'
  if (r.expiresAt <= r.issuedAt) return 'The rule expires before it starts.'
  if (r.expiresAt - r.issuedAt > HL_AUTO_MAX_DAYS * DAY_MS) return `A rule ends at most ${HL_AUTO_MAX_DAYS} days after you sign it.`
  if (opts.fresh) {
    if (r.issuedAt > now + HL_AUTO_CONSENT_FUTURE_SKEW_MS) return 'That signature is dated in the future. Check the clock on this device and sign again.'
    if (r.issuedAt < now - HL_AUTO_CONSENT_MAX_AGE_MS) return 'That signature is too old to arm a rule. Sign again.'
  }
  return null
}

// ── What a rule does, in plain words (the panel, the chat, the consent) ────

const usdWords = (n: number) => `$${hlNum(n)}`

/** One sentence: what happens and when. ASCII. */
export function hlAutoWhat(t: HlAutoTerms): string {
  const lev = t.leverage ? `${t.leverage}x ` : ''
  const open = `Opens a ${lev}${t.side} of ${usdWords(t.usd)} of ${t.coin}`
  const stop = t.stopPct ? ` After a fill it arms a ${hlNum(t.stopPct)}% stop on that position.` : ''
  if (t.kind === 'price') {
    return `${open}, once, the first time the ${t.coin} mark is at or ${t.direction === 'falls' ? 'below' : 'above'} ${hlNum(t.triggerPx ?? 0)}.${stop}`
  }
  return `${open} once each ${t.period === 'day' ? 'day' : 'week'} (UTC), ${t.times} ${t.times === 1 ? 'time' : 'times'} in all. The first one runs within minutes of signing.${stop}`
}

/** The few lines a careful person reads before signing. ASCII. */
export function hlAutoSummaryLines(t: HlAutoTerms, expiresAt: number): { what: string; most: string; leverage: string; until: string; stop: string } {
  return {
    what: hlAutoWhat(t),
    most:
      t.times === 1
        ? `The most it can ever open is ${usdWords(t.usd)}.`
        : `The most it can ever open is ${usdWords(hlAutoLifetimeUsd(t))}: ${usdWords(t.usd)} a time, ${t.times} times.`,
    leverage: t.leverage
      ? `It sets ${t.leverage}x on ${t.coin} before the order, never higher.`
      : `It uses your leverage setting on ${t.coin}, lowered to ${HL_AUTO_MAX_LEVERAGE}x first if it is higher.`,
    until: `It stops for good on ${new Date(expiresAt).toISOString().slice(0, 10)}.`,
    stop: 'Pause or delete it any time, or pause all your auto trades at once. The agent that places the order can trade for you and can never withdraw.',
  }
}

// ── Consent: the exact text the wallet signs ───────────────────────────────

export const HL_AUTO_CONSENT_HEADER = 'Pantessa auto trade on Hyperliquid'

/** The mode is a signed term. Anything that is not exactly `live` reads, and
 *  runs, as practice. */
export const HL_AUTO_MODE_LINE = {
  practice: 'Mode: practice. Pantessa records what this rule would have done and sends nothing to Hyperliquid. A practice rule never becomes a live one.',
  live: 'Mode: live. These are real orders, placed with real money, while you are away.',
} as const

/**
 * The personal_sign text. Pure ASCII (an em dash once made Phantom dismiss a
 * signature with no UI), line-keyed, and a function of the record alone: the
 * browser composes it to sign, the server re-derives it to arm, and the sweep
 * re-derives it from the stored row before every fire. Every limit the guard
 * enforces is written here, so the signature names what the code will hold
 * the agent to.
 */
export function hlAutoConsentText(r: Omit<HlAutoRecord, 'signature'>): string {
  const t = r.terms
  const opposite = t.side === 'long' ? 'short' : 'long'
  const modeKept = 'Your margin mode (cross or isolated) is never changed.'
  const lev = t.leverage
    ? `Leverage: ${t.leverage}x on ${t.coin}, set before the order when your setting differs. Never higher. ${modeKept}`
    : `Leverage: your account's setting on ${t.coin}. If that is above ${HL_AUTO_MAX_LEVERAGE}x, the rule lowers it to ${HL_AUTO_MAX_LEVERAGE}x on ${t.coin} before the order. Never higher than ${HL_AUTO_MAX_LEVERAGE}x. ${modeKept}`
  const slip = HL_EXEC_SLIPPAGE_BPS / 100
  return [
    HL_AUTO_CONSENT_HEADER,
    r.mode === 'live' ? HL_AUTO_MODE_LINE.live : HL_AUTO_MODE_LINE.practice,
    `Rule: ${hlAutoAsk(t)}`,
    `What it does: ${hlAutoWhat(t)}`,
    `Order: immediate-or-cancel, priced from the ${t.coin} mark, with a limit at most ${slip}% away from it. Nothing rests on the book. Main book only.`,
    `Size: ${usdWords(t.usd)} per trade at most, counted at ${slip}% above the mark (the limit price of a buy). ${t.times} ${t.times === 1 ? 'trade' : 'trades'} in all, ${usdWords(hlAutoLifetimeUsd(t))} at most over the life of this rule.`,
    lev,
    `Fee: Hyperliquid charges its own trading fee. If this wallet has approved Pantessa's builder fee on Hyperliquid, an order may also carry it: at most ${HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS / 1000}% of the order. If not, the order carries no Pantessa fee.`,
    `Daily limit: all auto trades on this wallet together open at most ${usdWords(HL_AUTO_DAILY_CAP_USD)} in one UTC day.`,
    `It will not trade if: the mark and the oracle price differ by more than ${HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT}%, the mark and the book's mid price differ by more than ${HL_AUTO_MARK_MID_MAX_PCT}%, ${t.coin} traded less than ${usdWords(HL_AUTO_MIN_DAY_VOLUME_USD)} today, your free collateral does not cover the margin, you hold a ${opposite} on ${t.coin}, the trade would have to change your margin mode on ${t.coin}, your ${t.coin} position or leverage setting could not be read, your kill switch is on, or the agent is no longer approved.`,
    ...(t.stopPct
      ? [
          `Stop: a rule with a stop trades only while you hold no ${t.coin} position and have no Guardian stop or target on ${t.coin}, so it never changes a stop of your own. If the stop cannot be armed after a fill, the rule pauses and Pantessa tells you the position has no stop.`,
        ]
      : []),
    `It pauses or stops by itself if: you turn trading off for this wallet (it stays paused until you resume it), Hyperliquid rejects the same order ${HL_AUTO_MAX_SAME_REJECTIONS} times in a row, or a trade breaks part way.`,
    `Expires: ${new Date(r.expiresAt).toISOString()}`,
    `Wallet: ${r.wallet.toLowerCase()}`,
    `Network: ${r.network}`,
    `Issued: ${new Date(r.issuedAt).toISOString()}`,
    `Nonce: ${r.nonce}`,
    'Signing lets the Pantessa agent you approved do what this text says for you, and nothing else. The agent can trade. The agent can never withdraw. You can pause or delete this rule, or pause every auto trade on this wallet at once, at any time in Auto trades on the Hyperliquid page of Pantessa.',
  ].join('\n')
}

export function isAscii(s: string): boolean {
  return /^[\x20-\x7E\n]*$/.test(s)
}

/** Does the stored signature recover to the rule's wallet over the text
 *  re-derived from the rule's own fields? Pure crypto, no I/O. Any failure
 *  (no signature, malformed, another signer, non-ASCII text) is a no. */
export async function verifyHlAutoConsent(r: HlAutoRecord): Promise<{ ok: boolean; note: string }> {
  if (!r.signature || !/^0x[0-9a-fA-F]{130}$/.test(r.signature)) return { ok: false, note: 'The rule carries no wallet signature.' }
  if (!/^0x[0-9a-fA-F]{40}$/.test(r.wallet)) return { ok: false, note: 'The rule names no wallet.' }
  let text: string
  try {
    text = hlAutoConsentText(r)
  } catch {
    return { ok: false, note: 'The rule cannot be written out as its consent text.' }
  }
  if (!isAscii(text)) return { ok: false, note: 'The consent text is not plain ASCII.' }
  try {
    const signer = await recoverMessageAddress({ message: text, signature: r.signature as `0x${string}` })
    return signer.toLowerCase() === r.wallet.toLowerCase()
      ? { ok: true, note: 'The wallet signed exactly these terms.' }
      : { ok: false, note: 'The signature on this rule is not the wallet\'s signature over these terms.' }
  } catch {
    return { ok: false, note: 'The signature on this rule does not verify.' }
  }
}

// ── When a rule is due ─────────────────────────────────────────────────────

/** UTC day, `2026-12-14`. */
export function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** ISO-8601 week of the UTC date, `2026-W51`. */
export function isoWeekKey(now: number): string {
  const d = new Date(now)
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const dow = day.getUTCDay() || 7 // Monday = 1 … Sunday = 7
  day.setUTCDate(day.getUTCDate() + 4 - dow) // the Thursday of this ISO week
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((day.getTime() - yearStart) / DAY_MS + 1) / 7)
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

/** The key a fire is recorded under. A rule fires at most once per key: the
 *  database holds a unique constraint on (rule, key), so this is a fact, not
 *  a timestamp comparison. A price rule has the one key `once`. */
export function hlAutoPeriodKey(t: HlAutoTerms, now: number): string {
  if (t.kind === 'price') return 'once'
  return t.period === 'week' ? isoWeekKey(now) : utcDayKey(now)
}

export interface HlAutoVerdict {
  due: boolean
  expired: boolean
  periodKey: string
  reason: string
}

/**
 * Is this rule due right now? Direction comes from the terms, so a mis-stored
 * trigger cannot fire the wrong way. `firedKeys` are the period keys this
 * rule has already fired under.
 */
export function evaluateHlAutoRule(
  r: Pick<HlAutoRecord, 'terms' | 'expiresAt'>,
  facts: { now: number; markPx: number | null; firesDone: number; firedKeys: readonly string[] },
): HlAutoVerdict {
  const t = r.terms
  const periodKey = hlAutoPeriodKey(t, facts.now)
  if (facts.now >= r.expiresAt) return { due: false, expired: true, periodKey, reason: `The rule expired on ${new Date(r.expiresAt).toISOString()}.` }
  if (facts.firesDone >= t.times) return { due: false, expired: false, periodKey, reason: `All ${t.times} ${t.times === 1 ? 'trade' : 'trades'} are done.` }
  if (facts.firedKeys.includes(periodKey)) {
    return { due: false, expired: false, periodKey, reason: t.kind === 'price' ? 'Already fired.' : `Already traded this ${t.period} (${periodKey}).` }
  }
  if (t.kind === 'schedule') return { due: true, expired: false, periodKey, reason: `Due: no trade yet this ${t.period} (${periodKey}), ${facts.firesDone} of ${t.times} done.` }
  const mark = facts.markPx
  if (mark === null || !Number.isFinite(mark) || mark <= 0) return { due: false, expired: false, periodKey, reason: `The ${t.coin} mark could not be read.` }
  const trigger = t.triggerPx as number
  const due = t.direction === 'falls' ? mark <= trigger : t.direction === 'rises' ? mark >= trigger : false
  return {
    due,
    expired: false,
    periodKey,
    reason: `${t.coin} mark ${hlNum(mark)} vs ${t.direction === 'falls' ? 'at or below' : 'at or above'} ${hlNum(trigger)}: ${due ? 'fired' : 'watching'}.`,
  }
}

// ── The order request ──────────────────────────────────────────────────────

/** The order layer's own intent for one fire. Notional in, never units: the
 *  size is derived from the live price and rounded DOWN. */
export function hlAutoOrderIntent(t: HlAutoTerms, sizeUnits?: number): HlOrderIntent {
  return { kind: 'open', coin: t.coin, isBuy: t.side === 'long', notionalUsd: t.usd, ...(sizeUnits !== undefined ? { sizeUnits } : {}), ...(t.leverage ? { leverage: t.leverage } : {}) }
}

/** The price a fire's size is cut at: the limit price of a BUY at this mark
 *  (the mark plus the order layer's slippage, formatted exactly as the order
 *  layer formats it). Sizing there, not at the mark, is what makes "$X at
 *  most" true for a buy that fills at its limit. A sell is sized at the same
 *  price, so it is never larger than the buy would be. */
export function hlAutoSizingPx(markPx: number, szDecimals: number): number {
  return Number(formatPx(markPx * (1 + HL_EXEC_SLIPPAGE_BPS / 10_000), szDecimals))
}

// ── The facts a fire is judged on (read by the I/O half, never chosen) ─────

export interface HlAutoMarket {
  /** The venue's own name. */
  coin: string
  /** Row in the MAIN book's universe: also the asset id. */
  assetIndex: number
  szDecimals: number
  maxLeverage: number
  onlyIsolated: boolean
  delisted: boolean
  /** The venue's mark price (what a trigger is judged on). */
  markPx: number | null
  /** The book's mid. The order is NOT priced from it; it must sit close to
   *  the mark and the oracle price or the rule waits. */
  midPx: number | null
  oraclePx: number | null
  /** The venue's 24h notional volume, in dollars. */
  dayVolumeUsd: number | null
}

export interface HlAutoAccount {
  /** Collateral available to trade (hlCollateralUsd's rule); null = unread. */
  collateralUsd: number | null
  /** The account's leverage setting on this market; null = unread. */
  accountLeverage: { type: 'cross' | 'isolated'; value: number } | null
  /** The builder fee already approved for the treasury, tenths of a bp. */
  approvedBuilderFeeTenthBps: number | null
  /** The account's signed position on this market right now (0 = flat);
   *  null = unread, and an unread position refuses the fire. */
  positionSzi: number | null
}

export interface HlAutoFireFacts {
  now: number
  /** The network this server trades on. */
  network: HlAutoNetwork
  /** The database claim for this period was won by THIS sweep. */
  claimWon: boolean
  /** The wallet's kill switch: true when ANY of its spend grants is frozen,
   *  expired or not, until someone thaws it. */
  killSwitchPaused: boolean
  /** Does a Guardian policy (a stop or a target, armed or paused) already
   *  exist on this coin for this wallet? null = unread. Read, and judged,
   *  only for a rule that carries a stop. */
  guardianPolicyOnCoin?: boolean | null
  /** The wallet's delegation row, or null when there is none. */
  delegation: { status: string; expiresAt: number | null; network: string } | null
  market: HlAutoMarket | null
  account: HlAutoAccount | null
  /** Auto-trade notional this wallet already fired this UTC day, this fire excluded. */
  spentTodayUsd: number
  firesDone: number
  firedKeys: readonly string[]
  /** Whether the order may carry the builder fee (the order layer's rule:
   *  the treasury is eligible AND this wallet already approved the cap). */
  builderFee: boolean
}

export interface HlAutoPlan {
  ok: boolean
  /** First failed block check, as `id`. Null when ok. */
  refusal: { code: string; note: string } | null
  verdict: HlAutoVerdict
  /** The leverage the fire trades at (rule's, else the account's). */
  leverage: number | null
  leverageAction: HlWireLeverageAction | null
  order: HlWireOrderAction | null
  report: GuardrailReport
}

const pctApart = (a: number, b: number) => (Math.abs(a - b) / b) * 100

/**
 * Build one fire and judge it. Independent of the trigger loop: it re-checks
 * the finished action against the rule, the live market and the account, and
 * fails closed on anything it could not read. Nothing here is asynchronous
 * and nothing here talks to anyone; `consentOk` is verifyHlAutoConsent's
 * answer for this same record.
 */
export function planHlAutoFire(r: HlAutoRecord, consent: { ok: boolean; note: string }, f: HlAutoFireFacts): HlAutoPlan {
  const t = r.terms
  const checks: GuardrailCheck[] = []
  const block = (id: string, ok: boolean, okNote: string, badNote: string) => checks.push({ id, level: 'block', ok, note: ok ? okNote : badNote })
  const m = f.market
  const a = f.account

  block('consent', consent.ok, consent.note, consent.note)
  const termsProblem = hlAutoTermsProblem(t, m ? { maxLeverage: m.maxLeverage } : null)
  block('terms', termsProblem === null, 'The rule is inside every limit.', termsProblem ?? '')
  const windowProblem = hlAutoWindowProblem(r, f.now, { fresh: false })
  block('window', windowProblem === null, `Signed ${new Date(r.issuedAt).toISOString()}, ends ${new Date(r.expiresAt).toISOString()}.`, windowProblem ?? '')
  block('unexpired', f.now < r.expiresAt, 'Not expired.', `The rule expired on ${new Date(r.expiresAt).toISOString()}.`)
  block('mode', r.mode === 'practice' || r.mode === 'live', `Signed as ${r.mode}.`, 'The rule names no mode.')
  block('network', r.network === f.network, `Signed for ${r.network}.`, `The rule was signed for ${r.network}; this server trades on ${f.network}.`)
  block('single-fire', f.claimWon, 'This sweep owns this fire.', 'Another sweep already claimed this fire.')
  block('kill-switch', !f.killSwitchPaused, 'Kill switch clear.', 'Your kill switch is on, so auto trades stand down.')
  const d = f.delegation
  const delegationOk = !!d && d.status === 'active' && d.network === f.network && (d.expiresAt === null || d.expiresAt > f.now)
  block(
    'delegation',
    delegationOk,
    'The agent is approved and unexpired.',
    !d ? 'Trading is not enabled for this wallet (no approved agent).' : d.network !== f.network ? 'The approved agent belongs to the other network.' : d.status !== 'active' ? `The agent approval is ${d.status}.` : 'The agent approval has expired. Enable trading again.',
  )
  block('fires-left', f.firesDone < t.times, `${f.firesDone} of ${t.times} done.`, `All ${t.times} ${t.times === 1 ? 'trade' : 'trades'} are done.`)

  const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
  const pricesRead = !!m && finite(m.markPx) && finite(m.midPx) && finite(m.oraclePx)
  block('mark-read', pricesRead, m ? `${m.coin} mark ${m.markPx}, mid ${m.midPx}, oracle ${m.oraclePx}.` : '', `The ${t.coin} mark could not be read.`)
  block(
    'main-book',
    !!m && !m.delisted && !m.coin.includes(':') && Number.isInteger(m.assetIndex) && m.assetIndex >= 0 && m.assetIndex < 10_000 && m.coin === t.coin,
    'A live market on the main book.',
    `${t.coin} is not a live market on the main Hyperliquid book.`,
  )
  const fenceOk =
    pricesRead &&
    pctApart(m!.markPx as number, m!.oraclePx as number) <= HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT &&
    pctApart(m!.midPx as number, m!.oraclePx as number) <= HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT
  block(
    'oracle-fence',
    fenceOk,
    `Mark and mid are within ${HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT}% of the oracle price.`,
    pricesRead
      ? `The ${t.coin} mark (${m!.markPx}) or mid (${m!.midPx}) is more than ${HL_AUTO_ORACLE_MAX_DIVERGENCE_PCT}% from the oracle price (${m!.oraclePx}). Waiting for them to agree.`
      : 'The oracle price could not be compared.',
  )
  const markMidOk = pricesRead && pctApart(m!.midPx as number, m!.markPx as number) <= HL_AUTO_MARK_MID_MAX_PCT
  block(
    'mark-mid',
    markMidOk,
    `The book's mid is within ${HL_AUTO_MARK_MID_MAX_PCT}% of the mark the order is priced from.`,
    pricesRead
      ? `The ${t.coin} mid (${m!.midPx}) is more than ${HL_AUTO_MARK_MID_MAX_PCT}% from the mark (${m!.markPx}) the order is priced from. Waiting for the book to settle.`
      : 'The mid could not be compared with the mark.',
  )
  const volOk = !!m && typeof m.dayVolumeUsd === 'number' && Number.isFinite(m.dayVolumeUsd) && m.dayVolumeUsd >= HL_AUTO_MIN_DAY_VOLUME_USD
  block('volume', volOk, `${t.coin} traded ${usdWords(Math.round(m?.dayVolumeUsd ?? 0))} today.`, `${t.coin} traded less than ${usdWords(HL_AUTO_MIN_DAY_VOLUME_USD)} today (or its volume could not be read).`)

  const verdict = evaluateHlAutoRule(r, { now: f.now, markPx: m?.markPx ?? null, firesDone: f.firesDone, firedKeys: f.firedKeys })
  block('condition-live', verdict.due, verdict.reason, verdict.reason)

  block('account-read', !!a && typeof a.collateralUsd === 'number' && Number.isFinite(a.collateralUsd), 'Account read.', 'The Hyperliquid account could not be read.')
  // What the account already holds on this market. A rule OPENS: it never
  // trades against a position on the other side (that would shrink it, not
  // open anything), and it never trades blind to one it could not read.
  const szi = a && typeof a.positionSzi === 'number' && Number.isFinite(a.positionSzi) ? a.positionSzi : null
  block('position-read', szi !== null, szi === 0 ? `No ${t.coin} position open.` : `Holds ${szi} ${t.coin}.`, `Your ${t.coin} position could not be read.`)
  const oppositeHeld = szi !== null && (t.side === 'long' ? szi < 0 : szi > 0)
  block(
    'no-opposite',
    szi !== null && !oppositeHeld,
    `No ${t.side === 'long' ? 'short' : 'long'} on ${t.coin} to trade against.`,
    szi === null ? `Your ${t.coin} position could not be read.` : `You hold a ${t.side === 'long' ? 'short' : 'long'} on ${t.coin}. An auto ${t.side} would shrink it instead of opening a position, so the rule waits.`,
  )
  if (t.stopPct !== null) {
    // The stop is armed on the WHOLE position on that coin. So a rule with a
    // stop trades only into a flat market with no Guardian policy of the
    // owner's on it: it can never stretch over, overwrite or resume theirs.
    const policy = f.guardianPolicyOnCoin
    block(
      'stop-clear',
      szi === 0 && policy === false,
      `No ${t.coin} position and no Guardian stop or target on ${t.coin}: the stop will cover this trade only.`,
      szi === null
        ? `Your ${t.coin} position could not be read, so the stop cannot be promised.`
        : szi !== 0
          ? `You already hold a ${t.coin} position. A rule with a stop trades only when you hold none, so its stop never covers a position of your own.`
          : policy === true
            ? `You already have a Guardian stop or target on ${t.coin}. A rule with a stop never changes it, so the rule waits.`
            : `Your Guardian stops on ${t.coin} could not be read.`,
    )
  }
  // The leverage this fire trades at. A rule that names one sets it. A rule
  // that names none trades at the account's setting on this market, and when
  // that is above the cap it LOWERS it to the cap first (the consent text
  // says so). It never raises anything, never guesses an unread setting, and
  // never changes the margin mode to get there.
  const cap = Math.min(HL_AUTO_MAX_LEVERAGE, m?.maxLeverage ?? HL_AUTO_MAX_LEVERAGE)
  const acct = a?.accountLeverage ?? null
  const wantMode = m?.onlyIsolated ? 'isolated' : 'cross'
  let leverage: number | null = null
  let setLeverage: number | null = null
  let leverageBad = ''
  if (t.leverage !== null) {
    // A named leverage is set only on an account whose margin mode on this
    // market is already the one the update would carry. An unread setting or
    // a different mode refuses: an update never switches cross and isolated.
    leverage = t.leverage
    if (!acct) {
      leverageBad = `Your leverage setting on ${t.coin} could not be read, so the rule cannot set ${t.leverage}x without risking a change of margin mode.`
    } else if (acct.type !== wantMode) {
      leverageBad = `Your ${t.coin} margin is ${acct.type}. Setting ${t.leverage}x here would switch it to ${wantMode}, and an auto trade does not change your margin mode.`
    } else if (acct.value !== t.leverage) {
      setLeverage = t.leverage
    }
  } else if (!acct) {
    leverageBad = `Your leverage setting on ${t.coin} could not be read, and the rule names none.`
  } else if (acct.value <= cap) {
    leverage = acct.value
  } else if (acct.type !== wantMode) {
    leverageBad = `Your ${t.coin} margin is ${acct.type} at ${acct.value}x. An auto trade goes no higher than ${cap}x and does not change your margin mode: lower it on Hyperliquid, or name a leverage in the rule.`
  } else {
    leverage = cap
    setLeverage = cap
  }
  block(
    'leverage',
    !leverageBad && leverage !== null && Number.isInteger(leverage) && leverage >= 1 && leverage <= cap,
    setLeverage !== null && t.leverage === null ? `Your account is at ${acct?.value}x on ${t.coin}; the rule lowers it to ${cap}x first.` : `Trades at ${leverage}x (limit ${cap}x).`,
    leverageBad || `${leverage}x is outside what an auto trade may use on ${t.coin} (1x to ${cap}x).`,
  )
  const dayTotal = Number((f.spentTodayUsd + t.usd).toFixed(2))
  block(
    'daily-cap',
    Number.isFinite(f.spentTodayUsd) && f.spentTodayUsd >= 0 && dayTotal <= HL_AUTO_DAILY_CAP_USD,
    `${usdWords(dayTotal)} of auto trades today with this one (limit ${usdWords(HL_AUTO_DAILY_CAP_USD)}).`,
    `Auto trades on this wallet already opened ${usdWords(f.spentTodayUsd)} today; this one would pass the ${usdWords(HL_AUTO_DAILY_CAP_USD)} daily limit.`,
  )
  const margin = leverage ? t.usd / leverage : t.usd
  const collateral = a?.collateralUsd ?? 0
  block(
    'margin',
    !!a && typeof a.collateralUsd === 'number' && collateral >= margin,
    `${usdWords(Number(collateral.toFixed(2)))} free covers the ${usdWords(Number(margin.toFixed(2)))} margin.`,
    `Free collateral (${usdWords(Number(collateral.toFixed(2)))}) does not cover the ${usdWords(Number(margin.toFixed(2)))} margin.`,
  )

  // The build: the order layer's own builder, from the rule's terms and the
  // live market only. A throw is a refusal.
  let order: HlWireOrderAction | null = null
  let leverageAction: HlWireLeverageAction | null = null
  let notional: number | null = null
  if (m && pricesRead) {
    // Priced from the MARK (what the signed text says), sized at the limit
    // price of a buy so the dollars named are a ceiling, not a midpoint.
    const mark = m.markPx as number
    const sizingPx = hlAutoSizingPx(mark, m.szDecimals)
    const intent = hlAutoOrderIntent({ ...t, coin: m.coin }, t.usd / sizingPx)
    const snap: HlMarketSnapshot = {
      assetIndex: m.assetIndex,
      coin: m.coin,
      dex: null,
      dexIndex: null,
      localIndex: m.assetIndex,
      ...(m.onlyIsolated ? { marginMode: 'isolated' as const } : {}),
      szDecimals: m.szDecimals,
      markPx: mark,
      positionSzi: szi ?? 0,
      maxLeverage: m.maxLeverage,
      accountLeverage: a?.accountLeverage ?? null,
      approvedBuilderFeeTenthBps: a?.approvedBuilderFeeTenthBps ?? null,
    }
    try {
      order = buildHlOrderAction(intent, snap, { builderFee: f.builderFee })
      if (setLeverage !== null && !leverageBad) leverageAction = buildHlLeverageAction({ ...intent, leverage: setLeverage }, snap)
      block('build', true, 'Built by the order layer from the rule and the live market.', '')
    } catch (e) {
      order = null
      leverageAction = null
      block('build', false, '', `The order could not be built: ${(e as Error).message}`)
    }
    if (order) {
      const inner = guardHlExecBuild(intent, order, {
        markPx: mark,
        assetIndex: m.assetIndex,
        dex: null,
        withdrawableUsd: collateral,
        positionSzi: szi ?? 0,
        szDecimals: m.szDecimals,
        isTestnet: f.network === 'Testnet',
      })
      for (const c of inner.checks) checks.push({ ...c, id: `order:${c.id}`, level: c.id === 'margin' ? 'warn' : c.level })
      notional = inner.valueUsd
      const o = order.orders.length === 1 ? order.orders[0] : null
      block('opens-only', !!o && o.r === false && o.b === (t.side === 'long'), `Opens the ${t.side} the rule names.`, 'The order is not a plain open of the side the rule names.')
      // The ceiling is judged where the order can fill worst: a buy at its
      // own limit price, a sell at the same distance above the mark.
      const atWorst = o ? Number((Number(o.s) * Math.max(Number(o.p), sizingPx)).toFixed(2)) : null
      block(
        'size-capped',
        notional !== null && notional > 0 && atWorst !== null && atWorst <= t.usd && atWorst <= HL_AUTO_MAX_USD,
        `About ${usdWords(notional ?? 0)} at the mark and ${usdWords(atWorst ?? 0)} at the limit: at most the ${usdWords(t.usd)} the rule names.`,
        `The order would be ${usdWords(atWorst ?? 0)} at its limit, more than the ${usdWords(t.usd)} the rule names.`,
      )
      const limitOff = o ? pctApart(Number(o.p), mark) : Infinity
      block('priced-from-mark', limitOff <= HL_EXEC_SLIPPAGE_BPS / 100 + 0.01, `Limit ${o?.p} is within ${HL_EXEC_SLIPPAGE_BPS / 100}% of the mark ${mark}.`, `Limit ${o?.p} is more than ${HL_EXEC_SLIPPAGE_BPS / 100}% from the mark ${mark}.`)
      block(
        'fee-capped',
        order.builder === undefined || (Number.isInteger(order.builder.f) && order.builder.f > 0 && order.builder.f <= HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS),
        order.builder ? `Carries a builder fee of ${order.builder.f / 1000}%, inside the ${HL_AUTO_MAX_BUILDER_FEE_TENTH_BPS / 1000}% the rule names.` : 'Carries no Pantessa fee.',
        'The order carries a builder fee above what the rule names.',
      )
    }
    if (leverageAction) {
      const lev = guardHlLeverageBuild({ ...intent, leverage: setLeverage ?? undefined }, leverageAction, { assetIndex: m.assetIndex, maxLeverage: m.maxLeverage, dex: null, ...(m.onlyIsolated ? { marginMode: 'isolated' as const } : {}) })
      for (const c of lev.checks) checks.push(c)
      block('mode-kept', !!acct && leverageAction.isCross === (acct.type === 'cross'), `Stays ${acct?.type} margin.`, 'The leverage update would change the margin mode.')
      block('lev-capped', leverageAction.leverage === (t.leverage ?? cap) && leverageAction.leverage <= cap && leverageAction.leverage === leverage, `Sets ${leverageAction.leverage}x: ${t.leverage ? "the rule's own" : 'the limit, down from the account setting'}.`, 'The leverage update is not what the rule allows.')
    }
  } else {
    block('build', false, '', 'Nothing was built: the market could not be read.')
  }

  const report = buildReport(notional, checks)
  const bad = checks.find((c) => !c.ok && c.level === 'block')
  return { ok: report.ok && !!order, refusal: bad ? { code: bad.id, note: bad.note } : null, verdict, leverage, leverageAction, order, report }
}

// ── The fire: one path, one branch at the submit line ──────────────────────

/** What the injected submit function is handed: exactly the guarded actions. */
export interface HlAutoSubmitInput {
  wallet: string
  leverageAction: HlWireLeverageAction | null
  order: HlWireOrderAction
}

export type HlAutoSubmitResult =
  | { status: 'filled'; totalSz: string; avgPx: string; oid: number | null; raw: unknown }
  | { status: 'unfilled'; error: string; raw: unknown }

export type HlAutoSubmit = (input: HlAutoSubmitInput) => Promise<HlAutoSubmitResult>

export type HlAutoFireOutcome =
  | { kind: 'refused'; plan: HlAutoPlan }
  | { kind: 'practice'; mode: 'practice'; plan: HlAutoPlan; valueUsd: number }
  | { kind: 'filled'; mode: 'live'; plan: HlAutoPlan; valueUsd: number; result: Extract<HlAutoSubmitResult, { status: 'filled' }> }
  | { kind: 'unfilled'; mode: 'live'; plan: HlAutoPlan; result: Extract<HlAutoSubmitResult, { status: 'unfilled' }> }

/**
 * Carry out one fire. The signature is recovered, the action is built and
 * guarded, and only then does the path reach its ONE branch: in practice mode
 * it returns what it would have sent and `submit` is never called; live, it
 * hands `submit` exactly the actions the guard approved. `live` is a fact
 * handed in by the caller (lib/hl-auto-store hlAutoLive), not read here, and
 * it is not enough on its own: the rule itself must have been signed as live.
 */
export async function fireHlAutoRule(r: HlAutoRecord, f: HlAutoFireFacts, live: boolean, submit: HlAutoSubmit): Promise<HlAutoFireOutcome> {
  const consent = await verifyHlAutoConsent(r)
  const plan = planHlAutoFire(r, consent, f)
  if (!plan.ok || !plan.order) return { kind: 'refused', plan }
  const valueUsd = plan.report.valueUsd ?? 0
  // THE branch. Live needs both: the server's switch AND a rule the wallet
  // signed as live. Everything above ran identically either way.
  if (!(live === true && r.mode === 'live')) return { kind: 'practice', mode: 'practice', plan, valueUsd }
  const result = await submit({ wallet: r.wallet.toLowerCase(), leverageAction: plan.leverageAction, order: plan.order })
  if (result.status === 'filled') {
    const filledUsd = Number((Number(result.totalSz) * Number(result.avgPx)).toFixed(2))
    return { kind: 'filled', mode: 'live', plan, valueUsd: Number.isFinite(filledUsd) && filledUsd > 0 ? filledUsd : valueUsd, result }
  }
  return { kind: 'unfilled', mode: 'live', plan, result }
}

// ── How a rule reads in the panel ──────────────────────────────────────────

export type HlAutoStatus = 'armed' | 'paused' | 'firing' | 'done' | 'expired' | 'error' | 'deleted'

/** The state word a trader sees. `lastCode` is the last refusal's check id. */
export function hlAutoStateWord(row: { status: string; expiresAt: number; firesDone: number; times: number; lastCode: string | null }, now: number): { word: string; tone: 'watching' | 'quiet' | 'refused' | 'done' } {
  if (row.status === 'paused') return { word: 'Paused', tone: 'quiet' }
  if (row.status === 'done') return { word: row.times === 1 ? 'Fired' : `Done, ${row.firesDone} of ${row.times}`, tone: 'done' }
  if (row.status === 'expired' || (row.status === 'armed' && now >= row.expiresAt)) return { word: 'Expired', tone: 'quiet' }
  if (row.status === 'error') return { word: 'Stopped', tone: 'refused' }
  if (row.status === 'firing') return { word: 'Trading now', tone: 'watching' }
  if (row.lastCode) return { word: 'Held back', tone: 'refused' }
  return { word: row.times > 1 ? `Watching, ${row.firesDone} of ${row.times} done` : 'Watching', tone: 'watching' }
}
