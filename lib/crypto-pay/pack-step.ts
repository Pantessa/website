// lib/crypto-pay/pack-step.ts — the answer pack as the last step of a job (2026-12-17).
//
// A wallet that is short of USDC on Base is offered the swap that covers the pack. That swap used to be the whole
// errand: it landed, and the person went back and pressed pay. Nate, 2026-12-17: "don't just stop at the swap, finish
// the entire job." So the sentence the page writes is now a JOB (lib/jobs): the swap, its settlement wait, and then
// this step, the $10 payment for the pack.
//
// What the step is: a `sign` step whose artifact says WHAT is paid (the token, its chain, the price) so the runner's
// affordability gate can hold it back until the wallet really has the money, and so the card can draw the pay
// button. It carries NO payee and nothing to sign. The button is components/PayWithUsdc, the same one /pricing
// draws: it asks POST /api/x402/answers for the price, and the server names the amount and where it goes.
//
// What finishes the step: the payment's own row in crypto_payments (lib/crypto-pay/store), read by the runner. The
// browser saying "paid" finishes nothing.
//
// Pure and client-safe: words, shapes and one strict reader. The way back to the page that asked (the scan the
// answers are for) is a small browser record at the foot of this file.
import { safeBackPath } from '@/lib/pricing-return'
import { PAY_TOKENS, packProduct, usdToAtomic, type PaySymbol } from './spec'

/** The job builder id of the pay step (lib/jobs compiles it, lib/jobs-runner builds and settles it). */
export const PACK_STEP_BUILDER = 'native-answers-pack'

/** Where each token is paid, in the words a sentence uses. One chain per token, by design (lib/crypto-pay/spec). */
const PACK_CHAIN: Record<PaySymbol, string> = { USDC: 'Base', USDT: 'Arbitrum' }

const count = (n: number): string => n.toLocaleString('en-US')

/** "buy 1,000 answers with USDC on Base": the segment the pay door appends to its swap sentence. */
export function packSegment(token: PaySymbol): string {
  return `buy ${count(packProduct().answers)} answers with ${token} on ${PACK_CHAIN[token]}`
}

/** The whole ask: the swap, then the pack. `null` when the pack is not paid in this token on this chain. */
export function packJobAsk(swapAsk: string, token: string, chainName: string): string | null {
  if ((token !== 'USDC' && token !== 'USDT') || PACK_CHAIN[token] !== chainName) return null
  return `${swapAsk}, then ${packSegment(token)}`
}

/** The step's title on the job card. */
export function packStepTitle(token: PaySymbol): string {
  const pack = packProduct()
  return `Pay $${pack.usd} in ${token} on ${PACK_CHAIN[token]} for ${count(pack.answers)} answers`
}

// "buy 1,000 answers", "buy more credits with USDC", "pay for the answer pack with USDT on Arbitrum". Anchored on the
// whole segment: a segment that merely contains the word is somebody else's.
const PACK_SEG_RE =
  /^(?:buy|purchase|get|pay for|top up)\s+(?:(?:the|an?|my|me)\s+)?(?:(more|\d[\d,]*k?)\s+)?(?:(?:ai|pantessa)\s+)?(?:answers?|credits?)(?:\s+pack)?(?:\s+(?:with|in|using)\s+(usdc|usdt))?(?:\s+on\s+([a-z]+(?:\s+one)?))?[.!]?$/i

/**
 * Read one job segment as "buy the pack". null: not this. A problem: it is this, said in a way that cannot be built
 * (a count that is not the pack's, a token on a chain it is not paid on).
 */
export function parsePackSegment(segment: string): { token: PaySymbol } | { problem: string } | null {
  if (typeof segment !== 'string' || segment.length > 120) return null
  const m = segment.trim().match(PACK_SEG_RE)
  if (!m) return null
  const pack = packProduct()
  const said = (m[1] ?? '').toLowerCase()
  if (said && said !== 'more') {
    const n = said.endsWith('k') ? Number(said.slice(0, -1).replace(/,/g, '')) * 1000 : Number(said.replace(/,/g, ''))
    if (n !== pack.answers) return { problem: `Answers are sold as one pack: ${count(pack.answers)} for $${pack.usd}. Say "buy ${count(pack.answers)} answers".` }
  }
  const token: PaySymbol = (m[2] ?? 'usdc').toLowerCase() === 'usdt' ? 'USDT' : 'USDC'
  const chain = (m[3] ?? '').toLowerCase().replace(/\s+one$/, '')
  if (chain && chain !== PACK_CHAIN[token].toLowerCase()) return { problem: `Answers are paid for in USDC on Base or USDT on Arbitrum, not ${token} on ${m[3]}.` }
  return { token }
}

/** What the step's artifact says: what is paid, never to whom. */
export interface PackStepArtifact {
  token: PaySymbol
  chainId: number
  chainName: string
  /** The pay token's own contract on that chain. */
  asset: string
  /** The price in the token's atomic units (six decimals). */
  atoms: string
  priceUsd: number
  answers: number
}

/** Build the artifact for a token on a network this server takes it on (lib/crypto-pay/doors payOptions). Pure. */
export function packStepArtifact(token: PaySymbol, network: string): PackStepArtifact | null {
  const t = PAY_TOKENS.find((x) => x.symbol === token && x.network === network)
  if (!t) return null
  const pack = packProduct()
  return { token, chainId: t.chainId, chainName: t.chainName, asset: t.address, atoms: usdToAtomic(pack.usd), priceUsd: pack.usd, answers: pack.answers }
}

/**
 * The pay step inside a job step's artifact, or null. Strict: the token must be one of ours ON its own contract and
 * chain, and the figures must be the pack's. A row that says anything else draws no button.
 */
export function answersPackOf(artifact: unknown): PackStepArtifact | null {
  const a = (artifact as { answersPack?: unknown } | null)?.answersPack
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null
  const p = a as Record<string, unknown>
  const t = PAY_TOKENS.find((x) => x.symbol === p.token && x.chainId === p.chainId && typeof p.asset === 'string' && x.address.toLowerCase() === p.asset.toLowerCase())
  if (!t) return null
  const pack = packProduct()
  if (p.atoms !== usdToAtomic(pack.usd) || p.priceUsd !== pack.usd || p.answers !== pack.answers) return null
  return { token: t.symbol, chainId: t.chainId, chainName: t.chainName, asset: t.address, atoms: usdToAtomic(pack.usd), priceUsd: pack.usd, answers: pack.answers }
}

// ── The way back ─────────────────────────────────────────────────────────
// The pack is usually bought FOR something: a scan on /x/<handle>/<SYMBOL>. The pricing page knows that page
// (lib/pricing-return); the chat that runs the job does not. So the press leaves a note in this browser: which wallet
// pressed and where it came from. The job card reads it under a paid pack step and offers the link. It is only a
// link: an unsafe path is never written or read, and it names no amount and no payee.

export interface PackReturn {
  v: 1
  /** The wallet that pressed, lower-cased. */
  address: string
  at: number
  href: string
  label: string
}

export const PACK_RETURN_KEY = 'pantessa.pack-return.v1'
/** A job lives a week at most; a way back older than a day is to a page the person has long left. */
export const PACK_RETURN_TTL_MS = 24 * 60 * 60_000

const ADDR = /^0x[0-9a-fA-F]{40}$/

export function newPackReturn(i: { address: string; backHref?: string | null; backLabel?: string | null }, now: number = Date.now()): PackReturn | null {
  if (!ADDR.test(i.address)) return null
  const href = safeBackPath(i.backHref ?? null)
  if (!href) return null
  const label = (i.backLabel ?? '').trim().slice(0, 80) || 'Go back'
  return { v: 1, address: i.address.toLowerCase(), at: now, href, label }
}

export function parsePackReturn(raw: string | null, now: number = Date.now()): PackReturn | null {
  if (!raw || raw.length > 1000) return null
  let o: unknown
  try {
    o = JSON.parse(raw)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const r = o as Record<string, unknown>
  if (r.v !== 1 || typeof r.address !== 'string' || typeof r.at !== 'number' || typeof r.href !== 'string' || typeof r.label !== 'string') return null
  if (!Number.isFinite(r.at) || r.at > now + 60_000 || now - r.at > PACK_RETURN_TTL_MS) return null
  return newPackReturn({ address: r.address, backHref: r.href, backLabel: r.label }, r.at)
}

/** Leave the way back for this wallet. A press with no safe way back clears an older one: it would point at the wrong page. */
export function savePackReturn(i: { address: string; backHref?: string | null; backLabel?: string | null }): void {
  try {
    const rec = newPackReturn(i)
    if (rec) window.localStorage.setItem(PACK_RETURN_KEY, JSON.stringify(rec))
    else window.localStorage.removeItem(PACK_RETURN_KEY)
  } catch {
    // No storage: there is simply no link back.
  }
}

/** The way back for this wallet, or null. */
export function readPackReturn(address: string | null | undefined): PackReturn | null {
  if (!address) return null
  try {
    const rec = parsePackReturn(window.localStorage.getItem(PACK_RETURN_KEY))
    return rec && rec.address === address.toLowerCase() ? rec : null
  } catch {
    return null
  }
}

export function clearPackReturn(): void {
  try {
    window.localStorage.removeItem(PACK_RETURN_KEY)
  } catch {
    // Nothing to clear.
  }
}
