import { redirect } from 'next/navigation'

// Servers left the dashboard (squad simplify, 2026-12-18): it was the public
// directory inside the dashboard shell. The directory lives at /servers, where
// a server's own page has the Claim button; the overview's Earn side points
// there when a server paid to your wallet is not claimed yet.
export default function DashboardServersPage() {
  redirect('/servers')
}
