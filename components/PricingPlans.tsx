'use client'

// The /pricing cards (pricing v2). One row of three: the two plans, Free and
// Plus (monthly or yearly), and the one-time pack with its three ways to pay
// (card, USDC, USDT; Nate, 2026-12-17). Under it, the two other ways to get
// answers: trading (earned) and your own API key. Buying goes through app/pricing/checkout.tsx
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
import { CreditCard } from 'lucide-react'
import { PACK_CARD } from '@/app/pricing/copy'
import { BuyLabel } from '@/app/pricing/buy-label'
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
      <div className="pricing__grid pricing__grid--three">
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
                buyButton({ kind: 'plan', plan: p.id, interval }, 'Pay by Card', true)
              )}
            </article>
          )
        })}
        <article className="pricing__card" data-pricing-pack>
          <div className="pricing__cardtop">
            <div>
              <h3 className="pricing__name">{PACK_CARD.name}</h3>
              <p className="pricing__tagline">{PACK_CARD.tagline}</p>
            </div>
          </div>
          <div className="pricing__price">
            <span className="pricing__amount">${ANSWER_PACK.priceUsd}</span>
            <span className="pricing__per mono">{PACK_CARD.per}</span>
          </div>
          <ul className="pricing__feats">
            {PACK_CARD.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
          {buyButton(
            { kind: 'pack' },
            <BuyLabel usd={ANSWER_PACK.priceUsd} how="by card">
              <CreditCard size={22} strokeWidth={1.75} />
            </BuyLabel>,
            false,
          )}
          <PayWithUsdc open={usdcOpen} chainName={usdcChain} usdtChain={usdtChain} backHref={backHref} marks />
        </article>
      </div>

      <h2 className="pricing__h2">Two more ways to get answers</h2>
      <div className="pricing__more pricing__more--two">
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
      </div>
      {note && <p className="pricing__note mono">{note}</p>}
    </>
  )
}
