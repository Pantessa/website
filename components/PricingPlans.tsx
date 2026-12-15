'use client'

// The /pricing cards (pricing v2). Two plans, Free and Plus (monthly or
// yearly), and the three other ways to get answers: trading (earned), your
// own API key, a one-time pack. Buying goes through app/pricing/checkout.tsx
// (one hook: POST /api/billing/checkout, then Stripe; a 401 opens the unified
// sign-in door and returns here to resume the exact purchase). `back` is the
// way back the SERVER validated (lib/pricing-return): it rides every purchase.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAccount } from 'wagmi'
import { useSession } from '@/lib/session'
import { ANSWER_PACK, LISTED_PLANS, planChargeUsd, type BillingInterval, type PlanId } from '@/lib/plans'
import { AI_KEY_HREF, EARN_PER_100_USD } from '@/lib/answer-gate-copy'
import { MARKETS_HREF } from '@/lib/markets'
import { SCAN_NUMBERS } from '@/app/pricing/copy'
import { useCheckout } from '@/app/pricing/checkout'
import PayWithUsdc from '@/components/PayWithUsdc'

export default function PricingPlans({ currentPlan, back = null, usdcOpen = false, usdcChain = 'Base', usdtChain = null, backHref = null }: { currentPlan?: PlanId; back?: string | null; usdcOpen?: boolean; usdcChain?: string; usdtChain?: string | null; backHref?: string | null }) {
  const router = useRouter()
  const { isConnected } = useAccount()
  const { connectAndSignIn } = useSession()
  const [interval, setBillingInterval] = useState<BillingInterval>('month')
  // The one island that resumes a purchase after the sign-in door.
  const { note, buyButton } = useCheckout(back, { resume: true })

  return (
    <>
      <div className="pricing__grid pricing__grid--two">
        {LISTED_PLANS.map((p) => {
          const isCurrent = currentPlan === p.id
          const paid = p.priceUsd > 0
          const charge = planChargeUsd(p, interval)
          const yearly = paid && interval === 'year' && !!p.yearlyUsd
          return (
            <article className={`pricing__card${p.popular ? ' pricing__card--pop' : ''}`} key={p.id}>
              <div className="pricing__cardtop">
                <div>
                  <h3 className="pricing__name">{p.name}</h3>
                  <p className="pricing__tagline">{p.tagline}</p>
                </div>
                {paid && p.yearlyUsd ? (
                  <div className="pricing__toggle mono" role="group" aria-label="Billing interval">
                    {(['month', 'year'] as const).map((iv) => (
                      <button key={iv} type="button" aria-pressed={interval === iv} className={interval === iv ? 'is-on' : ''} onClick={() => setBillingInterval(iv)}>
                        {iv === 'month' ? 'Monthly' : 'Yearly'}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="pricing__price">
                <span className="pricing__amount">${charge}</span>
                <span className="pricing__per mono">{paid ? (yearly ? '/ year' : '/ month') : 'forever'}</span>
                {yearly ? <span className="pricing__save mono">saves ${p.priceUsd * 12 - charge}</span> : null}
              </div>
              <ul className="pricing__feats">
                {p.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
              {isCurrent ? (
                <Link href="/dashboard/plan" className="btn btn--ghost pricing__cta">
                  Your current plan
                </Link>
              ) : !paid ? (
                <button className="btn btn--ghost pricing__cta" onClick={() => (isConnected ? router.push(MARKETS_HREF) : connectAndSignIn(MARKETS_HREF))}>
                  Start free
                </button>
              ) : (
                buyButton({ kind: 'plan', plan: p.id, interval }, `Get ${p.name}`, true)
              )}
            </article>
          )
        })}
      </div>

      <h2 className="pricing__h2">Three more ways to get answers</h2>
      <div className="pricing__more">
        <article className="pricing__way">
          <span className="pricing__waytag mono">EARNED · $0</span>
          <h3 className="pricing__wayname">Swap, and your answers refill</h3>
          <p className="pricing__waybody">
            A swap you sign through Uniswap banks answers from the fee it paid: {EARN_PER_100_USD} for every $100. They never expire, and they pay for scans too.
          </p>
          <Link href={MARKETS_HREF} className="btn btn--ghost pricing__cta">
            Open Markets
          </Link>
        </article>
        <article className="pricing__way">
          <span className="pricing__waytag mono">YOUR KEY · $0</span>
          <h3 className="pricing__wayname">Bring your own API key</h3>
          <p className="pricing__waybody">
            Paste an Anthropic key and every chat answer runs on it: unlimited, on your own bill. It does not pay for scans.
          </p>
          <Link href={AI_KEY_HREF} className="btn btn--ghost pricing__cta">
            Add your key
          </Link>
        </article>
        <article className="pricing__way">
          <span className="pricing__waytag mono">ONE-TIME · ${ANSWER_PACK.priceUsd}</span>
          <h3 className="pricing__wayname">{`${ANSWER_PACK.answers.toLocaleString('en-US')} answers`}</h3>
          <p className="pricing__waybody">
            No subscription. They sit in your account until you use them, however long that takes. Enough for {SCAN_NUMBERS.packScans} Called it scans.
          </p>
          {buyButton({ kind: 'pack' }, `Buy for $${ANSWER_PACK.priceUsd}`, false)}
          <PayWithUsdc open={usdcOpen} chainName={usdcChain} usdtChain={usdtChain} backHref={backHref} />
        </article>
      </div>
      {note && <p className="pricing__note mono">{note}</p>}
    </>
  )
}
