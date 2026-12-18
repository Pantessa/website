// POST /api/checkout/links/<id>/open  →  a visitor pressed continue on a pay link (lib/checkout/links). Public.
//
// NOTHING in the request is read but the link's id in the path and the internal-run mark: the amount is the link's
// own or the merchant's signed quote, the payee is the merchant's stored address, and the order is an ordinary one.
// Answer: { url } (the pay page of the order). A POST and never a GET, so a crawler or a link preview makes no order.
import type { NextRequest } from 'next/server'
import { connectionKey } from '@/lib/called-it/connection'
import { isInternalRun } from '@/lib/internal-run'
import { clientIpFrom } from '@/lib/turn-limits'
import { json } from '@/lib/crypto-pay/http'
import { findLink, openLink } from '@/lib/checkout/links'
import { findMerchant, overPublicRate } from '@/lib/checkout/pay'
import { NOT_ON, checkoutOn } from '@/lib/checkout/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!checkoutOn()) return json({ error: NOT_ON }, 503)
  const link = await findLink((await params).id).catch(() => null)
  const merchant = link ? await findMerchant(link.merchantId).catch(() => null) : null
  if (!link || !merchant) return json({ error: 'There is no pay link at this address.' }, 404)
  if (await overPublicRate(connectionKey(clientIpFrom(req.headers)), 'link', link.id)) return json({ error: 'This link was opened too many times in the last hour. Nothing was charged. Try again within the hour.' }, 429)
  const opened = await openLink(link, merchant, isInternalRun(req.headers, null))
  if (!opened.ok) {
    if (opened.log) console.warn('[checkout] pay link not opened', link.id, opened.log)
    return json({ error: opened.error, ...(opened.state ? { state: opened.state } : {}), ...(opened.says ? { says: opened.says } : {}) }, opened.http)
  }
  return json({ url: opened.url, reused: opened.reused }, 200)
}
