'use client'

// Dashboard · Embeds — the embed owner's analytics: asks, outcomes,
// transactions (with chain + explorer links), dead-end sessions, and the
// "upgrade your MCP" work order. Data: GET /api/embeds/insights.
// Embed keys (mint/revoke + install prompt) live here since 2026-12-18; the
// API key page holds only the account's one secret key, and its old
// `#embed-keys` anchor is sent to this page's.

import { useEffect } from 'react'
import EmbedInsights from '@/components/EmbedInsights'
import EmbedsPanel from '@/components/EmbedsPanel'
import { useOrgStore } from '@/lib/org-store'

export default function DashboardEmbedsPage() {
  // Embed keys belong to a wallet, so they hide in org scope (as they did on the keys page).
  const { activeOrgId } = useOrgStore()

  // The #embed-keys target mounts client-side (behind the dashboard's gate), so
  // the browser's own anchor scroll can land before it exists. Re-run the
  // scroll a few times while the panel streams in, then leave the user alone.
  useEffect(() => {
    if (window.location.hash !== '#embed-keys') return
    let runs = 0
    const t = setInterval(() => {
      document.getElementById('embed-keys')?.scrollIntoView({ block: 'start' })
      if (++runs >= 6) clearInterval(t)
    }, 250)
    return () => clearInterval(t)
  }, [])

  return (
    <>
      <h1 className="dash__h1">Embeds</h1>
      <p className="dash__sub">
        Every keyed embed reports its turns here — what visitors asked, what the agent built, what
        got signed. <strong className="text-white font-medium">Dead-end conversations</strong> are
        the improvement backlog: the visitor&rsquo;s goal is a transaction, and every session that
        didn&rsquo;t reach one tells you exactly what to fix.
      </p>
      {!activeOrgId && (
        <div id="embed-keys" className="scroll-mt-24 mb-8">
          <h2 className="mono text-[length:var(--fs-xs)] uppercase tracking-wider text-[color:var(--muted-2)] mb-2">
            Embed keys · yfe_ · put the agent on your site
          </h2>
          <EmbedsPanel />
        </div>
      )}
      <EmbedInsights />
    </>
  )
}
