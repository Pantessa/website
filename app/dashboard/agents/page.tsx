import { redirect } from 'next/navigation'

// Agents moved to the overview (squad simplify, 2026-12-18): what your agents
// spend through the account's one secret key shows on /dashboard, beside the
// account Freeze. Per-key budgets and the per-key pause are no longer shown.
export default function AgentsRedirect() {
  redirect('/dashboard')
}
