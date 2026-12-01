// The owner steps that switch Search Console data on, and the sitemap read
// both the script and the admin page use (squad seo, lane watch, 2026-11-30).
// Pure strings + one fetch: safe to import from a route or a script.

/** What a person does once, in order. Shown by the script and the admin page when the env is missing. */
export const GSC_SETUP_STEPS: string[] = [
  'Find the Search Console property. The DNS already carries a google-site-verification record, so a property exists under some Google account: open search.google.com/search-console with each account the company uses. If none shows pantessa.com, add a Domain property "pantessa.com" (verification by that DNS record) from any account you control.',
  'In Google Cloud (console.cloud.google.com), pick or create a project, open "APIs & Services → Library" and enable "Google Search Console API".',
  'In "IAM & Admin → Service accounts", create a service account (name it e.g. "pantessa-search-console-read"). Grant it no project roles. Open it → "Keys" → "Add key" → JSON. A key file downloads: it is a secret, keep it out of the repo, the Drive folder and chat.',
  'In Search Console → the property → "Settings → Users and permissions" → "Add user": paste the service account\'s email (…@….iam.gserviceaccount.com) with permission "Restricted". Restricted can read everything here and change nothing.',
  'In Vercel → the website project → Settings → Environment Variables (Production), add GSC_SERVICE_ACCOUNT_JSON = the whole key file\'s contents (or its base64), and GSC_SITE_URL = the property name exactly: "sc-domain:pantessa.com" for a Domain property, or "https://www.pantessa.com/" for a URL-prefix one. Redeploy.',
  'Check it: /dashboard/admin/seo shows indexed counts within the hour; or on a laptop with the same two env vars, run `npx tsx scripts/seo-index-status.ts`.',
  'Separately, and by a person (this code never does it): in Search Console → Sitemaps, submit https://www.pantessa.com/sitemap.xml so Google learns every URL.',
]

export const GSC_ENV_VARS = ['GSC_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL'] as const

/** Every <loc> in a sitemap (one level of sitemap index followed). */
export async function fetchSitemapUrls(sitemapUrl: string, fetchImpl: typeof fetch = fetch, depth = 0): Promise<string[]> {
  const res = await fetchImpl(sitemapUrl, { headers: { accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' }, cache: 'no-store' })
  if (!res.ok) throw new Error(`sitemap ${sitemapUrl} answered ${res.status}`)
  const xml = await res.text()
  const locs = [...xml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m) => m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').trim())
  if (/<sitemapindex[\s>]/i.test(xml) && depth === 0) {
    const nested = await Promise.all(locs.map((l) => fetchSitemapUrls(l, fetchImpl, 1).catch(() => [] as string[])))
    return [...new Set(nested.flat())]
  }
  return [...new Set(locs)]
}
