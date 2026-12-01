// Pins for the hubs (squad seo, lane hubs, 2026-11-30): /stocks and /perps,
// the two server-rendered list pages (lib/hub-seo, app/stocks, app/perps,
// components/markets/hubs). Two halves:
//   · pure — titles, descriptions, the row model, the JSON-LD, the route rules,
//     the copy fences (no server);
//   · served — the HTML a crawler gets from BASE as Googlebot: 200, self
//     canonical + og:url + og:image, indexable, one H1, every row a plain
//     <a href="/t/SYM"> with its name inside, row count = the source list,
//     ItemList = the visible rows, a sample of row links answering 200.
// Runnable alone (also `npm run pins:seo` for the pure half; test:api runs both):
//   BASE=http://localhost:4611 npx tsx scripts/seo-hubs-pins.ts [--pure]
import { readFileSync } from 'node:fs'
import { chartPairFor, warmHlPerps } from '../lib/charts'
import { isMarketsPath, marketSections } from '../lib/markets'
import { isPublicAppPath } from '../lib/app-entry'
import { REGIONAL_NOTE } from '../lib/markets-copy'
import {
  HUB_PATHS,
  PERPS_HUB_H1,
  PERPS_HUB_PATH,
  PERPS_HUB_TITLE,
  STOCKS_HUB_H1,
  STOCKS_HUB_PATH,
  STOCKS_HUB_TITLE,
  hubJsonLd,
  hubMetadata,
  perpHubGroups,
  perpHubRows,
  perpsHubDescription,
  stockHubRows,
  stocksHubDescription,
  type HubRow,
} from '../lib/hub-seo'
import { SITE_URL } from '../lib/site-url'

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

type Check = (name: string, ok: boolean, extra?: string) => void

const src = (p: string) => readFileSync(p, 'utf8')
/** Source with comments stripped: a pin on copy must not read the prose about the copy. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

/** Words no hub may say (README honesty rules; brief "Things never to say"). */
const BANNED = [/\bbest\b/i, /\bguarantee/i, /\btop\s+\d/i, /(?<!Formerly )\bYeetful\b/, /\bDune\b/, /\brecurring\b/i, /\bshareholder rights\b(?![^.]*\bnot\b)/i, /\bevery (stock )?token on (the )?(Robinhood )?chain\b/i, /\bfull list\b/i, /\bcomplete list\b/i, /\bprofit/i, /\breturns?\b/i, /\bavailable in\b/i, /\bFinancialProduct\b/, /"@type":"Offer"/]

const HUB_SOURCES = ['lib/hub-seo.ts', 'app/stocks/page.tsx', 'app/perps/page.tsx', 'components/markets/hubs/HubFrame.tsx', 'components/markets/hubs/HubList.tsx', 'components/markets/hubs/TokenVsPerp.tsx']

function purePins(check: Check, stocks: HubRow[], perps: HubRow[]): void {
  check('paths: STOCKS_HUB_PATH = /stocks, PERPS_HUB_PATH = /perps, HUB_PATHS both', STOCKS_HUB_PATH === '/stocks' && PERPS_HUB_PATH === '/perps' && HUB_PATHS.join() === '/stocks,/perps')
  check('route rule: both hubs are markets paths and public (no spine bounce, no brochure nav)', HUB_PATHS.every((p) => isMarketsPath(p) && isPublicAppPath(p)) && !isMarketsPath('/stocksx') && !isMarketsPath('/perps/x') && !isMarketsPath('/stock'))
  check('title ≤ 60 (stocks)', STOCKS_HUB_TITLE.length <= 60, `${STOCKS_HUB_TITLE.length}`)
  check('title ≤ 60 (perps)', PERPS_HUB_TITLE.length <= 60, `${PERPS_HUB_TITLE.length}`)
  check('titles carry the searcher\'s words', /Robinhood Chain/.test(STOCKS_HUB_TITLE) && /tokenized stock/i.test(STOCKS_HUB_TITLE) && /Hyperliquid perps/.test(PERPS_HUB_TITLE) && /stock perp/.test(PERPS_HUB_TITLE))
  check('description ≤ 155 at any three-digit count (stocks)', stocksHubDescription(999).length <= 155, `${stocksHubDescription(999).length}`)
  check('description ≤ 155 at any three-digit count (perps)', perpsHubDescription(999).length <= 155, `${perpsHubDescription(999).length}`)
  check('H1s', STOCKS_HUB_H1 === 'Tokenized stocks on Robinhood Chain' && PERPS_HUB_H1 === 'Perps on Hyperliquid')

  const equities = marketSections().find((s) => s.id === 'equities')!.rows
  check('stocks: rows = the board\'s equities section, same order', stocks.length === equities.length && stocks.every((r, i) => r.symbol === equities[i].symbol), `${stocks.length} vs ${equities.length}`)
  check('stocks: every row charts as a Robinhood Chain stock and links /t/<SYM>', stocks.every((r) => chartPairFor(r.symbol)?.source === 'robinhood' && r.href === `/t/${r.symbol}` && r.name.trim().length > 0))
  check('stocks: every twin is the ticker + PERP and charts on Hyperliquid', stocks.every((r) => !r.twin || (r.twin.symbol === `${r.symbol}PERP` && chartPairFor(r.twin.symbol)?.source === 'hyperliquid')))
  check('perps: every row charts on Hyperliquid, links /t/<SYM>, has a name', perps.every((r) => chartPairFor(r.symbol)?.source === 'hyperliquid' && r.href === `/t/${r.symbol}` && r.name.trim().length > 0))
  check('perps: no symbol twice', new Set(perps.map((r) => r.symbol)).size === perps.length)
  check('perps: the board\'s Perps section is all there', marketSections().find((s) => s.id === 'perps')!.rows.every((m) => perps.some((r) => r.symbol === m.symbol)))
  const stockPerps = perps.filter((r) => r.twin)
  check('perps: stock perps and stock twins are reciprocal', stockPerps.length === stocks.filter((r) => r.twin).length && stockPerps.every((p) => stocks.some((s) => s.symbol === p.twin!.symbol && s.twin?.symbol === p.symbol)), `${stockPerps.length} stock perps`)

  for (const [label, path, rows] of [['stocks', STOCKS_HUB_PATH, stocks], ['perps', PERPS_HUB_PATH, perps]] as const) {
    const ld = JSON.parse(hubJsonLd({ path, crumb: 'X', h1: 'H', description: 'D', rows })) as Array<Record<string, unknown>>
    const list = ld.find((x) => x['@type'] === 'ItemList') as { numberOfItems: number; itemListElement: { url: string; position: number }[] } | undefined
    check(`JSON-LD (${label}): ItemList + BreadcrumbList only, item count = rows, urls in row order`,
      ld.length === 2 && !!list && ld.some((x) => x['@type'] === 'BreadcrumbList') && list.numberOfItems === rows.length && list.itemListElement.length === rows.length &&
        list.itemListElement.every((it, i) => it.url === `${SITE_URL}${rows[i].href}` && it.position === i + 1))
    const meta = hubMetadata({ path, title: 'T', description: 'D' })
    check(`metadata (${label}): canonical = og:url = ${SITE_URL}${path}, the site card named`, meta.alternates.canonical === `${SITE_URL}${path}` && meta.openGraph.url === meta.alternates.canonical && meta.openGraph.images.length === 1)
  }

  const copy = HUB_SOURCES.map(code).join('\n')
  // `return` is a keyword in source: the returns fence runs on the served text only.
  const hits = BANNED.filter((re) => !/returns/.test(String(re)) && re.test(copy)).map(String)
  check('copy fences (source, comments stripped): no best / guarantee / Dune / Yeetful / recurring / completeness / returns / availability / FinancialProduct', hits.length === 0, hits.join(' '))
  check('copy: the token is not called a share; the regional note is the site\'s own', /It is not the share\./.test(copy) && /REGIONAL_NOTE/.test(copy))
  check('copy: no price, change or funding number is drawn (no quotes import)', !/markets-quotes|readQuotes|derivs-read|fmtQuotePrice|fmtPct/.test(copy))
  check('hubs never prefetch their rows', (src('components/markets/hubs/HubList.tsx').match(/prefetch=\{false\}/g) ?? []).length === 2)
  check('the live table is handed to the browser (gotcha #418)', /HL_PERPS_HANDOFF_GLOBAL/.test(code('components/markets/hubs/HubFrame.tsx')) && /<HlPerpsPrime/.test(code('components/markets/hubs/HubFrame.tsx')))
  check('cacheable, not force-dynamic', ['app/stocks/page.tsx', 'app/perps/page.tsx'].every((p) => /export const revalidate = 300/.test(src(p)) && !/force-dynamic/.test(src(p))))
}

const textOf = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ')
const attr = (html: string, re: RegExp) => html.match(re)?.[1] ?? null

async function servedPins(check: Check, base: string, label: string, path: string, h1: string, rows: HubRow[]): Promise<void> {
  const res = await fetch(`${base}${path}`, { headers: { 'user-agent': GOOGLEBOT }, redirect: 'manual', signal: AbortSignal.timeout(30_000) })
  const html = await res.text()
  check(`${label}: 200 to Googlebot, no redirect`, res.status === 200, `${res.status}`)
  const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/)
  check(`${label}: self canonical`, canonical === `${SITE_URL}${path}`, canonical ?? 'none')
  check(`${label}: og:url = canonical`, attr(html, /<meta property="og:url" content="([^"]+)"/) === `${SITE_URL}${path}`)
  check(`${label}: og:image present`, /<meta property="og:image" content="[^"]+"/.test(html))
  check(`${label}: indexable (no noindex)`, !/<meta name="robots" content="[^"]*noindex/i.test(html) && !/noindex/i.test(res.headers.get('x-robots-tag') ?? ''))
  const title = attr(html, /<title>([^<]*)<\/title>/)
  check(`${label}: title served, ≤ 60`, !!title && title.length <= 60, title ?? 'none')
  const desc = attr(html, /<meta name="description" content="([^"]+)"/)
  check(`${label}: description served, ≤ 155`, !!desc && desc.length <= 155, `${desc?.length}`)
  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => textOf(m[1]).trim())
  check(`${label}: exactly one H1, "${h1}"`, h1s.length === 1 && h1s[0] === h1, h1s.join(' | '))

  // Every row: an <li data-hub-row> whose first link is a plain href="/t/SYM" holding the ticker and the name.
  const lis = [...html.matchAll(/<li class="hub__row" data-hub-row="([^"]+)">([\s\S]*?)<\/li>/g)]
  check(`${label}: row count = the source list (${rows.length})`, lis.length === rows.length, `${lis.length} served`)
  const rowOk = lis.every((m, i) => {
    const r = rows[i]
    if (!r || m[1] !== r.symbol) return false
    const a = m[2].match(/<a class="hub__main" href="([^"]+)">([\s\S]*?)<\/a>/)
    return !!a && a[1] === r.href && textOf(a[2]).includes(r.ticker) && textOf(a[2]).includes(textOf(r.name).trim())
  })
  check(`${label}: every row is <a href="/t/SYM"> with ticker + name inside, in source order`, rowOk)

  const ldRaw = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1])
  let ld: Array<Record<string, unknown>> = []
  let parses = true
  try {
    ld = ldRaw.flatMap((s) => JSON.parse(s) as Array<Record<string, unknown>>)
  } catch {
    parses = false
  }
  check(`${label}: JSON-LD parses`, parses && ldRaw.length >= 1)
  const list = ld.find((x) => x['@type'] === 'ItemList') as { numberOfItems: number; itemListElement: { url: string }[] } | undefined
  const visible = lis.map((m) => `${SITE_URL}/t/${m[1]}`)
  check(`${label}: ItemList = the visible rows exactly`, !!list && list.numberOfItems === lis.length && list.itemListElement.map((x) => x.url).join() === visible.join(), `${list?.numberOfItems}`)
  const crumbs = ld.find((x) => x['@type'] === 'BreadcrumbList') as { itemListElement: { item: string }[] } | undefined
  check(`${label}: BreadcrumbList Markets › this page, and the crumb is drawn`, crumbs?.itemListElement.at(-1)?.item === `${SITE_URL}${path}` && /<nav class="hub__crumbs" aria-label="Breadcrumb">/.test(html))
  check(`${label}: no FinancialProduct / Offer in the JSON-LD`, !ld.some((x) => /FinancialProduct|Offer/.test(String(x['@type']))))

  const text = textOf(html)
  const hits = BANNED.filter((re) => re.test(text)).map(String)
  check(`${label}: visible text clear of the banned words`, hits.length === 0, hits.join(' '))
  check(`${label}: the token-vs-perp section is in the server HTML`, text.includes('A stock token and a stock perp are different things') && text.includes('It is not the share.') && text.includes(REGIONAL_NOTE))
  check(`${label}: no dollar figure in the server HTML`, !/\$\s?\d/.test(text))

  // A sample of row links (and twin links) answer 200 on the same server.
  const pick = [...new Set([0, 1, Math.floor(rows.length / 2), rows.length - 1].filter((i) => i >= 0 && i < rows.length))].map((i) => rows[i].href)
  const twins = rows.filter((r) => r.twin).slice(0, 3).map((r) => r.twin!.href)
  const sample = [...new Set([...pick, ...twins])]
  const codes = await Promise.all(sample.map((h) => fetch(`${base}${h}`, { headers: { 'user-agent': GOOGLEBOT }, redirect: 'manual', signal: AbortSignal.timeout(60_000) }).then((r) => `${h}:${r.status}`, () => `${h}:ERR`)))
  check(`${label}: sampled row links answer 200 (${sample.length})`, codes.every((c) => c.endsWith(':200')), codes.join(' '))
}

/** Pure half always; served half when `base` is given (test:api passes its BASE). */
export async function seoHubsPins(check: Check, base?: string): Promise<void> {
  // Same venue read the page makes, so the live groups (stock perps, macro perps) compare like for like.
  const warm = await warmHlPerps()
  check('seo/hubs: venue universe read (the stock and macro perps need it)', warm)
  const stocks = stockHubRows()
  const groups = perpHubGroups()
  const perps = perpHubRows(groups)
  console.log(`seo/hubs source: ${stocks.length} stocks (${stocks.filter((r) => r.twin).length} with a perp), ${perps.length} perps (${groups.map((g) => `${g.id} ${g.rows.length}`).join(', ')})`)
  purePins((name, ok, extra) => check(`seo/hubs: ${name}`, ok, extra), stocks, perps)
  if (!base) return
  const up = await fetch(`${base}/stocks`, { signal: AbortSignal.timeout(30_000) }).then((r) => r.ok, () => false)
  if (!up) check(`seo/hubs served: a server answers at ${base} (start \`next start -p 4611\`, or BASE=…; --pure skips)`, false)
  else {
    await servedPins(check, base, 'seo/hubs /stocks', STOCKS_HUB_PATH, STOCKS_HUB_H1, stocks)
    await servedPins(check, base, 'seo/hubs /perps', PERPS_HUB_PATH, PERPS_HUB_H1, perps)
  }
}

if (process.argv[1]?.endsWith('seo-hubs-pins.ts')) {
  const pure = process.argv.includes('--pure')
  const base = (process.env.BASE ?? 'http://localhost:4611').replace(/\/+$/, '')
  let n = 0
  let failed = 0
  const check: Check = (name, ok, extra = '') => {
    n++
    if (!ok) failed++
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
  }
  seoHubsPins(check, pure ? undefined : base).then(
    () => {
      console.log(failed ? `\n${failed} of ${n} failed` : `\nall ${n} hubs pins green${pure ? ' (pure half only)' : ''}`)
      process.exit(failed ? 1 : 0)
    },
    (e) => {
      console.error(e)
      process.exit(1)
    },
  )
}
