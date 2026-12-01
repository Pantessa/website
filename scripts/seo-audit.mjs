#!/usr/bin/env node
// SEO audit: crawl a sitemap as Googlebot and report per-URL health
// (squad seo, lane watch, 2026-11-30). Read-only: it only sends GETs.
//
//   node scripts/seo-audit.mjs --base https://www.pantessa.com --out <dir>
//   node scripts/seo-audit.mjs --base http://localhost:3123 --limit 40
//
// Flags
//   --base <url>        site to crawl (default http://localhost:3000)
//   --sitemap <url>     sitemap to read (default <base>/sitemap.xml)
//   --limit <n>         audit the first n URLs only (the home first, then /t/*, then the rest)
//   --concurrency <n>   parallel fetches (default 4; capped at 4 on a non-local host)
//   --out <dir>         where report.json + report.md go
//                       (default node_modules/.cache/seo-watch/audit-<stamp>/)
//   --thin <words>      thin-page threshold (default 250)
//
// The sitemap lists production URLs (https://www.pantessa.com/...). Against
// any other --base, each URL is FETCHED on that base but judged as the
// production URL it claims to be (canonical self-match is against the <loc>).
//
// Every run also writes node_modules/.cache/seo-watch/latest-audit.json (the
// summary only), which /dashboard/admin/seo shows on a local server.
//
// Exit 1 on any hard failure: a sitemap URL that does not answer 200 as
// itself, is noindex or robots-blocked, has no self canonical or no title, or
// carries JSON-LD that does not parse. Soft notes (long titles, thin pages,
// few links, duplicates) never fail the run.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GOOGLEBOT_UA,
  LIMITS,
  analyzeHtml,
  duplicates,
  judge,
  parseRobots,
  parseSitemap,
  robotsAllows,
  summarize,
} from '../lib/seo-watch/audit-core.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = path.join(ROOT, 'node_modules', '.cache', 'seo-watch')
const TIMEOUT_MS = 25_000
const MAX_HOPS = 5

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const [k, inline] = a.slice(2).split('=', 2)
    out[k] = inline ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true')
  }
  return out
}

const opt = args(process.argv.slice(2))
if (opt.help) {
  console.log('usage: node scripts/seo-audit.mjs --base <url> [--sitemap <url>] [--limit N] [--concurrency N] [--out <dir>] [--thin N]')
  process.exit(0)
}
const BASE = new URL(opt.base ?? 'http://localhost:3000').origin
const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(BASE).hostname)
const CONCURRENCY = Math.max(1, Math.min(Number(opt.concurrency ?? 4) || 4, isLocal ? 16 : 4))
const LIMIT = opt.limit ? Math.max(1, Number(opt.limit) || 0) : null
if (opt.thin) LIMITS.thinWords = Math.max(1, Number(opt.thin) || LIMITS.thinWords)
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const OUT = path.resolve(opt.out ?? path.join(CACHE_DIR, `audit-${stamp}`))

/** Fetch one URL as Googlebot, following redirects by hand so every hop is recorded. */
async function get(url, { body = true } = {}) {
  const redirects = []
  let cur = url
  const t0 = performance.now()
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
    let res
    try {
      res = await fetch(cur, { redirect: 'manual', signal: ctrl.signal, headers: { 'user-agent': GOOGLEBOT_UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } })
    } finally {
      clearTimeout(timer)
    }
    const ttfbMs = Math.round(performance.now() - t0)
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location'), cur).href
      redirects.push({ status: res.status, from: cur, to: next })
      await res.body?.cancel().catch(() => {})
      cur = next
      continue
    }
    const text = body ? await res.text() : ''
    return { status: res.status, finalUrl: cur, redirects, ttfbMs, text, headers: res.headers }
  }
  throw new Error(`more than ${MAX_HOPS} redirects`)
}

/** Production URL → the same path on --base. */
function onBase(loc) {
  const u = new URL(loc)
  return BASE + u.pathname + u.search
}

/** Home first, then the asset pages, then everything else: --limit keeps what matters. */
function prioritise(locs) {
  const rank = (l) => {
    const p = new URL(l).pathname
    if (p === '/' || p === '') return 0
    if (p.startsWith('/t/')) return 1
    return 2
  }
  return locs.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l)
}

async function readSitemap(url, depth = 0) {
  const res = await get(url)
  if (res.status !== 200) throw new Error(`sitemap ${url} answered ${res.status}`)
  const sm = parseSitemap(res.text)
  if (!sm.isIndex) return { locs: sm.locs, lastmod: sm.lastmod, files: [url] }
  if (depth > 1) return { locs: [], lastmod: 0, files: [url] }
  const all = { locs: [], lastmod: 0, files: [url] }
  for (const child of sm.locs) {
    const sub = await readSitemap(onBase(child), depth + 1)
    all.locs.push(...sub.locs)
    all.lastmod += sub.lastmod
    all.files.push(...sub.files)
  }
  return all
}

async function pool(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
      done++
      if (done % 25 === 0 || done === items.length) process.stderr.write(`  ${done}/${items.length}\n`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return out
}

async function auditOne(loc, robotsRules) {
  const u = new URL(loc)
  const row = { url: loc, fetched: onBase(loc), robotsTxtBlocked: !robotsAllows(robotsRules, u.pathname + u.search) }
  let res
  try {
    res = await get(row.fetched)
  } catch (e) {
    // One retry on a network error (never on an HTTP status: that is the answer).
    try {
      res = await get(row.fetched)
    } catch (e2) {
      row.error = (e2 instanceof Error ? e2.message : String(e2)).slice(0, 160)
      row.verdict = judge(row)
      return row
    }
  }
  row.status = res.status
  row.finalUrl = res.finalUrl
  row.redirects = res.redirects
  row.ttfbMs = res.ttfbMs
  row.bytes = Buffer.byteLength(res.text)
  row.contentType = res.headers.get('content-type')
  row.cacheControl = res.headers.get('cache-control')
  row.xRobotsTag = res.headers.get('x-robots-tag')
  if (res.status === 200 && /html/i.test(row.contentType ?? '')) row.page = analyzeHtml(res.text, loc)
  row.verdict = judge(row)
  return row
}

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
const pathOf = (u) => {
  try {
    const x = new URL(u)
    return x.pathname + x.search
  } catch {
    return u
  }
}

function markdown(report) {
  const s = report.summary
  const L = []
  L.push(`# SEO audit · ${report.base}`, '')
  L.push(`Generated ${report.generatedAt} as Googlebot (smartphone UA). Sitemap: ${report.sitemap.files.join(', ')} · ${report.sitemap.urls} URLs (${report.sitemap.lastmod} with lastmod)${report.limit ? ` · audited the first ${report.audited} (--limit)` : ''}. Concurrency ${report.concurrency}.`, '')
  L.push('## Headline', '')
  L.push('| check | URLs |', '|---|---:|')
  const line = (k, v) => L.push(`| ${k} | ${v} |`)
  line('audited', s.urls)
  line('**hard failures** (fail the run)', s.hardFailures)
  line('not a plain 200 (status ≠ 200, redirect, or fetch error)', s.non200)
  line('… of which redirect', s.redirected)
  line('noindex (meta or header)', s.noindex)
  line('blocked by robots.txt', s.robotsTxtBlocked)
  line('no canonical', s.noCanonical)
  line('canonical points elsewhere', s.nonSelfCanonical)
  line('no title', s.missingTitle)
  line(`title > ${LIMITS.titleMax} chars`, s.longTitle)
  line('no description', s.missingDescription)
  line(`description > ${LIMITS.descriptionMax} chars`, s.longDescription)
  line('duplicate titles (groups / URLs)', `${s.duplicateTitleGroups} / ${s.duplicateTitleUrls}`)
  line('duplicate descriptions (groups / URLs)', `${s.duplicateDescriptionGroups} / ${s.duplicateDescriptionUrls}`)
  line('H1 count ≠ 1', s.h1NotOne)
  line('JSON-LD that does not parse', s.jsonLdInvalid)
  line('no JSON-LD', s.noJsonLd)
  line(`thin (< ${LIMITS.thinWords} visible words)`, s.thin)
  line(`< ${LIMITS.minInternalLinks} internal links`, s.fewInternalLinks)
  line('median visible words', s.medianWords ?? '—')
  line('median internal links', s.medianInternalLinks ?? '—')
  line('median TTFB (ms, this machine)', s.medianTtfbMs ?? '—')
  line('median HTML bytes', s.medianBytes ?? '—')
  L.push('')
  const hard = report.urls.filter((r) => r.verdict.hard.length)
  L.push(`## Hard failures (${hard.length})`, '')
  if (!hard.length) L.push('None.', '')
  else {
    L.push('| URL | problem |', '|---|---|')
    for (const r of hard) L.push(`| ${esc(pathOf(r.url))} | ${esc(r.verdict.hard.join('; '))} |`)
    L.push('')
  }
  for (const [label, groups] of [
    ['Duplicate titles', report.duplicates.titles],
    ['Duplicate descriptions', report.duplicates.descriptions],
  ]) {
    L.push(`## ${label} (${groups.length})`, '')
    if (!groups.length) L.push('None.', '')
    for (const g of groups.slice(0, 40)) L.push(`- “${esc(g.value)}” · ${g.urls.length}: ${g.urls.slice(0, 8).map(pathOf).join(', ')}${g.urls.length > 8 ? ' …' : ''}`)
    L.push('')
  }
  L.push('## Every URL', '')
  L.push('| URL | status | canon | robots | title (len) | desc len | H1 | JSON-LD | words | links (/t) | TTFB | notes |', '|---|---|---|---|---|---:|---:|---|---:|---|---:|---|')
  for (const r of report.urls) {
    const p = r.page
    const st = r.error ? 'ERR' : r.redirects?.length ? `${r.redirects.map((x) => x.status).join('→')}→${r.status}` : r.status
    L.push(
      `| ${esc(pathOf(r.url))} | ${st} | ${p ? (p.selfCanonical ? 'self' : p.canonical ? 'OTHER' : 'none') : ''} | ${esc(p?.robots ?? r.xRobotsTag ?? '')} | ${p?.title ? `${esc(p.title.slice(0, 70))} (${p.title.length})` : ''} | ${p?.description?.length ?? ''} | ${p?.h1Count ?? ''} | ${p ? (p.jsonLd.types.join(', ') || '—') + (p.jsonLd.invalid ? ' (INVALID)' : '') : ''} | ${p?.words ?? ''} | ${p ? `${p.internalLinks} (${p.internalTLinks})` : ''} | ${r.ttfbMs ?? ''} | ${esc([...r.verdict.hard, ...r.verdict.soft].join('; '))} |`,
    )
  }
  L.push('')
  return L.join('\n')
}

async function main() {
  const sitemapUrl = opt.sitemap ?? `${BASE}/sitemap.xml`
  console.error(`seo-audit: ${BASE} · sitemap ${sitemapUrl} · concurrency ${CONCURRENCY}`)
  const sm = await readSitemap(sitemapUrl)
  const unique = [...new Set(sm.locs)]
  const locs = prioritise(unique)
  const picked = LIMIT ? locs.slice(0, LIMIT) : locs

  let robotsRules = []
  let robotsStatus = null
  try {
    const r = await get(`${BASE}/robots.txt`)
    robotsStatus = r.status
    if (r.status === 200) robotsRules = parseRobots(r.text)
  } catch {
    robotsStatus = 'error'
  }

  const rows = await pool(picked, CONCURRENCY, (loc) => auditOne(loc, robotsRules))
  const ok = rows.filter((r) => r.page)
  const report = {
    tool: 'scripts/seo-audit.mjs',
    base: BASE,
    generatedAt: new Date().toISOString(),
    concurrency: CONCURRENCY,
    limit: LIMIT,
    limits: LIMITS,
    sitemap: { files: sm.files, urls: unique.length, duplicatesInSitemap: sm.locs.length - unique.length, lastmod: sm.lastmod, offHost: unique.filter((l) => new URL(l).host !== new URL(unique[0] ?? BASE).host).length },
    robots: { status: robotsStatus, rules: robotsRules },
    audited: rows.length,
    summary: summarize(rows),
    duplicates: { titles: duplicates(ok, (r) => r.page.title), descriptions: duplicates(ok, (r) => r.page.description) },
    urls: rows,
  }
  await mkdir(OUT, { recursive: true })
  await writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
  await writeFile(path.join(OUT, 'report.md'), markdown(report))
  // The summary the admin page reads on a local server (no database).
  try {
    await mkdir(CACHE_DIR, { recursive: true })
    const { urls: _u, duplicates: d, ...head } = report
    await writeFile(
      path.join(CACHE_DIR, 'latest-audit.json'),
      JSON.stringify({ ...head, reportDir: OUT, duplicateTitles: d.titles.slice(0, 20), hard: rows.filter((r) => r.verdict.hard.length).slice(0, 50).map((r) => ({ url: r.url, problems: r.verdict.hard })) }, null, 2),
    )
  } catch {
    /* read-only node_modules: the report itself is what matters */
  }

  const s = report.summary
  console.log(`seo-audit ${BASE}: ${s.urls} URLs · hard failures ${s.hardFailures} · non-200 ${s.non200} · noindex ${s.noindex} · non-self canonical ${s.nonSelfCanonical} · no canonical ${s.noCanonical} · duplicate titles ${s.duplicateTitleGroups} groups/${s.duplicateTitleUrls} URLs · thin ${s.thin} · median words ${s.medianWords}`)
  console.log(`report: ${path.join(OUT, 'report.md')}`)
  process.exit(s.hardFailures ? 1 : 0)
}

main().catch((e) => {
  console.error('seo-audit failed:', e instanceof Error ? e.message : e)
  process.exit(2)
})
