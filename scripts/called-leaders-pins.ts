// Pins for the Called it leaderboard (2026-12-04): lib/called-it/leaders'
// pure rules, the two pages' source, and the served pages. Wired into test-api.
//   npx tsx scripts/called-leaders-pins.ts            (npm run pins:called-leaders)
//   BASE=http://localhost:PORT npx tsx scripts/called-leaders-pins.ts
import { readFileSync } from 'node:fs'
import { MIN_JUDGED } from '../lib/called-it/gtm'
import { LEADERBOARD_PATH, TOP_SHOWN, leaderHref, leadersOf, scoreOf } from '../lib/called-it/leaders'

type Check = (name: string, ok: boolean, extra?: string) => void
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const t = (right: number, wrong: number, flat = 0, open = 0) => ({ total: right + wrong + flat + open, right, wrong, flat, open })
const e = (handle: string, symbol: string, tally: ReturnType<typeof t>, followers: number | null = 10_000, verified = false, scannedAt = 1) => ({ handle, symbol, name: null, avatarUrl: null, followers, verified, scannedAt, tally })

export function calledLeadersPins(check: Check): void {
  check(
    `called-leaders (score): no score under ${MIN_JUDGED} judged calls (flat and open calls are not judged); a short perfect record does not outrank a long good one; every miss lowers it; it stays inside 0 and 100`,
    scoreOf(t(2, 0)) === null && scoreOf(t(2, 0, 5, 5)) === null && scoreOf(t(3, 0)) === 44 && scoreOf(t(15, 5)) === 53 && scoreOf(t(15, 5))! > scoreOf(t(3, 0))! && scoreOf(t(15, 6))! < scoreOf(t(15, 5))! && scoreOf(t(0, 9)) === 0 && scoreOf(t(400, 0))! <= 100,
    `${scoreOf(t(3, 0))} ${scoreOf(t(15, 5))} ${scoreOf(t(0, 9))}`,
  )
  const board = leadersOf([
    e('short', 'BTC', t(3, 0)),
    e('long', 'ETH', t(8, 3, 2, 1), 5_000, false, 5),
    e('long', 'BTC', t(7, 2), 9_000, true, 9),
    e('long', 'BTC', t(50, 0)),
    e('new', 'SOL', t(1, 1, 0, 4)),
    e('tie_b', 'BTC', t(3, 0), 20_000),
    e('quiet', 'ETH', t(0, 0, 1, 0)),
  ])
  const long = board.ranked.find((r) => r.handle === 'long')
  check(
    'called-leaders (rows): one row is one account across its markets, its tally the sum of its records\' own (a market listed twice is counted once); it is verified when any record is, wears the newest scan and names its markets, the most calls first',
    !!long && long.tally.total === 23 && long.tally.right === 15 && long.tally.wrong === 5 && long.hitRate === '15 of 20 judged calls' && long.score === 53 && long.verified && long.scannedAt === 9 && long.followers === 9_000 && long.markets.map((m) => m.symbol).join() === 'ETH,BTC',
    JSON.stringify(long),
  )
  check(
    'called-leaders (order): ranked by score, a tie by more followers then the handle; places count from 1; an account with too few judged calls has no place and no score and is listed apart, the most calls first',
    board.ranked.map((r) => `${r.rank}${r.handle}`).join() === '1long,2tie_b,3short' && board.unranked.map((r) => r.handle).join() === 'new,quiet' && board.unranked.every((r) => r.rank === null && r.score === null && r.hitRate === null),
    board.ranked.map((r) => `${r.rank}${r.handle}`).join() + ' / ' + board.unranked.map((r) => r.handle).join(),
  )
  check('called-leaders (addresses): the board lives at /x/leaderboard, /x shows eight, a row opens the account\'s own page', LEADERBOARD_PATH === '/x/leaderboard' && TOP_SHOWN === 8 && leaderHref('defi_dad') === '/x/defi_dad')

  const row = read('app/x/_lib/leaders.tsx')
  const door = read('app/x/page.tsx')
  const page = read('app/x/leaderboard/page.tsx')
  const css = read('components/called/called-leaders.css').replace(/\/\*[\s\S]*?\*\//g, '')
  check(
    'called-leaders (source): a row prints its score beside the judged count and the whole tally bar (misses on it), and an unscored row says "not ranked yet"; the row sets no inner HTML',
    /row\.hitRate/.test(row) && /<ScoreBar counts=\{row\.tally\}/.test(row) && /not ranked yet/.test(row) && !/dangerouslySetInnerHTML/.test(row),
  )
  check(
    'called-leaders (source): /x draws "Top scores" after "Recently scanned" and before "How it works", only when somebody is ranked, cut to TOP_SHOWN, with the way to the full board',
    door.indexOf('aria-label="Recently scanned"') < door.indexOf('aria-label="Top scores"') && door.indexOf('aria-label="Top scores"') < door.indexOf('aria-label="How it works"') && /leaders\.ranked\.slice\(0, TOP_SHOWN\)/.test(door) && /top\.length > 0 &&/.test(door) && /href=\{LEADERBOARD_PATH\}/.test(door),
  )
  check(
    'called-leaders (source): the board page is cached, goes through lib/page-meta, says how the score is made and that it is not advice, and is in the sitemap; the sheet is flat (no gradient, shadow is the focus ring alone, no radius)',
    /export const revalidate = 300/.test(page) && /from '@\/lib\/page-meta'/.test(page) && /How the score works/.test(page) && /not advice/.test(page) && /page\('\/x\/leaderboard'/.test(read('lib/seo-urls.ts')) && !/gradient|border-radius|text-shadow/.test(css) && (css.match(/box-shadow/g) ?? []).length === 1,
  )
}

export async function calledLeadersPinsServed(check: Check, base: string): Promise<void> {
  try {
    const res = await fetch(`${base}${LEADERBOARD_PATH}`)
    const html = await res.text()
    const ranked = Number(/data-xrc="leaderboard" data-ranked="(\d+)"/.exec(html)?.[1] ?? NaN)
    const rows = (html.match(/class="xld-row"/g) ?? []).length
    check(
      'called-leaders (served): /x/leaderboard answers the board (its own h1, a row per ranked account or the empty line in words, how the score works), never the account page of a handle named "leaderboard"',
      res.status === 200 && /Who calls it best\./.test(html) && /How the score works/.test(html) && Number.isFinite(ranked) && rows >= ranked && (ranked > 0 || /Nobody is ranked yet|did not load just now/.test(html)),
      `${res.status} ranked=${ranked} rows=${rows}`,
    )
    const doorHtml = await (await fetch(`${base}/x`)).text()
    const strip = /aria-label="Top scores"[\s\S]*?<\/section>/.exec(doorHtml)?.[0] ?? ''
    const shown = (strip.match(/class="xld-row"/g) ?? []).length
    check(
      'called-leaders (served): /x shows at most eight top scores with the link to the full board, and no strip at all when nobody is ranked',
      strip ? shown > 0 && shown <= TOP_SHOWN && strip.includes(`href="${LEADERBOARD_PATH}"`) : !doorHtml.includes('xld-row'),
      `strip=${!!strip} shown=${shown}`,
    )
  } catch (err) {
    check('called-leaders (served): the server answered', false, err instanceof Error ? err.message : String(err))
  }
}

if (process.argv[1]?.endsWith('called-leaders-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    calledLeadersPins(check)
    if (process.env.BASE) await calledLeadersPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} called-leaders pins failed` : `\nall ${n} called-leaders pins green${process.env.BASE ? '' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
