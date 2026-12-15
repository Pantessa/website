// lib/crypto-pay/facilitator.ts — the x402 resource server that verifies and settles a USDC or USDT payment (2026-12-15).
//
// Three facilitators, chosen by the deployment and never by a request:
//   · Coinbase's (CDP_API_KEY_ID + CDP_API_KEY_SECRET): the real one. It screens payer and payee (OFAC, KYT) and
//     submits the EIP-3009 transfer. Base mainnet is served ONLY through it, and so is the USDT rail on Arbitrum.
//   · x402.org's public one: Base Sepolia only, for a testnet drill with no CDP keys.
//   · the double (spec fakePayOn, never on a Vercel deployment): checks the signature against the requirements with
//     viem and answers "settled" with a made-up hash. It moves no money. The harness and the pins use it.
// Anything else (mainnet with no CDP keys, no pay-to address) is a CLOSED door, said in words.
import { keccak256, toHex, verifyTypedData } from 'viem'
import { HTTPFacilitatorClient, x402ResourceServer, type FacilitatorClient } from '@x402/core/server'
import type { PaymentPayload, PaymentRequirements, SettleResponse, VerifyResponse } from '@x402/core/types'
import { ExactEvmScheme } from '@x402/evm/exact/server'
import { createFacilitatorConfig } from '@coinbase/x402'
import { bazaarResourceServerExtension } from '@x402/extensions/bazaar'
import { USDT_TOKEN, chainIdOf, fakePayOn, networkOf, payToOf, testnetAllowed, usdtPayToOf, type CryptoNetwork, type PayNetwork, type PayToken } from './spec'

const TRANSFER_WITH_AUTHORIZATION = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

type Auth = { from: `0x${string}`; to: `0x${string}`; value: string; validAfter: string; validBefore: string; nonce: `0x${string}` }

/** The double's whole check: the signature is the payer's, over exactly what was asked, inside its window. Pure but for the clock. */
export async function checkAuthorization(payload: PaymentPayload, req: PaymentRequirements, nowSec: number = Math.floor(Date.now() / 1000), opts: { anyTime?: boolean } = {}): Promise<VerifyResponse> {
  const inner = payload.payload as { signature?: unknown; authorization?: Partial<Auth> }
  const a = inner?.authorization
  const sig = inner?.signature
  const bad = (invalidReason: string): VerifyResponse => ({ isValid: false, invalidReason, ...(typeof a?.from === 'string' ? { payer: a.from } : {}) })
  if (!a || typeof sig !== 'string' || !/^0x[0-9a-fA-F]+$/.test(sig)) return bad('invalid_payload')
  const { from, to, value, validAfter, validBefore, nonce } = a
  if (typeof from !== 'string' || typeof to !== 'string' || typeof value !== 'string' || typeof validAfter !== 'string' || typeof validBefore !== 'string' || typeof nonce !== 'string') return bad('invalid_payload')
  if (!/^\d+$/.test(value) || !/^\d+$/.test(validAfter) || !/^\d+$/.test(validBefore)) return bad('invalid_payload')
  if (to.toLowerCase() !== req.payTo.toLowerCase()) return bad('invalid_exact_evm_payload_recipient_mismatch')
  if (BigInt(value) !== BigInt(req.amount)) return bad('invalid_exact_evm_payload_authorization_value')
  // anyTime: "did this wallet sign this", for a payment already on file (accept.ts): its window may have closed since.
  if (!opts.anyTime && BigInt(validBefore) <= BigInt(nowSec)) return bad('invalid_exact_evm_payload_authorization_valid_before')
  if (!opts.anyTime && BigInt(validAfter) > BigInt(nowSec)) return bad('invalid_exact_evm_payload_authorization_valid_after')
  const extra = req.extra as { name?: unknown; version?: unknown }
  let ok = false
  try {
    ok = await verifyTypedData({
      address: from as `0x${string}`,
      domain: { name: String(extra?.name ?? ''), version: String(extra?.version ?? ''), chainId: chainIdOf(req.network), verifyingContract: req.asset as `0x${string}` },
      types: TRANSFER_WITH_AUTHORIZATION,
      primaryType: 'TransferWithAuthorization',
      message: { from: from as `0x${string}`, to: to as `0x${string}`, value: BigInt(value), validAfter: BigInt(validAfter), validBefore: BigInt(validBefore), nonce: nonce as `0x${string}` },
      signature: sig as `0x${string}`,
    })
  } catch {
    ok = false
  }
  return ok ? { isValid: true, payer: from } : bad('invalid_exact_evm_payload_signature')
}

/** The double. Verifies like the real thing, settles nothing: the "transaction" is a hash of the payer and nonce, so a replay names the same one. */
export function fakeFacilitator(networks: readonly PayNetwork[]): FacilitatorClient {
  const verify = (payload: PaymentPayload, req: PaymentRequirements) => checkAuthorization(payload, req)
  return {
    verify,
    async settle(payload, req): Promise<SettleResponse> {
      const network = req.network
      const v = await verify(payload, req)
      if (!v.isValid) return { success: false, errorReason: v.invalidReason, transaction: '', network, ...(v.payer ? { payer: v.payer } : {}) }
      const a = (payload.payload as { authorization: Auth }).authorization
      // The token is part of the made-up hash: a nonce is one-time per token, so the same one in USDC and in USDT is two payments.
      return { success: true, payer: a.from, transaction: keccak256(toHex(`fake-x402:${req.asset.toLowerCase()}:${a.from.toLowerCase()}:${a.nonce.toLowerCase()}`)), network }
    },
    async getSupported() {
      return { kinds: networks.map((network) => ({ x402Version: 2, scheme: 'exact', network })), extensions: [], signers: {} }
    },
  }
}

/** The USDT rail of an open door: its token and where it is paid. */
export interface UsdtRail {
  token: PayToken
  payTo: `0x${string}`
}

export type PayDoor =
  /** `payTo` and `network` are the USDC rail's, the door itself. `usdt` is the second rail, or null where it is closed. */
  | { open: true; server: x402ResourceServer; payTo: `0x${string}`; network: CryptoNetwork; fake: boolean; usdt: UsdtRail | null }
  | { open: false; reason: string }

type Env = Record<string, string | undefined>

/** Which facilitator this deployment uses, or why there is none. Pure. */
export function facilitatorChoice(env: Env = process.env): { kind: 'fake' | 'cdp' | 'public' } | { kind: 'none'; reason: string } {
  if (fakePayOn(env)) return { kind: 'fake' }
  if (!payToOf(env)) return { kind: 'none', reason: 'Paying with USDC or USDT is not switched on on this server. Answers can be bought by card on /pricing.' }
  if (networkOf(env) === 'eip155:84532' && !testnetAllowed(env)) return { kind: 'none', reason: 'Paying with USDC or USDT is not switched on on this server. Answers can be bought by card on /pricing.' }
  if (env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET) return { kind: 'cdp' }
  if (networkOf(env) === 'eip155:84532') return { kind: 'public' }
  return { kind: 'none', reason: 'Paying with USDC or USDT is not switched on on this server (no payment facilitator is set). Answers can be bought by card on /pricing.' }
}

/**
 * The USDT rail (Tether on Arbitrum), or null where it is closed. Pure. It opens only BESIDE an open USDC door, only
 * with its own pay-to address, and with real money only through Coinbase's facilitator on mainnet: never during a
 * testnet drill, never through the public facilitator. The double offers it so the harness can walk it.
 */
export function usdtRail(env: Env = process.env): UsdtRail | null {
  const choice = facilitatorChoice(env)
  const payTo = usdtPayToOf(env)
  if (!payTo) return null
  if (choice.kind === 'fake') return { token: USDT_TOKEN, payTo }
  return choice.kind === 'cdp' && networkOf(env) === 'eip155:8453' ? { token: USDT_TOKEN, payTo } : null
}

/**
 * Set when this process opened its door and the facilitator did not list `exact` on Arbitrum: the USDT rail is then
 * closed here whatever the env says, and the page and the price lists stop offering it (review 2026-12-15). Never set
 * by the double. A new process asks again.
 */
let usdtUnserved = false
export const usdtNotServed = (): boolean => usdtUnserved

/** The USDT rail as this process may offer it right now: `usdtRail`, minus a facilitator seen not to serve it. */
export function usdtOffered(env: Env = process.env): UsdtRail | null {
  return usdtUnserved && env === process.env ? null : usdtRail(env)
}

/**
 * How long one facilitator call may take. Well inside the routes' 60 seconds, so a settle that hangs is CAUGHT (and
 * its row noted "outcome unknown") instead of the platform killing the function mid-wait with nothing written.
 */
export const FACILITATOR_TIMEOUT_MS = 20_000

const NO_ANSWER: PayDoor = { open: false, reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }

let cached: { key: string; door: Promise<PayDoor> } | null = null

/**
 * The open door, built once per process and per configuration. A facilitator that does not answer at start-up is not
 * remembered: the next request tries again.
 */
export function payDoor(env: Env = process.env): Promise<PayDoor> {
  const choice = facilitatorChoice(env)
  if (choice.kind === 'none') return Promise.resolve({ open: false, reason: choice.reason })
  const network = networkOf(env)
  const payTo = payToOf(env)!
  const usdt = usdtRail(env)
  const key = `${choice.kind}:${network}:${payTo}:${usdt?.payTo ?? '-'}`
  if (cached?.key === key) return cached.door
  // The cached promise never rejects: a caller that arrives while a failing start-up is still in flight gets the
  // closed door in words, like the one that began it, and the failure is not remembered.
  const door = (async (): Promise<PayDoor> => {
    const client: FacilitatorClient =
      choice.kind === 'fake'
        ? fakeFacilitator(usdt ? [network, usdt.token.network] : [network])
        : new HTTPFacilitatorClient({ ...(choice.kind === 'cdp' ? createFacilitatorConfig(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET) : { url: 'https://x402.org/facilitator' }), timeoutMs: FACILITATOR_TIMEOUT_MS })
    // The Bazaar extension normalizes the discovery block a challenge carries (lib/crypto-pay/discovery): it is how
    // agents find these calls once one real payment has settled through Coinbase's facilitator.
    const server = new x402ResourceServer(client).register(network, new ExactEvmScheme()).registerExtension(bazaarResourceServerExtension)
    if (usdt) server.register(usdt.token.network, new ExactEvmScheme())
    await server.initialize()
    // A facilitator that does not settle `exact` on Arbitrum takes the USDT rail down and nothing else.
    const served = !usdt || !!server.getSupportedKind(2, usdt.token.network, 'exact')
    if (usdt && !served) {
      usdtUnserved = true
      console.error(`[crypto-pay] the facilitator does not list exact on ${usdt.token.network}: USDT is not offered by this process`)
    }
    return { open: true, server, payTo, network, fake: choice.kind === 'fake', usdt: served ? usdt : null }
  })().catch((): PayDoor => NO_ANSWER)
  cached = { key, door }
  void door.then((d) => {
    if (!d.open && cached?.key === key) cached = null
  })
  return door
}
