import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import DashboardShell from './dashboard-shell'

// The shell is a client component (dashboard-shell.tsx: the SIWE gate, the
// spine, the rails); this server layout exists only so every /dashboard/*
// page carries `noindex, follow` (lib/page-meta). A page that sets its own
// robots (admin/outreach) keeps it.
export const metadata: Metadata = pageMeta({
  path: '/dashboard',
  title: 'Dashboard · Pantessa',
  description: 'Your Pantessa account: links, receipts, plan and settings.',
  index: false,
})

export default DashboardShell
