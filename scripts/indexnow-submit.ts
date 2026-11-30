// IndexNow submit: tells Bing, Yandex, Seznam and Naver which URLs exist.
//
//   npx tsx scripts/indexnow-submit.ts                  dry run: read the sitemap, print what WOULD be sent
//   npx tsx scripts/indexnow-submit.ts --only /,/t/BTC  dry run on a few paths
//   npx tsx scripts/indexnow-submit.ts --base http://localhost:3999   read a local server's sitemap (dry only)
//   npx tsx scripts/indexnow-submit.ts --apply          SEND. A person runs this, never a loop or a lane.
//
// The URL list is the sitemap's (lib/seo-urls indexableUrls), read from the
// served /sitemap.xml so the submission is exactly what a crawler is offered.
// The key comes from env INDEXNOW_KEY (lib/indexnow); --apply refuses unless
// the live site already serves that key at /indexnow-key.txt and the sitemap
// was read from production.

import { INDEXNOW_KEY_PATH, indexNowKey } from '@/lib/indexnow'
import { SITE_URL } from '@/lib/site-url'

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
/** The protocol's cap per POST. */
export const INDEXNOW_BATCH = 10_000

export interface IndexNowPayload {
  host: string
  key: string
  keyLocation: string
  urlList: string[]
}

/** Every <loc> in a sitemap document, in order, de-duplicated. */
export function parseSitemapLocs(xml: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const u = m[1].replace(/&amp;/g, '&')
    if (!seen.has(u)) {
      seen.add(u)
      out.push(u)
    }
  }
  return out
}

/** The POST bodies for a URL list: only URLs on the site's own host (the
 *  protocol refuses a mixed list), at most INDEXNOW_BATCH per body. */
export function buildPayloads(urls: string[], key: string, site: string = SITE_URL): { payloads: IndexNowPayload[]; offHost: string[] } {
  const host = new URL(site).host
  const on: string[] = []
  const offHost: string[] = []
  for (const u of urls) {
    try {
      if (new URL(u).host === host) on.push(u)
      else offHost.push(u)
    } catch {
      offHost.push(u)
    }
  }
  const payloads: IndexNowPayload[] = []
  for (let i = 0; i < on.length; i += INDEXNOW_BATCH) {
    payloads.push({ host, key, keyLocation: `${site}${INDEXNOW_KEY_PATH}`, urlList: on.slice(i, i + INDEXNOW_BATCH) })
  }
  return { payloads, offHost }
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

const OWNER_STEPS = `IndexNow is not set up (no INDEXNOW_KEY). Owner steps:
  1. Make a key: 32 hex characters, e.g.  node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
  2. Vercel > website > Settings > Environment Variables: INDEXNOW_KEY = that key (Production). Redeploy.
  3. Check ${SITE_URL}${INDEXNOW_KEY_PATH} shows the key.
  4. A person runs:  INDEXNOW_KEY=<key> npx tsx scripts/indexnow-submit.ts --apply`

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const base = (arg('--base') ?? SITE_URL).replace(/\/+$/, '')
  const only = arg('--only')
  const key = indexNowKey()

  const res = await fetch(`${base}/sitemap.xml`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`sitemap: ${base}/sitemap.xml answered ${res.status}`)
  let urls = parseSitemapLocs(await res.text())
  if (only) {
    const want = new Set(only.split(',').map((p) => (p.trim() === '/' ? SITE_URL : `${SITE_URL}${p.trim()}`)))
    urls = urls.filter((u) => want.has(u))
  }
  const { payloads, offHost } = buildPayloads(urls, key ?? '<INDEXNOW_KEY>')
  const total = payloads.reduce((n, p) => n + p.urlList.length, 0)

  console.log(`sitemap: ${base}/sitemap.xml · ${urls.length} URLs · ${total} on ${new URL(SITE_URL).host} in ${payloads.length} POST(s)`)
  if (offHost.length) console.log(`  skipped ${offHost.length} off-host URL(s): ${offHost.slice(0, 5).join(' ')}`)
  for (const u of urls.slice(0, 8)) console.log(`  ${u}`)
  if (urls.length > 8) console.log(`  … and ${urls.length - 8} more`)
  if (!key) console.log(`\n${OWNER_STEPS}`)

  if (!apply) {
    console.log(`\nDRY RUN: nothing sent. keyLocation would be ${SITE_URL}${INDEXNOW_KEY_PATH}. Add --apply to POST to ${INDEXNOW_ENDPOINT}.`)
    return
  }

  // ── --apply: a person pressed send. Every fence below fails closed. ──
  if (!key) throw new Error('--apply refused: INDEXNOW_KEY is unset or malformed')
  if (base !== SITE_URL) throw new Error(`--apply refused: the sitemap must be read from ${SITE_URL}, not ${base}`)
  if (total === 0) throw new Error('--apply refused: no URLs to send')
  const served = await fetch(`${SITE_URL}${INDEXNOW_KEY_PATH}`, { cache: 'no-store' })
  const servedKey = served.ok ? (await served.text()).trim() : ''
  if (servedKey !== key) throw new Error(`--apply refused: ${SITE_URL}${INDEXNOW_KEY_PATH} does not serve this key (status ${served.status}); deploy the env first`)
  for (const [i, body] of payloads.entries()) {
    const r = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    })
    // 200 = received, 202 = received and the key is being checked.
    console.log(`POST ${i + 1}/${payloads.length}: ${body.urlList.length} URLs → ${r.status} ${r.statusText}`)
    if (r.status !== 200 && r.status !== 202) {
      console.log((await r.text()).slice(0, 400))
      process.exitCode = 1
    }
  }
}

if (process.argv[1]?.endsWith('indexnow-submit.ts')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
