// Google Search Console, read-only (squad seo, lane watch, 2026-11-30).
//
// Two calls and nothing else:
//   · Search Analytics   POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query
//   · URL Inspection     POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect
// authorised by a service account (OAuth 2.0 JWT bearer grant, RS256 signed
// with node:crypto: no new dependency) on the scope `webmasters.readonly`.
//
// NEVER the Indexing API, never sitemaps.submit, never any write: the scope we
// ask for cannot write, and this file has no call that could.
//
// Field names are taken from Google's reference pages (read 2026-11-30):
//   developers.google.com/webmaster-tools/v1/searchanalytics/query
//   developers.google.com/webmaster-tools/v1/urlInspection.index/inspect
//   developers.google.com/webmaster-tools/v1/urlInspection.index/UrlInspectionResult
//   developers.google.com/identity/protocols/oauth2/service-account
// No live call has been made from this machine (no credentials exist here).
// lib/seo-watch/fixtures.ts holds responses in those documented shapes, and
// scripts/seo-watch-pins.ts runs this whole module against them.
import { createSign } from 'node:crypto'

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const SEARCH_ANALYTICS_URL = (siteUrl: string) =>
  `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`
export const URL_INSPECTION_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'
/** URL Inspection quota per property: 2,000 a day, 600 a minute. */
export const INSPECTION_DAILY_QUOTA = 2000

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
  text(): Promise<string>
}>

// ── documented shapes ────────────────────────────────────────────────────

export interface SearchAnalyticsRequest {
  startDate: string
  endDate: string
  dimensions?: Array<'country' | 'device' | 'page' | 'query' | 'searchAppearance' | 'date' | 'hour'>
  type?: 'web' | 'image' | 'video' | 'news' | 'discover' | 'googleNews'
  aggregationType?: 'auto' | 'byPage' | 'byProperty'
  rowLimit?: number
  startRow?: number
  dataState?: 'final' | 'all'
}
export interface SearchAnalyticsRow {
  keys?: string[]
  clicks: number
  impressions: number
  ctr: number
  position: number
}
export interface SearchAnalyticsResponse {
  rows?: SearchAnalyticsRow[]
  responseAggregationType?: string
}

export type Verdict = 'VERDICT_UNSPECIFIED' | 'PASS' | 'PARTIAL' | 'FAIL' | 'NEUTRAL'
export interface IndexStatusInspectionResult {
  sitemap?: string[]
  referringUrls?: string[]
  verdict?: Verdict
  coverageState?: string
  robotsTxtState?: 'ROBOTS_TXT_STATE_UNSPECIFIED' | 'ALLOWED' | 'DISALLOWED'
  indexingState?: 'INDEXING_STATE_UNSPECIFIED' | 'INDEXING_ALLOWED' | 'BLOCKED_BY_META_TAG' | 'BLOCKED_BY_HTTP_HEADER' | 'BLOCKED_BY_ROBOTS_TXT'
  lastCrawlTime?: string
  pageFetchState?: string
  googleCanonical?: string
  userCanonical?: string
  crawledAs?: 'CRAWLING_USER_AGENT_UNSPECIFIED' | 'DESKTOP' | 'MOBILE'
}
export interface UrlInspectionResult {
  inspectionResultLink?: string
  indexStatusResult?: IndexStatusInspectionResult
  richResultsResult?: { verdict?: Verdict; detectedItems?: Array<{ richResultType?: string }> }
}
export interface InspectResponse {
  inspectionResult?: UrlInspectionResult
}

// ── credentials ──────────────────────────────────────────────────────────

export interface ServiceAccount {
  client_email: string
  private_key: string
  token_uri?: string
}

export interface GscConfig {
  account: ServiceAccount
  siteUrl: string
}

/**
 * Read the two env vars. `GSC_SERVICE_ACCOUNT_JSON` is the key file's JSON
 * (raw, or base64 of it: Vercel env values survive either). Returns why not
 * when it cannot be used. Never echoes the key.
 */
export function gscConfigFromEnv(env: Record<string, string | undefined> = process.env): { config: GscConfig | null; missing: string[]; problem: string | null } {
  const raw = env.GSC_SERVICE_ACCOUNT_JSON?.trim()
  const siteUrl = env.GSC_SITE_URL?.trim()
  const missing = [!raw && 'GSC_SERVICE_ACCOUNT_JSON', !siteUrl && 'GSC_SITE_URL'].filter(Boolean) as string[]
  if (missing.length) return { config: null, missing, problem: null }
  const account = parseServiceAccount(raw!)
  if (!account) return { config: null, missing: [], problem: 'GSC_SERVICE_ACCOUNT_JSON is set but is not a service-account key file (needs client_email and private_key).' }
  if (!/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+\/)$/i.test(siteUrl!)) {
    return { config: null, missing: [], problem: 'GSC_SITE_URL must be the property exactly as Search Console names it: "sc-domain:pantessa.com" (a Domain property) or "https://www.pantessa.com/" (a URL-prefix property, trailing slash included).' }
  }
  return { config: { account, siteUrl: siteUrl! }, missing: [], problem: null }
}

export function parseServiceAccount(raw: string): ServiceAccount | null {
  const tryParse = (s: string) => {
    try {
      const j = JSON.parse(s) as Partial<ServiceAccount>
      if (typeof j.client_email === 'string' && typeof j.private_key === 'string' && j.private_key.includes('PRIVATE KEY')) {
        return { client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, '\n'), token_uri: typeof j.token_uri === 'string' ? j.token_uri : undefined }
      }
    } catch {
      /* not this encoding */
    }
    return null
  }
  return tryParse(raw) ?? tryParse(Buffer.from(raw, 'base64').toString('utf8'))
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

/** The signed assertion for the JWT bearer grant (RS256, ≤ 1 hour). */
export function signServiceAccountJwt(account: ServiceAccount, nowSec = Math.floor(Date.now() / 1000), scope = GSC_SCOPE): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${claims}`)
  return `${header}.${claims}.${b64url(signer.sign(account.private_key))}`
}

export class GscError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** Google's error body is `{ error: { code, message, status } }` (or `{ error, error_description }` from the token endpoint). */
async function errorText(res: Awaited<ReturnType<FetchLike>>): Promise<string> {
  try {
    const t = await res.text()
    try {
      const j = JSON.parse(t) as { error?: { message?: string; status?: string } | string; error_description?: string }
      if (typeof j.error === 'string') return `${j.error}${j.error_description ? `: ${j.error_description}` : ''}`
      if (j.error?.message) return `${j.error.status ?? ''} ${j.error.message}`.trim()
    } catch {
      /* not JSON */
    }
    return t.slice(0, 200)
  } catch {
    return ''
  }
}

/** Every call to Google gives up after this long (review S6): the admin route
 *  has 60 s in all for a token, three Search Analytics reads and the
 *  inspections, and one hung call must not take the whole budget. */
export const GSC_CALL_TIMEOUT_MS = 10_000
/** No inspection STARTS after this much of the snapshot has gone by; the rest
 *  are counted as not inspected, and the next hour's snapshot tries again. */
export const GSC_SNAPSHOT_BUDGET_MS = 35_000

export async function getAccessToken(account: ServiceAccount, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<string> {
  const assertion = signServiceAccountJwt(account)
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(GSC_CALL_TIMEOUT_MS),
  })
  if (!res.ok) throw new GscError(`token request refused (${res.status}): ${await errorText(res)}`, res.status)
  const j = (await res.json()) as { access_token?: string }
  if (!j.access_token) throw new GscError('token response carried no access_token', res.status)
  return j.access_token
}

async function postJson<T>(fetchImpl: FetchLike, url: string, token: string, body: unknown): Promise<T> {
  const res = await fetchImpl(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(GSC_CALL_TIMEOUT_MS) })
  if (!res.ok) throw new GscError(`${new URL(url).pathname} answered ${res.status}: ${await errorText(res)}`, res.status)
  return (await res.json()) as T
}

export function searchAnalytics(fetchImpl: FetchLike, token: string, siteUrl: string, req: SearchAnalyticsRequest) {
  return postJson<SearchAnalyticsResponse>(fetchImpl, SEARCH_ANALYTICS_URL(siteUrl), token, req)
}

export function inspectUrl(fetchImpl: FetchLike, token: string, siteUrl: string, inspectionUrl: string) {
  return postJson<InspectResponse>(fetchImpl, URL_INSPECTION_URL, token, { inspectionUrl, siteUrl, languageCode: 'en-US' })
}

// ── what we make of it ───────────────────────────────────────────────────

/** Search data runs about two days behind; a 28-day window ending three days ago is all final. */
export function last28Days(now = new Date()): { startDate: string; endDate: string } {
  const day = 86_400_000
  const end = new Date(now.getTime() - 3 * day)
  const start = new Date(end.getTime() - 27 * day)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  return { startDate: iso(start), endDate: iso(end) }
}

/** `/` first, then the asset pages, then the rest; capped at the budget (the daily quota is shared by the property). */
export function prioritiseForInspection(urls: string[], budget: number): string[] {
  const rank = (u: string) => {
    let p = '/'
    try {
      p = new URL(u).pathname
    } catch {
      /* keep */
    }
    return p === '/' || p === '' ? 0 : p.startsWith('/t/') ? 1 : 2
  }
  const unique = [...new Set(urls)]
  return unique
    .map((u, i) => ({ u, i }))
    .sort((a, b) => rank(a.u) - rank(b.u) || a.i - b.i)
    .slice(0, Math.max(0, Math.min(budget, INSPECTION_DAILY_QUOTA)))
    .map((x) => x.u)
}

export type IndexState = 'indexed' | 'not-indexed' | 'excluded' | 'unknown' | 'error'

export interface InspectedUrl {
  url: string
  state: IndexState
  verdict: Verdict | null
  coverageState: string | null
  pageFetchState: string | null
  indexingState: string | null
  robotsTxtState: string | null
  lastCrawlTime: string | null
  googleCanonical: string | null
  userCanonical: string | null
  canonicalMismatch: boolean
  link: string | null
  error?: string
}

/**
 * One inspection → our row. PASS is indexed; FAIL is "Google tried and it is
 * not indexed" (an error to fix); NEUTRAL is "excluded" (not indexed, often
 * "Discovered/Crawled – currently not indexed" or a noindex we meant).
 */
export function readInspection(url: string, r: InspectResponse): InspectedUrl {
  const s = r.inspectionResult?.indexStatusResult ?? {}
  const verdict = s.verdict ?? null
  const state: IndexState = verdict === 'PASS' ? 'indexed' : verdict === 'FAIL' ? 'not-indexed' : verdict === 'NEUTRAL' ? 'excluded' : 'unknown'
  const gc = s.googleCanonical ?? null
  return {
    url,
    state,
    verdict,
    coverageState: s.coverageState ?? null,
    pageFetchState: s.pageFetchState ?? null,
    indexingState: s.indexingState ?? null,
    robotsTxtState: s.robotsTxtState ?? null,
    lastCrawlTime: s.lastCrawlTime ?? null,
    googleCanonical: gc,
    userCanonical: s.userCanonical ?? null,
    canonicalMismatch: !!gc && gc.replace(/\/+$/, '') !== url.replace(/\/+$/, ''),
    link: r.inspectionResult?.inspectionResultLink ?? null,
  }
}

export interface MetricRow {
  key: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}
export const toMetricRows = (r: SearchAnalyticsResponse): MetricRow[] =>
  (r.rows ?? []).map((x) => ({ key: x.keys?.[0] ?? '', clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position }))

export interface GscSnapshot {
  siteUrl: string
  generatedAt: string
  window: { startDate: string; endDate: string }
  totals: { clicks: number; impressions: number }
  pages: MetricRow[]
  queries: MetricRow[]
  inspected: InspectedUrl[]
  counts: Record<IndexState, number> & { sitemapUrls: number; inspected: number; notInspected: number }
  lastCrawl: string | null
  stoppedEarly: string | null
  errors: string[]
}

export interface SnapshotOptions {
  sitemapUrls: string[]
  inspectBudget: number
  concurrency?: number
  now?: Date
  fetchImpl?: FetchLike
  /** Stop starting inspections after this many ms (default GSC_SNAPSHOT_BUDGET_MS). */
  budgetMs?: number
}

/** Everything the script and the admin page show, in one read-only pass. */
export async function gscSnapshot(config: GscConfig, o: SnapshotOptions): Promise<GscSnapshot> {
  const f = o.fetchImpl ?? (fetch as unknown as FetchLike)
  const started = Date.now()
  const budgetMs = o.budgetMs ?? GSC_SNAPSHOT_BUDGET_MS
  const token = await getAccessToken(config.account, f)
  const window = last28Days(o.now)
  const errors: string[] = []
  // A 401 or 403 means the key or the property permission is wrong: every
  // number in this snapshot would be missing for that reason. The snapshot
  // THROWS then, so the admin route's hour cache (which keeps no throw) does
  // not hold the refusal for an hour after the owner fixes it (review S6).
  let refused: GscError | null = null
  const noteRefusal = (e: unknown) => {
    if (e instanceof GscError && (e.status === 401 || e.status === 403)) refused ??= e
  }
  const soft = async <T>(label: string, p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p
    } catch (e) {
      noteRefusal(e)
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      return fallback
    }
  }
  const empty: SearchAnalyticsResponse = { rows: [] }
  const [byPage, byQuery, total] = await Promise.all([
    soft('search analytics by page', searchAnalytics(f, token, config.siteUrl, { ...window, dimensions: ['page'], type: 'web', rowLimit: 250 }), empty),
    soft('search analytics by query', searchAnalytics(f, token, config.siteUrl, { ...window, dimensions: ['query'], type: 'web', rowLimit: 100 }), empty),
    soft('search analytics total', searchAnalytics(f, token, config.siteUrl, { ...window, type: 'web' }), empty),
  ])

  const targets = prioritiseForInspection(o.sitemapUrls, o.inspectBudget)
  const inspected: InspectedUrl[] = []
  let stoppedEarly: string | null = null
  let next = 0
  const worker = async () => {
    while (next < targets.length && !stoppedEarly && !refused) {
      if (Date.now() - started > budgetMs) {
        stoppedEarly ??= `time budget: no inspection starts after ${Math.round(budgetMs / 1000)} s; the rest are not inspected this time`
        break
      }
      const url = targets[next++]
      try {
        inspected.push(readInspection(url, await inspectUrl(f, token, config.siteUrl, url)))
      } catch (e) {
        const status = e instanceof GscError ? e.status : 0
        // 429 = quota (kept: a cached quota stop spends no more quota); 401/403 = the key or the property permission (thrown below, never cached). Either way, every next call fails the same.
        noteRefusal(e)
        if (status === 429 || status === 403 || status === 401) stoppedEarly = e instanceof Error ? e.message : String(e)
        inspected.push({ url, state: 'error', verdict: null, coverageState: null, pageFetchState: null, indexingState: null, robotsTxtState: null, lastCrawlTime: null, googleCanonical: null, userCanonical: null, canonicalMismatch: false, link: null, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 4, 8)) }, worker))
  if (refused) throw refused
  const order = new Map(targets.map((u, i) => [u, i]))
  inspected.sort((a, b) => (order.get(a.url) ?? 0) - (order.get(b.url) ?? 0))

  const counts = { indexed: 0, 'not-indexed': 0, excluded: 0, unknown: 0, error: 0 } as Record<IndexState, number>
  for (const r of inspected) counts[r.state]++
  const crawls = inspected.map((r) => r.lastCrawlTime).filter((x): x is string => !!x).sort()
  const t = total.rows?.[0]
  return {
    siteUrl: config.siteUrl,
    generatedAt: (o.now ?? new Date()).toISOString(),
    window,
    totals: { clicks: t?.clicks ?? 0, impressions: t?.impressions ?? 0 },
    pages: toMetricRows(byPage),
    queries: toMetricRows(byQuery),
    inspected,
    counts: { ...counts, sitemapUrls: new Set(o.sitemapUrls).size, inspected: inspected.length, notInspected: new Set(o.sitemapUrls).size - inspected.length },
    lastCrawl: crawls.at(-1) ?? null,
    stoppedEarly,
    errors,
  }
}
