import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import prisma from '@/lib/db'
import { getStripe, billingOrigin } from '@/lib/stripe'
import { CROSS_SITE_REFUSAL, sameOrigin } from '@/lib/community/origin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Stripe Billing Portal — upgrades, downgrades, card changes, cancellation
// all live there so we never re-implement subscription management UI.
export async function POST(req: NextRequest) {
  // Our own page asked (review, lane abuse). The dashboard's button posts no
  // body, so this is the origin check alone, without the JSON rule.
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Sign in with your wallet first.' }, { status: 401 })

  const stripe = getStripe()
  if (!stripe) {
    return NextResponse.json(
      { error: 'Billing is not open yet. Write to hello@pantessa.com and we will sort it out by hand.', detail: 'STRIPE_SECRET_KEY is not configured on this deployment.' },
      { status: 503 },
    )
  }

  const row = await prisma.subscription.findUnique({ where: { ownerAddress: addr.toLowerCase() } }).catch(() => null)
  if (!row?.stripeCustomerId) {
    return NextResponse.json({ error: 'No billing account yet. It opens with your first paid plan.' }, { status: 400 })
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: row.stripeCustomerId,
    return_url: `${billingOrigin(req.nextUrl.origin)}/dashboard/plan`,
  })
  return NextResponse.json({ url: session.url })
}
