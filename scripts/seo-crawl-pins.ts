// Pins for lane seo/crawl: the crawl surface (sitemap, robots, llms.txt,
// IndexNow, the verification tags) and the one indexable URL list.
//
//   npx tsx scripts/seo-crawl-pins.ts                                  source + pure pins
//   npx tsx scripts/seo-crawl-pins.ts --base http://localhost:3977     + served pins against a `next start`
//   … --no-strict-canonical   a page with NO canonical tag only warns (strict is the default since lane meta merged, seo/qa 2026-11-30)
//   … --sample 40          fetch only 40 of the /t/* URLs (the rest of the sitemap is always fetched in full)
//
// The served sweep fetches EVERY URL the sitemap lists (as Googlebot, no
// redirect following) and checks: 200, exactly one canonical naming the URL
// itself (none fails too, unless --no-strict-canonical), no noindex in the robots meta or the X-Robots-Tag header.
import { readFileSync } from 'node:fs'
import { INDEXNOW_KEY_PATH, indexNowKey } from '../lib/indexnow'
import { SITE_URL } from '../lib/site-url'
import { NOINDEX_ROUTES } from '../lib/noindex-routes'
import { buildPayloads, INDEXNOW_BATCH, parseSitemapLocs } from './indexnow-submit'
import { llmsText } from '../app/llms.txt/llms'

type Check = (name: string, ok: boolean, extra?: string) => void

const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a pin reads code and not prose about it. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

export function seoCrawlSourcePins(check: Check): void {
  // ── the one list ────────────────────────────────────────────────────────
  const urls = code('lib/seo-urls.ts')
  const sitemap = code('app/sitemap.ts')
  // RE-PINNED 2026-11-30 (seo/qa): the coordinator's LISTS_IN_SITEMAP switch is a module constant, not an export, and it stays off.
  check('crawl: lib/seo-urls exports exactly ONE function (indexableUrls), its public-watchlist switch is off, and the sitemap serves it and nothing else',
    (urls.match(/^export /gm) ?? []).length === 1 && /^export async function indexableUrls\(\): Promise<MetadataRoute\.Sitemap>/m.test(urls) &&
      /^const LISTS_IN_SITEMAP: boolean = false$/m.test(urls) && /!LISTS_IN_SITEMAP \? \[\] :/.test(urls) &&
      /return indexableUrls\(\)/.test(sitemap) && !/prisma|readyPages|chartableSymbols/.test(sitemap) && /export const revalidate = 3600/.test(sitemap))
  check('crawl: the list never stamps "now" as a lastModified (an absent lastmod is honest; a fake one teaches the crawler to ignore the real ones)',
    !/lastModified:\s*(new Date\(\)|Date\.now\(\)|now)\b/.test(urls) && (urls.match(/lastModified:/g) ?? []).length === 4)
  check('crawl: creator pages come from publicCreatorHandles (the fenced set), lists from the public + not-internal fence with a size floor, and no /x/<handle> record is ever listed',
    urls.includes('publicCreatorHandles()') && !urls.includes('creatorHandle.findMany') &&
      /isPublic: true, isInternal: false, slug: \{ not: null \}/.test(urls) && /_count\.items >= LIST_MIN_SYMBOLS/.test(urls) &&
      !/`\/x\/\$\{/.test(urls) && !/page\('\/x\/(?!leaderboard')/.test(urls))
  check('crawl: house /i links are creator-less and unrevoked, and an expired one is skipped',
    /creator: null, revoked: false/.test(urls) && /expiresAt\)\.getTime\(\) <= now\) continue/.test(urls))
  check('crawl: a database failure keeps the static entries (no 500 sitemap)', /\} catch \{\s*\/\* static entries beat a 500 \*\/\s*\}\s*return entries/.test(src('lib/seo-urls.ts')))

  // ── robots ──────────────────────────────────────────────────────────────
  const robots = code('app/robots.ts')
  check('crawl: robots allows / and the share images under /api/og/, disallows the rest of /api/, /chat/ and /dashboard, and names the sitemap',
    /allow: \['\/', '\/api\/og\/'\]/.test(robots) && /disallow: \['\/api\/', '\/chat\/', '\/dashboard'\]/.test(robots) && /sitemap: `\$\{SITE\}\/sitemap\.xml`/.test(robots))
  check('crawl: robots never disallows a page that carries its own noindex or a public surface (/t/, /x, /llms.txt, the key file)',
    !/disallow:[^\]]*'\/(t|x|lists|llms\.txt|indexnow-key\.txt)/.test(robots))

  // ── the root layout's metadata ─────────────────────────────────────────
  const layout = code('app/layout.tsx')
  check('crawl: verification tags come from env GOOGLE_SITE_VERIFICATION and BING_SITE_VERIFICATION (msvalidate.01), and an unset one writes no tag',
    /process\.env\.GOOGLE_SITE_VERIFICATION \? \{ google: process\.env\.GOOGLE_SITE_VERIFICATION \} : \{\}/.test(layout) &&
      /process\.env\.BING_SITE_VERIFICATION \? \{ other: \{ 'msvalidate\.01': process\.env\.BING_SITE_VERIFICATION \} \} : \{\}/.test(layout))
  const kw = /keywords: \[([^\]]*)\]/.exec(layout)?.[1] ?? ''
  check('crawl: the keywords say what the site is now: no x402-era words (MCP, x402, agentic payments)',
    kw.includes("'tokenized stocks'") && kw.includes("'Pantessa'") && !/MCP|x402|agentic|Model Context/.test(kw), kw)
  check('crawl: the root card names no og:url (a page without its own card no longer claims to be the home page)',
    !/openGraph: \{[^}]*\burl:/.test(layout))

  // ── IndexNow ────────────────────────────────────────────────────────────
  check('crawl: the IndexNow key is env INDEXNOW_KEY, 8–128 of [A-Za-z0-9-]; unset or malformed is null',
    indexNowKey({}) === null && indexNowKey({ INDEXNOW_KEY: 'short' }) === null && indexNowKey({ INDEXNOW_KEY: 'has space in it' }) === null &&
      indexNowKey({ INDEXNOW_KEY: ' 0123456789abcdef0123456789abcdef ' }) === '0123456789abcdef0123456789abcdef' && indexNowKey({ INDEXNOW_KEY: 'a'.repeat(129) }) === null)
  const route = code('app/indexnow-key.txt/route.ts')
  check('crawl: the key file route answers 404 without a key, the bare key as text/plain with one, per request (no rebuild to set it)',
    /if \(!key\) return new Response\('Not found\\n', \{ status: 404/.test(route) && /new Response\(key,/.test(route) && /force-dynamic/.test(route) && INDEXNOW_KEY_PATH === '/indexnow-key.txt')
  const xml = `<urlset><url><loc>${SITE_URL}</loc></url><url><loc> ${SITE_URL}/t/BTC </loc></url><url><loc>${SITE_URL}/t/BTC</loc></url><url><loc>https://elsewhere.example/x</loc></url><url><loc>${SITE_URL}/a?b=1&amp;c=2</loc></url></urlset>`
  const locs = parseSitemapLocs(xml)
  check('crawl: the submit script reads every <loc> once, trimmed and entity-decoded',
    JSON.stringify(locs) === JSON.stringify([SITE_URL, `${SITE_URL}/t/BTC`, 'https://elsewhere.example/x', `${SITE_URL}/a?b=1&c=2`]), JSON.stringify(locs))
  const built = buildPayloads(locs, 'k'.repeat(32))
  const many = buildPayloads(Array.from({ length: INDEXNOW_BATCH + 5 }, (_, i) => `${SITE_URL}/p/${i}`), 'k'.repeat(32))
  check('crawl: a submission carries only the site\'s own host, names the key file as keyLocation, and splits at 10,000 URLs',
    built.offHost.length === 1 && built.payloads.length === 1 && built.payloads[0].host === new URL(SITE_URL).host &&
      built.payloads[0].keyLocation === `${SITE_URL}/indexnow-key.txt` && built.payloads[0].urlList.length === 3 &&
      many.payloads.length === 2 && many.payloads[0].urlList.length === INDEXNOW_BATCH && many.payloads[1].urlList.length === 5)
  const submit = code('scripts/indexnow-submit.ts')
  const dryAt = submit.indexOf('if (!apply) {')
  check('crawl: the submit script is DRY by default: the only POST sits after the --apply gate, which refuses without a key, off production, or when the live site does not serve the key',
    dryAt > 0 && (submit.match(/method: 'POST'/g) ?? []).length === 1 && submit.indexOf("method: 'POST'") > dryAt &&
      /if \(base !== SITE_URL\) throw/.test(submit) && /if \(servedKey !== key\) throw/.test(submit) && /if \(!key\) throw/.test(submit) &&
      /process\.argv\.includes\('--apply'\)/.test(submit) && !/process\.env\./.test(submit))

  // ── llms.txt ────────────────────────────────────────────────────────────
  const llms = llmsText()
  const links = [...llms.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1])
  check('crawl: llms.txt opens with the name and the site\'s own line, links only to the site, lists every ready docs page and the sitemap',
    llms.startsWith('# Pantessa\n\n> Trading for the AI age. ') && links.length > 15 && links.every((l) => l === SITE_URL || l.startsWith(`${SITE_URL}/`)) &&
      links.includes(`${SITE_URL}/docs`) && links.includes(`${SITE_URL}/docs/called-it`) && links.includes(`${SITE_URL}/sitemap.xml`), `${links.length} links`)
  check('crawl: llms.txt says nothing the brand rules forbid: Yeetful only as "Formerly Yeetful", no Dune, no "best", no recurring buys, no returns',
    !/Yeetful/.test(llms.replace('Formerly Yeetful', '')) && !/\bDune\b/i.test(llms) && !/\bbest\b/i.test(llms) && !/recurring|\bDCA\b/i.test(llms) && !/guarantee|\breturns\b|\bprofit/i.test(llms.replace(/take-profit/g, 'take-order')))
  check('crawl: llms.txt is built from lib/markets-copy and lib/docs, never written by hand',
    /from '@\/lib\/docs'/.test(src('app/llms.txt/llms.ts')) && /from '@\/lib\/markets-copy'/.test(src('app/llms.txt/llms.ts')) && /force-static/.test(code('app/llms.txt/route.ts')))
}

// ── served ──────────────────────────────────────────────────────────────────

interface Fetched { path: string; status: number; location: string | null; canonicals: string[]; robots: string; xRobots: string; ms: number }

function attr(tag: string, name: string): string | null {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null
}

async function fetchPage(base: string, path: string): Promise<Fetched> {
  const t0 = Date.now()
  const res = await fetch(`${base}${path}`, { redirect: 'manual', headers: { 'user-agent': GOOGLEBOT }, signal: AbortSignal.timeout(60_000) })
  const html = res.status === 200 && /html/.test(res.headers.get('content-type') ?? '') ? await res.text() : (await res.arrayBuffer(), '')
  const head = html.slice(0, html.indexOf('</head>') > 0 ? html.indexOf('</head>') : html.length)
  const canonicals = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]).filter((t) => attr(t, 'rel') === 'canonical').map((t) => (attr(t, 'href') ?? '').replace(/&amp;/g, '&'))
  const robots = [...head.matchAll(/<meta\b[^>]*>/g)].map((m) => m[0]).filter((t) => /^(robots|googlebot)$/i.test(attr(t, 'name') ?? '')).map((t) => attr(t, 'content') ?? '').join(',')
  return { path, status: res.status, location: res.headers.get('location'), canonicals, robots, xRobots: res.headers.get('x-robots-tag') ?? '', ms: Date.now() - t0 }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++
      out[k] = await fn(items[k])
    }
  }))
  return out
}

const norm = (u: string) => (u.endsWith('/') && new URL(u).pathname === '/' ? u.slice(0, -1) : u)

export async function seoCrawlServedPins(check: Check, base: string, opts: { strictCanonical?: boolean; sample?: number } = {}): Promise<void> {
  const strictCanonical = opts.strictCanonical ?? true
  const res = await fetch(`${base}/sitemap.xml`)
  const xml = await res.text()
  const locs = parseSitemapLocs(xml)
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({ loc: /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1] ?? '', lastmod: /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1] ?? null }))
  const paths = locs.map((l) => l.slice(SITE_URL.length) || '/')
  const tPaths = paths.filter((p) => p.startsWith('/t/'))

  check('crawl served: /sitemap.xml answers 200 as XML, every <loc> is on the canonical origin, none twice', res.status === 200 && /xml/.test(res.headers.get('content-type') ?? '') &&
    locs.length > 250 && locs.every((l) => l === SITE_URL || l.startsWith(`${SITE_URL}/`)) && new Set(locs).size === locs.length && entries.length === locs.length,
    `${locs.length} URLs, ${tPaths.length} /t/*`)
  check('crawl served: the sitemap lists /, /story, /markets (its own public page since 2026-11-19), /compare, /pricing, /docs, /docs/markets, /x and /t/AAPL, /t/BTC, /t/HYPE',
    ['/', '/story', '/markets', '/compare', '/pricing', '/docs', '/docs/markets', '/x', '/t/AAPL', '/t/BTC', '/t/HYPE'].every((p) => paths.includes(p)))
  check('crawl served: no /x/<handle> record, no lowercase /t/ spelling, no /chat or /dashboard is ever listed',
    // RE-PINNED 2026-12-04: /x/leaderboard is the board, a page of its own and nobody's record.
    !paths.some((p) => (/^\/x\/./.test(p) && p !== '/x/leaderboard') || /^\/t\/.*[a-z]/.test(p) || /^\/(chat|dashboard|api)\b/.test(p)))
  const now = Date.now() + 60_000
  const stamped = entries.filter((e) => e.lastmod)
  check('crawl served: a lastmod is a real date and never in the future; the live pages (/, /t/*, the boards) carry none',
    stamped.every((e) => !Number.isNaN(Date.parse(e.lastmod!)) && Date.parse(e.lastmod!) <= now) &&
      entries.filter((e) => /\/t\/|^https?:\/\/[^/]+$|\/(leaderboard|analytics|community|links|x|markets)$/.test(e.loc)).every((e) => !e.lastmod),
    `${stamped.length} of ${entries.length} carry a lastmod`)

  // THE SWEEP: every listed URL (the /t/* set sampled only when asked).
  let sweep = paths
  if (opts.sample && opts.sample < tPaths.length) {
    const step = tPaths.length / opts.sample
    const keep = new Set(Array.from({ length: opts.sample }, (_, i) => tPaths[Math.floor(i * step)]))
    sweep = paths.filter((p) => !p.startsWith('/t/') || keep.has(p))
  }
  const t0 = Date.now()
  const got = await pool(sweep, 6, (p) => fetchPage(base, p).catch((e) => ({ path: p, status: 0, location: String(e), canonicals: [], robots: '', xRobots: '', ms: 0 }) as Fetched))
  const self = (f: Fetched) => (f.path === '/' ? SITE_URL : `${SITE_URL}${f.path}`)
  const problems = got.map((f) => {
    const why: string[] = []
    if (f.status !== 200) why.push(`status ${f.status}${f.location ? ` → ${f.location}` : ''}`)
    else {
      if (/noindex/i.test(f.robots) || /noindex/i.test(f.xRobots)) why.push(`noindex (${f.robots || f.xRobots})`)
      if (f.canonicals.length > 1) why.push(`${f.canonicals.length} canonicals`)
      if (f.canonicals.length === 1 && norm(f.canonicals[0]) !== self(f)) why.push(`canonical → ${f.canonicals[0]}`)
      if (f.canonicals.length === 0 && strictCanonical) why.push('no canonical')
    }
    return { path: f.path, why }
  }).filter((p) => p.why.length)
  const noCanonical = got.filter((f) => f.status === 200 && f.canonicals.length === 0).map((f) => f.path)
  const slow = [...got].sort((a, b) => b.ms - a.ms).slice(0, 3).map((f) => `${f.path} ${f.ms}ms`)
  const tProblems = problems.filter((p) => p.path.startsWith('/t/'))
  const otherProblems = problems.filter((p) => !p.path.startsWith('/t/'))
  const fmt = (ps: typeof problems) => ps.slice(0, 25).map((p) => `${p.path}: ${p.why.join('; ')}`).join(' | ')
  console.log(`  sweep: ${got.length} URLs fetched as Googlebot in ${Math.round((Date.now() - t0) / 1000)}s (${sweep.length === paths.length ? 'the full sitemap' : `/t/* sampled ${opts.sample} of ${tPaths.length}`}); slowest ${slow.join(', ')}`)
  if (noCanonical.length) console.log(`  WARN no canonical tag (Google treats each as its own canonical; lane meta adds one): ${noCanonical.length} → ${noCanonical.join(' ')}`)
  check(`crawl served: every listed page outside /t/ answers 200, is self-canonical${strictCanonical ? '' : ' (or names none)'} and indexable`, otherProblems.length === 0, fmt(otherProblems))
  check(`crawl served: every listed /t/<SYM> answers 200, is self-canonical and indexable (lane assets owns app/t)`, tProblems.length === 0, fmt(tProblems))
  // fix2: the private routes carry X-Robots-Tag (lib/noindex-routes). No listed URL may carry it at all, whatever it says.
  const headered = got.filter((f) => f.xRobots).map((f) => `${f.path}: ${f.xRobots}`)
  check(`crawl served (fix2): none of the ${got.length} swept sitemap URLs carries an X-Robots-Tag header`, headered.length === 0, headered.slice(0, 25).join(' | '))
  const matched = paths.filter((p) => NOINDEX_ROUTES.some((r) => new RegExp(`^${r.source.replace(/\/:path\*$/, '(?:/.*)?')}$`).test(p)))
  check(`crawl served (fix2): no X-Robots-Tag pattern in next.config matches any of the ${paths.length} sitemap URLs`, matched.length === 0, matched.slice(0, 25).join(' '))

  // VARIANTS (contract item 7): what a duplicate spelling answers.
  const v = async (p: string) => fetchPage(base, p)
  const [slash, tSlash, upper, docsUpper, query, tQuery, tLower] = await Promise.all(['/story/', '/t/BTC/', '/STORY', '/docs/Markets', '/story?utm_source=x', '/t/BTC?tab=news', '/t/btc'].map(v))
  check('crawl served: a trailing slash 308s to the bare path (Next\'s own redirect)', slash.status === 308 && /\/story$/.test(slash.location ?? '') && tSlash.status === 308 && /\/t\/BTC$/.test(tSlash.location ?? ''),
    `${slash.status} ${slash.location} · ${tSlash.status} ${tSlash.location}`)
  check('crawl served: an uppercase spelling of a page path is a real 404, not a duplicate', upper.status === 404 && docsUpper.status === 404, `${upper.status} ${docsUpper.status}`)
  check('crawl served: a tracking or tab query answers 200 with the bare path as canonical', query.status === 200 && norm(query.canonicals[0] ?? '') === `${SITE_URL}/story` &&
    tQuery.status === 200 && tQuery.canonicals[0] === `${SITE_URL}/t/BTC`, `${query.canonicals} · ${tQuery.canonicals}`)
  check('crawl served: /t/btc either 308s to /t/BTC (lane assets) or names /t/BTC as canonical: never a second indexable page',
    (tLower.status === 308 && /\/t\/BTC(\?|$)/.test(tLower.location ?? '')) || (tLower.status === 200 && tLower.canonicals[0] === `${SITE_URL}/t/BTC`), `${tLower.status} ${tLower.location ?? tLower.canonicals}`)

  // The files around the sitemap.
  const [rb, llm, key, home] = await Promise.all([
    fetch(`${base}/robots.txt`).then(async (r) => ({ s: r.status, t: await r.text() })),
    fetch(`${base}/llms.txt`).then(async (r) => ({ s: r.status, ct: r.headers.get('content-type') ?? '', t: await r.text() })),
    fetch(`${base}/indexnow-key.txt`).then(async (r) => ({ s: r.status, t: await r.text() })),
    fetch(`${base}/`, { headers: { 'user-agent': GOOGLEBOT } }).then((r) => r.text()),
  ])
  check('crawl served: robots.txt names the sitemap and allows /api/og/', rb.s === 200 && rb.t.includes(`Sitemap: ${SITE_URL}/sitemap.xml`) && /Allow: \/api\/og\//.test(rb.t))
  check('crawl served: /llms.txt answers 200 as text/plain and is the built text', llm.s === 200 && /^text\/plain/.test(llm.ct) && llm.t === llmsText())
  const envKey = indexNowKey()
  check('crawl served: /indexnow-key.txt is a 404 with no INDEXNOW_KEY (or serves exactly the key when the server has one)',
    envKey ? key.s === 200 && key.t === envKey : key.s === 404, `status ${key.s}`)
  const hasG = /<meta name="google-site-verification"/.test(home)
  const hasB = /<meta name="msvalidate\.01"/.test(home)
  check('crawl served: the verification tags appear on / exactly when their env is set (run the pins with the server env)',
    hasG === Boolean(process.env.GOOGLE_SITE_VERIFICATION) && hasB === Boolean(process.env.BING_SITE_VERIFICATION), `google ${hasG} bing ${hasB}`)
}

if (process.argv[1]?.endsWith('seo-crawl-pins.ts')) {
  const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined }
  let pass = 0
  const fails: string[] = []
  const check: Check = (name, ok, extra) => {
    if (ok) pass++
    else fails.push(name)
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra && (!ok || process.argv.includes('--verbose')) ? `\n       ${extra}` : extra && ok ? `  (${extra.slice(0, 120)})` : ''}`)
  }
  ;(async () => {
    seoCrawlSourcePins(check)
    const base = arg('--base')
    if (base) await seoCrawlServedPins(check, base.replace(/\/+$/, ''), { strictCanonical: !process.argv.includes('--no-strict-canonical'), sample: arg('--sample') ? Number(arg('--sample')) : undefined })
    console.log(`\nseo-crawl pins: ${pass} passed, ${fails.length} failed${base ? '' : ' (source only; pass --base for the served sweep)'}`)
    process.exit(fails.length ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
