// The /api/admin/seo answer, shared by the route and the page (types only:
// safe in a client bundle). Squad seo, lane watch, 2026-11-30.
import type { GscSnapshot } from './gsc'
import type { LocalAuditSummary } from './local-audit'

/** How many sitemap URLs the admin page inspects per hourly refresh (the script does more). */
export const ADMIN_INSPECT_BUDGET = 60
export const SEO_CACHE_SECONDS = 3600

export interface SeoWatchResponse {
  generatedAt: string
  /** true when both env vars are set and parse. */
  configured: boolean
  missing: string[]
  problem: string | null
  setupSteps: string[]
  sitemap: { url: string; urls: number | null; error: string | null }
  gsc: GscSnapshot | null
  gscError: string | null
  /** The last `scripts/seo-audit.mjs` run on THIS server's disk (local only; null on Vercel). */
  localAudit: LocalAuditSummary | null
  cacheSeconds: number
}
