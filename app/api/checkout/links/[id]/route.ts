// /api/checkout/links/<id>  →  one pay link, for its merchant (Bearer yf_… or the owner's session).
//   GET    the link
//   PATCH  { active: false } closes it (nobody can open it any more; an order already made is untouched),
//          { active: true } opens it again. Nothing else about a link changes: make a new one.
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { SITE_URL } from '@/lib/site-url'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { linkCaller } from '@/lib/checkout/auth'
import { findLink } from '@/lib/checkout/links'
import { merchantLink, type PayLinkRow } from '@/lib/checkout/link-spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NONE = 'There is no pay link with this id on your merchant.'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await linkCaller(req, false)
  if (!who.ok) return json({ error: who.error }, who.http)
  const link = await findLink((await params).id)
  // Another merchant's link reads exactly like one that does not exist.
  if (!link || link.merchantId !== who.merchant.id) return json({ error: NONE }, 404)
  return json(merchantLink(link, SITE_URL), 200)
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await linkCaller(req, true)
  if (!who.ok) return json({ error: who.error }, who.http)
  const link = await findLink((await params).id)
  if (!link || link.merchantId !== who.merchant.id) return json({ error: NONE }, 404)
  const body = await bodyOf(req)
  if (!body || typeof body.active !== 'boolean') return json({ error: 'Send { "active": false } to close the link or { "active": true } to open it again.' }, 400)
  const next = (await prisma.checkoutPayLink.update({ where: { id: link.id }, data: { active: body.active } })) as PayLinkRow
  return json(merchantLink(next, SITE_URL), 200)
}
