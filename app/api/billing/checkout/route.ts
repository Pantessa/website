import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { getSessionAddress } from '@/lib/auth'
import prisma from '@/lib/db'
import { getStripe, billingOrigin } from '@/lib/stripe'
import { ANSWER_PACK, PLAN_BY_ID, isBillingInterval, isPlanId, planChargeUsd, stripeProductFor } from '@/lib/plans'
import { checkoutReturn } from '@/lib/pricing-return'
import { alreadyOnPlan } from '@/lib/billing'
import { CROSS_SITE_REFUSAL, sameOriginJson } from '@/lib/community/origin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Start a Stripe Checkout session. Two things are for sale (pricing v2):
//   { plan: 'plus', interval?: 'month' | 'year' }  → the Plus subscription
//   { pack: true }                                  → one pack of banked answers
// Retired plans (growth | scale) are refused — nothing sells them any more.
// SIWE session only (a
// Bearer key must not be able to start charging its owner's card). The price
// is authored inline from lib/plans.ts (`price_data`) — the single source, so
// /pricing and checkout can't drift — but attached to the plan's live Stripe
// Product (stripeProductFor) when one is set, so the dashboard shows one
// product per plan instead of an ad-hoc product per session. The webhook
// activates the plan.
export async function POST(req: NextRequest) {
  // OUR OWN PAGE asked (review, lane abuse): JSON, from this origin. Until now
  // only the session cookie's SameSite rule stood between another site's form
  // and a checkout session opened in a signed-in visitor's name.
  if (!sameOriginJson(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Sign in with your wallet first.' }, { status: 401 })

  const stripe = getStripe()
  if (!stripe) {
    return NextResponse.json(
      // `detail` is for whoever reads the network tab; `error` is what the
      // pricing page prints under the button, so it names no env var.
      {
        error: 'Checkout is not open yet. The free plan works today: every chart, watchlist and trade. Write to hello@pantessa.com and we will set you up by hand.',
        detail: 'STRIPE_SECRET_KEY is not configured on this deployment.',
      },
      { status: 503 },
    )
  }

  const body = await req.json().catch(() => ({}) as Record<string, unknown>)
  const owner = addr.toLowerCase()
  const origin = billingOrigin(req.nextUrl.origin)
  const existing = await prisma.subscription.findUnique({ where: { ownerAddress: owner } }).catch(() => null)

  let params: (customerId?: string) => Stripe.Checkout.SessionCreateParams
  if (body.pack === true) {
    // ONE-TIME: a pack of answers that never expire. The webhook grants them
    // on `checkout.session.completed`, idempotent on the session id.
    const packProduct = process.env.STRIPE_PRODUCT_PACK
    // THE WAY BACK (squad scan-gtm): a visitor who came from a limit returns to
    // it. `back` is whatever the browser sent, so it is validated HERE; an
    // unsafe one is ignored on both legs and appears nowhere else.
    const packReturn = checkoutReturn(body.back, 'pack', '/dashboard/plan?pack=1')
    params = (customerId) => ({
      mode: 'payment',
      ...(customerId ? { customer: customerId } : {}),
      client_reference_id: owner,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: ANSWER_PACK.priceUsd * 100,
            ...(packProduct
              ? { product: packProduct }
              : { product_data: { name: `Pantessa: ${ANSWER_PACK.answers.toLocaleString('en-US')} answers`, description: 'AI answers for chat and Called it scans. They never expire.' } }),
          },
        },
      ],
      metadata: { ownerAddress: owner, pack: String(ANSWER_PACK.answers) },
      success_url: `${origin}${packReturn.success}`,
      cancel_url: `${origin}${packReturn.cancel}`,
    })
  } else {
    const planId = body.plan
    if (!isPlanId(planId) || PLAN_BY_ID[planId].priceUsd === 0 || PLAN_BY_ID[planId].legacy) {
      return NextResponse.json({ error: 'plan must be a plan on sale (plus), or pass { pack: true }.' }, { status: 400 })
    }
    const plan = PLAN_BY_ID[planId]
    // ALREADY ON IT (review, lane abuse): a second tab, a second press while the
    // webhook is still on its way, or a resumed purchase would open a second
    // subscription, and the webhook would then forget the first one while
    // Stripe kept charging it. Changing or cancelling is the billing page's job.
    if (alreadyOnPlan(existing, plan.id)) {
      return NextResponse.json({ error: `You are already on ${plan.name}. To change or cancel it, open Plan & usage in your dashboard and press Manage billing.` }, { status: 409 })
    }
    const interval = isBillingInterval(body.interval) ? body.interval : 'month'
    // Attach the code-authored price to the plan's live Stripe Product when
    // one exists; otherwise Stripe creates the product inline, so billing
    // works before the product is wired.
    const productId = stripeProductFor(plan)
    const priceData: Stripe.Checkout.SessionCreateParams.LineItem.PriceData = {
      currency: 'usd',
      unit_amount: planChargeUsd(plan, interval) * 100,
      recurring: { interval },
      ...(productId
        ? { product: productId }
        : {
            product_data: {
              name: `Pantessa ${plan.name}`,
              description: `${plan.credits.toLocaleString('en-US')} AI answers each month, for chat and Called it scans.`,
            },
          }),
    }
    const planReturn = checkoutReturn(body.back, plan.id, '/dashboard/plan?upgraded=1')
    params = (customerId) => ({
      mode: 'subscription',
      ...(customerId ? { customer: customerId } : {}),
      client_reference_id: owner,
      line_items: [{ quantity: 1, price_data: priceData }],
      metadata: { ownerAddress: owner, plan: plan.id },
      subscription_data: { metadata: { ownerAddress: owner, plan: plan.id } },
      success_url: `${origin}${planReturn.success}`,
      cancel_url: `${origin}${planReturn.cancel}`,
    })
  }

  try {
    // Reuse the wallet's stored Stripe customer when one exists so upgrades
    // don't spawn duplicates. But a stored id can be stale — most commonly a
    // TEST-mode customer left over from before the switch to a live key, or a
    // customer deleted in the dashboard. Stripe rejects those with a
    // `resource_missing` on the customer param; when that happens, drop the id
    // and retry with a fresh customer instead of failing the checkout.
    let session
    try {
      session = await stripe.checkout.sessions.create(params(existing?.stripeCustomerId ?? undefined))
    } catch (err) {
      if (existing?.stripeCustomerId && isMissingCustomer(err)) {
        session = await stripe.checkout.sessions.create(params())
      } else {
        throw err
      }
    }
    return NextResponse.json({ url: session.url })
  } catch (err) {
    // Surface the Stripe reason (instead of a blind 500) so misconfig is
    // diagnosable from the client + logs.
    const msg = err instanceof Error ? err.message : 'checkout failed'
    console.error('[billing/checkout]', msg)
    // The Stripe reason stays diagnosable (`detail` + the log line above)
    // without being the sentence a buyer reads under the button.
    return NextResponse.json(
      { error: 'Checkout did not open. You were not charged. Try again in a minute, or write to hello@pantessa.com.', detail: msg },
      { status: 500 },
    )
  }
}

/** True when Stripe rejected a request because the referenced customer no
 * longer exists (wrong mode, or deleted) — param is `customer`. */
function isMissingCustomer(err: unknown): boolean {
  const e = err as { code?: string; param?: string; message?: string }
  return (
    e?.code === 'resource_missing' &&
    (e?.param === 'customer' || /no such customer/i.test(e?.message ?? ''))
  )
}
