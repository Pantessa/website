import { NextRequest, NextResponse } from 'next/server'
import { sweepOrders } from '@/lib/checkout/pay'
import { applyDuePayouts } from '@/lib/checkout/changes'
import { sweepPaidMail } from '@/lib/checkout/paid-mail'
import { checkoutOn } from '@/lib/checkout/spec'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Pantessa Checkout's upkeep (lib/checkout/pay, 2026-12-18): every five minutes (vercel.json), follow each order a
// payment took and did not finish to its end on chain, and send the paid webhooks that are due. The same upkeep runs
// when an order is read; this is for the order nobody reads. Same auth as every cron here: no CRON_SECRET set = route
// disabled (fail closed). With Checkout off it does nothing, and with no such orders it is one indexed read.
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}`
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  if (!checkoutOn()) return NextResponse.json({ on: false, looked: 0 })
  try {
    // A held payout change whose time has come (lib/checkout/changes) takes effect here for the store nobody reads.
    // A failure there never stops the order sweep.
    const payoutChanges = await applyDuePayouts().catch(() => null)
    // The owner's paid emails that failed and are due again (lib/checkout/paid-mail). It never throws.
    const mailRetries = await sweepPaidMail()
    return NextResponse.json({ on: true, ...(await sweepOrders()), payoutChanges, mailRetries })
  } catch (e) {
    console.error('[checkout] sweep failed:', (e as Error).message)
    return NextResponse.json({ error: 'The sweep failed. See the server log.' }, { status: 500 })
  }
}
