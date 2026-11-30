import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import { SITE_CARD } from '@/lib/og-defaults'
import { Analytics } from '@/components/progress/Analytics'
import { ProgressFrame, ProgressHead } from '@/components/progress/ProgressFrame'
import { ANALYTICS_HREF, parseWindow, shareLine } from '@/lib/progress'
import { readAnalytics } from '@/lib/progress-read'

// /analytics — public (2026-10-15, see app/leaderboard/page.tsx): the whole
// system's progress in numbers — money and links by day, the strangers'
// funnel, venues, chains, the fee split. Aggregates only; cached two minutes
// per window. The ANALYTICS seat on the spine lights here.

const TITLE = 'Analytics — the whole system, in the open · Pantessa'
const DESCRIPTION = 'Money moved through Pantessa by day, links made and signed, new wallets, volume by venue and chain, and where the fees go. Our own traffic excluded.'

export const metadata: Metadata = pageMeta({ path: '/analytics', title: TITLE, description: DESCRIPTION, images: SITE_CARD })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const w = parseWindow((await searchParams).w)
  const data = await readAnalytics(w)
  return (
    <ProgressFrame surface="analytics">
      <ProgressHead
        eyebrow="Analytics"
        title="The system, in the open"
        sub="Every number here is public and comes from signed, receipt-verified transactions. Watch it move, and move it."
        base={ANALYTICS_HREF}
        window={w}
        shareText={shareLine(data.totals.movedUsd, w)}
      />
      <Analytics data={data} />
    </ProgressFrame>
  )
}
