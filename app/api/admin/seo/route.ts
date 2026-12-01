import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { getSessionAddress } from '@/lib/auth'
import { isAdminAddress } from '@/lib/admin'
import { SITE_URL } from '@/lib/site-url'
import { gscConfigFromEnv, gscSnapshot, type GscSnapshot } from '@/lib/seo-watch/gsc'
import { readLocalAudit } from '@/lib/seo-watch/local-audit'
import { GSC_SETUP_STEPS, fetchSitemapUrls } from '@/lib/seo-watch/setup'
import { ADMIN_INSPECT_BUDGET, SEO_CACHE_SECONDS, type SeoWatchResponse } from '@/lib/seo-watch/view'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/admin/seo — is Google indexing us? Admin SESSION only (the Flows
 * rule: a bearer key is a thing that leaks).
 *
 * Read-only toward Google: Search Analytics + URL Inspection through the
 * service account in GSC_SERVICE_ACCOUNT_JSON / GSC_SITE_URL (lib/seo-watch/gsc).
 * The Google half is cached an hour (unstable_cache; a throw is not cached),
 * so a reload never spends inspection quota twice in the hour. No database,
 * no DDL. With no creds it answers the owner steps instead, plus the last
 * local `scripts/seo-audit.mjs` summary if this server's disk has one.
 */

const SITEMAP = `${SITE_URL}/sitemap.xml`

interface GoogleHalf {
  sitemapUrls: number | null
  sitemapError: string | null
  gsc: GscSnapshot | null
  gscError: string | null
}

const readGoogle = unstable_cache(
  async (siteUrl: string): Promise<GoogleHalf> => {
    const env = gscConfigFromEnv()
    let urls: string[] = []
    let sitemapError: string | null = null
    try {
      urls = await fetchSitemapUrls(SITEMAP)
    } catch (e) {
      sitemapError = e instanceof Error ? e.message : String(e)
    }
    if (!env.config || env.config.siteUrl !== siteUrl) return { sitemapUrls: urls.length || null, sitemapError, gsc: null, gscError: null }
    try {
      const gsc = await gscSnapshot(env.config, { sitemapUrls: urls, inspectBudget: ADMIN_INSPECT_BUDGET, concurrency: 4 })
      return { sitemapUrls: urls.length || null, sitemapError, gsc, gscError: null }
    } catch (e) {
      // Thrown on purpose so the cache keeps no failure: the next load retries.
      throw new Error(e instanceof Error ? e.message : String(e))
    }
  },
  ['admin-seo-watch-v1'],
  { revalidate: SEO_CACHE_SECONDS },
)

export async function GET() {
  const admin = await getSessionAddress()
  if (!admin) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!isAdminAddress(admin)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })

  const env = gscConfigFromEnv()
  let google: GoogleHalf = { sitemapUrls: null, sitemapError: null, gsc: null, gscError: null }
  try {
    google = await readGoogle(env.config?.siteUrl ?? '(not configured)')
  } catch (e) {
    google.gscError = e instanceof Error ? e.message.slice(0, 300) : String(e)
  }

  const body: SeoWatchResponse = {
    generatedAt: new Date().toISOString(),
    configured: !!env.config,
    missing: env.missing,
    problem: env.problem,
    setupSteps: env.config ? [] : GSC_SETUP_STEPS,
    sitemap: { url: SITEMAP, urls: google.sitemapUrls, error: google.sitemapError },
    gsc: google.gsc,
    gscError: google.gscError,
    localAudit: await readLocalAudit(),
    cacheSeconds: SEO_CACHE_SECONDS,
  }
  return NextResponse.json(body, { headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } })
}
