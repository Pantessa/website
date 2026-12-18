// lib/checkout/door.ts — the x402 server Checkout verifies and settles through (2026-12-18).
//
// The same three facilitators as the credits door (lib/crypto-pay/facilitator), chosen by the deployment and never by
// a request, with ONE difference: there is no pay-to address in the env. The payee of a checkout payment is the
// order's own snapshotted address, handed in per payment (payDoorFor). So this door opens on CHECKOUT_ENABLED and a
// facilitator, and it never reads CREDITS_PAY_TO:
//   · Coinbase's (CDP_API_KEY_ID + CDP_API_KEY_SECRET): Base mainnet. It screens payer and payee and submits the transfer.
//   · x402.org's public one: Base Sepolia only, off Vercel only, for a drill (measured 2026-12-18: two orders with two
//     different payees both settled through it).
//   · the double (spec fakePayOn, never on Vercel): checks the signature, moves no money. The harness uses it.
import { HTTPFacilitatorClient, x402ResourceServer, type FacilitatorClient } from '@x402/core/server'
import { ExactEvmScheme } from '@x402/evm/exact/server'
import { createFacilitatorConfig } from '@coinbase/x402'
import { FACILITATOR_TIMEOUT_MS, fakeFacilitator, type PayDoor } from '@/lib/crypto-pay/facilitator'
import { fakePayOn, type CryptoNetwork } from '@/lib/crypto-pay/spec'
import { CHECKOUT_ENV, NOT_ON, checkoutNetwork } from './spec'

type Env = Record<string, string | undefined>

export type CheckoutChoice = { kind: 'fake' | 'cdp' | 'public'; network: CryptoNetwork } | { kind: 'none'; reason: string }

/** Which facilitator Checkout uses on this deployment, or why there is none. Pure. */
export function checkoutChoice(env: Env = process.env): CheckoutChoice {
  const network = checkoutNetwork(env)
  if (fakePayOn(env)) return { kind: 'fake', network }
  if (env[CHECKOUT_ENV.enabled] !== '1') return { kind: 'none', reason: NOT_ON }
  if (network === 'eip155:84532') return { kind: 'public', network }
  if (env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET) return { kind: 'cdp', network }
  return { kind: 'none', reason: `${NOT_ON} (No payment facilitator is set.)` }
}

export type CheckoutServer = { open: true; server: x402ResourceServer; network: CryptoNetwork; fake: boolean } | { open: false; reason: string }

const NO_ANSWER: CheckoutServer = { open: false, reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }

let cached: { key: string; server: Promise<CheckoutServer> } | null = null

/** The server, built once per process and configuration. A facilitator that does not answer at start-up is not remembered. */
export function checkoutServer(env: Env = process.env): Promise<CheckoutServer> {
  const choice = checkoutChoice(env)
  if (choice.kind === 'none') return Promise.resolve({ open: false, reason: choice.reason })
  const key = `${choice.kind}:${choice.network}`
  if (cached?.key === key) return cached.server
  const server = (async (): Promise<CheckoutServer> => {
    const client: FacilitatorClient =
      choice.kind === 'fake'
        ? fakeFacilitator([choice.network])
        : new HTTPFacilitatorClient({ ...(choice.kind === 'cdp' ? createFacilitatorConfig(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET) : { url: 'https://x402.org/facilitator' }), timeoutMs: FACILITATOR_TIMEOUT_MS })
    // No discovery extension: a merchant's order is not a catalog listing.
    const s = new x402ResourceServer(client).register(choice.network, new ExactEvmScheme())
    await s.initialize()
    return { open: true, server: s, network: choice.network, fake: choice.kind === 'fake' }
  })().catch((): CheckoutServer => NO_ANSWER)
  cached = { key, server }
  void server.then((d) => {
    if (!d.open && cached?.key === key) cached = null
  })
  return server
}

/** The credits door's shape (lib/crypto-pay/accept verifyPay takes it), with the payee handed in: the order's own. */
export function payDoorFor(s: Extract<CheckoutServer, { open: true }>, payTo: `0x${string}`): Extract<PayDoor, { open: true }> {
  return { open: true, server: s.server, payTo, network: s.network, fake: s.fake, usdt: null }
}
