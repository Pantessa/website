// GET /api/checkout/merchant/export  →  the signed-in owner's orders as a CSV file, newest first (lib/checkout/export).
// SESSION ONLY: a request that carries an API key is refused. The store is found from the session's own wallet and
// nothing in the request can name another. At most EXPORT_ROWS_MAX orders; the file's name says so when some were left out.
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { getSessionAddress } from '@/lib/auth'
import { json } from '@/lib/crypto-pay/http'
import { merchantOf } from '@/lib/checkout/pay'
import { EXPORT_ROWS_MAX, exportFilename, ordersCsv, type ExportRow } from '@/lib/checkout/export'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization')) return json({ error: 'Orders are downloaded from your signed-in dashboard, not with an API key.' }, 401)
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  const merchant = await merchantOf(owner)
  if (!merchant) return json({ error: 'This wallet has no store yet.' }, 404)
  const found = (await prisma.checkoutOrder.findMany({ where: { merchantId: merchant.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: EXPORT_ROWS_MAX + 1 })) as ExportRow[]
  const cut = found.length > EXPORT_ROWS_MAX
  const orders = found.slice(0, EXPORT_ROWS_MAX)
  // An order opened from a pay link with no words of its own is described by the link's title.
  const links = orders.some((o) => o.payLinkId) ? await prisma.checkoutPayLink.findMany({ where: { merchantId: merchant.id }, select: { id: true, title: true } }) : []
  const titles = new Map(links.map((l) => [l.id, l.title]))
  const now = new Date()
  return new Response(ordersCsv(orders.map((o) => ({ ...o, linkTitle: o.payLinkId ? titles.get(o.payLinkId) : null })), now.getTime()), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${exportFilename(now, cut)}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}
