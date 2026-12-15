// lib/crypto-pay/browser.ts — what the browser signs to pay with USDC (2026-12-15). Client-safe: no Node, no database.
//
// The challenge comes from our own server, and it is still checked before a wallet is asked to sign anything: the
// asset must be the chain's own USDC, the amount must be exactly the price this page showed, and the EIP-712 domain
// is taken from the table here, never from the challenge. A person signs what the button said, or nothing.
import { usdToAtomic } from './spec'

/** Canonical USDC and its EIP-712 domain, per chain this door settles on. */
export const USDC_DOMAIN: Record<number, { address: `0x${string}`; name: string; version: string; chainName: string }> = {
  8453: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', name: 'USD Coin', version: '2', chainName: 'Base' },
  84532: { address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', name: 'USDC', version: '2', chainName: 'Base Sepolia' },
}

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
export function prepareBrowserPayment(required: unknown, from: string, expect: { usd: number }, nowSec: number = Math.floor(Date.now() / 1000)): BrowserPayment | { error: string } {
  const r = required as { x402Version?: unknown; accepts?: unknown; resource?: unknown; extensions?: unknown } | null
  if (!r || r.x402Version !== 2 || !Array.isArray(r.accepts)) return { error: 'The payment request was not understood. Nothing was charged.' }
  if (!ADDR_RE.test(from)) return { error: 'Connect a wallet to pay with USDC.' }
  const accepted = (r.accepts as Accepts[]).find((a) => a?.scheme === 'exact' && typeof a.network === 'string' && Number(a.network.split(':')[1]) in USDC_DOMAIN)
  if (!accepted) return { error: 'The payment request names a network this page does not pay on. Nothing was charged.' }
  const chainId = Number((accepted.network as string).split(':')[1])
  const usdc = USDC_DOMAIN[chainId]
  if (typeof accepted.asset !== 'string' || accepted.asset.toLowerCase() !== usdc.address.toLowerCase()) return { error: 'The payment request does not ask for USDC. Nothing was charged.' }
  if (accepted.amount !== usdToAtomic(expect.usd)) return { error: 'The price changed while this page was open. Nothing was charged. Reload the page and try again.' }
  if (typeof accepted.payTo !== 'string' || !ADDR_RE.test(accepted.payTo)) return { error: 'The payment request was not understood. Nothing was charged.' }
  const nonceBytes = new Uint8Array(32)
  crypto.getRandomValues(nonceBytes)
  const nonce = `0x${[...nonceBytes].map((b) => b.toString(16).padStart(2, '0')).join('')}` as `0x${string}`
  const authorization = { from, to: accepted.payTo, value: accepted.amount as string, validAfter: String(nowSec - 600), validBefore: String(nowSec + SIGN_WINDOW_SECONDS), nonce }
  return {
    chainId,
    chainName: usdc.chainName,
    domain: { name: usdc.name, version: usdc.version, chainId, verifyingContract: usdc.address },
    message: { from: from as `0x${string}`, to: accepted.payTo as `0x${string}`, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce },
    header: (signature) => base64Utf8(JSON.stringify({ x402Version: 2, resource: r.resource, accepted, payload: { signature, authorization }, extensions: r.extensions ?? {} })),
  }
}

/** A facilitator's reason, in a person's words. */
export function payFailureWords(reason: string | undefined, usd: number, chainName: string): string {
  const r = (reason ?? '').toLowerCase()
  if (r.includes('insufficient')) return `This wallet does not hold $${usd} of USDC on ${chainName}. Nothing was charged.`
  if (r.includes('valid_before') || r.includes('expired')) return 'The signature expired before it was used. Nothing was charged. Press the button again.'
  if (r.includes('kyt') || r.includes('risk') || r.includes('sanction')) return 'The payment service declined this wallet. Nothing was charged. You can pay by card instead.'
  return 'The payment did not go through. Nothing was charged. Try again, or pay by card.'
}
