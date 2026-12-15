// lib/crypto-pay/spec.ts — paying for answers with crypto: the constants and the pure arithmetic (2026-12-15).
//
// THE MODEL. Pantessa's credit is the answer (lib/billing, table credit_ledger). Stripe fills that ledger; this folder
// is the second way to fill it: USDC through x402 (accept.ts). A wallet signs one EIP-3009 authorization, a
// facilitator settles it on Base, and the answers are granted to THE WALLET THAT PAID. A person presses
// "Pay with USDC" on /pricing; an agent calls POST /api/x402/answers or POST /api/x402/scan, or the same two as MCP
// tools at /api/x402/mcp.
// TWO RAILS, ONE DOOR. USDC on Base is the door. USDT on Arbitrum (USD₮0, which signs the same EIP-3009 authorization)
// is a second rail beside it, switched on separately by its own pay-to address: a challenge then offers both and the
// payer picks one. Both are six-decimal dollars, so one price serves both.
// There is no Pantessa token. The credit stays a row in the ledger: it is not minted, not transferable and not
// redeemable, so it is a prepaid balance and nothing else (decided 2026-12-15).
// Nothing here holds anyone's money. The pay-to address is the treasury's, and it is never defaulted: with
// CREDITS_PAY_TO unset the door is closed and says so.
//
// Pure and client-safe: no Node imports, no database. The pricing page reads the pack from here.
import { isAddress } from 'viem'
import { ANSWER_PACK } from '@/lib/plans'

/** Env names, in one place. */
export const CRYPTO_PAY_ENV = {
  /** The address USDC is paid to. No default, ever: unset means the door is closed. */
  payTo: 'CREDITS_PAY_TO',
  /** 'base' (default) or 'base-sepolia'. */
  network: 'CREDITS_X402_NETWORK',
  /** '1' swaps the facilitator for a local double that checks the signature and moves no money. Never on a Vercel deployment. */
  fake: 'CREDITS_X402_FAKE',
  /** The address USDT is paid to on Arbitrum. No default, ever: unset means the USDT rail is closed. */
  payToArbitrum: 'CREDITS_PAY_TO_ARBITRUM',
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

// ── The tokens this door takes ───────────────────────────────────────────

export type PayNetwork = CryptoNetwork | 'eip155:42161'
export type PaySymbol = 'USDC' | 'USDT'

/**
 * A token a payment can be made in: where it lives and the EIP-712 domain its authorization is signed under. Every
 * value here was read off the chain (the domain is the one whose hash is the contract's own DOMAIN_SEPARATOR), and
 * the browser signs under THIS table, never under what a challenge says.
 */
export interface PayToken {
  symbol: PaySymbol
  network: PayNetwork
  chainId: number
  chainName: string
  address: `0x${string}`
  name: string
  version: string
}

export const PAY_TOKENS: readonly PayToken[] = [
  { symbol: 'USDC', network: 'eip155:8453', chainId: 8453, chainName: 'Base', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', name: 'USD Coin', version: '2' },
  { symbol: 'USDC', network: 'eip155:84532', chainId: 84532, chainName: 'Base Sepolia', address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', name: 'USDC', version: '2' },
  // Tether on Arbitrum is USD₮0: it has transferWithAuthorization, so it is paid with one signature and no gas, like
  // USDC. (Tether on Base has neither EIP-3009 nor permit: it would need an approval transaction first. Not taken.)
  { symbol: 'USDT', network: 'eip155:42161', chainId: 42161, chainName: 'Arbitrum', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', name: 'USD\u20AE0', version: '1' },
]

/** The USDT rail's token. One chain, by design. Found by what it is, never by its place in the table. */
export const USDT_TOKEN = PAY_TOKENS.find((t) => t.symbol === 'USDT' && t.network === 'eip155:42161')!

/** The token a requirement names, or null when it is not one this door takes. */
export function payTokenOf(network: unknown, asset: unknown): PayToken | null {
  if (typeof network !== 'string' || typeof asset !== 'string') return null
  return PAY_TOKENS.find((t) => t.network === network && t.address.toLowerCase() === asset.toLowerCase()) ?? null
}

/** Real money: a mainnet this door settles on. Anything else is a drill, and its rows are marked internal. */
export function isMainnet(network: string): boolean {
  return network === 'eip155:8453' || network === 'eip155:42161'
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
  return env[CRYPTO_PAY_ENV.fake] === '1' && !onVercel(env) && !(env[CRYPTO_PAY_ENV.payTo] ?? '').trim() && !(env[CRYPTO_PAY_ENV.payToArbitrum] ?? '').trim()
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
/**
 * A pay-to address as an owner may set it: 40 hex characters, and where it is written in mixed case its EIP-55
 * checksum must hold (review 2026-12-15). One mistyped character in a checksummed address closes the door instead of
 * sending every payment to an address nobody holds. All lower case carries no checksum and is taken as written.
 */
const payToAddress = (raw: string): raw is `0x${string}` => ADDR_RE.test(raw) && isAddress(raw)
/** Where the double "pays". Nothing is ever sent: the double moves no money. */
export const FAKE_PAY_TO = '0x000000000000000000000000000000000000dEaD' as const

/** The address USDC is paid to, or null when the door is closed. Never a fallback on a real deployment. */
export function payToOf(env: Env = process.env): `0x${string}` | null {
  const raw = (env[CRYPTO_PAY_ENV.payTo] ?? '').trim()
  if (payToAddress(raw)) return raw
  return fakePayOn(env) ? FAKE_PAY_TO : null
}

/**
 * The address USDT is paid to on Arbitrum, or null when that rail is closed. Its OWN setting, never CREDITS_PAY_TO
 * reused: an address that is a contract wallet on Base need not exist on Arbitrum, and money sent there would be lost.
 */
export function usdtPayToOf(env: Env = process.env): `0x${string}` | null {
  const raw = (env[CRYPTO_PAY_ENV.payToArbitrum] ?? '').trim()
  if (payToAddress(raw)) return raw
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

/** Dollars as a 6-decimal token's atomic units, as a string. USDC and USDT both have six. */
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

/**
 * The payment's own one-time key: '<payer>:<EIP-3009 nonce>' in USDC, 'usdt:<payer>:<nonce>' in USDT. Null when the
 * payload carries no nonce (not an EIP-3009 payment: refused). A nonce is one-time PER TOKEN CONTRACT, so the token is
 * part of the key: the same wallet may use the same nonce once in each, and they are two payments.
 */
export function payKeyOf(payload: unknown, symbol: PaySymbol = 'USDC'): string | null {
  const payer = claimedPayer(payload)
  const nonce = authorizationOf(payload)?.nonce
  if (!payer || typeof nonce !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(nonce)) return null
  const key = `${payer}:${nonce.toLowerCase()}`
  return symbol === 'USDT' ? `usdt:${key}` : key
}

/**
 * The ledger's grant key for a settled payment (prisma CreditLedgerEntry.grantKey): 'usdc-pay:<payer>:<nonce>' or
 * 'usdt-pay:<payer>:<nonce>'. Keyed by the payment's own one-time key, never by the transaction: a facilitator that
 * settled two authorizations in one transaction would otherwise have the second read as a replay of the first.
 */
export function payGrantKey(payKey: string): string {
  const key = payKey.toLowerCase()
  return key.startsWith('usdt:') ? `usdt-pay:${key.slice(5)}` : `usdc-pay:${key}`
}
