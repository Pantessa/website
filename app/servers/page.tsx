import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import { SITE_CARD } from '@/lib/og-defaults'
import ServersPage from './servers-page'

// The directory itself is a client page (servers-page.tsx); this server file
// exists only so the route can carry its own metadata (lib/page-meta).
export const metadata: Metadata = pageMeta({
  path: '/servers',
  title: 'MCP server directory — free MCPs first · Pantessa',
  description: 'A directory of MCP servers: the free working set first, the paid x402 catalog behind a switch. Add your own MCP in one step.',
  images: SITE_CARD,
})

export default ServersPage
