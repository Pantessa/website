// /api/checkout/links  →  a merchant's pay links (lib/checkout/links). Bearer yf_… or the owner's session.
//   POST  make one: { title, successUrl, cancelUrl?, params?, amount?, currency?, once? }
//         With an amount the link is fixed. With none it is priced by the merchant's quote address each time it is
//         opened (set on /dashboard/checkout). There is no field for a receiving address.
//         Answer: { id, url, ... }. Hand `url` to whoever pays.
//   GET   the merchant's links, newest first.
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { mintSlug } from '@/lib/intent-links'
import { isInternalRun } from '@/lib/internal-run'
import { SITE_URL } from '@/lib/site-url'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { linkCaller } from '@/lib/checkout/auth'
import { overOrderRate } from '@/lib/checkout/pay'
import { LINKS_PER_MERCHANT, linkDraftOf, merchantLink, type PayLinkRow } from '@/lib/checkout/link-spec'
import { Prisma } from '@prisma/client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const who = await linkCaller(req, true)
  if (!who.ok) return json({ error: who.error }, who.http)
  if (await overOrderRate(`links:${who.keyId}`)) return json({ error: 'Too many links were made in the last hour. Try again within the hour.' }, 429)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object of at most 4,096 characters.' }, 400)
  const draft = linkDraftOf(body, !!who.merchant.quoteUrl)
  if (!draft.ok) return json({ error: draft.error }, 400)
  if ((await prisma.checkoutPayLink.count({ where: { merchantId: who.merchant.id } })) >= LINKS_PER_MERCHANT) return json({ error: `A merchant keeps at most ${LINKS_PER_MERCHANT} links. Write to hello@pantessa.com if you need more.` }, 409)
  const d = draft.data
  const link = (await prisma.checkoutPayLink.create({
    data: { id: `pl_${mintSlug(16)}`, merchantId: who.merchant.id, title: d.title, params: d.params === null ? Prisma.JsonNull : d.params, amount: d.amount, currency: d.currency, successUrl: d.successUrl, cancelUrl: d.cancelUrl, once: d.once, isInternal: isInternalRun(req.headers, body) },
  })) as PayLinkRow
  return json(merchantLink(link, SITE_URL), 201)
}

export async function GET(req: NextRequest) {
  const who = await linkCaller(req, false)
  if (!who.ok) return json({ error: who.error }, who.http)
  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50))
  // Scoped by the caller's own merchant id, always.
  const rows = (await prisma.checkoutPayLink.findMany({ where: { merchantId: who.merchant.id }, orderBy: { createdAt: 'desc' }, take: limit })) as PayLinkRow[]
  return json({ quoteUrl: who.merchant.quoteUrl ?? null, links: rows.map((l) => merchantLink(l, SITE_URL)) }, 200)
}
