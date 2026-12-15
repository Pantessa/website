// lib/crypto-pay/accept.ts — take one USDC payment through x402 and turn it into answers (2026-12-15).
//
// Two steps, so a caller can stop between them:
//   verifyPay   no payment → the challenge (what to sign). A payment → the facilitator checks it. NOTHING MOVES.
//   settlePay   the facilitator submits the transfer, and the answers are granted to the wallet that paid.
// The scan door (scan-door.ts) verifies, decides whether the scan can run at all, and settles only then: a scan that
// would be refused costs nothing.
//
// WHO IS CREDITED. The payer, and only the payer: the address the facilitator verified the signature of. There is no
// "credit this other wallet" field, so a payment can never be steered to someone else's balance.
//
// WHAT CAN GO WRONG, AND WHAT THE PAYER IS TOLD.
//   · The payment does not settle (no funds, expired, screened out): nothing moved; the reason is the facilitator's.
//   · It settled and the ledger could not be written: the row stays `settled`, the answer says so with the
//     transaction, and the next call by that wallet grants it (store grantOwed).
//   · The facilitator did not answer the settle: the outcome is UNKNOWN. The row stays `verified` with a note, the
//     payer is told plainly, and nothing is granted by guesswork (an EIP-3009 nonce can be used up by a cancel, so
//     "the nonce is spent" is not proof of payment).
import type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from '@x402/core/types'
import { grantAnswers } from '@/lib/billing'
import { payDoor, type PayDoor } from './facilitator'
import { claimedPayer, payKeyOf, priceString, usdcGrantKey, type CryptoProduct } from './spec'
import { grantOwed, grantReason, markFailed, markGranted, markSettled, openPayment } from './store'

export interface Resource {
  url: string
  description?: string
  mimeType?: string
}

export interface Verified {
  /** The wallet that signed, lower-cased. Proven by the facilitator's verify. */
  payer: string
  payload: PaymentPayload
  requirements: PaymentRequirements
  payKey: string
  door: Extract<PayDoor, { open: true }>
}

export type VerifyStep =
  /** The door is shut on this deployment, or the payment service did not answer. Nothing moved. */
  | { kind: 'closed'; reason: string }
  /** No payment yet, or one that did not verify (`required.error` says why). The body IS the x402 challenge. */
  | { kind: 'required'; required: PaymentRequired }
  | { kind: 'verified'; v: Verified }

/** How long a payer has to answer the challenge. Long enough for a person to read a wallet prompt. */
export const PAY_TIMEOUT_SECONDS = 300

const WRONG_PRICE = 'This payment does not match what the call costs now. Ask again for the price and sign that.'
const NOT_EIP3009 = 'This door takes USDC by EIP-3009 authorization (transferWithAuthorization) only.'

export async function verifyPay(i: { product: CryptoProduct; resource: Resource; payment: unknown | null; extensions?: Record<string, unknown>; transport?: unknown; door?: PayDoor }): Promise<VerifyStep> {
  const door = i.door ?? (await payDoor())
  if (!door.open) return { kind: 'closed', reason: door.reason }
  let requirements: PaymentRequirements[]
  try {
    requirements = await door.server.buildPaymentRequirements({ scheme: 'exact', payTo: door.payTo, price: priceString(i.product.usd), network: door.network, maxTimeoutSeconds: PAY_TIMEOUT_SECONDS })
  } catch {
    return { kind: 'closed', reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }
  }
  const need = async (error?: string): Promise<VerifyStep> => {
    let required: PaymentRequired
    try {
      // The server's extensions finish a declared block for this transport (Bazaar stamps the HTTP method on it).
      const extensions = i.extensions && i.transport ? door.server.enrichExtensions(i.extensions, i.transport) : i.extensions
      required = await door.server.createPaymentRequiredResponse(requirements, i.resource, error, extensions, i.transport)
    } catch {
      // A discovery block that does not validate must never take the door down: the challenge goes out without it.
      required = await door.server.createPaymentRequiredResponse(requirements, i.resource, error)
    }
    return { kind: 'required', required }
  }
  if (i.payment == null) return need()
  const payload = i.payment as PaymentPayload
  if (typeof payload !== 'object' || payload.x402Version !== 2 || !payload.accepted || typeof payload.payload !== 'object' || !payload.payload) return need('invalid_payload')
  const match = door.server.findMatchingRequirements(requirements, payload)
  if (!match) return need(WRONG_PRICE)
  const payKey = payKeyOf(payload)
  const claimed = claimedPayer(payload)
  if (!payKey || !claimed) return need(NOT_EIP3009)
  let res
  try {
    res = await door.server.verifyPayment(payload, match)
  } catch {
    return { kind: 'closed', reason: 'The payment service could not check this payment just now. Nothing was charged. Try again in a moment.' }
  }
  if (!res.isValid) return need(res.invalidReason ?? 'invalid_payment')
  // The facilitator names the payer it verified. It must be the one the payload claims: the ledger is keyed by it.
  const payer = typeof res.payer === 'string' ? res.payer.toLowerCase() : claimed
  if (payer !== claimed) return need('invalid_payment')
  return { kind: 'verified', v: { payer, payload, requirements: match, payKey, door } }
}

export type Settled =
  /** `answers`: granted by THIS call. A replay of a payment already taken grants nothing more and says `replay`. */
  | { ok: true; txHash: string; answers: number; replay: boolean; settle?: SettleResponse }
  | { ok: false; http: number; reason: string; settle?: SettleResponse }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function settlePay(v: Verified, o: { product: CryptoProduct; internal: boolean }): Promise<Settled> {
  let opened
  try {
    opened = await openPayment({ kind: 'x402-usdc', product: o.product.id, payer: v.payer, network: v.requirements.network, asset: v.requirements.asset, amountAtomic: v.requirements.amount, answers: o.product.answers, payKey: v.payKey, isInternal: o.internal })
  } catch {
    return { ok: false, http: 503, reason: 'The payment could not be recorded, so it was not taken. Nothing was charged. Try again in a moment.' }
  }
  if (opened.kind === 'duplicate') {
    const row = opened.row
    if ((row.status === 'settled' || row.status === 'granted') && row.txHash) {
      // Already taken. Make sure its answers are there, and say so; never settle or grant it twice.
      await grantOwed(v.payer)
      return { ok: true, txHash: row.txHash, answers: 0, replay: true }
    }
    if (row.status === 'failed') return { ok: false, http: 409, reason: 'This payment authorization already failed once. Nothing was charged. Ask again for the price and sign a new one.' }
    return { ok: false, http: 409, reason: 'This payment is already being processed. Nothing more was charged. Ask again in a moment, with a new authorization if it still has not gone through.' }
  }
  const id = opened.id
  let settle: SettleResponse
  try {
    settle = await v.door.server.settlePayment(v.payload, v.requirements)
  } catch (err) {
    const words = err instanceof Error ? err.message : 'no answer'
    console.error(`[crypto-pay] settle outcome unknown: payment ${id} payer ${v.payer} (${words.slice(0, 200)})`)
    await markUnknown(id, words)
    return { ok: false, http: 502, reason: `The payment service did not confirm this payment, so no answers were added. If USDC left your wallet, write to hello@pantessa.com with payment id ${id} and it will be put right.` }
  }
  if (!settle.success || !settle.transaction) {
    await markFailed(id, settle.errorReason ?? settle.errorMessage ?? 'settle failed')
    return { ok: false, http: 402, reason: `The payment did not go through (${settle.errorReason ?? 'not settled'}). Nothing was charged.`, settle }
  }
  const txHash = settle.transaction.toLowerCase()
  // From here the money has moved. Everything below is tried more than once, and what still fails is found again by grantOwed.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await markSettled(id, txHash)
      break
    } catch {
      if (attempt === 2) console.error(`[crypto-pay] settled but row not updated: payment ${id} payer ${v.payer} tx ${txHash}`)
      else await sleep(150 * (attempt + 1))
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const answers = await grantAnswers(v.payer, o.product.answers, grantReason(o.product.id), usdcGrantKey(txHash), { strict: true })
      await markGranted(id).catch(() => undefined)
      return { ok: true, txHash, answers, replay: answers === 0, settle }
    } catch {
      if (attempt < 2) await sleep(150 * (attempt + 1))
    }
  }
  console.error(`[crypto-pay] settled but not granted: payment ${id} payer ${v.payer} tx ${txHash}`)
  return { ok: false, http: 500, reason: `Your payment went through (transaction ${txHash}) but the answers could not be added just now. They will be added the next time this wallet calls, or write to hello@pantessa.com with payment id ${id}.`, settle }
}

/** A settle nobody confirmed: the row stays `verified` (never `failed`: the money may have moved) and carries why. */
async function markUnknown(id: string, words: string): Promise<void> {
  try {
    const { default: prisma } = await import('@/lib/db')
    await prisma.cryptoPayment.update({ where: { id }, data: { note: `settle outcome unknown: ${words}`.slice(0, 300) } })
  } catch {
    // The console line above is the record.
  }
}
