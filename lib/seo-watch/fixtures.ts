// Recorded-SHAPE fixtures for the Search Console client (squad seo, lane
// watch, 2026-11-30). The field names and enum values are copied from
// Google's reference pages (see lib/seo-watch/gsc.ts); the VALUES are made up.
// They are not a recording of a live call: none has been made from here.
//
// fixtureFetch() answers the three endpoints the client calls, so
// `npx tsx scripts/seo-index-status.ts --fixtures` and the pins run the whole
// pipeline (JWT signing, token exchange, both APIs, the summary) offline.
import type { FetchLike, InspectResponse, SearchAnalyticsResponse } from './gsc'
import { SEARCH_ANALYTICS_URL, TOKEN_URL, URL_INSPECTION_URL } from './gsc'

export const FIXTURE_SITE = 'sc-domain:pantessa.com'

/** POST oauth2.googleapis.com/token → documented success body. */
export const TOKEN_RESPONSE = { access_token: 'fixture-access-token', scope: 'https://www.googleapis.com/auth/webmasters.readonly', token_type: 'Bearer', expires_in: 3600 }

export const SA_BY_PAGE: SearchAnalyticsResponse = {
  rows: [
    { keys: ['https://www.pantessa.com/'], clicks: 3, impressions: 41, ctr: 0.073170731707317, position: 7.2 },
    { keys: ['https://www.pantessa.com/t/BTC'], clicks: 0, impressions: 12, ctr: 0, position: 48.5 },
  ],
  responseAggregationType: 'byPage',
}
export const SA_BY_QUERY: SearchAnalyticsResponse = {
  rows: [
    { keys: ['pantessa'], clicks: 3, impressions: 20, ctr: 0.15, position: 1.4 },
    { keys: ['btc live chart'], clicks: 0, impressions: 9, ctr: 0, position: 51 },
  ],
  responseAggregationType: 'byProperty',
}
export const SA_TOTAL: SearchAnalyticsResponse = { rows: [{ clicks: 3, impressions: 53, ctr: 0.0566, position: 18.9 }], responseAggregationType: 'byProperty' }

export const INSPECT_PASS: InspectResponse = {
  inspectionResult: {
    inspectionResultLink: 'https://search.google.com/search-console/inspect?resource_id=sc-domain:pantessa.com&id=fixture',
    indexStatusResult: {
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      robotsTxtState: 'ALLOWED',
      indexingState: 'INDEXING_ALLOWED',
      lastCrawlTime: '2026-11-28T10:12:43Z',
      pageFetchState: 'SUCCESSFUL',
      googleCanonical: 'https://www.pantessa.com/',
      userCanonical: 'https://www.pantessa.com/',
      sitemap: ['https://www.pantessa.com/sitemap.xml'],
      referringUrls: [],
      crawledAs: 'MOBILE',
    },
  },
}
export const INSPECT_NEUTRAL: InspectResponse = {
  inspectionResult: {
    inspectionResultLink: 'https://search.google.com/search-console/inspect?resource_id=sc-domain:pantessa.com&id=fixture2',
    indexStatusResult: {
      verdict: 'NEUTRAL',
      coverageState: 'Discovered - currently not indexed',
      robotsTxtState: 'ALLOWED',
      indexingState: 'INDEXING_ALLOWED',
      pageFetchState: 'PAGE_FETCH_STATE_UNSPECIFIED',
      crawledAs: 'CRAWLING_USER_AGENT_UNSPECIFIED',
    },
  },
}
export const INSPECT_FAIL: InspectResponse = {
  inspectionResult: {
    indexStatusResult: {
      verdict: 'FAIL',
      coverageState: 'Soft 404',
      robotsTxtState: 'ALLOWED',
      indexingState: 'INDEXING_ALLOWED',
      lastCrawlTime: '2026-11-27T03:00:00Z',
      pageFetchState: 'SOFT_404',
      googleCanonical: 'https://www.pantessa.com/t/ETH',
      userCanonical: 'https://www.pantessa.com/t/ETH',
      crawledAs: 'MOBILE',
    },
  },
}
/** Google's error envelope (e.g. the account is not a user on the property). */
export const ERROR_403 = { error: { code: 403, message: "User does not have sufficient permission for site 'sc-domain:pantessa.com'.", status: 'PERMISSION_DENIED' } }

export interface FixtureCall {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
}

/**
 * A fetch that answers like Google in the documented shapes. `/` → PASS,
 * `/t/ETH` → FAIL, every other URL → NEUTRAL; `forbid` → 403 on inspection.
 */
export function fixtureFetch(opts: { forbid?: boolean; calls?: FixtureCall[] } = {}): FetchLike {
  return async (url, init) => {
    opts.calls?.push({ url, method: init?.method, headers: init?.headers, body: init?.body })
    const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) })
    if (url === TOKEN_URL) return reply(200, TOKEN_RESPONSE)
    if (url === SEARCH_ANALYTICS_URL(FIXTURE_SITE)) {
      const b = JSON.parse(init?.body ?? '{}') as { dimensions?: string[] }
      return reply(200, b.dimensions?.[0] === 'page' ? SA_BY_PAGE : b.dimensions?.[0] === 'query' ? SA_BY_QUERY : SA_TOTAL)
    }
    if (url === URL_INSPECTION_URL) {
      if (opts.forbid) return reply(403, ERROR_403)
      const b = JSON.parse(init?.body ?? '{}') as { inspectionUrl?: string }
      const p = new URL(b.inspectionUrl ?? 'https://x/').pathname
      return reply(200, p === '/' ? INSPECT_PASS : p === '/t/ETH' ? INSPECT_FAIL : INSPECT_NEUTRAL)
    }
    return reply(404, { error: { code: 404, message: 'fixture: no such endpoint', status: 'NOT_FOUND' } })
  }
}

/**
 * A throwaway RSA key, made at run time, never written anywhere, for signing
 * fixture JWTs. Not a credential: it is generated per run and authorises nothing.
 */
export async function throwawayServiceAccount(): Promise<{ client_email: string; private_key: string; publicKeyPem: string }> {
  const { generateKeyPairSync } = await import('node:crypto')
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    client_email: 'fixture-reader@example-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
}
