// GET /api/x/record?handle=&sym=&side=&pins=  →  RecordResponse (lib/called-it/spec).
// The read itself is lib/called-it/record readRecord, shared with the pages.
import { NextResponse } from 'next/server'
import { readRecord } from '@/lib/called-it/record'
import { requesterOf } from '@/lib/called-it/scan'
import { clientIpFrom, hashIp } from '@/lib/turn-limits'
import { connectionKey } from '@/lib/called-it/connection'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams
  const requester = await requesterOf(req)
  // The connection, as a salted hash, exactly as the scan route hands it in: the look counts the free scans this
  // connection has started today, so it never offers a free scan the press would refuse.
  // An IPv6 address counts as its /64 (lib/called-it/connection): a new address in the same /64 is the same connection.
  const ip = connectionKey(clientIpFrom(req.headers))
  try {
    const { http, body } = await readRecord({ handle: q.get('handle'), symbol: q.get('sym'), side: q.get('side'), pins: q.get('pins'), requester, ipHash: ip ? hashIp(ip) : null })
    return NextResponse.json(body, { status: http, headers: { 'cache-control': 'no-store' } })
  } catch {
    // A page that polls this while a scan runs must never get a bare 500 with no words (squad scan-gtm): it would
    // read as "the scan broke" when the scan is still running, or done. A look spends nothing.
    return NextResponse.json({ status: 'refused', reason: 'The record did not load just now. Try again in a moment. A scan that is running keeps running.', next: [{ label: 'Plot a handle', href: '/x' }] }, { status: 503, headers: { 'cache-control': 'no-store' } })
  }
}
