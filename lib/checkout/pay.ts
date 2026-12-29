// lib/checkout/pay.ts — an order's life: made, taken by one payment, settled, proven on chain, told to the merchant (2026-12-18).
//
// PAID AT MOST ONCE. A payment TAKES the order (open → settling, one conditional UPDATE) before anything is sent to
// the facilitator, so two payers racing cannot both settle (#1062's lesson: a cap checked before spending with
// nothing reserved). pay_key (payer and EIP-3009 nonce) is unique across orders, so one authorization pays one order.
//
// THE PAYEE COMES FROM THE ROW. The challenge and the check are built from the order's snapshotted payout address
// (door.ts payDoorFor). Nothing a request carries can name another.
//
// PAID MEANS PROVEN. After the facilitator reports a settle, the transaction is read from the chain (chain.ts) before
// the order is marked paid and before the merchant hears a word.
//
// WHAT CAN GO WRONG.
//   · The settle is refused with nothing submitted: the order is open again, and the buyer can sign a new payment.
//   · Nobody confirms the settle, or the chain cannot be read yet: the order stays `settling` ("processing") and
//     upkeep() settles its fate from the chain the next times the order is read. It is never reopened by guesswork.
//   · The facilitator names a transaction that does not prove the payment: the order is `failed`, with a note.
import { Prisma } from '@prisma/client'
import { SettleError, type PaymentPayload, type PaymentRequired, type SettleResponse } from '@x402/core/types'
import prisma from '@/lib/db'
import { SITE_URL } from '@/lib/site-url'
import { usdPerEur } from '@/lib/ecb-fx'
import { hashIp, hourStartUTC } from '@/lib/turn-limits'
import { mintSlug } from '@/lib/intent-links'
import { applyDuePayout } from './changes'
import { verifyPay } from '@/lib/crypto-pay/accept'
import { findPayment } from '@/lib/crypto-pay/store'
import { checkoutChoice, checkoutServer, payDoorFor } from './door'
import { confirmOnChain, fateOfNonce, type Expect, type Proof } from './chain'
import { deliver } from './webhook'
import { mailPaid } from './paid-mail'
import { LINK_OPENS_IP_HOURLY, LINK_OPENS_LINK_HOURLY } from './link-spec'
import {
  MAX_ORDER_CENTS,
  MIN_ORDER_CENTS,
  NOT_ON,
  ORDERS_PER_KEY_HOURLY,
  PAY_CALLS_IP_HOURLY,
  FUND_CALLS_IP_HOURLY,
  FUND_CALLS_ORDER_HOURLY,
  PUBLIC_READS_IP_HOURLY,
  definiteRefusal,
  atomicOfCents,
  centsOf,
  currencyOf,
  lifetimeOf,
  metadataOf,
  moneyText,
  orderIsInternal,
  paidEvent,
  referenceOf,
  returnUrlOf,
  statusOf,
  successRedirect,
  usdOfAtomic,
  usdcCentsFor,
  usdcOn,
  webhookDue,
  type OrderRow,
} from './spec'
import { LATE_SCAN_MS } from './stock-direct'
import { descriptionOf } from './description'

export interface MerchantRow {
  id: string
  owner: string
  name: string
  payoutAddress: string
  webhookUrl: string | null
  webhookSecret: string
  /** Where a pay link's price is asked (./links). Absent on rows read before the column existed. */
  quoteUrl?: string | null
  paused: boolean
  /** The opt-in to receive Robinhood Chain stock tokens as they are (./stock-direct). Absent on rows read before the column existed. */
  acceptStocks?: boolean
  createdAt: Date
}

export const findOrder = async (id: string): Promise<OrderRow | null> => (/^co_[a-z0-9]{24}$/.test(id) ? ((await prisma.checkoutOrder.findUnique({ where: { id } })) as OrderRow | null) : null)
export const findMerchant = async (id: string): Promise<MerchantRow | null> => (await prisma.checkoutMerchant.findUnique({ where: { id } })) as MerchantRow | null
export const merchantOf = async (owner: string): Promise<MerchantRow | null> => (await prisma.checkoutMerchant.findUnique({ where: { owner: owner.toLowerCase() } })) as MerchantRow | null

/** True when this key is over its hourly order allowance. Its own bucket (`co:<key id>`); a store hiccup fails open. */
export async function overOrderRate(keyId: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`co:${keyId}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > ORDERS_PER_KEY_HOURLY
  } catch {
    return false
  }
}

/**
 * True when this connection is over its hourly allowance on a public checkout call. Checkout's OWN buckets (`cop:` the
 * pay call, `cog:` the public read), never the credits door's: a pay page that polls must not spend a visitor's
 * allowance at /api/x402, nor the other way round (review 2026-12-18). A store hiccup fails open, like lib/turn-limits.
 */
async function overWindow(key: string | null, cap: number): Promise<boolean> {
  if (!key) return false
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${key}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > cap
  } catch {
    return false
  }
}

export async function overPublicRate(ip: string | null, call: 'pay' | 'read' | 'fund' | 'link', orderId?: string): Promise<boolean> {
  // Opening a pay link makes an order and may call the merchant: its own meter, a connection and a link each.
  if (call === 'link') return (await overWindow(ip ? `col:${hashIp(ip)}` : null, LINK_OPENS_IP_HOURLY)) || (await overWindow(orderId ? `colo:${orderId}` : null, LINK_OPENS_LINK_HOURLY))
  // Funding plans have their own meter, apart from the pay door's (a buyer who ticks many boxes can still pay), and
  // a cap per order that needs no IP.
  if (call === 'fund') return (await overWindow(ip ? `cof:${hashIp(ip)}` : null, FUND_CALLS_IP_HOURLY)) || (await overWindow(orderId ? `cofo:${orderId}` : null, FUND_CALLS_ORDER_HOURLY))
  if (!ip) return false
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`${call === 'pay' ? 'cop' : 'cog'}:${hashIp(ip)}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > (call === 'pay' ? PAY_CALLS_IP_HOURLY : PUBLIC_READS_IP_HOURLY)
  } catch {
    return false
  }
}

/** The orders upkeep is owed: taken and not final, or paid with a webhook due. For the cron, oldest check first. */
export async function sweepOrders(limit = 20): Promise<{ looked: number }> {
  const rows = (await prisma.checkoutOrder.findMany({ where: { OR: [{ status: 'settling' }, { status: 'paid', webhookDeliveredAt: null, webhookAttempts: { lt: 6 } }, { status: 'open', stockQuotedAt: { not: null }, expiresAt: { gt: new Date(Date.now() - LATE_SCAN_MS) } }] }, orderBy: [{ checkedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: limit })) as OrderRow[]
  const due = rows.filter(needsUpkeep)
  for (const o of due) await upkeep(o.id)
  return { looked: due.length }
}

// ── Making an order ─────────────────────────────────────────────────────

export type Made = { ok: true; order: OrderRow } | { ok: false; http: number; error: string }

export async function createOrder(merchant: MerchantRow, body: Record<string, unknown>, internalRun: boolean, from: { payLinkId?: string; db?: Pick<typeof prisma, 'checkoutOrder'> } = {}): Promise<Made> {
  const bad = (error: string, http = 400): Made => ({ ok: false, http, error })
  const choice = checkoutChoice()
  if (choice.kind === 'none') return bad(choice.reason, 503)
  if (merchant.paused) return bad('This merchant is paused. Orders cannot be made until it is resumed on /dashboard/checkout.', 403)
  // A payout change that was HELD (./changes) and whose time has come becomes the store's address here, before the
  // snapshot below reads the row. One that is still waiting is nowhere on the row: the order snapshots the old address.
  merchant = await applyDuePayout(merchant)
  const token = usdcOn(choice.network)
  if (!token) return bad(NOT_ON, 503)

  const currency = currencyOf(body.currency)
  if (!currency) return bad('currency must be "USD" or "EUR".')
  const cents = centsOf(body.amount)
  if (cents === null) return bad('amount must be a number with at most two decimals, like 120 or "120.50".')
  let fxRate: number | null = null
  if (currency === 'EUR') {
    // The ECB's daily reference rate, no markup (lib/ecb-fx). Its fallback constant is good enough to preset a card
    // form and not good enough to price a payment: with no earned rate, a euro order is refused.
    const fx = await usdPerEur()
    if (fx.via !== 'ecb') return bad('The euro rate could not be read just now, so this order was not made. Try again in a minute, or price it in USD.', 503)
    fxRate = fx.rate
  }
  const usdcCents = usdcCentsFor(cents, currency, fxRate)
  if (usdcCents === null) return bad('The amount could not be priced.', 503)
  if (usdcCents < MIN_ORDER_CENTS || usdcCents > MAX_ORDER_CENTS) return bad(`An order is between $${MIN_ORDER_CENTS / 100} and $${(MAX_ORDER_CENTS / 100).toLocaleString('en-US')} of USDC.`)

  const reference = referenceOf(body.reference)
  if (!reference.ok) return bad('reference must be text of at most 200 characters.')
  // What the order is for, in the shop's words (./description): one short line the buyer reads. Words only.
  const described = descriptionOf(body.description)
  if (!described.ok) return bad(described.reason)
  const metadata = metadataOf(body.metadata)
  if (!metadata.ok) return bad(metadata.reason)
  const success = returnUrlOf(body.successUrl)
  if (!success.ok) return bad(`successUrl ${success.reason}.`)
  let cancelUrl: string | null = null
  if (body.cancelUrl !== undefined && body.cancelUrl !== null && body.cancelUrl !== '') {
    const cancel = returnUrlOf(body.cancelUrl)
    if (!cancel.ok) return bad(`cancelUrl ${cancel.reason}.`)
    cancelUrl = cancel.url
  }
  const lifetime = lifetimeOf(body.expiresInSeconds)
  if (lifetime === null) return bad('expiresInSeconds must be a whole number from 60 to 1800.')

  // A pay link makes its order on the connection that holds the link's lock (./links).
  const order = await (from.db ?? prisma).checkoutOrder.create({
    data: {
      id: `co_${mintSlug(24)}`,
      merchantId: merchant.id,
      // THE SNAPSHOT: read from the merchant's row, here and nowhere else.
      payoutAddress: merchant.payoutAddress.toLowerCase(),
      network: choice.network,
      asset: token.address.toLowerCase(),
      amountAtomic: atomicOfCents(usdcCents),
      displayCurrency: currency,
      displayAmount: moneyText(cents),
      fxRate,
      reference: reference.value,
      ...(described.value ? { description: described.value } : {}),
      metadata: metadata.value === null ? Prisma.JsonNull : metadata.value,
      successUrl: success.url,
      cancelUrl,
      status: 'open',
      expiresAt: new Date(Date.now() + lifetime * 1000),
      isInternal: orderIsInternal({ internalRun, fake: choice.kind === 'fake', network: choice.network }),
      // The pay link it was opened from (./links), set by this server and never by a body.
      ...(from.payLinkId ? { payLinkId: from.payLinkId } : {}),
    },
  })
  return { ok: true, order: order as OrderRow }
}

// ── Paying an order ─────────────────────────────────────────────────────

export interface PayAnswer {
  http: number
  body: Record<string, unknown>
  /** Set when the answer is the x402 challenge itself. */
  required?: PaymentRequired
  settle?: SettleResponse
  /** The order changed in a way upkeep should follow (a webhook to send). The route runs it after answering. */
  followUp?: boolean
}

const answer = (http: number, status: string, reason: string, more: Record<string, unknown> = {}): PayAnswer => ({ http, body: { status, reason, ...more } })

function settledAnswer(o: OrderRow): PayAnswer {
  const status = statusOf(o)
  // No transaction here: it names the payer on chain, and this answer goes to anyone who holds the order's id.
  if (status === 'paid') return { http: 200, body: { status: 'paid', id: o.id, redirect: successRedirect(o.successUrl, o.id) } }
  if (status === 'expired') return answer(410, 'expired', 'This order expired before it was paid. Nothing was charged. Go back to the store and start again.')
  if (status === 'failed') return answer(409, 'failed', 'This order could not be completed. If USDC left your wallet, write to hello@pantessa.com with the order id.', { id: o.id })
  if (status === 'processing') return answer(409, 'processing', 'A payment for this order is being confirmed. Nothing more is charged. This page updates by itself.', { id: o.id })
  return answer(409, 'open', 'This order is open.')
}

const authOf = (payload: PaymentPayload) => (payload.payload as { authorization?: { to?: unknown; value?: unknown; validBefore?: unknown; nonce?: unknown } }).authorization ?? {}

const expectOf = (o: OrderRow, payer: string, payKey: string): Expect => ({ network: o.network, asset: o.asset, payer, payee: o.payoutAddress, amountAtomic: o.amountAtomic, nonce: payKey.split(':')[1] ?? '' })

/** Back to open: a payment that definitely did not happen gives the order back, for a new signature. */
async function reopen(o: OrderRow, payKey: string, note: string): Promise<void> {
  await prisma.checkoutOrder.updateMany({ where: { id: o.id, status: 'settling', payKey }, data: { status: 'open', payer: null, payKey: null, validBefore: null, settlingAt: null, checkedAt: null, txHash: null, note: note.slice(0, 300) } })
}

/**
 * ONE PAYMENT, ONE DOOR. A merchant of Pantessa's own may be paid at the credits treasury, so the same signed
 * authorization could be shown to the credits door and to an order of the same amount. The credits door writes its
 * row (same pay key) BEFORE its money moves, so its row is the tell:
 *   'theirs'  the credits door settled it: the money bought answers, never this order
 *   'busy'    the credits door holds it and has not finished: decide nothing yet
 *   'free'    the credits door never saw it, or refused it
 * A read that fails is 'busy': an order is not marked paid on a guess. Reads the credits door's table, changes nothing.
 */
async function creditsDoorHolds(payKey: string): Promise<'free' | 'busy' | 'theirs'> {
  try {
    const row = await findPayment(payKey)
    // 'proof' is a signature that only proved a wallet there: that door never settles it, so it is free to pay an order.
    if (!row || row.status === 'failed' || row.status === 'proof') return 'free'
    return row.status === 'settled' || row.status === 'granted' ? 'theirs' : 'busy'
  } catch {
    return 'busy'
  }
}
const CREDITS_TOOK_IT = 'this payment was taken at the credits door, not for this order'

async function markPaid(id: string): Promise<boolean> {
  const done = await prisma.checkoutOrder.updateMany({ where: { id, status: 'settling' }, data: { status: 'paid', paidAt: new Date(), note: null } })
  return done.count === 1
}

async function markFailed(id: string, note: string): Promise<void> {
  console.error(`[checkout] order ${id} failed: ${note.slice(0, 200)}`)
  await prisma.checkoutOrder.updateMany({ where: { id, status: 'settling' }, data: { status: 'failed', note: note.slice(0, 300) } })
}

export async function payOrder(id: string, payment: unknown | null): Promise<PayAnswer> {
  const order = await findOrder(id)
  if (!order) return answer(404, 'unknown', 'There is no order at this address.')
  if (statusOf(order) !== 'open') return settledAnswer(order)
  const merchant = await findMerchant(order.merchantId)
  if (!merchant || merchant.paused) return answer(403, 'refused', 'This store is not taking payments just now. Nothing was charged.')

  const server = await checkoutServer()
  if (!server.open) return answer(503, 'refused', server.reason)
  const token = usdcOn(order.network)
  // An order made on another network than this server settles on (the env changed in between) is not payable here.
  if (!token || server.network !== order.network || token.address.toLowerCase() !== order.asset) return answer(503, 'refused', 'This order cannot be paid on this server. Nothing was charged.')

  // The door carries the ORDER's payee: the challenge and the check are built from the row.
  const door = payDoorFor(server, order.payoutAddress as `0x${string}`)
  const step = await verifyPay({
    product: { id: 'pack', answers: 0, usd: usdOfAtomic(order.amountAtomic) },
    resource: { url: `${SITE_URL}/api/checkout/orders/${order.id}/pay`, description: `Order ${order.id} at ${merchant.name}`, mimeType: 'application/json' },
    payment,
    door,
  })
  if (step.kind === 'closed') return answer(503, 'refused', step.reason)
  if (step.kind === 'required') return { http: 402, body: {}, required: step.required }
  if (step.kind === 'taken') return answer(409, 'refused', 'This payment authorization was already used. Nothing more was charged. Sign a new one.')
  const v = step.v

  // Belt and braces over the facilitator: what was signed is exactly this order, to this order's payee.
  const auth = authOf(v.payload)
  const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
  if (!same(v.requirements.payTo, order.payoutAddress) || v.requirements.amount !== order.amountAtomic || !same(v.requirements.asset, order.asset) || v.requirements.network !== order.network || !same(auth.to, order.payoutAddress) || String(auth.value) !== order.amountAtomic) {
    return answer(400, 'refused', 'This payment does not match the order. Nothing was charged.')
  }
  const validBefore = Number(auth.validBefore)

  // An authorization the credits door holds is not taken here (see creditsDoorHolds).
  if ((await creditsDoorHolds(v.payKey)) !== 'free') return answer(409, 'refused', 'This payment authorization is already in use elsewhere on Pantessa. Nothing was charged here. Sign a new one.')

  // TAKE THE ORDER. One conditional write: only an open, unexpired order is taken, and only by one payment.
  try {
    const taken = await prisma.checkoutOrder.updateMany({ where: { id: order.id, status: 'open', expiresAt: { gt: new Date() } }, data: { status: 'settling', payer: v.payer, payKey: v.payKey, validBefore: Number.isFinite(validBefore) ? validBefore : null, settlingAt: new Date(), checkedAt: null, note: null } })
    if (taken.count !== 1) {
      const now = await findOrder(order.id)
      return now ? settledAnswer(now) : answer(404, 'unknown', 'There is no order at this address.')
    }
  } catch (err) {
    // pay_key is unique: this authorization already took another order.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return answer(409, 'refused', 'This payment authorization was already used for another order. Nothing more was charged. Sign a new one.')
    return answer(503, 'refused', 'The payment could not be recorded, so it was not taken. Nothing was charged. Try again in a moment.')
  }

  // A settle that did not come back clean. Only a refusal named BEFORE anything is submitted gives the order back.
  // Everything else (a pending broadcast, a timeout, a failure with a transaction named) may still land on chain, so
  // the order stays taken, with any transaction on file, and upkeep() follows the authorization to its end.
  const unclear = async (tx: string | undefined | null, words: string): Promise<PayAnswer> => {
    const txHash = tx && /^0x[0-9a-fA-F]{64}$/.test(tx) ? tx.toLowerCase() : null
    console.error(`[checkout] settle outcome not final: order ${order.id} payer ${v.payer} tx ${txHash ?? 'none'} (${words.slice(0, 200)})`)
    await prisma.checkoutOrder.updateMany({ where: { id: order.id, status: 'settling', payKey: v.payKey }, data: { note: `settle not final: ${words}`.slice(0, 300), ...(txHash ? { txHash } : {}) } }).catch(() => undefined)
    return answer(202, 'processing', 'The payment was sent and is not confirmed yet. Do not pay again: this page checks the chain and updates by itself.', { id: order.id })
  }
  let settle: SettleResponse
  try {
    settle = await v.door.server.settlePayment(v.payload, v.requirements)
  } catch (err) {
    if (err instanceof SettleError) {
      const why = err.errorReason ?? err.errorMessage ?? 'settle refused'
      if (!err.transaction && definiteRefusal(err.errorReason)) {
        await reopen(order, v.payKey, why)
        return answer(402, 'refused', `The payment did not go through (${why}). Nothing was charged.`, { error: why })
      }
      return unclear(err.transaction, why)
    }
    return unclear(null, err instanceof Error ? err.message : 'no answer')
  }
  if (!settle.success || !settle.transaction) {
    const why = settle.errorReason ?? settle.errorMessage ?? 'not settled'
    if (!settle.success && !settle.transaction && definiteRefusal(settle.errorReason)) {
      await reopen(order, v.payKey, why)
      return { ...answer(402, 'refused', `The payment did not go through (${why}). Nothing was charged.`, { error: why }), settle }
    }
    return { ...(await unclear(settle.transaction, why)), settle }
  }

  const txHash = settle.transaction.toLowerCase()
  try {
    await prisma.checkoutOrder.updateMany({ where: { id: order.id, status: 'settling', payKey: v.payKey }, data: { txHash } })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // tx_hash is unique: the facilitator named a transaction that already paid another order.
      await markFailed(order.id, `the facilitator named a transaction another order holds: ${txHash}`)
      return { ...answer(502, 'failed', 'This payment could not be confirmed. If USDC left your wallet, write to hello@pantessa.com with the order id.', { id: order.id }), settle }
    }
    console.error(`[checkout] settled but the transaction was not recorded: order ${order.id} tx ${txHash}`)
  }

  // PROVE IT. The double moves nothing, so there is nothing on chain to read (its orders are internal).
  const proof = server.fake ? 'yes' : await confirmOnChain(txHash, expectOf(order, v.payer, v.payKey))
  if (proof === 'no') {
    await markFailed(order.id, `the chain does not show this payment in ${txHash}`)
    return { ...answer(502, 'failed', 'The payment service reported a payment the chain does not show. The store was not told it was paid. Write to hello@pantessa.com with the order id.', { id: order.id, txHash }), settle }
  }
  if (proof === 'unknown') {
    return { ...answer(202, 'processing', 'Your payment was sent and is being confirmed on chain. Do not pay again: this page updates by itself.', { id: order.id, txHash }), settle }
  }
  const held = await creditsDoorHolds(v.payKey)
  if (held === 'theirs') {
    await markFailed(order.id, CREDITS_TOOK_IT)
    return { ...answer(409, 'failed', 'This payment was used to buy answers on Pantessa, not for this order. The store was not told it was paid. Write to hello@pantessa.com with the order id.', { id: order.id, txHash }), settle }
  }
  if (held === 'busy') return { ...answer(202, 'processing', 'Your payment was sent and is being confirmed. Do not pay again: this page updates by itself.', { id: order.id, txHash }), settle }
  if (!(await markPaid(order.id))) {
    // Proven on chain, and another writer (upkeep) reached the row first: answer from the row.
    const now = await findOrder(order.id)
    return { ...(now ? settledAnswer(now) : answer(404, 'unknown', 'There is no order at this address.')), settle, followUp: true }
  }
  return { http: 200, body: { status: 'paid', id: order.id, txHash, redirect: successRedirect(order.successUrl, order.id) }, settle, followUp: true }
}

// ── Upkeep: what a read of an order sets right ──────────────────────────

/** Send the paid webhook when one is due. One round per claim; rounds are spaced by spec WEBHOOK_ROUND_GAPS_MIN. */
export async function fireWebhook(id: string): Promise<void> {
  const o = await findOrder(id)
  if (!o || !webhookDue(o)) return
  const merchant = await findMerchant(o.merchantId)
  if (!merchant?.webhookUrl) return
  // The claim: only one caller sends this round.
  const claim = await prisma.checkoutOrder.updateMany({ where: { id, status: 'paid', webhookDeliveredAt: null, webhookAttempts: o.webhookAttempts }, data: { webhookAttempts: { increment: 1 }, webhookLastAt: new Date() } })
  if (claim.count !== 1) return
  if (await deliver(merchant.webhookUrl, merchant.webhookSecret, paidEvent(o))) await prisma.checkoutOrder.update({ where: { id }, data: { webhookDeliveredAt: new Date() } })
}

/** Settle the fate of an order left `settling`, from the chain. Throttled, and claimed so one caller does it at a time. */
async function reconcile(o: OrderRow): Promise<void> {
  if (o.status !== 'settling' || !o.payer || !o.payKey || !o.settlingAt) return
  const now = Date.now()
  const age = now - o.settlingAt.getTime()
  // The pay route may still be at work (a settle can take 20 seconds, the chain read 20 more).
  if (age < (o.txHash ? 30_000 : 90_000)) return
  if (o.checkedAt && now - o.checkedAt.getTime() < 20_000) return
  const claim = await prisma.checkoutOrder.updateMany({ where: { id: o.id, status: 'settling', checkedAt: o.checkedAt }, data: { checkedAt: new Date() } })
  if (claim.count !== 1) return
  const expect = expectOf(o, o.payer, o.payKey)

  const validBefore = o.validBefore ?? Math.floor(o.settlingAt.getTime() / 1000) + 900
  // Past its window (and a minute more): the authorization can never move money now.
  const past = now / 1000 > validBefore + 60
  let txHash = o.txHash
  let proof: Proof = txHash ? await confirmOnChain(txHash, expect, 0) : 'unknown'
  if (proof === 'unknown') {
    // A transaction on file that the chain does not show yet: wait for it while the authorization is still live.
    // After that (dropped, replaced under another hash, or never real), the authorization's own fate decides.
    if (txHash && !past) return
    const fate = await fateOfNonce(expect, Math.floor(o.settlingAt.getTime() / 1000), validBefore)
    if (fate.kind === 'unknown') return
    if (fate.kind === 'unused') {
      if (past) await reopen(o, o.payKey, 'the payment was never settled')
      return
    }
    if (fate.kind === 'cancelled') {
      await reopen(o, o.payKey, 'the payment authorization was cancelled by its signer')
      return
    }
    if (fate.txHash !== txHash) {
      txHash = fate.txHash
      try {
        await prisma.checkoutOrder.updateMany({ where: { id: o.id, status: 'settling' }, data: { txHash } })
      } catch {
        await markFailed(o.id, `the payment's transaction ${txHash} is already on another order`)
        return
      }
    }
    proof = await confirmOnChain(txHash, expect, 0)
  }
  if (proof === 'yes') {
    const held = await creditsDoorHolds(o.payKey)
    if (held === 'theirs') await markFailed(o.id, CREDITS_TOOK_IT)
    else if (held === 'free') await markPaid(o.id)
    // 'busy': left as it is; the next sweep reads it again.
  } else if (proof === 'no' && txHash) await markFailed(o.id, `the chain does not show this payment in ${txHash}`)
}

/** Run after a read: follow a `settling` order to its end, then send a webhook that is due. Never throws. */
export async function upkeep(id: string): Promise<void> {
  try {
    const o = await findOrder(id)
    if (!o) return
    if (o.status === 'settling') await reconcile(o)
    // An order priced in shares: the transfer may be on chain with nobody having said so (./stock-direct-server).
    else if (awaitsShares(o)) await (await import('./stock-direct-server')).reconcileDirect(o)
    await fireWebhook(id)
    // The owner's own notice (./paid-mail), after the webhook. Once an order, on its own clock, and it never throws.
    await mailPaid(id)
  } catch (err) {
    console.error(`[checkout] upkeep of ${id} failed: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}`)
  }
}

/** Whether a read of this order should be followed by upkeep. Cheap and pure, so a list can ask it of every row. */
export const needsUpkeep = (o: OrderRow): boolean => o.status === 'settling' || webhookDue(o) || awaitsShares(o)
/** An order priced in shares that nothing has paid yet, while a transfer for it could still turn up. */
function awaitsShares(o: Pick<OrderRow, 'status' | 'expiresAt' | 'stockQuotedAt'>, now: number = Date.now()): boolean {
  return o.status === 'open' && !!o.stockQuotedAt && now < o.expiresAt.getTime() + LATE_SCAN_MS
}
