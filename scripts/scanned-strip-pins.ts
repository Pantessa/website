// Pins for squad asset-page, lane `called` (2026-12-08): "Who called it on
// <SYM>", the scanned X accounts as one row under the symbol page's chart
// (components/markets/asset/ScannedStrip + the strip's rules in
// components/markets/community/called-board-rules).
//   npx tsx scripts/scanned-strip-pins.ts
//   BASE=http://localhost:PORT npx tsx scripts/scanned-strip-pins.ts
//
// What is pinned: a tally is always whole (a zero beside "missed" is printed,
// never left out; a record read in part says its scope), the order is the
// board's own, the press plots in place on the page's own address and never
// starts a scan, a failed read and a parked chart draw nothing, third-party
// text is never set as HTML, and the sheet is flat and the lane's own.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { STRIP_SHOWN, boardView, isOnChart, plotHref, stripCounts, stripEntries, stripNoneLine, stripPlotAddress, stripSpoken, stripStanding, stripTitle } from '../components/markets/community/called-board-rules'
import { VERDICT_WORDS } from '../lib/called-it/spec'
import type { BoardCall, BoardEntry } from '../lib/called-it/gtm'

type Check = (name: string, ok: boolean, extra?: string) => void

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const BEST = { postId: '1878000000000000001' } as BoardCall
const tally = (right: number, wrong: number, flat = 0, open = 0) => ({ total: right + wrong + flat + open, right, wrong, flat, open }) as BoardEntry['tally']

export function scannedStripPins(check: Check): void {
  const src = strip(read('components/markets/asset/ScannedStrip.tsx'))
  const css = strip(read('components/markets/asset/scanned-strip.css'))

  // ── The tally is whole ──
  const hitsOnly = stripCounts(tally(3, 0))
  check('scanned strip: a record with no miss still prints "0 missed" beside its hits', hitsOnly.length === 2 && hitsOnly[0].verdict === 'right' && hitsOnly[0].n === 3 && hitsOnly[1].verdict === 'wrong' && hitsOnly[1].n === 0, JSON.stringify(hitsOnly))
  const missOnly = stripCounts(tally(0, 4))
  check('scanned strip: a record with no hit prints "0 called it" beside its misses', missOnly[0].verdict === 'right' && missOnly[0].n === 0 && missOnly[1].n === 4, JSON.stringify(missOnly))
  const full = stripCounts(tally(34, 26, 1, 2))
  check('scanned strip: every verdict the scan counted is printed, in the bar\'s order', full.map((c) => `${c.verdict}${c.n}`).join(' ') === 'right34 wrong26 flat1 open2', JSON.stringify(full))
  check('scanned strip: the counts printed always add up to the total', [tally(3, 0), tally(0, 4), tally(34, 26, 1, 2), tally(0, 0, 0, 5)].every((t) => stripCounts(t).reduce((n, c) => n + c.n, 0) === t.total))
  check('scanned strip: the spoken tally names the total and the contract\'s own words', stripSpoken(tally(2, 1), VERDICT_WORDS) === '3 calls: 2 called it, 1 missed' && stripSpoken(tally(1, 0), VERDICT_WORDS) === '1 call: 1 called it, 0 missed', stripSpoken(tally(2, 1), VERDICT_WORDS))
  check('scanned strip: the cell draws the kit\'s bar over the WHOLE tally and the counts from stripCounts', /<ScoreBar counts=\{e\.tally\}/.test(src) && /stripCounts\(e\.tally\)\.map/.test(src) && /e\.tally\.total/.test(src))
  check('scanned strip: a record read in part says its scope beside the counts', /headlineScope\(e\.headline\)/.test(src) && /scope \? `, \$\{scope\}` : ''/.test(src))
  check('scanned strip: no cell is led by one call, a hit rate or a percent', !/hitRate|highlightOf|\.worst|%\s*</.test(src))

  // ── Order and cap ──
  const many = Array.from({ length: STRIP_SHOWN + 3 }, (_, i) => i)
  check('scanned strip: the order is the board\'s own and the cap says how many wait', stripEntries(many, false).shown.join() === many.slice(0, STRIP_SHOWN).join() && stripEntries(many, false).hidden === 3 && stripEntries(many, true).shown.length === many.length && stripEntries(many, true).hidden === 0)
  check('scanned strip: nothing is sorted or filtered in the component', !/\.sort\(|\.filter\(/.test(src))

  // ── The press ──
  const e = { handle: 'someone', symbol: 'BTC', best: BEST }
  check('scanned strip: the in-place press lands where the link does', stripPlotAddress(e, '/t/BTC', '') === plotHref(e), stripPlotAddress(e, '/t/BTC', ''))
  check('scanned strip: the press replaces a plot already in the address and keeps the other keys', stripPlotAddress({ ...e, best: null }, '/t/BTC', '?tf=4h&x=other&side=bear&pins=11111,22222&call=1878000000000000009&vs=ETH') === '/t/BTC?tf=4h&vs=ETH&x=someone', stripPlotAddress({ ...e, best: null }, '/t/BTC', '?tf=4h&x=other&side=bear&pins=11111,22222&call=1878000000000000009&vs=ETH'))
  check('scanned strip: the account on the chart is matched without case, and nobody is when nothing is plotted', isOnChart({ handle: 'SomeOne' }, 'someone') && !isOnChart({ handle: 'someone' }, null) && !isOnChart({ handle: 'someone' }, 'other'))
  check('scanned strip: a cell\'s press goes through the address (the reader that never scans), not through the door\'s plotHandle', /function Cell[\s\S]*pushState\(null, '', stripPlotAddress\(/.test(src) && /new PopStateEvent\('popstate', \{ state: null \}\)/.test(src) && !/function Cell[\s\S]*(plotHandle|\.scan\(|\/api\/x\/scan)/.test(src))
  check('scanned strip: it never calls the scan route itself', !/api\/x\/scan|\.scan\(/.test(src))
  check('scanned strip: a modified click (new tab) is left to the link', /ev\.metaKey \|\| ev\.ctrlKey/.test(src) && /href=\{plotHref\(e\)\}/.test(src))

  // ── States ──
  check('scanned strip: a failed read draws nothing; no accounts is the one line', boardView('error') === 'hidden' && boardView({ entries: [], failed: true }) === 'hidden' && boardView({ entries: [], failed: false }) === 'none' && /if \(view === 'hidden'\) return null/.test(src))
  check('scanned strip: a parked chart parks the strip', /if \(parked\) return null/.test(src))
  check('scanned strip: the first HTML is the held line (no data before mount)', /useState<Read>\('loading'\)/.test(src) && /scn--wait/.test(src) && !/window\.|document\./.test(src.slice(0, src.indexOf('function Cell')).replace(/useEffect\([\s\S]*?\n  \}, \[[^\]]*\]\)/g, '')))
  check('scanned strip: the words', stripTitle('BTC') === 'Who called it on BTC' && stripNoneLine('SOL') === 'No X account has been plotted on SOL yet.' && /Not verified unless marked/.test(stripStanding) && !/—/.test(stripTitle('BTC') + stripNoneLine('SOL') + stripStanding))
  check('scanned strip: the standing line and the key to the marks are always drawn with the row', /\{stripStanding\}/.test(src) && /KEY\.map/.test(src) && /VERDICT_WORDS\[v\]/.test(src) && /e\.verified && /.test(src))

  // ── Safety and the look ──
  check('scanned strip: third-party text is never set as HTML', !/dangerouslySetInnerHTML/.test(src))
  check('scanned strip: an avatar only from the board\'s own rule, sent without a referrer', /avatarSrc\(e\.avatarUrl\)/.test(src) && /referrerPolicy="no-referrer"/.test(src))
  const classes = (css.match(/\.[a-z][\w-]*/g) ?? []).filter((c) => !/^\.scn(-|_|$)/.test(c) && !/^\.\d/.test(c))
  check('scanned strip: every class in the sheet is the lane\'s own (.scn)', classes.length === 0, [...new Set(classes)].join(' '))
  check('scanned strip: the sheet is flat (no gradient, shadow, blur or glow)', !/gradient|box-shadow|text-shadow|blur\(|drop-shadow/.test(css))
  const radii = css.match(/border-radius:\s*[^;]+/g) ?? []
  // Two avatars: a cell's face, and the faces stacked on the "see more" end. Nothing else is round.
  check('scanned strip: the only round things are avatars', radii.length === 2 && /\.scn-cell__avatar \{[^}]*border-radius: 50%/.test(css) && /\.scn-more__face \{[^}]*border-radius: 50%/.test(css), radii.join(' | '))
  check('scanned strip: green and red are never the sheet\'s own decoration', !/var\(--sell\)|var\(--mk-down|var\(--hot\)/.test(css) && (css.match(/var\(--up\)/g) ?? []).length === 2 && /\.scn-cell__verified \{[^}]*var\(--up\)[^}]*var\(--up\)/.test(css))
}

export async function scannedStripPinsServed(check: Check, base: string): Promise<void> {
  try {
    const h = { headers: { 'x-yf-internal-run': '1' } }
    const r = await fetch(`${base}/api/x/board?sym=ETH`, h)
    const d = (await r.json()) as { entries?: BoardEntry[]; failed?: boolean }
    const es = d.entries ?? []
    check('scanned strip (served): the board for ETH answers', r.ok && Array.isArray(d.entries), `${r.status}`)
    check('scanned strip (served): every entry\'s counts add up to its total', es.every((e) => stripCounts(e.tally).reduce((n, c) => n + c.n, 0) === e.tally.total))
    check('scanned strip (served): every press stays on /t/ETH', es.every((e) => stripPlotAddress(e, '/t/ETH', '').startsWith('/t/ETH?x=')))
    const page = await fetch(`${base}/t/ETH`, h)
    const html = await page.text()
    check('scanned strip (served): the page\'s first HTML holds the line and no account', page.ok && /data-scanned="loading"/.test(html) && !/class="scn-cell"/.test(html), `${page.status}`)
  } catch (e) {
    check('scanned strip (served): the server answered', false, (e as Error).message)
  }
}

if (process.argv[1]?.endsWith('scanned-strip-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    scannedStripPins(check)
    if (process.env.BASE) await scannedStripPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} scanned strip pins failed` : `\nall ${n} scanned strip pins green${process.env.BASE ? '' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
