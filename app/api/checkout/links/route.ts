// /api/checkout/links  →  a merchant's pay links (lib/checkout/links). Bearer yf_… or the owner's session.
//   POST  make one: { title, successUrl?, cancelUrl?, params?, amount?, currency?, once? }
//         With an amount the link is fixed, and the amount must fit the order limits now, not only when it is opened.
//         With none it is priced by the merchant's quote address each time it is opened (set on /dashboard/checkout).
//         No successUrl: the buyer ends on this site's own thank-you page (/pay/thanks), stored as its full address.
//         There is no field for a receiving address.
//         Answer: { id, url, ... }. Hand `url` to whoever pays.
//   GET   the merchant's links, newest first, each with `paidCount` (orders paid through it).
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { mintSlug } from '@/lib/intent-links'
import { isInternalRun } from '@/lib/internal-run'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { linkCaller } from '@/lib/checkout/auth'
import { overOrderRate } from '@/lib/checkout/pay'
import { LINKS_PER_MERCHANT, linkDraftOf, merchantLink, thanksUrlOf, type PayLinkRow } from '@/lib/checkout/link-spec'
import { linkOrigin } from '@/lib/checkout/links'
import { usdPerEur } from '@/lib/ecb-fx'
import { Prisma } from '@prisma/client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const who = await linkCaller(req, true)
  if (!who.ok) return json({ error: who.error }, who.http)
  if (await overOrderRate(`links:${who.keyId}`)) return json({ error: 'Too many links were made in the last hour. Try again within the hour.' }, 429)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object of at most 4,096 characters.' }, 400)
  // A euro amount is weighed against the limits at the day's rate (or about a dollar a euro if none can be read).
  const rate = body.currency === 'EUR' || body.currency === 'eur' ? (await usdPerEur()).rate : null
  const origin = linkOrigin(req.nextUrl)
  const draft = linkDraftOf(body, !!who.merchant.quoteUrl, process.env, { thanksUrl: thanksUrlOf(origin), usdPerEur: rate })
  if (!draft.ok) return json({ error: draft.error }, 400)
  if ((await prisma.checkoutPayLink.count({ where: { merchantId: who.merchant.id } })) >= LINKS_PER_MERCHANT) return json({ error: `A store keeps at most ${LINKS_PER_MERCHANT} links. Write to hello@pantessa.com if you need more.` }, 409)
  const d = draft.data
  const link = (await prisma.checkoutPayLink.create({
    data: { id: `pl_${mintSlug(16)}`, merchantId: who.merchant.id, title: d.title, params: d.params === null ? Prisma.JsonNull : d.params, amount: d.amount, currency: d.currency, successUrl: d.successUrl, cancelUrl: d.cancelUrl, once: d.once, isInternal: isInternalRun(req.headers, body) },
  })) as PayLinkRow
  return json(merchantLink(link, origin, 0), 201)
}

export async function GET(req: NextRequest) {
  const who = await linkCaller(req, false)
  if (!who.ok) return json({ error: who.error }, who.http)
  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50))
  // Scoped by the caller's own merchant id, always.
  const rows = (await prisma.checkoutPayLink.findMany({ where: { merchantId: who.merchant.id }, orderBy: { createdAt: 'desc' }, take: limit })) as PayLinkRow[]
  // How many times each was paid: the merchant's own orders only, counted by the link they came through.
  const paid = rows.length
    ? await prisma.checkoutOrder
        .groupBy({ by: ['payLinkId'], where: { merchantId: who.merchant.id, payLinkId: { in: rows.map((l) => l.id) }, status: 'paid' }, _count: { _all: true } })
        .catch(() => null)
    : []
  const count = new Map((paid ?? []).map((g) => [g.payLinkId, g._count._all]))
  const origin = linkOrigin(req.nextUrl)
  return json({ quoteUrl: who.merchant.quoteUrl ?? null, links: rows.map((l) => merchantLink(l, origin, paid ? (count.get(l.id) ?? 0) : undefined)) }, 200)
}
