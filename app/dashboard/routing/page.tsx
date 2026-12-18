import { redirect } from 'next/navigation'

// Routing left the dashboard (squad simplify, 2026-12-18): nothing linked to
// it, and what was paid for and where lives on Activity, the receipt ledger.
// The route metrics it drew are still public at /api/route/metrics.
export default function DashboardRoutingPage() {
  redirect('/dashboard/activity')
}
