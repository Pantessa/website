import { permanentRedirect } from 'next/navigation'

// /docs/snapshot is retired (squad simplify, 2026-12-18): Snapshot voting left the docs sidebar; Snapshot is still listed as a venue.
// The address keeps answering with a permanent redirect to /docs/venues, so old links
// and search results land on a live page. lib/docs keeps the entry ready: false.

export const dynamic = 'force-dynamic'

export default function RetiredSnapshotDocsPage(): never {
  permanentRedirect('/docs/venues')
}
