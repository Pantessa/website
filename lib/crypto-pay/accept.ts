// lib/crypto-pay/accept.ts — take one USDC or USDT payment through x402 and turn it into answers (2026-12-15).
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
//     transaction, and the same payment sent again, or the wallet's next paid call, grants it (store grantOwed).
//   · The facilitator did not answer the settle: the outcome is UNKNOWN. The row stays `verified` with a note, the
//     payer is told plainly, and nothing is granted by guesswork (an EIP-3009 nonce can be used up by a cancel, so
//     "the nonce is spent" is not proof of payment).
import { SettleError, VerifyError, type PaymentPayload, type PaymentRequired, type PaymentRequirements, type SettleResponse } from '@x402/core/types'
import { grantAnswers } from '@/lib/billing'
import { checkAuthorization, payDoor, type PayDoor } from './facilitator'
import { MAX_VALID_FOR_SECONDS, claimedPayer, isMainnet, payGrantKey, payKeyOf, payTokenOf, priceString, usdToAtomic, type CryptoProduct, type PayToken } from './spec'
import { findPayment, grantOwed, grantReason, markFailed, markGranted, markSettled, openPayment } from './store'

export interface Resource {
  url: string
  description?: string
  mimeType?: string
  /** The Bazaar's service metadata (lib/crypto-pay/discovery SERVICE): the name, tags and icon a catalog draws. */
  serviceName?: string
  tags?: string[]
  iconUrl?: string
}

/**
 * What the facilitator said about the catalog listing when it settled (the Bazaar's sidechannel: success,
 * processing, or rejected with a reason). Logged, since it is the only place a rejected listing says why. It is for
 * the server alone: lib/crypto-pay/http receipt() never hands it to the payer.
 */
function noteListing(settle: SettleResponse, resourceUrl: string | undefined): void {
  try {
    const said = (settle.extensionResponses as { bazaar?: { status?: unknown; rejectedReason?: unknown } } | undefined)?.bazaar
    if (!said || typeof said.status !== 'string') return
    const why = typeof said.rejectedReason === 'string' ? `: ${said.rejectedReason.slice(0, 300)}` : ''
    const line = `[crypto-pay] catalog listing ${said.status.slice(0, 20)} for ${resourceUrl ?? 'this resource'}${why}`
    if (said.status === 'rejected') console.error(line)
    else console.log(line)
  } catch {
    // A note. It never touches the payment.
  }
}

export interface Verified {
  /** The wallet that signed, lower-cased. Proven by the facilitator's verify. */
  payer: string
  payload: PaymentPayload
  requirements: PaymentRequirements
  payKey: string
  /** The token the payment is in: the one its matched requirement names. */
  token: PayToken
  door: Extract<PayDoor, { open: true }>
}

export type VerifyStep =
  /** The door is shut on this deployment, or the payment service did not answer. Nothing moved. */
  | { kind: 'closed'; reason: string }
  /** No payment yet, or one that did not verify (`required.error` says why). The body IS the x402 challenge. */
  | { kind: 'required'; required: PaymentRequired }
  /**
   * This exact payment was already taken by this door, and the caller holds its signature. Nothing is verified or
   * settled again: the caller makes sure its answers are there (store grantOwed) and says so. It is how a payer whose
   * answer was lost on the way (a timeout, a failed ledger write) gets it by sending the same payment again.
   */
  | { kind: 'taken'; payer: string; txHash: string; token: PayToken; id: string }
  | { kind: 'verified'; v: Verified }

/** How long a payer has to answer the challenge. Long enough for a person to read a wallet prompt. */
export const PAY_TIMEOUT_SECONDS = 300

const WRONG_PRICE = 'This payment does not match what the call costs now. Ask again for the price and sign that.'
const NOT_EIP3009 = 'This door takes USDC or USDT by EIP-3009 authorization (transferWithAuthorization) only.'
const TOO_LONG = `This authorization stays valid for too long. Sign one that expires within ${MAX_VALID_FOR_SECONDS / 60} minutes.`

export async function verifyPay(i: { product: CryptoProduct; resource: Resource; payment: unknown | null; extensions?: Record<string, unknown>; transport?: unknown; door?: PayDoor }): Promise<VerifyStep> {
  const door = i.door ?? (await payDoor())
  if (!door.open) return { kind: 'closed', reason: door.reason }
  let requirements: PaymentRequirements[]
  try {
    requirements = await door.server.buildPaymentRequirements({ scheme: 'exact', payTo: door.payTo, price: priceString(i.product.usd), network: door.network, maxTimeoutSeconds: PAY_TIMEOUT_SECONDS })
  } catch {
    return { kind: 'closed', reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }
  }
  // The second rail, USDT on Arbitrum, where it is open: the same price, named by its token (it is not the chain's
  // default dollar). A rail that cannot be offered just now is left out; it never takes the USDC door down with it.
  if (door.usdt) {
    const { token, payTo } = door.usdt
    try {
      requirements = [...requirements, ...(await door.server.buildPaymentRequirements({ scheme: 'exact', payTo, price: { asset: token.address, amount: usdToAtomic(i.product.usd), extra: { name: token.name, version: token.version } }, network: token.network, maxTimeoutSeconds: PAY_TIMEOUT_SECONDS }))]
    } catch (err) {
      // USDC only, this time.
      console.error(`[crypto-pay] USDT left out of a challenge: ${err instanceof Error ? err.message.slice(0, 160) : 'no reason given'}`)
    }
  }
  const challengeFor = async (error?: string): Promise<PaymentRequired> => {
    try {
      // The server's extensions finish a declared block for this transport (Bazaar stamps the HTTP method on it).
      const extensions = i.extensions && i.transport ? door.server.enrichExtensions(i.extensions, i.transport) : i.extensions
      return await door.server.createPaymentRequiredResponse(requirements, i.resource, error, extensions, i.transport)
    } catch {
      // A discovery block that does not validate must never take the door down: the challenge goes out without it.
      return await door.server.createPaymentRequiredResponse(requirements, i.resource, error)
    }
  }
  const need = async (error?: string): Promise<VerifyStep> => {
    try {
      return { kind: 'required', required: await challengeFor(error) }
    } catch {
      return { kind: 'closed', reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }
    }
  }
  if (i.payment == null) return need()
  const given = i.payment as PaymentPayload
  if (typeof given !== 'object' || given.x402Version !== 2 || !given.accepted || typeof given.payload !== 'object' || !given.payload) return need('invalid_payload')
  // Exactly an EIP-3009 payload, and nothing beside it (review 2026-12-15): a second authorization of another kind
  // riding along (Permit2) could have a facilitator verify ONE signer while the payer is read from the OTHER.
  if (Object.keys(given.payload).some((k) => k !== 'signature' && k !== 'authorization')) return need(NOT_EIP3009)
  const match = door.server.findMatchingRequirements(requirements, given)
  if (!match) return need(WRONG_PRICE)
  // The token is read off OUR requirement the payment matched, never off the payment: it keys the payment and names its row.
  const token = payTokenOf(match.network, match.asset)
  if (!token) return need(WRONG_PRICE)
  const payKey = payKeyOf(given, token.symbol)
  const claimed = claimedPayer(given)
  if (!payKey || !claimed) return need(NOT_EIP3009)
  const validBefore = Number((given.payload as { authorization?: { validBefore?: unknown } }).authorization?.validBefore)
  if (!Number.isFinite(validBefore) || validBefore > Math.floor(Date.now() / 1000) + MAX_VALID_FOR_SECONDS) return need(TOO_LONG)

  // A payment this door already took: answered from its own row, to a caller who holds the payer's signature over it
  // (checked here, since a facilitator calls a spent nonce invalid). A read that fails decides nothing.
  try {
    const prior = await findPayment(payKey)
    if (prior && prior.payer === claimed && (prior.status === 'settled' || prior.status === 'granted') && prior.txHash) {
      const signed = await checkAuthorization(given, match, undefined, { anyTime: true })
      if (signed.isValid) return { kind: 'taken', payer: claimed, txHash: prior.txHash, token, id: prior.id }
    }
  } catch {
    // Falls through to the facilitator, which has the last word.
  }

  // What goes to the facilitator names OUR resource, OUR requirement and OUR discovery block, never the caller's copy of them
  // (review 2026-12-15): Coinbase's index lists calls from what a settled payment says, under our pay-to address.
  let payload: PaymentPayload
  try {
    const own = await challengeFor()
    payload = { ...given, accepted: match, resource: own.resource, extensions: own.extensions ?? {} } as PaymentPayload
  } catch {
    return { kind: 'closed', reason: 'The payment service did not answer just now. Nothing was charged. Try again in a moment.' }
  }
  let res
  try {
    res = await door.server.verifyPayment(payload, match)
  } catch (err) {
    // A facilitator that answers "invalid" with an error status throws it: that is a refusal with a reason, not an outage.
    if (err instanceof VerifyError && err.invalidReason) return need(err.invalidReason)
    return { kind: 'closed', reason: 'The payment service could not check this payment just now. Nothing was charged. Try again in a moment.' }
  }
  if (!res.isValid) return need(res.invalidReason ?? 'invalid_payment')
  // The facilitator must NAME the payer it verified, and it must be the one the payload claims: the ledger is keyed
  // by it. A verify that names nobody proves nobody.
  if (typeof res.payer !== 'string' || res.payer.toLowerCase() !== claimed) return need('invalid_payment')
  return { kind: 'verified', v: { payer: claimed, payload, requirements: match, payKey, token, door } }
}

/** Whether a row this payment leaves counts as internal: a harness run, the local double, or a testnet. */
const internalRow = (v: Verified, internal: boolean): boolean => internal || v.door.fake || !isMainnet(v.requirements.network)

/** The row kind of a payment: the token it was paid in, or the double. */
const rowKind = (v: Verified) => (v.door.fake ? 'x402-fake' : v.token.symbol === 'USDT' ? 'x402-usdt' : 'x402-usdc')

/**
 * The scan door's "proof only" use of a payment: the wallet already holds the answers, so the authorization proves
 * who is calling and is NOT submitted. It is put on file so it proves the wallet ONCE: the same signature sent again
 * (by anyone who saw it) is refused here, and can never be settled through this door afterwards.
 */
export async function recordProof(v: Verified, o: { product: CryptoProduct; internal: boolean }): Promise<{ ok: true } | { ok: false; http: number; reason: string }> {
  try {
    const opened = await openPayment({ kind: rowKind(v), product: o.product.id, payer: v.payer, network: v.requirements.network, asset: v.requirements.asset, amountAtomic: '0', answers: 0, payKey: v.payKey, isInternal: internalRow(v, o.internal), status: 'proof' })
    if (opened.kind === 'opened') return { ok: true }
    return { ok: false, http: 409, reason: 'This payment authorization was already used once. Nothing was charged. Ask again for the price and sign a new one.' }
  } catch {
    return { ok: false, http: 503, reason: 'The call could not be recorded, so it did not run. Nothing was charged. Try again in a moment.' }
  }
}

export type Settled =
  /** `id`: the payment's row, which its receipt page opens by (lib/crypto-pay/receipt). `answers`: granted by THIS call. A replay of a payment already taken grants nothing more and says `replay`. */
  | { ok: true; id: string; txHash: string; answers: number; replay: boolean; settle?: SettleResponse }
  | { ok: false; http: number; reason: string; settle?: SettleResponse }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function settlePay(v: Verified, o: { product: CryptoProduct; internal: boolean }): Promise<Settled> {
  let opened
  try {
    opened = await openPayment({ kind: rowKind(v), product: o.product.id, payer: v.payer, network: v.requirements.network, asset: v.requirements.asset, amountAtomic: v.requirements.amount, answers: o.product.answers, payKey: v.payKey, isInternal: internalRow(v, o.internal) })
  } catch {
    return { ok: false, http: 503, reason: 'The payment could not be recorded, so it was not taken. Nothing was charged. Try again in a moment.' }
  }
  if (opened.kind === 'duplicate') {
    const row = opened.row
    if ((row.status === 'settled' || row.status === 'granted') && row.txHash) {
      // Already taken. Make sure its answers are there, and say so; never settle or grant it twice.
      await grantOwed(v.payer)
      return { ok: true, id: row.id, txHash: row.txHash, answers: 0, replay: true }
    }
    if (row.status === 'proof') return { ok: false, http: 409, reason: 'This payment authorization was already used once, as proof of the wallet, and was not charged. Ask again for the price and sign a new one.' }
    if (row.status === 'failed') return { ok: false, http: 409, reason: 'This payment authorization already failed once. Nothing was charged. Ask again for the price and sign a new one.' }
    return { ok: false, http: 409, reason: 'This payment is already being processed. Nothing more was charged. Ask again in a moment, with a new authorization if it still has not gone through.' }
  }
  const id = opened.id
  let settle: SettleResponse
  try {
    settle = await v.door.server.settlePayment(v.payload, v.requirements)
    noteListing(settle, (v.payload as { resource?: { url?: string } }).resource?.url)
  } catch (err) {
    // A facilitator that answers "not settled" with an error status throws it. With no transaction named, nothing was
    // submitted: that is a plain failure. Anything else thrown (a timeout, a dropped connection) is UNKNOWN.
    if (err instanceof SettleError && !err.transaction) {
      await markFailed(id, err.errorReason ?? err.errorMessage ?? 'settle refused')
      return { ok: false, http: 402, reason: `The payment did not go through (${err.errorReason ?? 'not settled'}). Nothing was charged.` }
    }
    const words = err instanceof Error ? err.message : 'no answer'
    console.error(`[crypto-pay] settle outcome unknown: payment ${id} payer ${v.payer} (${words.slice(0, 200)})`)
    await markUnknown(id, words)
    return { ok: false, http: 502, reason: `The payment service did not confirm this payment, so no answers were added. If ${v.token.symbol} left your wallet, write to hello@pantessa.com with payment id ${id} and it will be put right.` }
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
      const answers = await grantAnswers(v.payer, o.product.answers, grantReason(o.product.id, v.payKey), payGrantKey(v.payKey), { strict: true })
      await markGranted(id).catch(() => undefined)
      return { ok: true, id, txHash, answers, replay: answers === 0, settle }
    } catch {
      if (attempt < 2) await sleep(150 * (attempt + 1))
    }
  }
  console.error(`[crypto-pay] settled but not granted: payment ${id} payer ${v.payer} tx ${txHash}`)
  return { ok: false, http: 500, reason: `Your payment went through (transaction ${txHash}) but the answers could not be added just now. Send the same payment again and they will be added (nothing more is charged), or write to hello@pantessa.com with payment id ${id}.`, settle }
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
