// Pins for squad asset-page (2026-12-08), lane qa: the honesty rules the lanes named in their reports and did not
// pin themselves. Source + pure, plus one build check (run it from the folder that built the server).
//   npx tsx scripts/asset-page-pins.ts
//
// What is pinned:
//  - a performance window the daily feed cannot reach is NOT drawn (no "—" figure stands in for it);
//  - "where the money lives" prints a total only when every source measures the same thing (pool balances, open
//    interest and a staked supply are not one pile of money);
//  - the ways picture's development wallet preview (`?previewWallet=`) never ships in a production bundle.
// Already guarded elsewhere, not repeated: "no wallet draws no balance" in WaysToAct is asset-ways-pins'
// "no wallet: nodes carry quotes, never a balance".
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { performanceTiles } from '../lib/performance'
import type { Candle } from '../lib/charts'

type Check = (name: string, ok: boolean, extra?: string) => void

const ROOT = path.resolve(__dirname, '..')
/** Source with its comments out: a pin reads what runs, not what is said about it. */
const code = (rel: string) =>
  readFileSync(path.join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')

export function assetPagePins(check: Check): void {
  // ── performance: a window the feed cannot reach is not drawn ──
  const day = 86_400
  const now = Math.floor(Date.UTC(2026, 11, 8) / 1000)
  const bars: Candle[] = Array.from({ length: 100 }, (_, i) => {
    const c = 100 + i
    return { t: now - (99 - i) * day, o: c, h: c, l: c, c, v: 1 } as Candle
  })
  const t = performanceTiles(bars, now)
  const by = Object.fromEntries(t.tiles.map((x) => [x.key, x.pct]))
  check(
    'asset-page: performance on a 100-day series states 1W, 1M and 3M and leaves 6M and 1Y null (never a made-up change)',
    by['1W'] != null && by['1M'] != null && by['3M'] != null && by['6M'] === null && by['1Y'] === null,
    JSON.stringify(by),
  )
  const perf = code('components/markets/chart/PerformanceTiles.tsx')
  check(
    'asset-page: PerformanceTiles draws only the windows with a figure (filters pct !== null before drawing) and prints no "—" stand-in tile',
    /tiles\.tiles\.filter\(\(t\) => t\.pct !== null\)/.test(perf) && /drawn\s*\?\s*drawn\.map\(/.test(perf) && !perf.includes('—') && !/unavailable/.test(perf),
  )

  // ── where the money lives: no sum across unlike measures ──
  const flow = code('components/markets/viz/FlowPanel.tsx')
  check(
    'asset-page: FlowPanel prints a total only when every source (read and unread) shares one measure; otherwise it counts the sources and each row states its own measure',
    /const sameMeasure = new Set\(live\.map\(\(s\) => s\.measure\)\)\.size === 1 && gaps\.every\(\(g\) => g\.measure === live\[0\]\?\.measure\)/.test(flow) &&
      /\{sameMeasure && total > 0 \?/.test(flow) &&
      (flow.match(/fmtCompact\(total/g) ?? []).length === 1 &&
      /each in its own measure/.test(flow),
  )
  check(
    'asset-page: FlowPanel shows an unread source as a gap, never as zero',
    /s\.usd == null \? gapWords\(s\.gap\)/.test(flow) && /const live = sources\.filter\(\(s\) => s\.usd != null && s\.usd > 0\)/.test(flow),
  )
}

/** The production bundle carries no trace of the development wallet preview. */
export function assetPageBuildPins(check: Check, dir = path.join(ROOT, '.next/static')): void {
  if (!existsSync(dir)) {
    check('asset-page (build): .next/static is found', false, 'run from the folder that built the server')
    return
  }
  const hits: string[] = []
  let files = 0
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = path.join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(js|mjs|json|html|txt)$/.test(name)) {
        files++
        if (readFileSync(p, 'utf8').includes('previewWallet')) hits.push(path.relative(dir, p))
      }
    }
  }
  walk(dir)
  check(
    `asset-page (build): no file of the production bundle (${files} read) carries the "previewWallet" development preview`,
    files > 0 && hits.length === 0,
    hits.slice(0, 5).join(', '),
  )
}

if (process.argv[1]?.endsWith('asset-page-pins.ts')) {
  let failed = 0
  let n = 0
  const check: Check = (name, ok, extra) => {
    n++
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  }
  assetPagePins(check)
  if (!process.argv.includes('--pure')) assetPageBuildPins(check)
  console.log(failed ? `\n${failed} of ${n} asset-page pins failed` : `\nall ${n} asset-page pins green`)
  process.exit(failed ? 1 : 0)
}
