import { permanentRedirect } from 'next/navigation'

// /docs/desk is retired (squad simplify, 2026-12-18): the agent desk is no longer documented; agents spend through the account's one secret key, and the Jobs API is the documented agent door.
// The address keeps answering with a permanent redirect to /docs/jobs, so old links
// and search results land on a live page. lib/docs keeps the entry ready: false.

export const dynamic = 'force-dynamic'

export default function RetiredDeskDocsPage(): never {
  permanentRedirect('/docs/jobs')
}
