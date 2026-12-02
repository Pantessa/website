// GET /api/x/record?handle=&sym=&side=&pins=  →  RecordResponse (lib/called-it/spec).
// The read itself is lib/called-it/record readRecord, shared with the pages.
import { NextResponse } from 'next/server'
import { readRecord } from '@/lib/called-it/record'
import { requesterOf } from '@/lib/called-it/scan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams
  const requester = await requesterOf(req)
  try {
    const { http, body } = await readRecord({ handle: q.get('handle'), symbol: q.get('sym'), side: q.get('side'), pins: q.get('pins'), requester })
    return NextResponse.json(body, { status: http, headers: { 'cache-control': 'no-store' } })
  } catch {
    // A page that polls this while a scan runs must never get a bare 500 with no words (squad scan-gtm): it would
    // read as "the scan broke" when the scan is still running, or done. A look spends nothing.
    return NextResponse.json({ status: 'refused', reason: 'The record did not load just now. Try again in a moment. A scan that is running keeps running.', next: [{ label: 'Plot a handle', href: '/x' }] }, { status: 503, headers: { 'cache-control': 'no-store' } })
  }
}
