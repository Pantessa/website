// Pins for the SEO watch (squad seo, lane watch, 2026-11-30). No server, no
// DB, no network, no Google:  npx tsx scripts/seo-watch-pins.ts
//
//   · the audit's page reader and judge on hand-written pages
//   · robots.txt matching (Google's longest-match rule)
//   · the Search Console client end to end on documented-shape fixtures:
//     the JWT verifies with the throwaway key, the token grant is the
//     documented one, both endpoints get the documented bodies, nothing else
//     is ever called (no Indexing API, no sitemap submit)
//   · the admin route + page: admin-gated, noindex, cached an hour, no DB
import { readFileSync } from 'node:fs'
import { createVerify } from 'node:crypto'
import path from 'node:path'
import { analyzeHtml, duplicates, judge, parseRobots, parseSitemap, robotsAllows, sameUrl, summarize, LIMITS } from '../lib/seo-watch/audit-core.mjs'
import {
  GSC_CALL_TIMEOUT_MS,
  GSC_SCOPE,
  GSC_SNAPSHOT_BUDGET_MS,
  GscError,
  SEARCH_ANALYTICS_URL,
  TOKEN_URL,
  URL_INSPECTION_URL,
  gscConfigFromEnv,
  gscSnapshot,
  last28Days,
  parseServiceAccount,
  prioritiseForInspection,
  readInspection,
  signServiceAccountJwt,
  type FetchLike,
} from '../lib/seo-watch/gsc'
import { FIXTURE_SITE, INSPECT_FAIL, INSPECT_PASS, fixtureFetch, throwawayServiceAccount, type FixtureCall } from '../lib/seo-watch/fixtures'
import { GSC_SETUP_STEPS } from '../lib/seo-watch/setup'

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++
  else {
    fail++
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const ROOT = path.resolve(__dirname, '..')
const src = (p: string) => readFileSync(path.join(ROOT, p), 'utf8')

async function main() {
  // ── page reader ──────────────────────────────────────────────────────
  const page = `<!doctype html><html lang="en"><head>
    <title>BTC price &amp; chart | Pantessa</title>
    <meta name="description" content="Live Bitcoin chart. Press any price to build a trade your wallet signs.">
    <link rel="canonical" href="https://www.pantessa.com/t/BTC">
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Dataset"},{"@type":["WebPage","Thing"]}]}</script>
    <script type="application/ld+json">{"@type":"BreadcrumbList"}</script>
    <style>.x{}</style></head><body>
    <h1>Bitcoin <span>BTC</span></h1>
    <p>One two three &mdash; four.</p>
    <a href="/t/ETH">ETH</a><a href="https://www.pantessa.com/t/SOL#x">SOL</a><a href="/t/BTC">self</a><a href="/story">story</a>
    <a href="https://x.com/askPantessa">x</a><a href="mailto:hello@pantessa.com">mail</a>
    <script>self.__next_f.push(["<title>Not this</title> <h1>nor this</h1> <a href=\\"/fake\\">"])</script>
    <svg><title>icon</title></svg>
    </body></html>`
  const a = analyzeHtml(page, 'https://www.pantessa.com/t/BTC')
  check('title decoded', a.title === 'BTC price & chart | Pantessa', String(a.title))
  check('one title (script + svg titles ignored)', a.titleCount === 1, String(a.titleCount))
  check('description read', a.description?.startsWith('Live Bitcoin chart') === true)
  check('self canonical', a.selfCanonical && a.canonical === 'https://www.pantessa.com/t/BTC')
  check('one H1 with name and ticker', a.h1Count === 1 && a.h1[0] === 'Bitcoin BTC', JSON.stringify(a.h1))
  check('JSON-LD types incl. @graph + arrays', JSON.stringify(a.jsonLd.types) === JSON.stringify(['BreadcrumbList', 'Dataset', 'Thing', 'WebPage']), JSON.stringify(a.jsonLd))
  check('JSON-LD all parse', a.jsonLd.invalid === 0 && a.jsonLd.blocks === 2)
  check('internal links: unique, self and script links excluded', a.internalLinks === 3 && a.internalTLinks === 2, `${a.internalLinks}/${a.internalTLinks}`)
  check('external link counted', a.externalLinks === 1, String(a.externalLinks))
  check('not noindex', a.noindex === false)
  check('visible words skip scripts/svg', a.words === 12, String(a.words))
  check('lang read', a.lang === 'en')

  const bad = analyzeHtml(
    `<html><head><meta name="robots" content="noindex, follow"><link rel="canonical" href="/t/BTC"><script type="application/ld+json">{bad json</script></head><body><h1>a</h1><h1>b</h1></body></html>`,
    'https://www.pantessa.com/t/btc',
  )
  check('noindex seen', bad.noindex && bad.robots === 'noindex, follow')
  check('relative canonical resolved; /t/btc → /t/BTC is NOT self', bad.canonical === 'https://www.pantessa.com/t/BTC' && !bad.selfCanonical)
  check('invalid JSON-LD counted', bad.jsonLd.invalid === 1)
  check('googlebot meta also read', analyzeHtml('<meta name="googlebot" content="none">', 'https://a.b/').noindex)
  check('sameUrl ignores trailing slash + hash, not query', sameUrl('https://a.b/x/', 'https://a.b/x#y') && !sameUrl('https://a.b/x?q=1', 'https://a.b/x'))

  // ── judge + summary ──────────────────────────────────────────────────
  const goodRow = { url: 'https://www.pantessa.com/t/BTC', status: 200, redirects: [], page: a, verdict: undefined as unknown }
  const j = judge(goodRow)
  check('a good page has no hard failure', j.hard.length === 0, j.hard.join('; '))
  check('a 12-word page is thin (soft)', j.soft.some((s: string) => s.startsWith('thin')))
  const badRow = { url: 'https://www.pantessa.com/t/btc', status: 200, redirects: [], page: bad }
  const jb = judge(badRow)
  check('noindex is hard', jb.hard.some((s: string) => s.startsWith('meta robots')))
  check('canonical elsewhere is hard', jb.hard.some((s: string) => s.startsWith('canonical points elsewhere')))
  check('missing title is hard', jb.hard.includes('no <title>'))
  check('bad JSON-LD is hard', jb.hard.some((s: string) => s.includes('JSON-LD')))
  const redirRow = { url: 'https://www.pantessa.com/markets', status: 200, finalUrl: 'https://www.pantessa.com/', redirects: [{ status: 308 }] }
  check('a listed URL that redirects is hard', judge(redirRow).hard.some((s: string) => s.startsWith('redirects (308)')))
  check('a 404 is hard', judge({ url: 'u', status: 404, redirects: [] }).hard.includes('status 404'))
  check('a fetch error is hard', judge({ url: 'u', error: 'timeout' }).hard[0] === 'fetch failed: timeout')
  check('X-Robots-Tag noindex is hard', judge({ url: 'u', status: 200, redirects: [], xRobotsTag: 'noindex' }).hard.length === 1)
  const rows = [goodRow, { ...goodRow, url: 'https://www.pantessa.com/t/ETH' }, badRow, redirRow].map((r) => ({ ...r, verdict: judge(r) }))
  const s = summarize(rows)
  check('summary: hard failures', s.hardFailures === 2, JSON.stringify(s))
  check('summary: non200 counts the redirect', s.non200 === 1 && s.redirected === 1)
  check('summary: noindex / non-self canonical', s.noindex === 1 && s.nonSelfCanonical === 1)
  check('summary: duplicate titles', s.duplicateTitleGroups === 1 && s.duplicateTitleUrls === 2)
  check('duplicates() groups by value', duplicates(rows.filter((r) => 'page' in r && r.page), (r: { page: { title: string | null } }) => r.page.title).length === 1)
  check('thin threshold is 250 by default', LIMITS.thinWords === 250)

  // ── sitemap + robots ─────────────────────────────────────────────────
  const sm = parseSitemap('<?xml version="1.0"?><urlset><url><loc>https://www.pantessa.com/</loc><lastmod>2026-11-01</lastmod></url><url><loc> https://www.pantessa.com/t/BTC?a=1&amp;b=2 </loc></url></urlset>')
  check('sitemap locs decoded + trimmed', sm.locs.length === 2 && sm.locs[1] === 'https://www.pantessa.com/t/BTC?a=1&b=2' && sm.lastmod === 1 && !sm.isIndex)
  check('sitemap index detected', parseSitemap('<sitemapindex><sitemap><loc>https://a.b/s1.xml</loc></sitemap></sitemapindex>').isIndex)
  const rules = parseRobots('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /dashboard\nAllow: /api/og\n\nUser-agent: GPTBot\nDisallow: /')
  check('robots: * group used for Googlebot', rules.length === 4, JSON.stringify(rules))
  check('robots: /api blocked, /api/og allowed (longest match)', !robotsAllows(rules, '/api/x') && robotsAllows(rules, '/api/og/BTC'))
  check('robots: /t/BTC allowed', robotsAllows(rules, '/t/BTC'))
  const own = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /private')
  check('robots: a Googlebot group overrides *', robotsAllows(own, '/t/BTC') && !robotsAllows(own, '/private/x'))
  check('robots: $ anchor and * wildcard', !robotsAllows(parseRobots('User-agent: *\nDisallow: /*.json$'), '/a/b.json') && robotsAllows(parseRobots('User-agent: *\nDisallow: /*.json$'), '/a/b.json?x'))

  // ── Search Console client on fixtures ────────────────────────────────
  const env0 = gscConfigFromEnv({})
  check('no env → not configured, both vars named', !env0.config && env0.missing.join() === 'GSC_SERVICE_ACCOUNT_JSON,GSC_SITE_URL')
  check('setup steps exist and name both env vars', GSC_SETUP_STEPS.length >= 5 && GSC_SETUP_STEPS.join(' ').includes('GSC_SERVICE_ACCOUNT_JSON') && GSC_SETUP_STEPS.join(' ').includes('GSC_SITE_URL'))
  check('setup steps grant Restricted (read) permission', GSC_SETUP_STEPS.some((x) => x.includes('Restricted')))
  const acct = await throwawayServiceAccount()
  const json = JSON.stringify({ type: 'service_account', client_email: acct.client_email, private_key: acct.private_key })
  check('bad site url → problem, not config', !!gscConfigFromEnv({ GSC_SERVICE_ACCOUNT_JSON: json, GSC_SITE_URL: 'pantessa.com' }).problem)
  check('non-key JSON → problem', !!gscConfigFromEnv({ GSC_SERVICE_ACCOUNT_JSON: '{"a":1}', GSC_SITE_URL: FIXTURE_SITE }).problem)
  check('raw JSON accepted', gscConfigFromEnv({ GSC_SERVICE_ACCOUNT_JSON: json, GSC_SITE_URL: FIXTURE_SITE }).config?.siteUrl === FIXTURE_SITE)
  check('base64 JSON accepted', !!gscConfigFromEnv({ GSC_SERVICE_ACCOUNT_JSON: Buffer.from(json).toString('base64'), GSC_SITE_URL: 'https://www.pantessa.com/' }).config)
  const sa = parseServiceAccount(json)!

  const now = 1_764_500_000
  const jwt = signServiceAccountJwt(sa, now)
  const [h, c, sig] = jwt.split('.')
  const dec = (x: string) => JSON.parse(Buffer.from(x.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  check('JWT header RS256', dec(h).alg === 'RS256' && dec(h).typ === 'JWT')
  const claims = dec(c)
  check('JWT claims: iss/scope/aud/iat/exp (1h)', claims.iss === acct.client_email && claims.scope === GSC_SCOPE && claims.aud === TOKEN_URL && claims.iat === now && claims.exp === now + 3600, JSON.stringify(claims))
  check('JWT scope is read-only', GSC_SCOPE === 'https://www.googleapis.com/auth/webmasters.readonly')
  const v = createVerify('RSA-SHA256')
  v.update(`${h}.${c}`)
  check('JWT signature verifies with the public key', v.verify(acct.publicKeyPem, Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64')))
  check('JWT is base64url (no + / =)', !/[+/=]/.test(jwt))

  const calls: FixtureCall[] = []
  const urls = ['https://www.pantessa.com/story', 'https://www.pantessa.com/t/ETH', 'https://www.pantessa.com/', 'https://www.pantessa.com/t/BTC', 'https://www.pantessa.com/t/BTC']
  const snap = await gscSnapshot({ account: sa, siteUrl: FIXTURE_SITE }, { sitemapUrls: urls, inspectBudget: 10, fetchImpl: fixtureFetch({ calls }), now: new Date('2026-11-30T12:00:00Z') })
  const tokenCall = calls.find((x) => x.url === TOKEN_URL)
  const form = new URLSearchParams(tokenCall?.body ?? '')
  check('token call: form-encoded jwt-bearer grant', tokenCall?.method === 'POST' && tokenCall.headers?.['content-type'] === 'application/x-www-form-urlencoded' && form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer' && (form.get('assertion') ?? '').split('.').length === 3)
  const saCalls = calls.filter((x) => x.url === SEARCH_ANALYTICS_URL(FIXTURE_SITE))
  check('search analytics URL encodes the property', SEARCH_ANALYTICS_URL(FIXTURE_SITE) === 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Apantessa.com/searchAnalytics/query')
  const bodies = saCalls.map((x) => JSON.parse(x.body ?? '{}'))
  check('search analytics: 3 calls (page, query, total), documented fields', saCalls.length === 3 && bodies.every((b) => b.startDate === '2026-10-31' && b.endDate === '2026-11-27' && b.type === 'web'), JSON.stringify(bodies))
  check('search analytics carries the bearer token', saCalls.every((x) => x.headers?.authorization === 'Bearer fixture-access-token'))
  const inspCalls = calls.filter((x) => x.url === URL_INSPECTION_URL).map((x) => JSON.parse(x.body ?? '{}'))
  check('inspection body: inspectionUrl + siteUrl', inspCalls.length === 4 && inspCalls.every((b) => b.siteUrl === FIXTURE_SITE && typeof b.inspectionUrl === 'string'))
  check('ONLY the three documented endpoints were called', calls.every((x) => [TOKEN_URL, SEARCH_ANALYTICS_URL(FIXTURE_SITE), URL_INSPECTION_URL].includes(x.url)), calls.map((x) => x.url).join(' '))
  check('no Indexing API, no sitemap submit, anywhere in the code', !/indexing\.googleapis|urlNotifications|\/sitemaps\//.test(src('lib/seo-watch/gsc.ts') + src('scripts/seo-index-status.ts') + src('app/api/admin/seo/route.ts')))
  check('home inspected first, then /t/*, deduped', snap.inspected.map((r) => new URL(r.url).pathname).join(' ') === '/ /t/ETH /t/BTC /story', snap.inspected.map((r) => r.url).join(' '))
  check('counts: 1 indexed, 1 not-indexed, 2 excluded', snap.counts.indexed === 1 && snap.counts['not-indexed'] === 1 && snap.counts.excluded === 2 && snap.counts.sitemapUrls === 4)
  check('totals + top rows read', snap.totals.impressions === 53 && snap.pages[0].key === 'https://www.pantessa.com/' && snap.queries[0].key === 'pantessa')
  check('last crawl = newest lastCrawlTime', snap.lastCrawl === '2026-11-28T10:12:43Z')
  check('last28Days ends 3 days back, 28 days long', JSON.stringify(last28Days(new Date('2026-11-30T12:00:00Z'))) === '{"startDate":"2026-10-31","endDate":"2026-11-27"}')
  check('budget caps inspection at the daily quota', prioritiseForInspection(Array.from({ length: 3000 }, (_, i) => `https://a.b/p${i}`), 5000).length === 2000)
  const r1 = readInspection('https://www.pantessa.com/', INSPECT_PASS)
  check('PASS → indexed, link kept', r1.state === 'indexed' && !!r1.link && !r1.canonicalMismatch)
  check('FAIL → not-indexed with coverage state', readInspection('https://www.pantessa.com/t/ETH', INSPECT_FAIL).coverageState === 'Soft 404')
  check('Google picking another canonical is flagged', readInspection('https://www.pantessa.com/t/btc', INSPECT_FAIL).canonicalMismatch)
  // A 403 (the account is not a user on the property) stops at the first refusal and THROWS, so the
  // admin route's hour cache (which keeps no throw) cannot hold it after the owner fixes the permission.
  const forbCalls: FixtureCall[] = []
  const forb = await gscSnapshot({ account: sa, siteUrl: FIXTURE_SITE }, { sitemapUrls: urls, inspectBudget: 10, fetchImpl: fixtureFetch({ forbid: true, calls: forbCalls }), concurrency: 1 }).then(
    () => null,
    (e: unknown) => e,
  )
  const forbInspections = forbCalls.filter((x) => x.url === URL_INSPECTION_URL).length
  check('a 403 stops inspection at the first refusal and throws (never a snapshot to cache), saying why', forb instanceof GscError && forb.status === 403 && forb.message.includes('PERMISSION_DENIED') && forbInspections === 1, `${String(forb)} · ${forbInspections} inspection call(s)`)
  // Every call to Google carries a timeout well under the route's 60 s, and inspections stop starting once the snapshot's budget is spent.
  const sigCalls: { url: string; signal: boolean }[] = []
  const base = fixtureFetch()
  const sigFetch: FetchLike = async (url, init) => {
    sigCalls.push({ url, signal: init?.signal instanceof AbortSignal })
    return base(url, init)
  }
  await gscSnapshot({ account: sa, siteUrl: FIXTURE_SITE }, { sitemapUrls: urls, inspectBudget: 10, fetchImpl: sigFetch, now: new Date('2026-11-30T12:00:00Z') })
  const late = await gscSnapshot({ account: sa, siteUrl: FIXTURE_SITE }, { sitemapUrls: urls, inspectBudget: 10, fetchImpl: fixtureFetch(), budgetMs: -1 })
  check(
    `every Google call carries an AbortSignal (timeout ${GSC_CALL_TIMEOUT_MS / 1000} s), inspections stop starting after ${GSC_SNAPSHOT_BUDGET_MS / 1000} s, and the route's limit is 60 s`,
    sigCalls.length >= 5 && sigCalls.every((x) => x.signal) && GSC_CALL_TIMEOUT_MS <= 15_000 && GSC_SNAPSHOT_BUDGET_MS + GSC_CALL_TIMEOUT_MS < 60_000 &&
      /maxDuration = 60/.test(src('app/api/admin/seo/route.ts')) && late.counts.inspected === 0 && /time budget/.test(late.stoppedEarly ?? ''),
    `${sigCalls.filter((x) => x.signal).length}/${sigCalls.length} signed · late: ${late.counts.inspected} inspected, ${late.stoppedEarly}`,
  )

  // ── admin route + page (source pins) ─────────────────────────────────
  const route = src('app/api/admin/seo/route.ts')
  check('route: session + isAdminAddress gate (401/403) before any read', /getSessionAddress\(\)[\s\S]*status: 401[\s\S]*isAdminAddress\(admin\)[\s\S]*status: 403[\s\S]*readGoogle\(/.test(route))
  check('route: Google half cached an hour', route.includes('unstable_cache') && src('lib/seo-watch/view.ts').includes('SEO_CACHE_SECONDS = 3600') && route.includes('revalidate: SEO_CACHE_SECONDS'))
  check('route: no database, no DDL', !/prisma|@\/lib\/db|CREATE TABLE|ALTER TABLE/i.test(route + src('lib/seo-watch/local-audit.ts')))
  check('route: imports nothing from other lanes (no seo-urls / page-meta)', !/seo-urls|page-meta/.test(route + src('app/dashboard/admin/seo/SeoWatch.tsx')))
  const pg = src('app/dashboard/admin/seo/page.tsx')
  check('page: noindex', /robots:\s*\{\s*index:\s*false/.test(pg))
  const ui = src('app/dashboard/admin/seo/SeoWatch.tsx')
  check('page: 401/403 → Not authorized', ui.includes('res.status === 401 || res.status === 403') && ui.includes('Not authorized'))
  check('page: client imports only types from the Google client', !/^import \{[^}]*\} from '@\/lib\/seo-watch\/gsc'/m.test(ui))
  check('page: setup steps shown when not configured', ui.includes('!data.configured ? <SetupSteps'))
  check('no key material in the repo files', !/BEGIN (RSA )?PRIVATE KEY/.test(src('lib/seo-watch/fixtures.ts') + src('lib/seo-watch/gsc.ts') + src('scripts/seo-index-status.ts')))

  console.log(`seo-watch pins: ${pass} passed, ${fail} failed`)
  if (fail) {
    for (const f of failures) console.log(`  ✗ ${f}`)
    process.exit(1)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
