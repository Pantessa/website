import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'

// /servers/add is a client page (a form), so its metadata rides this leaf
// layout: a form is never a search result (lib/page-meta).
export const metadata: Metadata = pageMeta({
  path: '/servers/add',
  title: 'Add your MCP · Pantessa',
  description: 'Add an MCP server to your Pantessa workspace.',
  index: false,
})

export default function AddServerLayout({ children }: { children: React.ReactNode }) {
  return children
}
