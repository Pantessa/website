import { permanentRedirect } from 'next/navigation'

// /docs/roster is retired (squad simplify, 2026-12-18): the Roster is no longer shown in the docs.
// The address keeps answering with a permanent redirect to /docs, so old links
// and search results land on a live page. lib/docs never listed it.

export const dynamic = 'force-dynamic'

export default function RetiredRosterDocsPage(): never {
  permanentRedirect('/docs')
}
