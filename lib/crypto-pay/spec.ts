// lib/crypto-pay/spec.ts — paying for answers with crypto: the constants and the pure arithmetic (2026-12-15).
//
// THE MODEL. Pantessa's credit is the answer (lib/billing, table credit_ledger). Stripe fills that ledger; this folder
// is the second way to fill it. Two doors, one ledger:
//   · USDC through x402 (accept.ts): a wallet signs one EIP-3009 authorization, a facilitator settles it on Base, and
//     the answers are granted to THE WALLET THAT PAID. A person presses "Pay with USDC" on /pricing; an agent calls
//     POST /api/x402/answers or POST /api/x402/scan, or the same two as MCP tools at /api/x402/mcp.
//   · TESSA burned on-chain (tessa.ts): 1 TESSA is 1 answer. A burn's log is read and granted once.
// Nothing here holds anyone's money. The pay-to address is the treasury's, and it is never defaulted: with
// CREDITS_PAY_TO unset the door is closed and says so.
//
// Pure and client-safe: no Node imports, no database. The pricing page reads the pack from here.
import { ANSWER_PACK } from '@/lib/plans'

/** Env names, in one place. */
export const CRYPTO_PAY_ENV = {
  /** The address USDC is paid to. No default, ever: unset means the door is closed. */
  payTo: 'CREDITS_PAY_TO',
  /** 'base' (default) or 'base-sepolia'. */
  network: 'CREDITS_X402_NETWORK',
  /** '1' swaps the facilitator for a local double that checks the signature and moves no money. Never on a Vercel deployment. */
  fake: 'CREDITS_X402_FAKE',
  /** The deployed TESSA contract. Unset: the burn door is closed. */
  tessaToken: 'TESSA_TOKEN_ADDRESS',
  /** The chain TESSA lives on: 8453 (default) or 84532. */
  tessaChain: 'TESSA_CHAIN_ID',
} as const

type Env = Record<string, string | undefined>

export type CryptoNetwork = 'eip155:8453' | 'eip155:84532'
const NETWORK_BY_NAME: Record<string, CryptoNetwork> = { base: 'eip155:8453', 'base-sepolia': 'eip155:84532', 'eip155:8453': 'eip155:8453', 'eip155:84532': 'eip155:84532' }

/** The x402 network payments settle on. Anything unrecognised reads as Base mainnet's name, never a guess at another chain. */
export function networkOf(env: Env = process.env): CryptoNetwork {
  return NETWORK_BY_NAME[(env[CRYPTO_PAY_ENV.network] ?? 'base').trim().toLowerCase()] ?? 'eip155:8453'
}

export function chainIdOf(network: string): number {
  return Number(network.split(':')[1])
}

/** A Vercel deployment, production or preview. A preview can share production's database, so both count. */
const onVercel = (env: Env): boolean => !!env.VERCEL || env.VERCEL_ENV === 'production'

/**
 * THE one fence for the payment double. Off on every Vercel deployment, production and preview alike, whatever the
 * env says (the same rule as lib/called-it/spec fakeModeOn). And off wherever a real pay-to address is set (review
 * 2026-12-15): the double and a real door never share a server, so a stray switch cannot hand out answers for nothing
 * beside real payments.
 */
export function fakePayOn(env: Env = process.env): boolean {
  return env[CRYPTO_PAY_ENV.fake] === '1' && !onVercel(env) && !(env[CRYPTO_PAY_ENV.payTo] ?? '').trim()
}

/**
 * Testnet USDC is free from a faucet and the answers it buys are real, so Base Sepolia is a LOCAL drill only: never
 * on a Vercel deployment (review 2026-12-15).
 */
export function testnetAllowed(env: Env = process.env): boolean {
  return !onVercel(env)
}

/** The longest a payment authorization may stay valid, from now. A signature good for a day is a signature left lying around. */
export const MAX_VALID_FOR_SECONDS = 900

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/
/** Where the double "pays". Nothing is ever sent: the double moves no money. */
export const FAKE_PAY_TO = '0x000000000000000000000000000000000000dEaD' as const

/** The address USDC is paid to, or null when the door is closed. Never a fallback on a real deployment. */
export function payToOf(env: Env = process.env): `0x${string}` | null {
  const raw = (env[CRYPTO_PAY_ENV.payTo] ?? '').trim()
  if (ADDR_RE.test(raw)) return raw as `0x${string}`
  return fakePayOn(env) ? FAKE_PAY_TO : null
}

// ── What is sold ─────────────────────────────────────────────────────────

/** What one answer costs in dollars at the pack rate. The only price there is: every crypto product is a multiple of it. */
export const USD_PER_ANSWER = ANSWER_PACK.priceUsd / ANSWER_PACK.answers

export interface CryptoProduct {
  /** 'pack': the same 1,000 answers Stripe sells. 'scan': exactly the answers one Called it scan costs. */
  id: 'pack' | 'scan'
  answers: number
  /** Dollars, to the cent. */
  usd: number
}

/** The answer pack, at Stripe's price. */
export function packProduct(): CryptoProduct {
  return { id: 'pack', answers: ANSWER_PACK.answers, usd: ANSWER_PACK.priceUsd }
}

/** The answers one scan costs, at the pack's rate, rounded UP to the cent (a price never rounds in the buyer's disfavour by more than a cent, and never to nothing). */
export function scanProductFor(scanAnswers: number): CryptoProduct {
  const answers = Math.max(1, Math.floor(scanAnswers))
  // Work in hundredths of a cent so 100 × 0.01 is exactly 100 cents, never 99.999…
  const cents = Math.max(1, Math.ceil(Math.round(answers * USD_PER_ANSWER * 10_000) / 100))
  return { id: 'scan', answers, usd: cents / 100 }
}

/** Dollars as USDC's 6-decimal atomic units, as a string. */
export function usdToAtomic(usd: number): string {
  return String(Math.round(usd * 1_000_000))
}

/** "$10" / "$1.50": the price as x402's Money string. */
export function priceString(usd: number): string {
  return `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`
}

// ── Reading a payment payload (untrusted until a facilitator verifies it) ──

type Authorization = { from?: unknown; nonce?: unknown }
function authorizationOf(payload: unknown): Authorization | null {
  const inner = (payload as { payload?: { authorization?: Authorization } } | null)?.payload?.authorization
  return inner && typeof inner === 'object' ? inner : null
}

/** The address a payment payload names as its payer, lower-cased. A CLAIM until verified. */
export function claimedPayer(payload: unknown): string | null {
  const from = authorizationOf(payload)?.from
  return typeof from === 'string' && ADDR_RE.test(from) ? from.toLowerCase() : null
}

/** The payment's own one-time key: '<payer>:<EIP-3009 nonce>'. Null when the payload carries no nonce (not an EIP-3009 payment: refused). */
export function payKeyOf(payload: unknown): string | null {
  const payer = claimedPayer(payload)
  const nonce = authorizationOf(payload)?.nonce
  return payer && typeof nonce === 'string' && /^0x[0-9a-fA-F]{64}$/.test(nonce) ? `${payer}:${nonce.toLowerCase()}` : null
}

/**
 * The ledger's grant key for a settled USDC payment (prisma CreditLedgerEntry.grantKey). Keyed by the payment's own
 * one-time key ('<payer>:<nonce>'), never by the transaction: a facilitator that settled two authorizations in one
 * transaction would otherwise have the second read as a replay of the first.
 */
export function usdcGrantKey(payKey: string): string {
  return `usdc-pay:${payKey.toLowerCase()}`
}

/** The ledger's grant key for one burn log. */
export function burnGrantKey(chainId: number, txHash: string, logIndex: number): string {
  return `tessa-burn:${chainId}:${txHash.toLowerCase()}:${logIndex}`
}

// ── TESSA ────────────────────────────────────────────────────────────────

/** 1 TESSA (18 decimals) is 1 answer. A burn of a fraction grants nothing for the fraction; the contract refuses one. */
export const TESSA_DECIMALS = 18
export const TESSA_UNIT = BigInt(10) ** BigInt(TESSA_DECIMALS)

/** Whole answers a burned amount is worth. Pure. */
export function answersForBurn(amount: bigint): number {
  if (amount <= BigInt(0)) return 0
  const whole = amount / TESSA_UNIT
  // An answer count is a Postgres integer; a burn past it is refused by the caller, never truncated silently.
  return whole > BigInt(2_000_000_000) ? 0 : Number(whole)
}

/** The deployed TESSA contract and its chain, or null when the burn door is closed. */
export function tessaConfig(env: Env = process.env): { token: `0x${string}`; chainId: number } | null {
  const token = (env[CRYPTO_PAY_ENV.tessaToken] ?? '').trim()
  if (!ADDR_RE.test(token)) return null
  const chain = Number((env[CRYPTO_PAY_ENV.tessaChain] ?? '8453').trim())
  return chain === 8453 || chain === 84532 ? { token: token.toLowerCase() as `0x${string}`, chainId: chain } : null
}
