// lib/crypto-pay/browser.ts — what the browser signs to pay with USDC or USDT (2026-12-15). Client-safe: no Node, no database.
//
// The challenge comes from our own server, and it is still checked before a wallet is asked to sign anything: the
// asset must be the token the button named, on its own chain (spec PAY_TOKENS), the amount must be exactly the price
// this page showed, and the EIP-712 domain is taken from that table, never from the challenge. A person signs what
// the button said, or nothing.
import { PAY_TOKENS, payTokenOf, usdToAtomic, type PaySymbol } from './spec'

/** Canonical USDC and its EIP-712 domain, per chain the USDC door settles on. */
export const USDC_DOMAIN: Record<number, { address: `0x${string}`; name: string; version: string; chainName: string }> = Object.fromEntries(
  PAY_TOKENS.filter((t) => t.symbol === 'USDC').map((t) => [t.chainId, { address: t.address, name: t.name, version: t.version, chainName: t.chainName }]),
)

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

type Accepts = { scheme?: unknown; network?: unknown; asset?: unknown; amount?: unknown; payTo?: unknown }

export interface BrowserPayment {
  /** The token being paid in. */
  symbol: PaySymbol
  chainId: number
  chainName: string
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` }
  message: { from: `0x${string}`; to: `0x${string}`; value: bigint; validAfter: bigint; validBefore: bigint; nonce: `0x${string}` }
  /** The PAYMENT-SIGNATURE header value for this signature. */
  header: (signature: string) => string
}

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/
/** How long the signature is good for: long enough to read a wallet prompt, short enough to mean "now". */
const SIGN_WINDOW_SECONDS = 600

function base64Utf8(s: string): string {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** The typed data to sign for a challenge, or the reason it will not be signed. Pure but for the clock and the nonce. */
export function prepareBrowserPayment(required: unknown, from: string, expect: { usd: number; token?: PaySymbol }, nowSec: number = Math.floor(Date.now() / 1000)): BrowserPayment | { error: string } {
  const want: PaySymbol = expect.token ?? 'USDC'
  const r = required as { x402Version?: unknown; accepts?: unknown; resource?: unknown; extensions?: unknown } | null
  if (!r || r.x402Version !== 2 || !Array.isArray(r.accepts)) return { error: 'The payment request was not understood. Nothing was charged.' }
  if (!ADDR_RE.test(from)) return { error: `Connect a wallet to pay with ${want}.` }
  // The one offer that is exactly the token the button named, on that token's own chain and contract (the table's).
  const accepted = (r.accepts as Accepts[]).find((a) => a?.scheme === 'exact' && payTokenOf(a.network, a.asset)?.symbol === want)
  const token = accepted ? payTokenOf(accepted.network, accepted.asset) : null
  if (!accepted || !token) return { error: `Paying with ${want} is not available just now. Nothing was charged. You can pay ${want === 'USDT' ? 'with USDC or ' : ''}by card.` }
  const chainId = token.chainId
  if (accepted.amount !== usdToAtomic(expect.usd)) return { error: 'The price changed while this page was open. Nothing was charged. Reload the page and try again.' }
  if (typeof accepted.payTo !== 'string' || !ADDR_RE.test(accepted.payTo)) return { error: 'The payment request was not understood. Nothing was charged.' }
  const nonceBytes = new Uint8Array(32)
  crypto.getRandomValues(nonceBytes)
  const nonce = `0x${[...nonceBytes].map((b) => b.toString(16).padStart(2, '0')).join('')}` as `0x${string}`
  const authorization = { from, to: accepted.payTo, value: accepted.amount as string, validAfter: String(nowSec - 600), validBefore: String(nowSec + SIGN_WINDOW_SECONDS), nonce }
  return {
    symbol: token.symbol,
    chainId,
    chainName: token.chainName,
    domain: { name: token.name, version: token.version, chainId, verifyingContract: token.address },
    message: { from: from as `0x${string}`, to: accepted.payTo as `0x${string}`, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce },
    header: (signature) => base64Utf8(JSON.stringify({ x402Version: 2, resource: r.resource, accepted, payload: { signature, authorization }, extensions: r.extensions ?? {} })),
  }
}

/** A facilitator's reason, in a person's words. */
export function payFailureWords(reason: string | undefined, usd: number, chainName: string, symbol: PaySymbol = 'USDC'): string {
  const r = (reason ?? '').toLowerCase()
  if (r.includes('insufficient')) return `This wallet does not hold $${usd} of ${symbol} on ${chainName}. Nothing was charged.`
  if (r.includes('valid_before') || r.includes('expired')) return 'The signature expired before it was used. Nothing was charged. Press the button again.'
  if (r.includes('kyt') || r.includes('risk') || r.includes('sanction')) return 'The payment service declined this wallet. Nothing was charged. You can pay by card instead.'
  return 'The payment did not go through. Nothing was charged. Try again, or pay by card.'
}
