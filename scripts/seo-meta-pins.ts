// Pins for lane meta of squad seo (2026-11-30): every public route carries a
// self canonical, a matching og:url, a title ≤ 60 and a description ≤ 155;
// every private or state-only route is noindex. One helper writes them:
// lib/page-meta.ts.
//
//   npx tsx scripts/seo-meta-pins.ts                          # pure + source
//   BASE=http://localhost:4123 npx tsx scripts/seo-meta-pins.ts  # + served, as Googlebot
//
// Served pins fetch each route as Googlebot from a `next start`; a route whose
// data is absent from the TEST database (a house link, a creator page) is
// skipped with a note when it answers 404, never counted as a pass.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESCRIPTION_MAX, TITLE_MAX, clip, pageMeta } from '../lib/page-meta'
import { SITE_URL } from '../lib/site-url'
import { HTML_LIMITED_BOT_UA_RE_STRING } from 'next/dist/shared/lib/router/utils/is-bot'
import { NOINDEX_ROUTES, htmlLimitedBotsWithGooglebot } from '../lib/noindex-routes'

const ROOT = join(__dirname, '..')
type Check = (name: string, ok: boolean, extra?: string) => void

/** Pure + source half (no server). test:api and `npm run pins:seo` run it. */
export function seoMetaPins(check: Check): void {
// ── 1. The helper ──────────────────────────────────────────────────────────
{
  const m = pageMeta({ path: '/markets', title: 'T', description: 'D' })
  const og = m.openGraph as { url?: string } | undefined
  check('pageMeta: canonical = og:url = SITE_URL + path', m.alternates?.canonical === `${SITE_URL}/markets` && og?.url === `${SITE_URL}/markets`)
  check('pageMeta: no robots on an indexable page (the root default: index, follow)', m.robots === undefined)
  const home = pageMeta({ path: '/', title: 'T', description: 'D' })
  check('pageMeta: the home is the bare origin', home.alternates?.canonical === SITE_URL && (home.openGraph as { url?: string }).url === SITE_URL)
  const p = pageMeta({ path: '/chat', title: 'T', description: 'D', index: false })
  const r = p.robots as { index?: boolean; follow?: boolean }
  check('pageMeta index:false → noindex, follow, no canonical, no og:url', r?.index === false && r?.follow === true && !p.alternates && !(p.openGraph as { url?: string }).url)
  const long = 'word '.repeat(80)
  check('clip: cuts at a word boundary inside the budget, with an ellipsis', clip(long, DESCRIPTION_MAX).length <= DESCRIPTION_MAX && clip(long, DESCRIPTION_MAX).endsWith('…') && !/\s…$/.test(clip(long, DESCRIPTION_MAX)))
  check('clip: a short string is untouched', clip('Pantessa', TITLE_MAX) === 'Pantessa')
}

// ── 2. Source: the routes this lane owns go through the helper ─────────────
// (app/t/** = lane assets, app/docs/** = another squad, app/layout.tsx = lane crawl.)
const THROUGH_HELPER = [
  'app/page.tsx', 'app/story/page.tsx', 'app/markets/page.tsx', 'app/pricing/page.tsx', 'app/compare/page.tsx',
  'app/rebrand/page.tsx', 'app/community/page.tsx', 'app/x/page.tsx', 'app/x/leaderboard/page.tsx', 'app/live/page.tsx', 'app/leaderboard/page.tsx',
  'app/links/page.tsx', 'app/links/embed/page.tsx', 'app/analytics/page.tsx', 'app/activity/page.tsx', 'app/agents/page.tsx',
  'app/benchmarks/page.tsx', 'app/mosaic/page.tsx', 'app/roster/page.tsx', 'app/tools/page.tsx', 'app/policy-pool/page.tsx',
  'app/servers/page.tsx', 'app/servers/[slug]/page.tsx', 'app/agents/[handle]/page.tsx', 'app/i/[slug]/page.tsx',
  'app/l/[handle]/page.tsx', 'app/chat/page.tsx', 'app/chat/[id]/page.tsx', 'app/dashboard/layout.tsx',
  'app/servers/add/layout.tsx', 'app/inbox/[address]/page.tsx', 'app/w/[address]/page.tsx', 'app/dev-workspace/page.tsx',
]
const missing = THROUGH_HELPER.filter((f) => !existsSync(join(ROOT, f)) || !/from '@\/lib\/page-meta'/.test(readFileSync(join(ROOT, f), 'utf8')))
check(`source: ${THROUGH_HELPER.length} route files import lib/page-meta`, missing.length === 0, missing.join(', '))
const dashLayout = readFileSync(join(ROOT, 'app/dashboard/layout.tsx'), 'utf8')
check("source: app/dashboard/layout.tsx is a server file (no 'use client'), so its metadata applies", !/^'use client'/m.test(dashLayout))
// ── fix2: noindex that cannot land in the <body> ──────────────────────────
const config = readFileSync(join(ROOT, 'next.config.ts'), 'utf8')
check(
  'source (fix2): next.config sends X-Robots-Tag from lib/noindex-routes in headers(), and keeps every metadata tag in the <head> for crawlers (htmlLimitedBots = Next\'s default list + Googlebot)',
  /\.\.\.noindexHeaders\(\)/.test(config) && /htmlLimitedBots: htmlLimitedBotsWithGooglebot\(HTML_LIMITED_BOT_UA_RE_STRING\)/.test(config),
)
const bots = htmlLimitedBotsWithGooglebot(HTML_LIMITED_BOT_UA_RE_STRING)
const DEFAULT_BOTS = new RegExp(HTML_LIMITED_BOT_UA_RE_STRING, 'i')
check(
  'pure (fix2): the crawler list blocks metadata for Googlebot (smartphone and desktop) and Bingbot, and still for every bot on Next\'s own list (Twitterbot, facebookexternalhit, AdsBot-Google); a browser streams',
  bots.test(GOOGLEBOT_UA) && bots.test(GOOGLEBOT_PHONE_UA) && bots.test('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)') &&
    ['Twitterbot/1.0', 'facebookexternalhit/1.1', 'AdsBot-Google (+http://www.google.com/adsbot.html)'].every((u) => bots.test(u) && DEFAULT_BOTS.test(u)) &&
    !bots.test('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'),
)
const uncovered = PRIVATE.filter((path) => !noindexRouteFor(path))
check(`source (fix2): every private route the served pins check is covered by an X-Robots-Tag pattern (${NOINDEX_ROUTES.length} patterns)`, uncovered.length === 0, uncovered.join(' '))
const leaking = PUBLIC.filter((path) => noindexRouteFor(path))
check('source (fix2): no public route matches an X-Robots-Tag pattern', leaking.length === 0, leaking.join(' '))
check('source: /live no longer leads with Dune in its metadata', !/Dune/.test(readFileSync(join(ROOT, 'app/live/page.tsx'), 'utf8').split('const BASE')[0].split('const TITLE')[1] ?? ''))
}

// ── 3. Served, as Googlebot ────────────────────────────────────────────────
const PUBLIC = [
  '/', '/story', '/markets', '/pricing', '/compare', '/rebrand', '/blog', '/community', '/g', '/g/new', '/x', '/live',
  '/leaderboard', '/links', '/links/embed', '/analytics', '/activity', '/agents', '/benchmarks', '/mosaic', '/roster',
  '/tools', '/policy-pool', '/servers',
]
// Data-backed public pages: skipped when the TEST database lacks the row.
const PUBLIC_DATA = ['/servers/claude', '/i/stake-eth', '/i/buy-aapl', '/l/yeet']
const PRIVATE = [
  '/chat', '/chat/pins-not-a-chat', '/wallet', '/dashboard', '/dashboard/plan', '/dashboard/keys', '/servers/add', '/sign', '/tg',
  '/embed', '/app/connect', '/app/pair', '/dev-workspace',
  '/w/0x0000000000000000000000000000000000000001', '/inbox/0x0000000000000000000000000000000000000001',
]
const UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const GOOGLEBOT_UA = UA
const GOOGLEBOT_PHONE_UA = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.69 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
/** The X-Robots-Tag pattern (next.config headers() source syntax: `/x/:path*` also matches `/x`) a path falls under, or null. */
export function noindexRouteFor(path: string): (typeof NOINDEX_ROUTES)[number] | null {
  const bare = path.split('?')[0]
  return NOINDEX_ROUTES.find((r) => new RegExp(`^${r.source.replace(/\/:path\*$/, '(?:/.*)?')}$`).test(bare)) ?? null
}
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const head = (html: string) => html.slice(0, html.indexOf('</head>') > 0 ? html.indexOf('</head>') : html.length)
const tag = (h: string, re: RegExp) => decode(re.exec(h)?.[1] ?? '')

type Row = { path: string; status: number; title: string; description: string; canonical: string; ogUrl: string; robots: string; xRobots: string; robotsAnywhere: string }
async function read(base: string, path: string, ua = UA): Promise<Row> {
  const res = await fetch(`${base}${path}`, { headers: { 'user-agent': ua }, redirect: 'manual' })
  const html = await res.text()
  const h = head(html)
  return {
    path,
    status: res.status,
    title: tag(h, /<title>([^<]*)<\/title>/),
    description: tag(h, /<meta name="description" content="([^"]*)"/),
    canonical: tag(h, /<link rel="canonical" href="([^"]*)"/),
    ogUrl: tag(h, /<meta property="og:url" content="([^"]*)"/),
    robots: tag(h, /<meta name="robots" content="([^"]*)"/),
    xRobots: res.headers.get('x-robots-tag') ?? '',
    // The page's own robots tags wherever they landed (Next streams metadata into the <body> for a user agent it does not block for).
    robotsAnywhere: [...html.matchAll(/<meta name="robots" content="([^"]*)"/g)].map((m) => m[1]).join(','),
  }
}

/** Served half, as Googlebot against a `next start` at `base`. Returns how many data-backed routes were skipped. */
export async function seoMetaServedPins(check: Check, base: string): Promise<number> {
  let skip = 0
  const rows: Row[] = []
  for (const path of [...PUBLIC, ...PUBLIC_DATA]) {
    const r = await read(base, path)
    if (r.status === 404 && (PUBLIC_DATA.includes(path) || path === '/agents' || path === '/roster')) {
      skip++
      console.log(`⏭️  ${path}: 404 here (no row in this database, or the flag is off) — not counted`)
      continue
    }
    rows.push(r)
    const self = path === '/' ? SITE_URL : `${SITE_URL}${path}`
    check(
      `served ${path}: 200, canonical = og:url = self, indexable (no robots tag or X-Robots-Tag says noindex), title ${r.title.length}/${TITLE_MAX}, description ${r.description.length}/${DESCRIPTION_MAX}`,
      r.status === 200 && r.canonical === self && r.ogUrl === self && !/noindex/.test(r.robots) && !/noindex/.test(r.robotsAnywhere) && !r.xRobots &&
        r.title.length > 0 && r.title.length <= TITLE_MAX && r.description.length > 0 && r.description.length <= DESCRIPTION_MAX,
      `status=${r.status} canonical=${r.canonical || '-'} og:url=${r.ogUrl || '-'} robots=${r.robots || '-'} x-robots-tag=${r.xRobots || '-'} title="${r.title}" description="${r.description}"`,
    )
  }
  // A private route says noindex on the RESPONSE (X-Robots-Tag, decided before the first byte; lib/noindex-routes)
  // and in its own robots tag. The tag is read wherever it landed: Next 16 may stream it into the <body>
  // (it did on /inbox/<addr> for about 1 Googlebot fetch in 3 before fix2), and the header is what cannot flake.
  for (const path of PRIVATE) {
    const r = await read(base, path)
    rows.push(r)
    const want = noindexRouteFor(path)?.value ?? '(no pattern)'
    check(`served ${path}: X-Robots-Tag "${r.xRobots || '-'}" (want "${want}") and the page's own noindex tag (${r.robotsAnywhere || '-'})`, r.xRobots === want && /noindex/.test(r.robotsAnywhere), `status=${r.status}`)
  }
  // Every metadata tag in the <head> for Googlebot (htmlLimitedBots), on the pages QA measured and on the slow one.
  for (const path of ['/', '/t/BTC', '/stocks', '/perps']) {
    const self = path === '/' ? SITE_URL : `${SITE_URL}${path}`
    const got: string[] = []
    for (const ua of [GOOGLEBOT_PHONE_UA, GOOGLEBOT_UA, GOOGLEBOT_PHONE_UA]) got.push((await read(base, path, ua)).canonical)
    check(`served ${path} as Googlebot (smartphone, desktop, smartphone): the canonical is in the <head> on every fetch`, got.every((c) => c === self), got.map((c) => c || '-').join(' · '))
  }
  const inbox = '/inbox/0x0000000000000000000000000000000000000001'
  const heads: string[] = []
  for (let i = 0; i < 6; i++) heads.push((await read(base, inbox, i % 2 ? GOOGLEBOT_UA : GOOGLEBOT_PHONE_UA)).robots)
  check(`served ${inbox} as Googlebot, 6 fetches: the noindex tag is in the <head> every time (metadata blocks for crawlers)`, heads.every((r) => /noindex/.test(r)), heads.map((r) => r || '-').join(' · '))
  const titles = rows.filter((r) => r.status === 200 && !/noindex/.test(r.robots)).map((r) => r.title)
  const dup = titles.filter((t, i) => titles.indexOf(t) !== i)
  check('served: no two indexable routes share a title', dup.length === 0, dup.join(' | '))
  if (process.env.ROWS_OUT) (await import('node:fs')).writeFileSync(process.env.ROWS_OUT, JSON.stringify(rows, null, 1))
  return skip
}

if (process.argv[1]?.endsWith('seo-meta-pins.ts')) {
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra = '') => {
    if (ok) pass++
    else fail++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
  }
  ;(async () => {
    seoMetaPins(check)
    let skip = 0
    if (process.env.BASE) skip = await seoMetaServedPins(check, process.env.BASE)
    else console.log('(BASE unset: served pins skipped)')
    console.log(`\npins:seo-meta ${pass} passed / ${fail} failed${skip ? ` / ${skip} skipped` : ''}`)
    process.exit(fail ? 1 : 0)
  })()
}
