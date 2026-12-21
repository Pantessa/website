// lib/checkout/deliveries.ts — the record of webhook attempts, the dashboard's test event, and "Send again" (2026-12-21).
//
// The record (checkout_webhook_deliveries, prisma/ddl/2026-12-21-checkout-webhook-deliveries.sql) says what happened
// on each try and nothing that was sent: no secret, no signature, no body, only the host of the URL. It is written by
// lib/checkout/webhook deliverWithOutcome, and a failure to write it never fails a delivery.
//
// The test event is `checkout.test`, never `checkout.order.paid`: a store that fulfils on paid must not fulfil on a
// test. It names no order and carries no money fields. It goes through the same fence and signer as a real event.
import prisma from '@/lib/db'
import { mintSlug } from '@/lib/intent-links'
import { hourStartUTC } from '@/lib/turn-limits'
import { findOrder, type MerchantRow } from './pay'
import { WEBHOOK_EVENT, paidEvent } from './spec'
import { deliverWithOutcome, type DeliveryContext, type DeliveryOutcome } from './webhook'

export const TEST_EVENT = 'checkout.test' as const
/** Test events a store may send in an hour. */
export const TESTS_PER_STORE_HOURLY = 12
/** "Send again" presses a store may make in an hour. */
export const RESENDS_PER_STORE_HOURLY = 20

export interface DeliveryView {
  id: string
  eventType: string
  eventId: string
  orderId: string | null
  host: string | null
  status: number | null
  error: string | null
  ms: number | null
  attempt: number
  manual: boolean
  at: string
}

interface DeliveryRow {
  id: bigint
  merchant_id: string
  order_id: string | null
  event_type: string
  event_id: string
  url_host: string | null
  status_code: number | null
  error: string | null
  ms: number | null
  attempt: number
  manual: boolean
  created_at: Date
}

const clip = (s: string | null | undefined, n: number) => (typeof s === 'string' ? s.slice(0, n) : null)

/** Write one row per try. Who it is for comes from ctx, or for a paid event from its order. Throws only to its caller's catch. */
export async function recordDeliveries(event: { id: string; type: string; data?: unknown }, out: DeliveryOutcome, ctx: DeliveryContext = {}): Promise<void> {
  if (!out.tries.length) return
  let merchantId = ctx.merchantId ?? null
  let orderId = ctx.orderId ?? null
  let round = ctx.round ?? null
  if (event.type === WEBHOOK_EVENT && (!merchantId || !orderId)) {
    const id = (event.data as { id?: unknown } | undefined)?.id
    const o = typeof id === 'string' ? await findOrder(id) : null
    if (!o) return
    merchantId = merchantId ?? o.merchantId
    orderId = o.id
    if (round === null && !ctx.manual) round = o.webhookAttempts
  }
  if (!merchantId) return
  for (const t of out.tries) {
    await prisma.$executeRaw`
      INSERT INTO checkout_webhook_deliveries (merchant_id, order_id, event_type, event_id, url_host, status_code, error, ms, attempt, round, manual)
      VALUES (${merchantId}, ${orderId}, ${clip(event.type, 60)}, ${clip(event.id, 80)}, ${clip(out.host, 255)}, ${t.status}, ${t.error}, ${Math.max(0, Math.round(t.ms))}, ${t.attempt}, ${round}, ${ctx.manual === true})
    `
  }
}

const viewOf = (r: DeliveryRow): DeliveryView => ({
  id: String(r.id),
  eventType: r.event_type,
  eventId: r.event_id,
  orderId: r.order_id,
  host: r.url_host,
  status: r.status_code,
  error: r.error,
  ms: r.ms,
  attempt: r.attempt,
  manual: r.manual,
  at: r.created_at.toISOString(),
})

/** The store's latest tries, newest first. An empty list when the table is not there yet. */
export async function listDeliveries(merchantId: string, limit = 20): Promise<DeliveryView[]> {
  try {
    const rows = await prisma.$queryRaw<DeliveryRow[]>`
      SELECT id, merchant_id, order_id, event_type, event_id, url_host, status_code, error, ms, attempt, manual, created_at
      FROM checkout_webhook_deliveries WHERE merchant_id = ${merchantId}
      ORDER BY created_at DESC, id DESC LIMIT ${Math.min(Math.max(1, limit), 50)}
    `
    return rows.map(viewOf)
  } catch {
    return []
  }
}

export interface OrderHook {
  /** When a 2xx landed for this order's paid event, if one did. */
  deliveredAt: string | null
  /** Delivery rounds spent by the automatic sender. */
  rounds: number
  /** The latest try's outcome, when one is on record. */
  last: { status: number | null; error: string | null; at: string } | null
}

/** Webhook state of the store's recent orders: delivered or not, from the order row; the last try, from the record. */
export async function orderHooks(merchantId: string, take = 25): Promise<Record<string, OrderHook>> {
  const orders = await prisma.checkoutOrder.findMany({ where: { merchantId }, orderBy: { createdAt: 'desc' }, take, select: { id: true, webhookAttempts: true, webhookDeliveredAt: true } })
  const out: Record<string, OrderHook> = {}
  for (const o of orders) out[o.id] = { deliveredAt: o.webhookDeliveredAt ? o.webhookDeliveredAt.toISOString() : null, rounds: o.webhookAttempts, last: null }
  const ids = orders.map((o) => o.id)
  if (!ids.length) return out
  try {
    const rows = await prisma.$queryRaw<{ order_id: string; status_code: number | null; error: string | null; created_at: Date }[]>`
      SELECT DISTINCT ON (order_id) order_id, status_code, error, created_at
      FROM checkout_webhook_deliveries WHERE merchant_id = ${merchantId} AND order_id = ANY(${ids}::text[])
      ORDER BY order_id, created_at DESC, id DESC
    `
    for (const r of rows) if (Object.hasOwn(out, r.order_id)) out[r.order_id].last = { status: r.status_code, error: r.error, at: r.created_at.toISOString() }
  } catch {
    // No record table yet: the order row alone says delivered or not.
  }
  return out
}

/** True when this store is over its hourly allowance for a press. Its own bucket; a store hiccup fails CLOSED here (a test is never urgent). */
export async function overSignalRate(merchantId: string, kind: 'test' | 'resend'): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO unsigned_turn_windows (key, window_start, count)
      VALUES (${`${kind === 'test' ? 'cwt' : 'cwr'}:${merchantId}`}, ${hourStartUTC()}, 1)
      ON CONFLICT (key, window_start)
      DO UPDATE SET count = unsigned_turn_windows.count + 1
      RETURNING count
    `
    return Number(rows[0]?.count ?? 0) > (kind === 'test' ? TESTS_PER_STORE_HOURLY : RESENDS_PER_STORE_HOURLY)
  } catch {
    return true
  }
}

/** The test event. Pure but for the id and clock. Never an order, never an amount, never `checkout.order.paid`. */
export function testEvent(now: Date = new Date()) {
  return {
    id: `evt_test_${mintSlug(20)}`,
    type: TEST_EVENT,
    created: now.toISOString(),
    data: {
      test: true,
      livemode: false,
      message: 'A test from your Pantessa dashboard. No order was made and no money moved.',
    },
  }
}

export interface SignalResult {
  ok: boolean
  eventId: string
  eventType: string
  host: string | null
  last: { status: number | null; error: string | null; ms: number } | null
  tries: number
}

const resultOf = (event: { id: string; type: string }, out: DeliveryOutcome): SignalResult => {
  const last = out.tries[out.tries.length - 1] ?? null
  return { ok: out.ok, eventId: event.id, eventType: event.type, host: out.host, last: last ? { status: last.status, error: last.error, ms: last.ms } : null, tries: out.tries.length }
}

/** Send the test event to the store's saved webhook address. The caller has checked the session and the rate. */
export async function sendTest(m: MerchantRow): Promise<SignalResult | null> {
  if (!m.webhookUrl) return null
  const event = testEvent()
  const out = await deliverWithOutcome(m.webhookUrl, m.webhookSecret, event, process.env, { merchantId: m.id, orderId: null, round: null, manual: true, maxTries: 1 })
  return resultOf(event, out)
}

/**
 * "Send again": the paid event of one of this store's paid orders, with the same event id and the same body (only the
 * signature's timestamp is new), so a careful handler stays idempotent. A landed 2xx marks the order delivered.
 */
export async function resendPaid(m: MerchantRow, orderId: string): Promise<{ ok: false; http: number; error: string } | { ok: true; result: SignalResult }> {
  if (!m.webhookUrl) return { ok: false, http: 409, error: 'This store has no webhook address. Add one first.' }
  const o = await findOrder(orderId)
  if (!o || o.merchantId !== m.id) return { ok: false, http: 404, error: 'There is no such order in this store.' }
  if (o.status !== 'paid') return { ok: false, http: 409, error: 'Only a paid order has a paid event to send.' }
  const event = paidEvent(o)
  const out = await deliverWithOutcome(m.webhookUrl, m.webhookSecret, event, process.env, { merchantId: m.id, orderId: o.id, round: null, manual: true })
  if (out.ok) await prisma.checkoutOrder.updateMany({ where: { id: o.id, webhookDeliveredAt: null }, data: { webhookDeliveredAt: new Date() } })
  return { ok: true, result: resultOf(event, out) }
}
