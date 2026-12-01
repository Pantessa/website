// The pure half of the SEO audit (squad seo, lane watch, 2026-11-30).
//
// scripts/seo-audit.mjs does the fetching; everything that reads a page or a
// sitemap and judges it lives here, with no I/O, so scripts/seo-watch-pins.ts
// can pin each rule against a hand-written page. Plain JavaScript on purpose:
// the audit runs with bare `node` (no tsx, no build), on any machine.
//
// Regex parsing, not a DOM: the pages are our own Next.js output and the
// script must not add a dependency. Script and style bodies are stripped
// before any tag is read, so the RSC payload (which repeats every string on
// the page inside `self.__next_f.push(...)`) never counts twice.

/** Googlebot's smartphone user agent, the crawler Google indexes with. */
export const GOOGLEBOT_UA =
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

/** Thresholds. Soft rules: a page past one is listed, the run does not fail. */
export const LIMITS = {
  titleMax: 60,
  descriptionMax: 155,
  descriptionMin: 50,
  thinWords: 250,
  minInternalLinks: 3,
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', middot: '·' }

/** Decode the HTML entities our pages actually emit (named + numeric). */
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    const k = e.toLowerCase()
    if (k.startsWith('#x')) return safeChar(parseInt(k.slice(2), 16), m)
    if (k.startsWith('#')) return safeChar(parseInt(k.slice(1), 10), m)
    return ENTITIES[k] ?? m
  })
}
function safeChar(code, fallback) {
  try {
    return Number.isFinite(code) ? String.fromCodePoint(code) : fallback
  } catch {
    return fallback
  }
}

/** Every <loc> in a sitemap or sitemap index, decoded and trimmed. */
export function parseSitemap(xml) {
  const locs = [...String(xml).matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()))
  const isIndex = /<sitemapindex[\s>]/i.test(xml)
  const lastmod = [...String(xml).matchAll(/<lastmod>/gi)].length
  return { isIndex, locs, lastmod }
}

/** Attributes of one tag's source (`<meta name="x" content="y">`), lowercased names. */
export function attrs(tag) {
  const out = {}
  for (const m of String(tag).matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '')
  }
  return out
}

/** Pull the JSON-LD blocks out BEFORE scripts are stripped. */
function jsonLdBlocks(html) {
  return [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1])
}

function ldTypes(node, into) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) ldTypes(n, into)
    return
  }
  const t = node['@type']
  if (typeof t === 'string') into.add(t)
  else if (Array.isArray(t)) for (const x of t) if (typeof x === 'string') into.add(x)
  if (Array.isArray(node['@graph'])) ldTypes(node['@graph'], into)
}

/** Strip comments, scripts, styles, templates, noscript and inline SVG. */
export function stripNonVisible(html) {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
}

/** Visible text: what a reader (and a text crawler) sees, whitespace-collapsed. */
export function visibleText(html) {
  const body = (/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html)
  return decodeEntities(stripNonVisible(body).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

export function wordCount(text) {
  return text ? text.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0
}

/** Same page? Scheme, host and path compared; a trailing slash and a fragment do not matter. Query does. */
export function sameUrl(a, b) {
  try {
    const x = new URL(a)
    const y = new URL(b)
    const p = (u) => (u.pathname.replace(/\/+$/, '') || '/')
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase() && p(x) === p(y) && x.search === y.search
  } catch {
    return false
  }
}

/**
 * Read one page. `pageUrl` is the URL the page claims to be (the sitemap's
 * <loc>), used to resolve relative links and to judge "self canonical".
 */
export function analyzeHtml(html, pageUrl) {
  const raw = String(html)
  const ldRaw = jsonLdBlocks(raw)
  const jsonLd = { blocks: ldRaw.length, invalid: 0, types: [] }
  const types = new Set()
  for (const b of ldRaw) {
    try {
      ldTypes(JSON.parse(b), types)
    } catch {
      jsonLd.invalid++
    }
  }
  jsonLd.types = [...types].sort()

  const doc = stripNonVisible(raw)
  const titles = [...doc.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => decodeEntities(m[1]).replace(/\s+/g, ' ').trim())
  const metas = [...doc.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]))
  const metaBy = (name) => metas.filter((a) => (a.name ?? '').toLowerCase() === name).map((a) => a.content ?? '')
  const links = [...doc.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]))
  const canonicals = links.filter((a) => (a.rel ?? '').toLowerCase().split(/\s+/).includes('canonical')).map((a) => a.href ?? '')
  const robots = [...metaBy('robots'), ...metaBy('googlebot')].join(', ').toLowerCase()
  const h1 = [...doc.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())

  let base
  try {
    base = new URL(pageUrl)
  } catch {
    base = null
  }
  const internal = new Set()
  let external = 0
  for (const m of doc.matchAll(/<a\b[^>]*>/gi)) {
    const a = attrs(m[0])
    if (!a.href || /^(#|mailto:|tel:|javascript:)/i.test(a.href)) continue
    let u
    try {
      u = new URL(a.href, base ?? undefined)
    } catch {
      continue
    }
    if (!/^https?:$/.test(u.protocol)) continue
    if (base && u.host.replace(/^www\./, '') === base.host.replace(/^www\./, '')) {
      u.hash = ''
      const key = u.pathname.replace(/\/+$/, '') || '/'
      if (base && key === (base.pathname.replace(/\/+$/, '') || '/')) continue
      internal.add(key + u.search)
    } else external++
  }
  const internalList = [...internal]
  const text = visibleText(raw)
  const canonical = canonicals[0] ?? null
  let canonicalAbs = null
  if (canonical) {
    try {
      canonicalAbs = new URL(canonical, base ?? undefined).href
    } catch {
      canonicalAbs = canonical
    }
  }
  return {
    title: titles[0] ?? null,
    titleCount: titles.length,
    description: metaBy('description')[0] ?? null,
    robots: robots || null,
    noindex: /\b(noindex|none)\b/.test(robots),
    canonical: canonicalAbs,
    canonicalCount: canonicals.length,
    selfCanonical: canonicalAbs ? sameUrl(canonicalAbs, pageUrl) : false,
    h1Count: h1.length,
    h1: h1.slice(0, 3),
    jsonLd,
    words: wordCount(text),
    internalLinks: internalList.length,
    internalTLinks: internalList.filter((p) => p.startsWith('/t/')).length,
    externalLinks: external,
    lang: /<html\b[^>]*\blang\s*=\s*["']?([^"'\s>]+)/i.exec(raw)?.[1] ?? null,
  }
}

/** robots.txt → the Disallow/Allow rules that bind Googlebot (its own group, else `*`). */
export function parseRobots(txt) {
  const groups = []
  let cur = null
  let lastWasAgent = false
  for (const line of String(txt).split(/\r?\n/)) {
    const l = line.replace(/#.*$/, '').trim()
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(l)
    if (!m) continue
    const key = m[1].toLowerCase()
    const val = m[2].trim()
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) {
        cur = { agents: [], rules: [] }
        groups.push(cur)
      }
      cur.agents.push(val.toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (!cur) continue
      if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val })
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a === 'googlebot'))
  const pick = own.length ? own : groups.filter((g) => g.agents.includes('*'))
  return pick.flatMap((g) => g.rules).filter((r) => r.path !== '' || !r.allow)
}

function ruleMatches(rulePath, path) {
  if (!rulePath) return false
  const anchored = rulePath.endsWith('$')
  const body = anchored ? rulePath.slice(0, -1) : rulePath
  const re = new RegExp('^' + body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (anchored ? '$' : ''))
  return re.test(path)
}

/** Google's rule: the longest matching path wins; a tie goes to Allow. Empty Disallow allows all. */
export function robotsAllows(rules, pathWithQuery) {
  let best = null
  for (const r of rules) {
    if (!r.path) continue
    if (!ruleMatches(r.path, pathWithQuery)) continue
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r
  }
  return best ? best.allow : true
}

/**
 * Judge one fetched URL. `hard` problems fail the run (a sitemap URL Google
 * cannot index as itself); `soft` ones are quality notes.
 */
export function judge(row) {
  const hard = []
  const soft = []
  if (row.error) hard.push(`fetch failed: ${row.error}`)
  else {
    if (row.redirects?.length) hard.push(`redirects (${row.redirects.map((r) => r.status).join('→')}) to ${row.finalUrl}`)
    if (row.status !== 200) hard.push(`status ${row.status}`)
    if (row.robotsTxtBlocked) hard.push('blocked by robots.txt')
    if (row.xRobotsTag && /\b(noindex|none)\b/i.test(row.xRobotsTag)) hard.push(`X-Robots-Tag: ${row.xRobotsTag}`)
    const p = row.page
    if (p && row.status === 200) {
      if (p.noindex) hard.push(`meta robots: ${p.robots}`)
      if (!p.canonical) hard.push('no canonical')
      else if (!p.selfCanonical) hard.push(`canonical points elsewhere: ${p.canonical}`)
      if (p.canonicalCount > 1) hard.push(`${p.canonicalCount} canonical tags`)
      if (!p.title) hard.push('no <title>')
      if (p.jsonLd.invalid) hard.push(`${p.jsonLd.invalid} JSON-LD block(s) do not parse`)
      if (p.title && p.title.length > LIMITS.titleMax) soft.push(`title ${p.title.length} chars (> ${LIMITS.titleMax})`)
      if (!p.description) soft.push('no meta description')
      else if (p.description.length > LIMITS.descriptionMax) soft.push(`description ${p.description.length} chars (> ${LIMITS.descriptionMax})`)
      else if (p.description.length < LIMITS.descriptionMin) soft.push(`description ${p.description.length} chars (< ${LIMITS.descriptionMin})`)
      if (p.h1Count !== 1) soft.push(`${p.h1Count} <h1>`)
      if (p.words < LIMITS.thinWords) soft.push(`thin: ${p.words} words`)
      if (p.internalLinks < LIMITS.minInternalLinks) soft.push(`${p.internalLinks} internal links`)
    }
  }
  return { hard, soft }
}

/** Values shared by two or more URLs (duplicate titles / descriptions). */
export function duplicates(rows, pick) {
  const by = new Map()
  for (const r of rows) {
    const v = pick(r)
    if (!v) continue
    if (!by.has(v)) by.set(v, [])
    by.get(v).push(r.url)
  }
  return [...by.entries()].filter(([, urls]) => urls.length > 1).map(([value, urls]) => ({ value, urls })).sort((a, b) => b.urls.length - a.urls.length)
}

/** The headline numbers, the same object report.json, report.md and the admin page read. */
export function summarize(rows) {
  const ok = rows.filter((r) => !r.error && r.status === 200 && r.page)
  const dupTitles = duplicates(ok, (r) => r.page.title)
  const dupDesc = duplicates(ok, (r) => r.page.description)
  const median = (xs) => {
    if (!xs.length) return null
    const s = [...xs].sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]
  }
  return {
    urls: rows.length,
    hardFailures: rows.filter((r) => r.verdict?.hard.length).length,
    non200: rows.filter((r) => r.error || r.status !== 200 || r.redirects?.length).length,
    redirected: rows.filter((r) => r.redirects?.length).length,
    fetchErrors: rows.filter((r) => r.error).length,
    noindex: ok.filter((r) => r.page.noindex || (r.xRobotsTag && /\b(noindex|none)\b/i.test(r.xRobotsTag))).length,
    robotsTxtBlocked: rows.filter((r) => r.robotsTxtBlocked).length,
    noCanonical: ok.filter((r) => !r.page.canonical).length,
    nonSelfCanonical: ok.filter((r) => r.page.canonical && !r.page.selfCanonical).length,
    missingTitle: ok.filter((r) => !r.page.title).length,
    longTitle: ok.filter((r) => r.page.title && r.page.title.length > LIMITS.titleMax).length,
    missingDescription: ok.filter((r) => !r.page.description).length,
    longDescription: ok.filter((r) => r.page.description && r.page.description.length > LIMITS.descriptionMax).length,
    duplicateTitleGroups: dupTitles.length,
    duplicateTitleUrls: dupTitles.reduce((n, d) => n + d.urls.length, 0),
    duplicateDescriptionGroups: dupDesc.length,
    duplicateDescriptionUrls: dupDesc.reduce((n, d) => n + d.urls.length, 0),
    h1NotOne: ok.filter((r) => r.page.h1Count !== 1).length,
    jsonLdInvalid: ok.filter((r) => r.page.jsonLd.invalid).length,
    noJsonLd: ok.filter((r) => !r.page.jsonLd.blocks).length,
    thin: ok.filter((r) => r.page.words < LIMITS.thinWords).length,
    fewInternalLinks: ok.filter((r) => r.page.internalLinks < LIMITS.minInternalLinks).length,
    medianWords: median(ok.map((r) => r.page.words)),
    medianInternalLinks: median(ok.map((r) => r.page.internalLinks)),
    medianTtfbMs: median(rows.filter((r) => typeof r.ttfbMs === 'number').map((r) => r.ttfbMs)),
    medianBytes: median(rows.filter((r) => typeof r.bytes === 'number').map((r) => r.bytes)),
  }
}
