'use client'

// Dashboard · Overview: two sides and little else (squad simplify, 2026-12-18;
// Nate: "overview 'earn' on your MCP server and 'spend' on your agents").
//
//   EARN   what came in: your Checkout merchant, your MCP servers, your links.
//   SPEND  what went out: your agents through the one secret key, your answers
//          balance and plan, and the account Freeze switch.
//
// Every number is read by /api/dashboard/stats (its earn / keys / answers
// blocks); one it could not read is a dash. The org switcher flips the page:
// in org scope Earn says earnings belong to a wallet and Spend is the org's.
// What left this page and where it lives now is written in the squad's lane
// file (the links card → the links studio, the checklist → one start line a
// side, the fund card → /wallet, the charts → /dashboard/activity …). The
// layout above guarantees a signed-in session.

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { Skeleton } from '@/lib/dashboard-ui'
import { useToast } from '@/lib/toast'
import { useOrgStore } from '@/lib/org-store'
import Button from '@/components/Button'
import SignInMethods from '@/components/sign-in-methods/SignInMethods'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import OverviewSide from '@/components/dashboard/OverviewSide'
import { earnIsEmpty, earnRows, lastReceipts, money, spendIsEmpty, spendRows, type OverviewStats } from '@/components/dashboard/overview-model'
import { cleanServerName } from '@/lib/utils'

function SideSkeleton() {
  return (
    <div className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--surf-1)] p-4 sm:p-5">
      <Skeleton className="h-5 w-20" />
      <Skeleton className="h-3 w-56 mt-2 mb-5" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between gap-3 py-3">
          <div className="flex-1">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3 w-44 mt-2" />
          </div>
          <Skeleton className="h-5 w-16" />
        </div>
      ))}
    </div>
  )
}

export default function DashboardOverviewPage() {
  const { activeOrgId } = useOrgStore()
  const { toast } = useToast()
  const [stats, setStats] = useState<OverviewStats | null>(null)
  const [failed, setFailed] = useState(false)
  const [freezing, setFreezing] = useState(false)

  // Keyed on the active org (F3): the rail switcher flips this page between
  // the personal and the org account.
  const load = useCallback(async () => {
    const r = await fetch(`/api/dashboard/stats${activeOrgId ? `?org=${activeOrgId}` : ''}`, { cache: 'no-store' }).catch(() => null)
    if (r?.ok) {
      setStats(await r.json())
      setFailed(false)
    } else setFailed(true)
  }, [activeOrgId])

  useEffect(() => {
    setStats(null)
    setFailed(false)
    void load()
  }, [load])

  // The account-level kill switch: freeze every payment under this grant
  // (reversible). Hard-enforced on the chat rails Pantessa executes.
  const toggleFreeze = async (grantId: string, paused: boolean) => {
    setFreezing(true)
    try {
      const r = await fetch(`/api/grants/${grantId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused }),
      })
      await load()
      if (r.ok) toast(paused ? 'Account frozen. Every payment is refused.' : 'Account resumed.', 'success')
      else toast(`Couldn’t ${paused ? 'freeze' : 'resume'} the account (${r.status}).`, 'error')
    } finally {
      setFreezing(false)
    }
  }

  const o = stats?.org ?? null
  const personal = !activeOrgId

  if (!stats) {
    return (
      <>
        <h1 className="dash__h1">Overview</h1>
        {failed ? (
          <p className="dash__sub" role="status">
            Your overview could not be read just now.{' '}
            <button type="button" className="underline underline-offset-2" onClick={() => void load()}>
              Try again
            </button>
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SideSkeleton />
              <SideSkeleton />
            </div>
            <span className="sr-only" role="status">Loading your overview…</span>
          </>
        )}
      </>
    )
  }

  const g = stats.grant
  const receipts = lastReceipts(stats)

  return (
    <>
      <h1 className="dash__h1">{o ? `Overview · ${o.name}` : 'Overview'}</h1>
      <p className="dash__sub">What came in, and what went out.</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {personal ? (
          <OverviewSide
            id="earn"
            title="Earn"
            line="What came in: Checkout, your MCP servers, your links."
            start={
              earnIsEmpty(stats) ? (
                <>
                  Nothing has come in yet.{' '}
                  <Link href="/dashboard/checkout" className="underline underline-offset-2 text-[color:var(--accent)]">
                    Take your first payment
                  </Link>
                  .
                </>
              ) : undefined
            }
            rows={earnRows(stats)}
          />
        ) : (
          <section
            aria-labelledby="overview-earn"
            className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--surf-1)] p-4 sm:p-5"
            data-overview-side="earn"
          >
            <h2 id="overview-earn" className="text-lg font-semibold text-[color:var(--fg)]">
              Earn
            </h2>
            <p className="text-xs text-[color:var(--muted-2)] mt-0.5">
              Earnings belong to a wallet. Switch to your personal account in the rail to see them.
            </p>
          </section>
        )}

        <OverviewSide
          id="spend"
          title="Spend"
          line={o ? `What went out from ${o.name}: its agents and its key.` : 'What went out: your agents, your answers.'}
          start={
            spendIsEmpty(stats) ? (
              <>
                Nothing has gone out yet.{' '}
                <Link href="/dashboard/keys" className="underline underline-offset-2 text-[color:var(--accent)]">
                  Create your secret key
                </Link>{' '}
                to let your agents pay and record it.
              </>
            ) : undefined
          }
          rows={spendRows(stats, personal)}
          extra={{
            agents:
              receipts.length > 0 ? (
                <ul className="mt-2 space-y-1" data-overview-receipts>
                  {receipts.map((r) => (
                    <li key={r.id} className="flex items-center gap-2 text-xs min-w-0">
                      <span className="truncate min-w-0 text-[color:var(--muted)]">{cleanServerName(r.serviceName ?? r.host)}</span>
                      <span className="ml-auto mono flex-shrink-0 text-[color:var(--muted)]">
                        {r.ok ? money(r.amountUsd) : 'refused'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : undefined,
          }}
        >
          {/* The org's daily cap, when it has one: one line, kept from the old page. */}
          {o && (
            <p className="mt-4 text-xs text-[color:var(--muted-2)]" data-overview-org-cap>
              {o.perDayUsd != null
                ? `Org cap: ${money(o.spentTodayUsd)} of ${money(o.perDayUsd)} today${o.overBudget ? ', over the cap' : ''}.`
                : `No org cap set. ${money(o.spentTodayUsd)} today.`}{' '}
              <Link href="/dashboard/org" className="underline underline-offset-2 hover:text-[color:var(--fg)]">
                {o.role === 'member' ? 'View org' : 'Org settings'}
              </Link>
            </p>
          )}

          {/* The account Freeze switch: the one control. A frozen account
              refuses every payment until it is resumed (PATCH /api/grants/<id>). */}
          {g && (
            <div className="mt-4 pt-4 border-t border-[var(--line)] flex items-center justify-between gap-3 flex-wrap" data-overview-freeze>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[color:var(--fg)]">{g.paused ? 'Account frozen' : 'Freeze'}</p>
                <p className="text-xs text-[color:var(--muted-2)] mt-0.5">
                  {g.paused
                    ? 'Every payment is refused until you resume. Agents stop on their next check.'
                    : 'One switch stops every payment on this account. You can undo it.'}
                </p>
              </div>
              <Button
                variant={g.paused ? 'warning' : 'secondary'}
                onClick={() => void toggleFreeze(g.id, !g.paused)}
                loading={freezing}
                icon={g.paused ? Play : Pause}
                title={g.paused ? 'Resume: unfreeze the account' : 'Freeze: stop all payments on this account (reversible)'}
              >
                {g.paused ? 'Resume account' : 'Freeze account'}
              </Button>
            </div>
          )}
        </OverviewSide>
      </div>

      {/* Sign-in methods (wire D): which of email, Google and Apple open this
          account's wallet, and a way to add the others. Personal account only;
          the iPhone app links here (#sign-in-methods). */}
      <div className="mt-6">{!activeOrgId && embeddedEnabled && <SignInMethods />}</div>
    </>
  )
}
