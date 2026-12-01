// Is Google indexing our pages? (squad seo, lane watch, 2026-11-30)
//
//   npx tsx scripts/seo-index-status.ts                    # live, needs the two env vars
//   npx tsx scripts/seo-index-status.ts --inspect 50       # inspect at most 50 URLs
//   npx tsx scripts/seo-index-status.ts --fixtures         # the whole pipeline on documented-shape fixtures, offline
//
// Env: GSC_SERVICE_ACCOUNT_JSON (the key file's JSON, or its base64) and
// GSC_SITE_URL ("sc-domain:pantessa.com" or "https://www.pantessa.com/").
// Without them it prints the owner steps and exits 0.
//
// What it reads (READ-ONLY, scope webmasters.readonly):
//   · Search Analytics, last 28 final days: totals, top pages, top queries.
//   · URL Inspection for the sitemap's URLs: `/` first, then /t/*, then the
//     rest, at most --inspect (default 300; the property's quota is 2,000 a
//     day and is shared with anyone else inspecting by hand).
// It never calls the Indexing API, never submits a sitemap, never writes.
//
// Flags: --base <url> (where the sitemap is read, default https://www.pantessa.com)
//        --inspect <n>  --concurrency <n> (default 4)  --out <file.json>  --json
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gscConfigFromEnv, gscSnapshot, parseServiceAccount, type GscSnapshot } from '../lib/seo-watch/gsc'
import { FIXTURE_SITE, fixtureFetch, throwawayServiceAccount } from '../lib/seo-watch/fixtures'
import { GSC_ENV_VARS, GSC_SETUP_STEPS, fetchSitemapUrls } from '../lib/seo-watch/setup'

function args(argv: string[]) {
  const out: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const [k, inline] = a.slice(2).split('=', 2)
    out[k] = inline ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true')
  }
  return out
}

function printSteps(missing: string[], problem: string | null) {
  console.log('Search Console is not connected on this machine.')
  if (problem) console.log(`\n${problem}`)
  else console.log(`\nMissing env: ${missing.join(', ')} (both needed: ${GSC_ENV_VARS.join(', ')}).`)
  console.log('\nOwner steps (once, by a person):\n')
  GSC_SETUP_STEPS.forEach((s, i) => console.log(`${i + 1}. ${s}\n`))
  console.log('Offline check of the plumbing: npx tsx scripts/seo-index-status.ts --fixtures')
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—')

function print(s: GscSnapshot, fixtures: boolean) {
  if (fixtures) console.log('*** FIXTURES: made-up values in Google\'s documented shapes. Not real data. ***\n')
  console.log(`Search Console · ${s.siteUrl} · ${s.window.startDate} → ${s.window.endDate}`)
  console.log(`Clicks ${s.totals.clicks} · impressions ${s.totals.impressions}`)
  const c = s.counts
  console.log(`\nIndex (URL Inspection of ${c.inspected} of ${c.sitemapUrls} sitemap URLs):`)
  console.log(`  indexed      ${c.indexed} (${pct(c.indexed, c.inspected)})`)
  console.log(`  excluded     ${c.excluded}   (NEUTRAL: known, not indexed)`)
  console.log(`  not indexed  ${c['not-indexed']}   (FAIL: an error Google hit)`)
  console.log(`  unknown      ${c.unknown}   errors ${c.error}   not inspected ${c.notInspected}`)
  console.log(`  last crawl   ${s.lastCrawl ?? 'never (none of the inspected URLs)'}`)
  if (s.stoppedEarly) console.log(`  STOPPED EARLY: ${s.stoppedEarly}`)
  const states = new Map<string, number>()
  for (const r of s.inspected) states.set(r.coverageState ?? r.error ?? '—', (states.get(r.coverageState ?? r.error ?? '—') ?? 0) + 1)
  console.log('\nCoverage states:')
  for (const [k, v] of [...states].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`)
  const mism = s.inspected.filter((r) => r.canonicalMismatch)
  if (mism.length) {
    console.log(`\nGoogle chose another canonical (${mism.length}):`)
    for (const r of mism.slice(0, 20)) console.log(`  ${r.url} → ${r.googleCanonical}`)
  }
  console.log('\nTop pages (clicks · impressions · position):')
  for (const r of s.pages.slice(0, 15)) console.log(`  ${String(r.clicks).padStart(5)} ${String(r.impressions).padStart(7)} ${r.position.toFixed(1).padStart(6)}  ${r.key}`)
  if (!s.pages.length) console.log('  (no rows: Google has shown no page in the window)')
  console.log('\nTop queries:')
  for (const r of s.queries.slice(0, 15)) console.log(`  ${String(r.clicks).padStart(5)} ${String(r.impressions).padStart(7)} ${r.position.toFixed(1).padStart(6)}  ${r.key}`)
  if (!s.queries.length) console.log('  (no rows)')
  if (s.errors.length) console.log(`\nErrors:\n  ${s.errors.join('\n  ')}`)
}

async function main() {
  const opt = args(process.argv.slice(2))
  const fixtures = opt.fixtures === 'true'
  const budget = Math.max(1, Math.min(Number(opt.inspect ?? 300) || 300, 2000))
  const concurrency = Math.max(1, Math.min(Number(opt.concurrency ?? 4) || 4, 8))
  const base = new URL(opt.base ?? 'https://www.pantessa.com').origin

  let config
  let fetchImpl
  let sitemapUrls: string[]
  if (fixtures) {
    const acct = await throwawayServiceAccount()
    config = { account: parseServiceAccount(JSON.stringify(acct))!, siteUrl: FIXTURE_SITE }
    fetchImpl = fixtureFetch()
    sitemapUrls = ['https://www.pantessa.com/', 'https://www.pantessa.com/t/BTC', 'https://www.pantessa.com/t/ETH', 'https://www.pantessa.com/story']
  } else {
    const env = gscConfigFromEnv()
    if (!env.config) {
      printSteps(env.missing, env.problem)
      process.exit(0)
    }
    config = env.config
    sitemapUrls = await fetchSitemapUrls(`${base}/sitemap.xml`)
  }

  const snap = await gscSnapshot(config, { sitemapUrls, inspectBudget: budget, concurrency, fetchImpl })
  if (opt.json === 'true') console.log(JSON.stringify(snap, null, 2))
  else print(snap, fixtures)

  const out = path.resolve(opt.out ?? path.join(process.cwd(), 'node_modules', '.cache', 'seo-watch', `gsc-${fixtures ? 'fixtures-' : ''}${snap.generatedAt.slice(0, 10)}.json`))
  await mkdir(path.dirname(out), { recursive: true })
  await writeFile(out, JSON.stringify({ fixtures, ...snap }, null, 2))
  console.error(`\nsaved ${out}`)
}

main().catch((e) => {
  console.error('seo-index-status failed:', e instanceof Error ? e.message : e)
  process.exit(1)
})
