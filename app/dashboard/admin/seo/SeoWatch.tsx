'use client'
// The SEO watch (squad seo, lane watch, 2026-11-30): what Google has indexed,
// what people searched to find us, and the last local crawl audit. Reads
// /api/admin/seo (admin allowlist enforced server-side; a 401/403 shows the
// same "Not authorized" panel as the other admin pages). Read-only.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ExternalLink, RefreshCw } from 'lucide-react'
import { Card, CardTitle, Kpi, SkeletonCard, timeAgo } from '@/lib/dashboard-ui'
import type { IndexState, InspectedUrl, MetricRow } from '@/lib/seo-watch/gsc'
import type { SeoWatchResponse } from '@/lib/seo-watch/view'

const STATE_LABEL: Record<IndexState, string> = {
  indexed: 'Indexed',
  excluded: 'Not indexed (excluded)',
  'not-indexed': 'Not indexed (error)',
  unknown: 'Unknown',
  error: 'Inspection failed',
}
const STATE_INK: Record<IndexState, string> = {
  indexed: 'var(--done, #34d399)',
  excluded: 'var(--gold, #f0b454)',
  'not-indexed': 'var(--fail, #f87171)',
  unknown: 'var(--muted)',
  error: 'var(--fail, #f87171)',
}

const pathOf = (u: string) => {
  try {
    const x = new URL(u)
    return x.pathname + x.search
  } catch {
    return u
  }
}

function MetricTable({ rows, label, isUrl }: { rows: MetricRow[]; label: string; isUrl?: boolean }) {
  if (!rows.length) return <p className="text-sm text-[color:var(--muted)]">No rows: Google showed nothing here in the window.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-[color:var(--muted-2)]">
            <th className="py-1 pr-3 font-normal">{label}</th>
            <th className="py-1 pr-3 font-normal text-right">Clicks</th>
            <th className="py-1 pr-3 font-normal text-right">Impr.</th>
            <th className="py-1 font-normal text-right">Pos.</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 25).map((r) => (
            <tr key={r.key} className="border-t border-[var(--line)]">
              <td className="py-1.5 pr-3 max-w-[22rem] truncate">{isUrl ? pathOf(r.key) : r.key}</td>
              <td className="py-1.5 pr-3 text-right mono">{r.clicks}</td>
              <td className="py-1.5 pr-3 text-right mono">{r.impressions}</td>
              <td className="py-1.5 text-right mono">{r.position.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function UrlTable({ rows }: { rows: InspectedUrl[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-[color:var(--muted-2)]">
            <th className="py-1 pr-3 font-normal">URL</th>
            <th className="py-1 pr-3 font-normal">State</th>
            <th className="py-1 pr-3 font-normal">Google says</th>
            <th className="py-1 pr-3 font-normal">Last crawl</th>
            <th className="py-1 font-normal" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.url} className="border-t border-[var(--line)] align-top">
              <td className="py-1.5 pr-3 mono">{pathOf(r.url)}</td>
              <td className="py-1.5 pr-3 whitespace-nowrap" style={{ color: STATE_INK[r.state] }}>
                {STATE_LABEL[r.state]}
              </td>
              <td className="py-1.5 pr-3 text-[color:var(--muted)]">
                {r.error ?? r.coverageState ?? '—'}
                {r.canonicalMismatch ? <span className="block">Google chose {pathOf(r.googleCanonical ?? '')}</span> : null}
              </td>
              <td className="py-1.5 pr-3 whitespace-nowrap text-[color:var(--muted)]">{r.lastCrawlTime ? timeAgo(r.lastCrawlTime) : 'never'}</td>
              <td className="py-1.5">
                {r.link ? (
                  <a href={r.link} target="_blank" rel="noreferrer" aria-label="Open in Search Console" className="text-[color:var(--accent)]">
                    <ExternalLink size={13} />
                  </a>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SetupSteps({ data }: { data: SeoWatchResponse }) {
  return (
    <Card>
      <CardTitle eyebrow="Not connected">Connect Search Console</CardTitle>
      <p className="text-sm text-[color:var(--muted)] mb-3">
        {data.problem ?? `This server has no ${data.missing.join(' or ')}. Until a person does the steps below, this page cannot say what Google has indexed.`}
      </p>
      <ol className="list-decimal pl-5 space-y-2 text-sm">
        {data.setupSteps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <p className="text-[11px] text-[color:var(--muted-2)] mt-3">Read-only: the code asks for the webmasters.readonly scope, never calls the Indexing API and never submits a sitemap.</p>
    </Card>
  )
}

function LocalAudit({ data }: { data: SeoWatchResponse }) {
  const a = data.localAudit
  if (!a) {
    return (
      <Card>
        <CardTitle eyebrow="Crawl audit">Last local audit</CardTitle>
        <p className="text-sm text-[color:var(--muted)]">
          None on this server&rsquo;s disk. Run <code className="mono">node scripts/seo-audit.mjs --base https://www.pantessa.com</code> in the website checkout; a local server started there shows its summary here. A deployed server never has one.
        </p>
      </Card>
    )
  }
  const s = a.summary
  const n = (k: string) => String(s[k] ?? '—')
  return (
    <Card>
      <CardTitle eyebrow="Crawl audit">
        Last local audit · {a.base} · {timeAgo(a.generatedAt)}
      </CardTitle>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <Kpi small label="URLs audited" value={`${a.audited} / ${a.sitemap.urls}`} />
        <Kpi small label="Hard failures" value={n('hardFailures')} />
        <Kpi small label="Not a plain 200" value={n('non200')} />
        <Kpi small label="Noindex" value={n('noindex')} />
        <Kpi small label="Canonical elsewhere" value={n('nonSelfCanonical')} sub={`no canonical: ${n('noCanonical')}`} />
        <Kpi small label="Duplicate titles" value={`${n('duplicateTitleUrls')} URLs`} sub={`${n('duplicateTitleGroups')} groups`} />
        <Kpi small label="Thin pages" value={n('thin')} sub={`median ${n('medianWords')} words`} />
        <Kpi small label="Titles > 60" value={n('longTitle')} sub={`descriptions > 155: ${n('longDescription')}`} />
      </div>
      {a.hard.length ? (
        <>
          <p className="text-[11px] uppercase tracking-wider text-[color:var(--muted-2)] mb-1">Hard failures</p>
          <ul className="text-sm space-y-1 mb-2">
            {a.hard.slice(0, 15).map((h) => (
              <li key={h.url}>
                <span className="mono">{pathOf(h.url)}</span> <span className="text-[color:var(--muted)]">· {h.problems.join('; ')}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {a.reportDir ? <p className="text-[11px] text-[color:var(--muted-2)]">Full report: {a.reportDir}/report.md</p> : null}
    </Card>
  )
}

export default function SeoWatch() {
  const [data, setData] = useState<SeoWatchResponse | null>(null)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<IndexState | 'all'>('all')

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/admin/seo', { cache: 'no-store' })
      if (res.status === 401 || res.status === 403) {
        setDenied(true)
        return
      }
      if (!res.ok) {
        setError(`The SEO API returned ${res.status}. Check the server logs.`)
        return
      }
      setData((await res.json()) as SeoWatchResponse)
    } catch {
      setError('The SEO API did not answer.')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => (data?.gsc?.inspected ?? []).filter((r) => filter === 'all' || r.state === filter), [data, filter])

  if (denied) {
    return (
      <div className="max-w-xl">
        <h1 className="text-xl font-semibold mb-2">Not authorized</h1>
        <p className="text-sm text-[color:var(--muted)]">This page is for the Pantessa team.</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="max-w-xl">
        <h1 className="text-xl font-semibold mb-2">Couldn&rsquo;t load the SEO watch</h1>
        <p className="text-sm text-[color:var(--muted)] mb-4">{error}</p>
        <button className="btn btn--solid" onClick={() => void load()}>
          Retry
        </button>
      </div>
    )
  }

  const g = data?.gsc
  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/admin" className="text-[color:var(--muted)] hover:text-white" aria-label="Back to admin">
          <ArrowLeft size={16} />
        </Link>
        <h1 className="text-xl font-semibold flex-1">SEO · Google</h1>
        <button className="btn" onClick={() => void load()} aria-label="Reload">
          <RefreshCw size={14} />
        </button>
      </div>
      {!data ? (
        <SkeletonCard />
      ) : (
        <>
          <p className="text-sm text-[color:var(--muted)]">
            Sitemap {data.sitemap.urls ?? '—'} URLs{data.sitemap.error ? ` (${data.sitemap.error})` : ''}. Google data refreshes at most once an hour.
          </p>
          {!data.configured ? <SetupSteps data={data} /> : null}
          {data.gscError ? (
            <Card>
              <CardTitle eyebrow="Search Console">The read failed</CardTitle>
              <p className="text-sm text-[color:var(--muted)]">{data.gscError}</p>
              <p className="text-[11px] text-[color:var(--muted-2)] mt-2">A 403 means the service account is not a user on the property (step 4). The next load retries.</p>
            </Card>
          ) : null}
          {g ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Kpi label="Indexed" value={String(g.counts.indexed)} sub={`of ${g.counts.inspected} inspected`} />
                <Kpi label="Not indexed" value={String(g.counts.excluded + g.counts['not-indexed'])} sub={`${g.counts['not-indexed']} with an error`} />
                <Kpi label="Clicks · 28 days" value={String(g.totals.clicks)} sub={`${g.totals.impressions} impressions`} />
                <Kpi label="Last crawl" value={g.lastCrawl ? timeAgo(g.lastCrawl) : 'never'} sub={`${g.window.startDate} → ${g.window.endDate}`} small />
              </div>
              {g.stoppedEarly ? <p className="text-sm" style={{ color: 'var(--fail, #f87171)' }}>Inspection stopped early: {g.stoppedEarly}</p> : null}
              <Card>
                <CardTitle eyebrow={`URL Inspection · ${g.counts.inspected} of ${g.counts.sitemapUrls} sitemap URLs (home first, then /t/*)`}>Per URL</CardTitle>
                <div className="flex flex-wrap gap-1 mb-3" role="group" aria-label="Filter by state">
                  {(['all', 'indexed', 'excluded', 'not-indexed', 'error'] as const).map((k) => (
                    <button key={k} type="button" className="btn text-xs" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                      {k === 'all' ? 'All' : STATE_LABEL[k]}
                    </button>
                  ))}
                </div>
                <UrlTable rows={rows} />
              </Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardTitle eyebrow="Search Analytics · 28 days">Top queries</CardTitle>
                  <MetricTable rows={g.queries} label="Query" />
                </Card>
                <Card>
                  <CardTitle eyebrow="Search Analytics · 28 days">Top pages</CardTitle>
                  <MetricTable rows={g.pages} label="Page" isUrl />
                </Card>
              </div>
              {g.errors.length ? <p className="text-[11px] text-[color:var(--muted-2)]">Partial: {g.errors.join(' · ')}</p> : null}
              <p className="text-[11px] text-[color:var(--muted-2)]">Read {timeAgo(g.generatedAt)} · property {g.siteUrl}</p>
            </>
          ) : null}
          <LocalAudit data={data} />
        </>
      )}
    </div>
  )
}
