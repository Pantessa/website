// SEO pins, lane `fix` (squad seo round 2, 2026-11-30) — what the adversarial
// review found (squad folder review.md: M1, M2, S1–S7), pinned so it stays fixed.
//
//   npx tsx scripts/seo-fix-pins.ts                                   # the pure half
//   ASSET_SEO_LIVE_TTL_MS=30000 BASE=http://localhost:4731 npx tsx scripts/seo-fix-pins.ts
//                                                                     # + served: the handoff is in the shell, and a COLD drive of
//                                                                     #   8 asset pages in headless Chrome with zero page errors
//   BASE=… npx tsx scripts/seo-fix-pins.ts --rounds=3                 # the full cold proof (3 cold loads a page,
//                                                                     #   then --warm=N warm loads of each index page; default 5)
//   BASE=… npx tsx scripts/seo-fix-pins.ts --no-drive                 # served HTML only (no Chrome, no idle waits)
//   ASSET_SEO_LIVE_TTL_MS=30000 BASE=… npm run drive:seo-cold         # = --rounds=3 (~15 min of idle waits). Kept OUT of
//                                                                     #   test:api, which runs the --no-drive half against its BASE
//
// M1 is a race that only a COLD server shows: the page awaits the live price
// (lib/asset-seo-live) under loading.tsx, so anything the page writes streams
// after the shell. The perp-table handoff must be in the shell (the layout),
// or the root-level readers hydrate against a cold table and React throws
// #418. A warm cache hides it. So the drive waits COLD_IDLE_MS with no request
// before every load, and the server under test must hold live reads for LESS
// than that, or the loads after the first are warm: start it with
// `ASSET_SEO_LIVE_TTL_MS=30000` (lib/asset-seo-live; the review's 30 s, which
// is what made every idle load cold), and run the pins with the same value:
// the drive fails unless it is set below the idle wait.
// Each load is one run of scripts/landing-shot.mjs (page errors as JSON).
//
// The index pages (squad seo fix2, 2026-12-01) are the other half of the same
// rule. A look-only index offers its closest listed neighbour's sentence
// (US10Y → "Long 2x of TLT", DXY → EUR and JPY), and those are xyz perps only
// the venue's LIVE table knows. Here the bug was the opposite of M1: a WARM
// server (anything had warmed its table: the home's regeneration, one perp
// page) drew the chip and a cold browser did not, so React threw #418 on
// every load after the first. The page now warms the table and hands it down
// for such an index. The drive loads every index page cold (after the idle
// wait) AND warm (straight after /t/GOLD has warmed the server's table).

import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHART_INDEXES, chartPairFor, chartableSymbols } from '../lib/charts'
import { lookOnlyNear } from '../lib/macro'
import { assetFacts } from '../lib/asset-seo'
import { SEO_LIVE_TTL_MS } from '../lib/asset-seo-live'
import { COIN_NAMES } from '../lib/markets'
import { symbolPageSeo } from '../lib/markets-seo'
import { stocksHubDescription } from '../lib/hub-seo'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')

export function seoFixPins(check: Check): void {
  // ── M1: the handoff is the layout's ───────────────────────────────────
  const layout = src('app/t/[symbol]/layout.tsx')
  const page = src('app/t/[symbol]/page.tsx')
  check(
    'seo/fix (M1): the layout writes the perp-table handoff for a live-only perp (it renders before loading.tsx, so the script is in the shell); the page writes it only for a stock\'s perp twin, so a live-only perp page carries it once',
    /isLiveOnlyHlPair\(pair\) \? liveHlPerpNames\(\) : null/.test(layout) && /HL_PERPS_HANDOFF_GLOBAL/.test(layout) && /<script data-hl-handoff="layout"/.test(layout) &&
      /hlPerps && !isLiveOnlyHlPair\(pair\) \?/.test(page) && /<HlPerpsPrime hlPerps=\{hlPerps\}>/.test(page),
  )

  // ── fix2: an index whose neighbour only the live table knows ───────────
  const nearLiveIndexes = CHART_INDEXES.filter((ix) => lookOnlyNear(ix.symbol).some((n) => !chartPairFor(n.symbol))).map((ix) => ix.symbol)
  check(
    `seo/fix2 (index #418): a look-only index whose closest listed neighbour is not in the static tables (${nearLiveIndexes.join(', ') || 'none today'}) warms the venue's live table and hands it to the browser, so the server and the first client render draw the same chips`,
    /const nearLive = isLookOnlyPair\(pair\) && lookOnlyNear\(pair!\.symbol\)\.some\(\(n\) => !chartPairFor\(n\.symbol\)\)/.test(page) &&
      /nearLive \? warmHlPerps\(\) : null/.test(page) &&
      /\|\| nearLiveOnly \? liveHlPerpNames\(\) : null/.test(page),
    nearLiveIndexes.join(','),
  )

  // ── M2 / S1 / S2: what a stock page says about time ───────────────────
  const stocks = chartableSymbols().filter((s) => chartPairFor(s)?.source === 'robinhood')
  const words = stocks.map((s) => {
    const f = assetFacts(chartPairFor(s)!, { now: new Date('2026-11-28T15:00:00Z') })
    const seo = symbolPageSeo(s)
    return { s, seo, text: [...f.rows.map((r) => r.text), ...f.faq.flatMap((q) => [q.q, q.a])].join(' ') }
  })
  const chart247 = /24\/7 (?:price )?chart|chart (?:that )?runs 24\/7|24\/7 (?:market-data )?tape|prints overnight and on weekends/i
  const bad = words.find((w) => chart247.test(w.text) || chart247.test(w.seo.title) || chart247.test(w.seo.description))
  check(
    `seo/fix (M2, S1): none of the ${stocks.length} stock pages says the chart or its feed runs 24/7 or prints on weekends (it prints on weekdays only); "24/7" there is the token's trading`,
    stocks.length > 190 && !bad && words.every((w) => /24\/7 stock token/.test(w.seo.title) || !/24\/7/.test(w.seo.title)) && !chart247.test(stocksHubDescription(209)) && /trades 24\/7/.test(stocksHubDescription(209)),
    bad ? `${bad.s}: ${bad.seo.title}` : stocksHubDescription(209),
  )
  check(
    'seo/fix (S2): no stock page states that the market is open or closed now, and the dated price line and its stamp carry data-nosnippet',
    words.every((w) => !/open now|closed now|next opens|By that clock/.test(w.text)) && /className="aseo__live"[^>]*data-nosnippet=""/.test(src('components/markets/seo/AssetAbout.tsx')) && /className="aseo__stamp" data-nosnippet=""/.test(src('components/markets/seo/AssetAbout.tsx')) && !/Clock read at/.test(src('components/markets/seo/AssetAbout.tsx')),
  )

  // ── S3: a coin ticker that is also an index ───────────────────────────
  const spx = symbolPageSeo('SPX')
  check(
    'seo/fix (S3): /t/SPX is the Coinbase coin SPX6900 and its title and name say so, never the bare ticker of the S&P 500 index',
    chartPairFor('SPX')?.source === 'coinbase' && COIN_NAMES.SPX === 'SPX6900' && spx.title.startsWith('SPX6900 (SPX) ') && spx.name === 'SPX6900',
    spx.title,
  )

  // ── S4 / S5: copy about others ────────────────────────────────────────
  const compare = src('app/compare/page.tsx')
  check(
    'seo/fix (S4): the /compare description says TradingView "meters" (the page\'s own word), never "charges for"',
    /const DESCRIPTION = `TradingView meters /.test(compare) && !/charges for/.test(/const DESCRIPTION = `[^`]*`/.exec(compare)?.[0] ?? ''),
  )
  const hubCopy = src('components/markets/hubs/TokenVsPerp.tsx') + src('app/stocks/page.tsx') + src('app/perps/page.tsx') + src('lib/hub-seo.ts') + src('lib/asset-seo.ts') + src('components/markets/seo/AssetAbout.tsx')
  check('seo/fix (S5): the squad\'s new stock copy says "the US stock market", never "NYSE" (NVDA, AAPL, TSLA list on Nasdaq)', !/NYSE/.test(hubCopy) && /US stock market/.test(src('components/markets/hubs/TokenVsPerp.tsx')))

  // ── S7: a crawl does not make one upstream call a page ────────────────
  const live = src('lib/asset-seo-live.ts')
  check(
    `seo/fix (S7): live reads are held 5 minutes by default (the page prints the read's own time; ASSET_SEO_LIVE_TTL_MS, 5 s–10 min, only shortens it for a cold drive: ${SEO_LIVE_TTL_MS / 1000} s in this process), a stock page reads its whole ROBINHOOD_BATCH_MAX slice in one batched call, a feed that answered nothing is not asked again for a minute, and the header seed carries the read's time`,
    /TTL_ENV <= 600_000 \? TTL_ENV : 5 \* 60_000/.test(live) && (process.env.ASSET_SEO_LIVE_TTL_MS ? SEO_LIVE_TTL_MS >= 5_000 : SEO_LIVE_TTL_MS === 5 * 60_000) && /stockSliceOf\(sym\)/.test(live) && /readQuotes\(symbols\)/.test(live) && /SEO_LIVE_MISS_MS = 60_000/.test(live) && /quoteInflight/.test(live) &&
      /at: live\.readAt \}/.test(page),
  )

  // ── Small notes ───────────────────────────────────────────────────────
  check('seo/fix (funding): the live line states funding per hour, as the venue settles it, never "/ 8h"', !/fundingLine\(/.test(src('lib/asset-seo.ts')) && /% per hour/.test(src('lib/asset-seo.ts')))
}

// ── Served ───────────────────────────────────────────────────────────────

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
/** The look-only index pages (lib/charts CHART_INDEXES): US10Y and DXY threw #418 on a warm server (squad seo fix2). */
export const INDEX_PATHS = CHART_INDEXES.map((ix) => `/t/${ix.symbol}`)
/** The five live-only perp pages the review reproduced #418 on, then three from the static table, then every index page. */
export const COLD_PATHS = ['/t/ZK', '/t/GOLD', '/t/NVDAPERP', '/t/TSLAPERP', '/t/AAPLPERP', '/t/BTC', '/t/NVDA', '/t/HYPE', ...INDEX_PATHS]
/** A request that warms the server's live perp table (a live-only perp's page resolves through it). */
export const WARM_WITH = '/t/GOLD'
/** No request to the server for this long before each load (the quote reader's own cache is 15 s, the old perp cache 30 s). */
export const COLD_IDLE_MS = 35_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function seoFixServedPins(check: Check, base: string, opts: { drive: boolean; rounds: number; warm?: number }): Promise<void> {
  // The handoff sits before the first streamed boundary: it is in the shell,
  // whatever the page awaits. On the review's cold build it sat ~136 KB in, after eight segments.
  for (const p of ['/t/ZK', '/t/GOLD', '/t/NVDAPERP']) {
    const html = await (await fetch(`${base}${p}`, { headers: { 'user-agent': GOOGLEBOT, 'x-yf-internal-run': '1' } })).text()
    const at = html.indexOf('<script data-hl-handoff="layout">')
    const boundary = html.search(/<!--\$\?-->|<template id="B:/)
    check(
      `seo/fix (served M1 ${p}): the perp-table handoff is in the shell, before the first streamed boundary, and appears once`,
      // Once as a script: the second copy of the string in the HTML is the RSC payload's description of that same element.
      at > 0 && (boundary === -1 || at < boundary) && (html.match(/<script data-hl-handoff="layout">window\.__pantessaHlPerps=/g) ?? []).length === 1 && !/<script>window\.__pantessaHlPerps=/.test(html),
      `handoff at byte ${at}, first boundary at ${boundary}`,
    )
  }
  // An index page that draws a chip for a perp the static tables do not hold must carry the table.
  await fetch(`${base}${WARM_WITH}`, { headers: { 'x-yf-internal-run': '1' } })
  for (const p of INDEX_PATHS) {
    const html = await (await fetch(`${base}${p}`, { headers: { 'user-agent': GOOGLEBOT, 'x-yf-internal-run': '1' } })).text()
    const asks = [...html.matchAll(/class="mk-look__chip"[^>]*data-ask="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
    const liveOnly = asks.filter((a) => /on Hyperliquid/.test(a)).map((a) => /of ([A-Z0-9]+) on Hyperliquid/.exec(a)?.[1] ?? '').filter((s) => !chartPairFor(s))
    const handed = /window\.__pantessaHlPerps=/.test(html)
    check(
      `seo/fix2 (served index ${p}, warm server): a chip for a perp only the live table knows comes with the table handed to the browser`,
      liveOnly.length === 0 || handed,
      `${asks.length / 2 || 0} chip(s) a seat; live-only ${liveOnly.join(',') || 'none'}; handoff ${handed ? 'present' : 'absent'}`,
    )
  }
  const nvda = await (await fetch(`${base}/t/NVDA`, { headers: { 'user-agent': GOOGLEBOT } })).text()
  check('seo/fix (served S2): /t/NVDA states no open/closed verdict and its price line is data-nosnippet', !/By that clock|market is (?:open|closed) now/.test(nvda) && (!/class="aseo__live"/.test(nvda) || /class="aseo__live"[^>]*data-nosnippet=""/.test(nvda)))
  const spx = await (await fetch(`${base}/t/SPX`, { headers: { 'user-agent': GOOGLEBOT } })).text()
  check('seo/fix (served S3): /t/SPX is titled SPX6900', /<title>SPX6900 \(SPX\) /.test(spx), /<title>([^<]*)<\/title>/.exec(spx)?.[1])

  if (!opts.drive) return
  opts = { ...opts, warm: opts.warm ?? opts.rounds }
  const ttl = Number(process.env.ASSET_SEO_LIVE_TTL_MS)
  check(
    `seo/fix (served M1 cold): the drive's idle (${COLD_IDLE_MS / 1000} s) outlasts the server's live-read hold, so every load awaits a fresh read (start the server and the pins with ASSET_SEO_LIVE_TTL_MS=30000)`,
    Number.isFinite(ttl) && ttl >= 5_000 && ttl < COLD_IDLE_MS,
    Number.isFinite(ttl) ? `ASSET_SEO_LIVE_TTL_MS=${ttl}` : 'ASSET_SEO_LIVE_TTL_MS unset: the loads after the first would be warm',
  )
  const out = mkdtempSync(join(tmpdir(), 'seo-fix-drive-'))
  const errorsBy = new Map<string, number[]>()
  for (let r = 1; r <= opts.rounds; r++) {
    for (const p of COLD_PATHS) {
      await sleep(COLD_IDLE_MS)
      const run = spawnSync('node', ['scripts/landing-shot.mjs', `--path=${p}`, '--w=1440', '--h=900', '--wait=4000', '--port=9547', `--out=${out}`, `--name=r${r}${p.replace(/\//g, '_')}`], {
        env: { ...process.env, BASE: base },
        encoding: 'utf8',
        timeout: 120_000,
      })
      const line = (run.stdout ?? '').trim().split('\n').pop() ?? ''
      let errors = -1
      try {
        errors = (JSON.parse(line) as { errors?: unknown[] }).errors?.length ?? 0
      } catch {
        errors = -1
      }
      errorsBy.set(p, [...(errorsBy.get(p) ?? []), errors])
      console.log(`   cold load ${r}/${opts.rounds} ${p}: ${errors < 0 ? 'no result' : `${errors} page error(s)`}`)
    }
  }
  for (const p of COLD_PATHS) {
    const runs = errorsBy.get(p) ?? []
    check(
      `seo/fix (served M1 cold ${p}): ${runs.length} load(s), each after ${COLD_IDLE_MS / 1000} s with no request, with zero page errors (React #418 shows only on a cold server)`,
      runs.length === opts.rounds && runs.every((n) => n === 0),
      runs.join(','),
    )
  }
  // The index pages again, WARM: the server's live table is warm (WARM_WITH), no idle wait.
  const warmBy = new Map<string, number[]>()
  for (let r = 1; r <= (opts.warm ?? 0); r++) {
    await fetch(`${base}${WARM_WITH}`, { headers: { 'x-yf-internal-run': '1' } })
    for (const p of INDEX_PATHS) {
      const run = spawnSync('node', ['scripts/landing-shot.mjs', `--path=${p}`, `--w=${r % 2 ? 375 : 1440}`, '--h=900', '--wait=4000', '--port=9547', `--out=${out}`, `--name=w${r}${p.replace(/\//g, '_')}`], {
        env: { ...process.env, BASE: base },
        encoding: 'utf8',
        timeout: 120_000,
      })
      const line = (run.stdout ?? '').trim().split('\n').pop() ?? ''
      let errors = -1
      try {
        errors = (JSON.parse(line) as { errors?: unknown[] }).errors?.length ?? 0
      } catch {
        errors = -1
      }
      warmBy.set(p, [...(warmBy.get(p) ?? []), errors])
      console.log(`   warm load ${r}/${opts.warm} ${p}: ${errors < 0 ? 'no result' : `${errors} page error(s)`}`)
    }
  }
  for (const p of INDEX_PATHS) {
    const runs = warmBy.get(p) ?? []
    check(
      `seo/fix2 (served index warm ${p}): ${runs.length} load(s) on a server whose live perp table is warm, with zero page errors (US10Y and DXY threw #418 here)`,
      runs.length === (opts.warm ?? 0) && runs.every((n) => n === 0),
      runs.join(','),
    )
  }
}

if (process.argv[1]?.endsWith('seo-fix-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    seoFixPins(check)
    const roundsArg = process.argv.find((a) => a.startsWith('--rounds='))
    const warmArg = process.argv.find((a) => a.startsWith('--warm='))
    const rounds = roundsArg ? Math.max(1, Number(roundsArg.slice(9)) || 1) : 1
    if (process.env.BASE) await seoFixServedPins(check, process.env.BASE, { drive: !process.argv.includes('--no-drive'), rounds, warm: warmArg ? Math.max(1, Number(warmArg.slice(7)) || 1) : Math.max(rounds, 5) })
    console.log(failed ? `\n${failed} of ${n} seo/fix pins failed` : `\nall ${n} seo/fix pins green${process.env.BASE ? ' (pure + served)' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
