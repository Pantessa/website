'use client'

// Dashboard · Plan & usage: the in-app view of the business model (pricing
// v2): where this wallet's answers come from, and the bring-your-own API key
// setting. The external twin is /pricing (same lib/plans.ts config).
//
// It is also where Stripe returns a buyer who had no other place to go back to
// (/dashboard/plan?pack=1 or ?upgraded=1). The address proves no payment, so
// the page says what happens IF one was made and that it can take a moment
// (Stripe tells the site by webhook; the balance below is the truth), then takes the
// key out of the address so a reload does not say it again. A buyer who came
// from a scan limit never lands here: checkout sends them back to the scan
// (lib/pricing-return).

import { useEffect, useState } from 'react'
import PlanPanel from '@/components/PlanPanel'
import { afterPayCopy } from '@/app/pricing/copy'

export default function DashboardPlanPage() {
  const [paid, setPaid] = useState<string | null>(null)
  // Read after mount, never while rendering: an in-app navigation renders the page before the address changes.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const what = q.get('pack') === '1' ? 'pack' : q.get('upgraded') === '1' ? 'plus' : null
    if (!what) return
    setPaid(afterPayCopy(what))
    window.history.replaceState(null, '', '/dashboard/plan' + window.location.hash)
  }, [])

  return (
    <>
      <h1 className="dash__h1">Plan &amp; usage</h1>
      {paid ? (
        <p role="status" className="dash__sub" style={{ border: '1px solid var(--accent)', padding: '12px 14px', color: 'var(--fg)' }}>
          {paid}
        </p>
      ) : null}
      <p className="dash__sub">
        Looking and trading are free of any plan. The one thing with a meter is{' '}
        <strong className="text-[color:var(--fg)] font-medium">Pantessa&rsquo;s AI</strong>: a few answers are free every day,
        swaps you sign through Uniswap earn more, and your own API key makes chat answers unlimited.
      </p>
      <PlanPanel />
    </>
  )
}
