// POST /api/checkout/orders  →  make an order (Pantessa Checkout, lib/checkout). Merchant side: Bearer yf_….
//   Body: amount, currency ("USD" | "EUR"), reference, description (what it is for: one short line the buyer reads),
//   metadata, successUrl, cancelUrl, expiresInSeconds (default 900, max 1800).
//   Answer: { id, url, amountUsdc, expiresAt }. Send the buyer to `url`.
//   There is no field for a receiving address: an order is paid to the merchant's payout address, snapshotted here.
// GET  /api/checkout/orders?status=&since=&limit=  →  the merchant's orders, newest first.
import { after, type NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { isInternalRun } from '@/lib/internal-run'
import { SITE_URL } from '@/lib/site-url'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { merchantCaller } from '@/lib/checkout/auth'
import { createOrder, needsUpkeep, overOrderRate, upkeep } from '@/lib/checkout/pay'
import { describedOrder } from '@/lib/checkout/buyer-view'
import type { OrderRow } from '@/lib/checkout/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const who = await merchantCaller(req)
  if (!who.ok) return json({ error: who.error }, who.http)
  if (await overOrderRate(who.keyId)) return json({ error: 'Too many orders from this key in the last hour. Try again within the hour.' }, 429)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object of at most 4,096 characters.' }, 400)
  const made = await createOrder(who.merchant, body, isInternalRun(req.headers, body))
  if (!made.ok) return json({ error: made.error }, made.http)
  const o = describedOrder(made.order, SITE_URL)
  return json({ id: o.id, url: o.url, amountUsdc: o.amountUsdc, expiresAt: o.expiresAt, status: o.status, livemode: o.livemode, description: o.description }, 201)
}

const STATUSES = ['open', 'processing', 'paid', 'expired', 'failed'] as const

export async function GET(req: NextRequest) {
  const who = await merchantCaller(req)
  if (!who.ok) return json({ error: who.error }, who.http)
  const q = req.nextUrl.searchParams
  const status = q.get('status')
  if (status && !(STATUSES as readonly string[]).includes(status)) return json({ error: `status is one of ${STATUSES.join(', ')}.` }, 400)
  const sinceRaw = q.get('since')
  const since = sinceRaw ? new Date(sinceRaw) : null
  if (since && Number.isNaN(since.getTime())) return json({ error: 'since must be a date, like 2026-12-01 or an ISO time.' }, 400)
  const limit = Math.min(500, Math.max(1, Number(q.get('limit')) || 100))
  const now = new Date()
  const byStatus =
    status === 'open' ? { status: 'open', expiresAt: { gt: now } }
    : status === 'expired' ? { OR: [{ status: 'expired' }, { status: 'open', expiresAt: { lte: now } }] }
    : status === 'processing' ? { status: 'settling' }
    : status ? { status }
    : {}
  // Scoped by the caller's own merchant id, always: there is no way to name another merchant.
  const rows = (await prisma.checkoutOrder.findMany({ where: { merchantId: who.merchant.id, ...(since ? { createdAt: { gte: since } } : {}), ...byStatus }, orderBy: { createdAt: 'desc' }, take: limit })) as OrderRow[]
  const due = rows.filter(needsUpkeep).slice(0, 5)
  if (due.length) after(async () => { for (const o of due) await upkeep(o.id) })
  return json({ orders: rows.map((o) => describedOrder(o, SITE_URL, now.getTime())) }, 200)
}
