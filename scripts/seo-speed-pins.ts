// SEO pins, lane `speed` (squad seo, 2026-11-30): what keeps the asset pages
// and the home painting fast on a phone.
//
//   · TradingView's library is not asked for at hydration: the symbol page's
//     chart mount waits for the window's load event and an idle moment, and
//     the engine switch shows as soon as the choice is settled;
//   · the built-in chart engine (lightweight-charts, Depth, Tape, Heat, the
//     Wall) is its own chunk: a page that opens on the Advanced chart does not
//     download it, a page whose server draws it still preloads it;
//   · the fonts are self-hosted by next/font, with the family names the
//     stylesheets already use, and no Google Fonts stylesheet blocks the
//     first paint.
//
//   npx tsx scripts/seo-speed-pins.ts                              # the source half
//   BASE=http://localhost:4761 npx tsx scripts/seo-speed-pins.ts   # + the served half (`next start` of THIS build, never the dev server)
//
// The served half reads the HTML with no script run, plus the build's own
// chunk files in .next/static (so run it from the folder that built the server).

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

type Check = (name: string, ok: boolean, extra?: string) => void

const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a pin never passes on a sentence that describes the code. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

/** The families the old Google Fonts stylesheet served. */
const SERVED_BEFORE = ['Archivo', 'Fraunces', 'Geist', 'Geist Mono', 'Hanken Grotesk', 'Instrument Serif', 'Newsreader'] as const

function files(dir: string, exts: string[], out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, exts, out)
    else if (exts.some((e) => name.endsWith(e))) out.push(p)
  }
  return out
}

/** Every font stack the site's own stylesheets and components write (font-family values, --*font* variables, chart font constants). */
function fontStacks(): { file: string; stack: string[] }[] {
  const out: { file: string; stack: string[] }[] = []
  const og = /opengraph-image|twitter-image|\/og\/|og-brand/ // the share cards load their own font files into the image renderer
  for (const f of [...files('app', ['.css', '.ts', '.tsx']), ...files('components', ['.css', '.ts', '.tsx']), ...files('lib', ['.ts', '.tsx'])]) {
    if (og.test(f) || f.endsWith('app/fonts.ts')) continue
    const s = src(f)
    const re = /(?:font-family\s*:|--[\w-]*font[\w-]*\s*:|fontFamily\s*:|const (?:SANS|SERIF|MONO)\s*=)\s*([^;}\n]+)/g
    for (const m of s.matchAll(re)) {
      const stack = m[1]
        .replace(/var\(--[\w-]+,\s*/g, '')
        .split(',')
        .map((x) => x.trim().replace(/^["'`]+|["'`)]+$/g, '').trim())
        .filter(Boolean)
      out.push({ file: f, stack })
    }
  }
  return out
}

export function seoSpeedPins(check: Check) {
  const mount = src('components/markets/chart/ChartMount.tsx')
  const mountCode = code(mount)
  const adv = src('components/markets/chart/AdvancedChart.tsx')
  const page = src('components/markets/shell/SymbolPage.tsx')
  const layout = src('app/layout.tsx')
  const layoutCode = code(layout)
  const fonts = src('app/fonts.ts')
  const fontsCode = code(fonts)

  // ── the chart ──────────────────────────────────────────────────────────────
  check(
    'seo/speed (chart): the built-in engine is a next/dynamic chunk in the mount — no static import of MarketChart, its type import only',
    /const MarketChart = dynamic\(\(\) => import\('@\/components\/markets\/chart\/MarketChart'\)/.test(mountCode) &&
      !/^import MarketChart\b/m.test(mountCode) &&
      /^import type \{ ChartMarker \} from '@\/components\/markets\/chart\/MarketChart'/m.test(mountCode) &&
      /^import dynamic from 'next\/dynamic'/m.test(mountCode),
  )
  check(
    'seo/speed (chart): the dynamic engine shows a box that takes the chart\'s place while its chunk loads (no collapse, no jump)',
    /loading: \(\) => <div className="mkt-chart min-h-0 flex-1" aria-busy="true" \/>/.test(mountCode),
  )
  check(
    'seo/speed (chart): the library is armed only from afterFirstPaintIdle (window load, then an idle moment with a 2 s cap), and the wait is cancelled on unmount or a symbol change',
    /return afterFirstPaintIdle\(\(\) => setArmed\(true\)\)/.test(mountCode) &&
      (mountCode.match(/setArmed\(/g) ?? []).length === 1 &&
      /document\.readyState === 'complete'/.test(mountCode) &&
      /window\.addEventListener\('load', go, \{ once: true \}\)/.test(mountCode) &&
      /requestIdleCallback\(\(\) => !dead && fn\(\), \{ timeout: 2000 \}\)/.test(mountCode) &&
      /window\.removeEventListener\('load', go\)/.test(mountCode) &&
      /cancelIdleCallback\?\.\(idle\)/.test(mountCode),
  )
  check(
    'seo/speed (chart): the engine choice still settles at mount (the ?chart= and ?view= rules are unchanged), there is no engine switch and no stored choice, and the library waits for `armed`',
    /setEngine\(engineFor\(\{ built: true, pref: null, search: window\.location\.search, failed: advancedFailed \}\)\)/.test(mountCode) &&
      !mountCode.includes('Classic chart') && !mountCode.includes('tvx-engine') && !mountCode.includes('ENGINE_PREF_KEY') &&
      /armed=\{armed\}/.test(mountCode),
  )
  check(
    'seo/speed (chart): the Advanced chart still waits for `armed` before it loads the library, and the symbol page still mounts the chart with every deep-link prop',
    /if \(!armed \|\| !host \|\| !pair\) return/.test(adv) &&
      /<ChartMount symbol=\{sym\} height="fill" defaultTf=\{initialTf\} urlTf [^\n]*state=\{loadedState\}[^\n]*compare=\{vs\}[^\n]*advanced \/>/.test(page),
  )

  // ── the fonts ──────────────────────────────────────────────────────────────
  check(
    'seo/speed (fonts): the root layout links no Google Fonts stylesheet and opens no connection to Google\'s font hosts',
    !/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(layoutCode) && !/rel="stylesheet"/.test(layoutCode) && !/rel="preconnect"/.test(layoutCode),
  )
  check(
    'seo/speed (fonts): the font classes sit on <body>, never on <html> (the theme bootstrap owns <html>\'s classes)',
    /<body className=\{`text-white min-h-screen antialiased \$\{FONT_CLASSES\}`\}>/.test(layoutCode) && !/<html[^>]*className/.test(layoutCode) && /import \{ FONT_CLASSES \} from '\.\/fonts'/.test(layoutCode),
  )
  const loaded = new Set([...fontsCode.matchAll(/^const \w+ = (\w+)\(\{/gm)].map((m) => m[1].replace(/_/g, ' ')))
  check(
    'seo/speed (fonts): next/font self-hosts exactly the six families the site names — Fraunces, Geist, Geist Mono (the brand\'s), Archivo, Hanken Grotesk, Newsreader',
    ['Archivo', 'Fraunces', 'Geist', 'Geist Mono', 'Hanken Grotesk', 'Newsreader'].every((f) => loaded.has(f)) && loaded.size === 6 && /from 'next\/font\/google'/.test(fontsCode),
    [...loaded].join(', '),
  )
  check(
    'seo/speed (fonts): every family is swap (text paints at once in its fallback) and none is preloaded (nothing font-related competes with the first paint\'s bytes)',
    (fontsCode.match(/display: 'swap'/g) ?? []).length === 7 && (fontsCode.match(/preload: false/g) ?? []).length === 7 && (fontsCode.match(/^const \w+ = \w+\(\{/gm) ?? []).length === 7,
  )
  const stacks = fontStacks()
  const named = new Set(stacks.flatMap((s) => s.stack))
  const stillNamed = SERVED_BEFORE.filter((f) => named.has(f))
  const missing = stillNamed.filter((f) => f !== 'Instrument Serif' && !loaded.has(f))
  check(
    'seo/speed (fonts): every web family a stylesheet or component still names is self-hosted (grep of every font stack in app/, components/, lib/)',
    missing.length === 0 && stillNamed.length >= 6,
    missing.length ? `missing: ${missing.join(', ')}` : `named: ${stillNamed.join(', ')}`,
  )
  const instrumentLead = stacks.filter((s) => s.stack.includes('Instrument Serif') && !loaded.has(s.stack[0]))
  check(
    'seo/speed (fonts): Instrument Serif (dropped) is never the lead face of a stack — only a fallback behind a family that is loaded',
    instrumentLead.length === 0,
    instrumentLead.map((s) => s.file).join(', '),
  )
  const design = src('app/x402-design.css')
  check(
    'seo/speed (fonts): the CSS variable names and their families are unchanged (--font-sans Geist, --font-mono Geist Mono, --font-serif Newsreader, --font-display Archivo, --font-chat-display Fraunces, --font-chat-body Hanken Grotesk)',
    /--font-sans: 'Geist',/.test(design) && /--font-mono: 'Geist Mono',/.test(design) && /--font-serif: 'Newsreader',/.test(design) && /--font-display: 'Archivo',/.test(design) && /--font-chat-display: 'Fraunces',/.test(design) && /--font-chat-body: 'Hanken Grotesk',/.test(design),
  )
}

/** The served half: the HTML a phone gets, and the build's own files. */
export async function seoSpeedServedPins(check: Check, base: string) {
  const UA = 'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  const get = async (p: string) => {
    const r = await fetch(`${base}${p}`, { headers: { 'user-agent': UA, 'x-yf-internal-run': '1' } })
    return { status: r.status, html: await r.text() }
  }
  const btc = await get('/t/BTC')
  const nvdaClassic = await get('/t/NVDA?chart=classic')
  const home = await get('/')
  const story = await get('/story')
  check('seo/speed (served): /, /t/BTC, /t/NVDA?chart=classic and /story answer 200', [btc, nvdaClassic, home, story].every((r) => r.status === 200), [btc, nvdaClassic, home, story].map((r) => r.status).join(' '))

  for (const [name, r] of [['/', home], ['/t/BTC', btc]] as const) {
    check(`seo/speed (served ${name}): no Google Fonts stylesheet or preconnect in the document`, !/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(r.html))
  }
  // The @font-face rules ride the page's own CSS, same origin, with the plain family names.
  const cssHrefs = [...new Set([...btc.html.matchAll(/<link rel="stylesheet" href="([^"]+\.css)"/g)].map((m) => m[1]))]
  let faces = ''
  for (const href of cssHrefs) faces += await (await fetch(`${base}${href}`)).text()
  const families = ['Fraunces', 'Geist', 'Geist Mono', 'Archivo', 'Hanken Grotesk', 'Newsreader']
  const facesFor = (f: string) => [...faces.matchAll(/@font-face\{([^}]*)\}/g)].map((m) => m[1]).filter((b) => new RegExp(`font-family:(?:'|")?${f}(?:'|")?;`).test(b))
  const lost = families.filter((f) => facesFor(f).length === 0)
  check('seo/speed (served /t/BTC): the page\'s own CSS carries @font-face for all six families under their plain names', lost.length === 0, lost.length ? `no face for ${lost.join(', ')}` : `${cssHrefs.length} sheets`)
  const woff = /url\(([^)]+\.woff2)\)/.exec(facesFor('Geist Mono')[0] ?? '')?.[1]
  const woffUrl = woff ? new URL(woff.replace(/^["']|["']$/g, ''), `${base}${cssHrefs.find((h) => faces.includes(woff)) ?? '/_next/static/chunks/x.css'}`).toString() : null
  const woffRes = woffUrl ? await fetch(woffUrl) : null
  check('seo/speed (served): a font file is served from this origin as woff2', !!woffRes && woffRes.status === 200 && /font\/woff2/.test(woffRes.headers.get('content-type') ?? '') && !!woffUrl?.startsWith(base), woffUrl ?? 'no url')

  // The chart: the shell is still in the first HTML; the library is not.
  check(
    'seo/speed (served /t/BTC): the Advanced chart\'s shell and the TradingView credit are in the server HTML, and nothing in the document asks for the library',
    /data-engine="advanced"/.test(btc.html) && /data-tv-attribution/.test(btc.html) && !/charting_library/.test(btc.html),
  )
  check('seo/speed (served /t/NVDA?chart=classic): the page still renders its chart frame for the deep link', /class="tchart/.test(nvdaClassic.html) && /data-engine=/.test(nvdaClassic.html))

  const chunkDir = '.next/static/chunks'
  if (!existsSync(chunkDir)) {
    check('seo/speed (build): the built-in engine chunk is found in .next/static/chunks', false, 'run from the folder that built the server')
    return
  }
  const engineChunks = readdirSync(chunkDir).filter((f) => f.endsWith('.js') && /mkt-chart__engine/.test(readFileSync(join(chunkDir, f), 'utf8')))
  const refs = (html: string) => engineChunks.filter((c) => html.includes(c))
  check(
    'seo/speed (served): the symbol page (Advanced chart) does not ship the built-in engine\'s chunk; /story, whose hero the server draws with it, still preloads it',
    engineChunks.length > 0 && refs(btc.html).length === 0 && refs(story.html).length > 0,
    `engine chunks ${engineChunks.join(',')} · /t/BTC refs ${refs(btc.html).length} · /story refs ${refs(story.html).length}`,
  )
}

if (process.argv[1]?.endsWith('seo-speed-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    seoSpeedPins(check)
    if (process.env.BASE) await seoSpeedServedPins(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} seo/speed pins failed` : `\nall ${n} seo/speed pins green${process.env.BASE ? ' (source + served)' : ' (source half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
