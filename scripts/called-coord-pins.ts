// Pins for squad called-it, the CONTRACT (2026-11-11): the pure rules in
// lib/called-it/spec that every lane builds on, the fixture, and the DDL.
// Wired into test-api.
//   npx tsx scripts/called-coord-pins.ts                 (npm run pins:called-coord)
//   BASE=http://localhost:PORT npx tsx scripts/called-coord-pins.ts
import { readFileSync } from 'node:fs'
import type { Candle } from '../lib/charts'
import { FIXTURE_HANDLE, FIXTURE_PROFILE, fixturePosts } from '../lib/called-it/fixture'
import {
  ADDED_MARK,
  DEAD_BAND,
  DELETED_NOTE,
  LABEL_CAVEAT,
  addedLine,
  coverageLine,
  fakeModeOn,
  fmtDay,
  isFakeXUserId,
  JUDGE_DAYS,
  GUEST_SCANS_PER_DAY,
  METHOD_LINE,
  SCAN_POST_CAP,
  MIN_CALL_CONVICTION,
  PICK_MAX,
  STANDING_NOT_VERIFIED,
  VERDICT_WORDS,
  barIndexAt,
  buildRecord,
  chartHref,
  fmtMove,
  impactOf,
  moveLine,
  movesFor,
  normalizeHandle,
  normalizeSide,
  pickCalls,
  postRefFromUrl,
  postTimeAgrees,
  quoteIsFromPost,
  recordHeadline,
  recordHref,
  snowflakeMs,
  standingVerified,
  tallyOf,
  verdictFor,
  type LabeledPost,
  type RecordResponse,
} from '../lib/called-it/spec'
import { additiveRefusal } from './run-ddl'
import { askDoorPillHidden } from '../lib/ask-door'
import { coverageOf } from '../lib/called-it/record'
import { allowanceFor, guestScansPerDay, maxScanCostUsd } from '../lib/called-it/budget'
import { buildSearchQueries } from '../lib/called-it/source/x-api'
import { MARKET_PROXIES, marketTermsFor } from '../lib/called-it/terms'
import { isCallLabel } from '../lib/called-it/scan'
import { systemPrompt, userPrompt } from '../lib/called-it/classify'

type Check = (name: string, ok: boolean, extra?: string) => void

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const DAY = 86_400
const NOW = Date.UTC(2026, 10, 11, 12)
const ASCII = /^[\x20-\x7e]*$/

/** 400 daily bars ending today; the close follows `f(day index)`. */
function bars(f: (i: number) => number, n = 400): Candle[] {
  const end = Math.floor(NOW / 1000 / DAY) * DAY
  return Array.from({ length: n }, (_, i) => {
    const c = f(i)
    return { t: end - (n - 1 - i) * DAY, o: c, h: c * 1.01, l: c * 0.99, c, v: 1 }
  })
}
const msAgo = (days: number, hour = 12) => Math.floor(NOW / 86_400_000) * 86_400_000 - days * 86_400_000 + hour * 3_600_000

export function calledCoordPins(check: Check): void {
  check(
    'called-it handle: @Name, name and a pasted profile link are one lowercase handle; a post link, another site, an x.com path that is not an account, 16 characters and punctuation are not handles',
    normalizeHandle('@CZ_Binance') === 'cz_binance' && normalizeHandle(' cz_binance ') === 'cz_binance' && normalizeHandle('https://x.com/CZ_Binance') === 'cz_binance' && normalizeHandle('twitter.com/jack/') === 'jack' &&
      normalizeHandle('https://x.com/jack/status/20') === null && normalizeHandle('https://evil.example/jack') === null && normalizeHandle('https://x.com.evil.example/jack') === null &&
      normalizeHandle('x.com/home') === null && normalizeHandle('i') === null && normalizeHandle('a'.repeat(16)) === null && normalizeHandle('jack; drop') === null && normalizeHandle('') === null && normalizeHandle(7) === null,
  )
  check(
    'called-it post link: x.com, twitter.com and mobile links (status or statuses, with a trailing path or query) and a bare id give the id; /i/status and /i/web/status carry no handle; any other host, a profile link and javascript: give nothing',
    postRefFromUrl('https://x.com/jack/status/20000')?.id === '20000' && postRefFromUrl('https://x.com/Jack/status/20000')?.handle === 'jack' &&
      postRefFromUrl('https://twitter.com/jack/statuses/1349149096909668363?s=20')?.id === '1349149096909668363' && postRefFromUrl('mobile.twitter.com/jack/status/1349149096909668363/photo/1')?.id === '1349149096909668363' &&
      postRefFromUrl('https://x.com/i/status/1349149096909668363')?.handle === null && postRefFromUrl('https://x.com/i/web/status/1349149096909668363')?.id === '1349149096909668363' && postRefFromUrl('1349149096909668363')?.handle === null &&
      postRefFromUrl('https://x.com.evil.example/jack/status/20000') === null && postRefFromUrl('https://evil.example/x.com/jack/status/20000') === null && postRefFromUrl('https://x.com/jack') === null && postRefFromUrl('javascript:alert(1)') === null && postRefFromUrl(null) === null,
  )
  check(
    "called-it id clock: a post id carries its own time (1349149096909668363 = 2021-01-13T00:19:45.338Z, measured); an id from before November 2010 carries none; X's time must agree with the id's within two seconds or the post is not plotted",
    new Date(snowflakeMs('1349149096909668363') ?? 0).toISOString() === '2021-01-13T00:19:45.338Z' && snowflakeMs('20') === null && snowflakeMs('20000') === null && snowflakeMs('nope') === null &&
      postTimeAgrees('1349149096909668363', Date.UTC(2021, 0, 13, 0, 19, 45)) && !postTimeAgrees('1349149096909668363', Date.UTC(2021, 0, 14)) && postTimeAgrees('20000', 0),
  )

  // A market that doubles in a straight line over the window, then one that halves.
  const up = bars((i) => 100 + i)
  const flat = bars(() => 100)
  const m = movesFor(up, msAgo(100), NOW)
  check(
    `called-it arithmetic: the price when posted is that day's daily close; ${JUDGE_DAYS} days later is the close of the bar that had opened by then; a horizon that has not elapsed is null, never a guess; a post older than the first bar has no moves at all`,
    !!m && m.priceAt === 100 + 299 && m.barTime === up[299].t && Math.abs((m.d30 ?? 0) - 30 / 399) < 1e-9 && Math.abs((m.d7 ?? 0) - 7 / 399) < 1e-9 && Math.abs((m.d90 ?? 0) - 90 / 399) < 1e-9 && Math.abs(m.now - 100 / 399) < 1e-9 &&
      movesFor(up, msAgo(20), NOW)?.d30 === null && movesFor(up, msAgo(20), NOW)?.d7 !== null && movesFor(up, msAgo(500), NOW) === null && movesFor([], NOW, NOW) === null &&
      barIndexAt(up, up[0].t * 1000 - 1) === -1 && barIndexAt(up, up[5].t * 1000) === 5 && barIndexAt(up, NOW + 1e9) === up.length - 1,
  )
  check(
    `called-it verdict: judged on the ${JUDGE_DAYS}-day move alone. A bull call is right from +${DEAD_BAND * 100}%, wrong from -${DEAD_BAND * 100}%, "no real move" between; a bear call mirrors it; under ${JUDGE_DAYS} days old it is open and shows the move so far`,
    verdictFor('bull', { d30: 0.031, now: -0.5 }).verdict === 'right' && verdictFor('bull', { d30: -0.03, now: 0.5 }).verdict === 'wrong' && verdictFor('bull', { d30: 0.029, now: 0 }).verdict === 'flat' &&
      verdictFor('bear', { d30: -0.2, now: 0.9 }).verdict === 'right' && verdictFor('bear', { d30: 0.2, now: -0.9 }).verdict === 'wrong' && verdictFor('bear', { d30: 0.2, now: -0.9 }).judgedPct === 0.2 &&
      verdictFor('bull', { d30: null, now: 0.4 }).verdict === 'open' && verdictFor('bull', { d30: null, now: 0.4 }).judgedPct === 0.4,
  )
  check(
    'called-it verdict: judged on the move as printed (one decimal of a percent), so a closed day served a few cents apart never changes the word. -3.011% and -2.967% both print -3.0% and both read wrong; +2.95% prints +3.0% and reads right; +2.94% prints +2.9% and reads flat; a bear call mirrors it; judgedPct stays the raw move',
    verdictFor('bull', { d30: -0.03011, now: 0 }).verdict === 'wrong' && verdictFor('bull', { d30: -0.02967, now: 0 }).verdict === 'wrong' && fmtMove(-0.03011) === fmtMove(-0.02967) &&
      verdictFor('bull', { d30: 0.0295, now: 0 }).verdict === 'right' && verdictFor('bull', { d30: 0.0294, now: 0 }).verdict === 'flat' && verdictFor('bull', { d30: -0.0294, now: 0 }).verdict === 'flat' &&
      verdictFor('bear', { d30: 0.02967, now: 0 }).verdict === 'wrong' && verdictFor('bear', { d30: -0.02967, now: 0 }).verdict === 'right' && verdictFor('bull', { d30: -0.02967, now: 0 }).judgedPct === -0.02967,
  )
  const imp = (conviction: 1 | 2 | 3, likes: number | null, judgedPct: number, verdict: 'right' | 'wrong' | 'flat' | 'open') => impactOf({ conviction, likes, judgedPct, verdict })
  check(
    'called-it impact: a hit and a miss of the same size weigh the same; surer words, more likes and a bigger move each weigh more; an open call weighs less than a judged one, a flat one least; a move past 100% is capped',
    imp(2, 500, 0.2, 'right') === imp(2, 500, -0.2, 'wrong') && imp(3, 500, 0.2, 'right') > imp(2, 500, 0.2, 'right') && imp(2, 50_000, 0.2, 'right') > imp(2, 500, 0.2, 'right') && imp(2, 500, 0.4, 'right') > imp(2, 500, 0.2, 'right') &&
      imp(2, 500, 0.2, 'open') < imp(2, 500, 0.2, 'right') && imp(2, 500, 0.2, 'flat') < imp(2, 500, 0.2, 'open') && imp(2, 500, 3, 'right') === imp(2, 500, 1, 'right') && imp(2, null, 0.2, 'right') > 0,
  )
  const c = (postId: string, day: number, impact: number, verdict: 'right' | 'wrong' | 'flat' | 'open') => ({ postId, barTime: day * DAY, impact, verdict })
  const wins = [c('1', 10, 9, 'right'), c('2', 40, 8, 'right'), c('3', 70, 7, 'right'), c('4', 100, 6, 'right'), c('5', 130, 5, 'right'), c('6', 160, 4, 'right'), c('7', 190, 3, 'right'), c('8', 220, 0.1, 'wrong')]
  check(
    `called-it picks: at most ${PICK_MAX} pins; the worst miss is on the plot even when ${PICK_MAX} hits outrank it (and the best hit when misses outrank it); two calls closer than the gap never both pin, the stronger one does; ids come back date ascending; the same input gives the same pins`,
    pickCalls(wins).length === PICK_MAX && pickCalls(wins).includes('8') && pickCalls(wins).includes('1') && !pickCalls(wins).includes('7') &&
      pickCalls(wins.map((w) => ({ ...w, verdict: w.verdict === 'right' ? ('wrong' as const) : ('right' as const) }))).includes('8') &&
      pickCalls([c('1', 10, 5, 'right'), c('2', 11, 9, 'right'), c('3', 60, 2, 'open')], { minGapSec: 5 * DAY }).join() === '2,3' &&
      pickCalls(wins).join() === [...pickCalls(wins)].sort((a, b) => Number(a) - Number(b)).join() && pickCalls(wins).join() === pickCalls([...wins].reverse()).join() && pickCalls([]).length === 0 && pickCalls(wins, { max: 2 }).join() === '1,8',
  )

  // The fixture through the one assembler, on a market that only rises.
  const posts = fixturePosts(NOW)
  const rec = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'btc', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts, candles: up, nowMs: NOW, scannedAt: NOW, postsRead: posts.length })
  const bullOnly = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'bull', profile: FIXTURE_PROFILE, verified: { at: NOW }, posts, candles: up, nowMs: NOW, scannedAt: NOW, postsRead: posts.length })
  check(
    'called-it record: the fixture has ten calls (the post that takes no side is not one), date ascending, six bull and four bear; on a market that only rises every judged bull call is right and every judged bear call is wrong; the two posts under 30 days old are open; the tally counts every call, the plot pins at most six and holds a hit and a miss',
    rec.symbol === 'BTC' && rec.calls.length === 10 && rec.tally.total === 10 && rec.bySide.bull.total === 6 && rec.bySide.bear.total === 4 && rec.calls.every((x, i, a) => i === 0 || a[i - 1].postedAt <= x.postedAt) &&
      rec.calls.filter((x) => x.verdict !== 'open').every((x) => (x.stance === 'bull' ? x.verdict === 'right' : x.verdict === 'wrong')) && rec.tally.open === 2 && rec.tally.right === 5 && rec.tally.wrong === 3 &&
      rec.calls.filter((x) => x.picked).length === PICK_MAX && rec.calls.some((x) => x.picked && x.verdict === 'right') && rec.calls.some((x) => x.picked && x.verdict === 'wrong') &&
      rec.calls.every((x) => x.url === null && x.priceAt > 0 && posts.find((p) => p.id === x.postId)?.text === x.text),
    JSON.stringify({ n: rec.calls.length, tally: rec.tally, bySide: rec.bySide }),
  )
  const tampered: LabeledPost[] = posts.map((p, i) => (i === 0 ? { ...p, label: { ...p.label, quote: 'words the post never said' } } : i === 1 ? { ...p, handle: 'somebody_else' } : i === 2 ? { ...p, postedAt: p.postedAt + 86_400_000 } : p))
  const guarded = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts: [...tampered, tampered[5]], candles: up, nowMs: NOW, scannedAt: NOW, postsRead: 11 })
  check(
    "called-it record guards: a label whose quote is not in the post is dropped; a post by another handle is dropped; a post whose time disagrees with its own id is dropped; the same post twice counts once; whitespace alone never fails a quote",
    guarded.calls.length === 7 && !guarded.calls.some((x) => [posts[0].id, posts[1].id, posts[2].id].includes(x.postId)) && quoteIsFromPost('Top  is\nin', 'Top is in. I sold everything today.') && !quoteIsFromPost('', 'x') && !quoteIsFromPost('to', 'Top is in') && !quoteIsFromPost(null, 'x'),
    String(guarded.calls.length),
  )
  const flatRec = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'bear', profile: FIXTURE_PROFILE, verified: null, posts, candles: flat, nowMs: NOW, scannedAt: NOW, postsRead: 11, pins: [posts[5].id, 'junk', posts[0].id, posts[5].id] })
  check(
    "called-it side and pins: the toggle filters the calls and the tally to one side while both sides' counts stay on the record; a URL's own pins replace the rule's (unknown ids, repeats and the other side's ids are ignored); on a market that never moves every judged call reads \"no real move\"",
    bullOnly.calls.every((x) => x.stance === 'bull') && bullOnly.tally.total === 6 && bullOnly.bySide.bear.total === 4 && flatRec.calls.length === 4 && flatRec.calls.filter((x) => x.picked).map((x) => x.postId).join() === posts[5].id &&
      flatRec.calls.filter((x) => x.verdict !== 'open').every((x) => x.verdict === 'flat') && normalizeSide('bull') === 'bull' && normalizeSide('BULL') === 'all' && normalizeSide(undefined) === 'all',
  )
  check(
    'called-it words: the headline counts every call in plain words and names the side when one is chosen; a plot of somebody else is "Not verified", the account itself "Verified"; moves print with an ASCII sign; every line is ASCII',
    rec.words.headline === '@pantessa_test on BTC: 10 calls, 5 called it, 3 missed, 2 too early to say.' && bullOnly.words.headline.startsWith('@pantessa_test, bullish on BTC: 6 calls, 5 called it') &&
      recordHeadline('a', 'ETH', 'bear', tallyOf([])) === '@a, bearish on ETH: no calls found in this window.' && recordHeadline('a', 'ETH', 'all', { total: 1, right: 0, wrong: 1, flat: 0, open: 0 }) === '@a on ETH: 1 call, 1 missed.' &&
      rec.words.standing === STANDING_NOT_VERIFIED && bullOnly.words.standing === standingVerified(FIXTURE_HANDLE) && fmtMove(0.2344) === '+23.4%' && fmtMove(-0.291) === '-29.1%' && fmtMove(0) === '0.0%' &&
      moveLine({ verdict: 'wrong', judgedPct: -0.291 }) === '-29.1% in 30 days' && moveLine({ verdict: 'open', judgedPct: 0.04 }) === '+4.0% so far' &&
      [rec.words.headline, rec.words.standing, METHOD_LINE, standingVerified('a'), ...Object.values(VERDICT_WORDS)].every((s) => ASCII.test(s)),
    rec.words.headline,
  )
  check(
    'called-it fixture: its handle is one the handle rule accepts (15 characters at most), so the endpoint, the pages and the harness can all ask for it by name',
    normalizeHandle(FIXTURE_HANDLE) === FIXTURE_HANDLE && normalizeHandle(`@${FIXTURE_HANDLE}`) === FIXTURE_HANDLE && FIXTURE_PROFILE.handle === FIXTURE_HANDLE,
    FIXTURE_HANDLE,
  )
  check(
    'called-it links: the share landing is /x/<handle>/<SYMBOL> and the live chart is /t/<SYMBOL>?x=<handle>; the default side is left out of both',
    recordHref('cz_binance', 'btc') === '/x/cz_binance/BTC' && recordHref('cz_binance', 'BTC', 'bear') === '/x/cz_binance/BTC?side=bear' && chartHref('cz_binance', 'btc') === '/t/BTC?x=cz_binance' && chartHref('cz_binance', 'BTC', 'bull') === '/t/BTC?x=cz_binance&side=bull',
  )
  // ── A remark is not a call (the first real scan, 2026-11-12) ──
  const remarks: LabeledPost[] = posts.map((p, i) => (i === 0 || i === 3 ? { ...p, label: { ...p.label, conviction: 1 as const } } : p))
  const bold = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts: remarks, candles: up, nowMs: NOW, scannedAt: NOW, postsRead: 11 })
  check(
    'called-it calls only: a label at conviction 1 is a remark, not a call. Two of ten labeled posts marked as remarks leave eight calls: the two are not listed, not counted, not pinned, and can never be a "missed"; a scan counts its own "calls found" by the same rule (the first scan of a small account said "Found 2 calls" beside a record that showed none)',
    MIN_CALL_CONVICTION === 2 && isCallLabel({ stance: 'bull', conviction: 2 }) && !isCallLabel({ stance: 'bull', conviction: 1 }) && !isCallLabel({ stance: 'none', conviction: 0 }) && bold.calls.length === 8 && bold.tally.total === 8 && !bold.calls.some((x) => x.postId === posts[0].id || x.postId === posts[3].id) && bold.calls.every((x) => x.conviction >= 2) && rec.calls.every((x) => x.conviction >= 2),
    String(bold.calls.length),
  )
  // ── What the first real scan taught the labeler (2026-11-12) ──
  const sys = systemPrompt()
  const asked = userPrompt([{ text: 'Top is in.', isReply: false }, { text: '@someone agreed, more over there', isReply: true }, { text: 'plain' }], 'BTC')
  check(
    'called-it labeler: a reply is marked in the request and the instructions say it counts only when its own words state the call in full (the labeler cannot see what it answers); a remark about the asset or about what the author holds or routinely does is conviction 1, not a call (re-pinned by squad scan-gtm, 2026-12-01: a holding, a habit and a disclosure are named); posts in any language are judged by meaning, unsure means none',
    asked.includes('[1] Top is in.') && asked.includes('[2] (reply) @someone agreed, more over there') && asked.includes('[3] plain') && !asked.includes('[1] (reply)') &&
      /marked \(reply\)/.test(sys) && /own words state the call in full/.test(sys) && /REMARK with no call/.test(sys) && /saying what they own or routinely do/.test(sys) && /A holding, a habit and a disclosure are conviction 1, never a call/.test(sys) && /any language/.test(sys) && /When unsure between 1 and 2, choose 1/.test(sys),
  )
  // ── What a scan may cost (2026-11-12: four real scans cost $2.22) ──
  const guestRefusal = allowanceFor({ requester: 'ip:aa', scansToday: 0, spentTodayUsd: 0, capUsd: 10, postCap: SCAN_POST_CAP, handle: 'jack', symbol: 'BTC' })
  check(
    // RE-PINNED 2026-12-08 (Nate: "Raise to 800"): it was 150 posts ($0.76), which a prolific account fills in five months.
    'called-it scan cost: a scan reads at most 800 posts ($4.01 with the profile read); the search never asks for replies or retweets; only BTC is searched with the generic market words; a guest cannot START a scan unless the server says so (a sign-in is asked for, in words, with somewhere to go) while a proven requester gets one free a day (RE-PINNED 2026-11-16 (scan answers): it was ten); fake mode keeps two for the harness and is off on Vercel',
    SCAN_POST_CAP === 800 && maxScanCostUsd(SCAN_POST_CAP) === 4.01 && buildSearchQueries('a', ['$BTC'])[0] === 'from:a -is:retweet -is:reply ($BTC)' &&
      [...MARKET_PROXIES].join() === 'BTC' && marketTermsFor('ETH').length === 0 && marketTermsFor('BTC').length > 0 &&
      GUEST_SCANS_PER_DAY === 0 && guestScansPerDay({}) === 0 && guestScansPerDay({ XCALLS_GUEST_SCANS: '5' }) === 5 && guestScansPerDay({ XCALLS_GUEST_SCANS: 'lots' }) === 0 && guestScansPerDay({ XCALLS_FAKE: '1' }) === 2 && guestScansPerDay({ XCALLS_FAKE: '1', VERCEL: '1' }) === 0,
    JSON.stringify(guestRefusal).slice(0, 200),
  )
  // ── Review R1: a pasted post is shown and marked, never counted ──
  const pasted: LabeledPost[] = posts.map((p, i) => (i === 1 || i === 3 ? { ...p, origin: 'added' as const } : p))
  const mixed = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts: pasted, candles: up, nowMs: NOW, scannedAt: NOW, postsRead: 11 })
  const pasteOnly = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: { at: NOW }, posts: posts.map((p) => ({ ...p, origin: 'added' as const })), candles: up, nowMs: NOW, scannedAt: null, postsRead: 0 })
  check(
    "called-it tally (review R1): the tally counts what the scan found. Two pasted posts among ten calls are listed and marked but the tally is eight; the rule never pins a pasted post while scanned calls exist; a record with NO scan has no tally at all (zero of everything), says so in its headline, has no coverage, and pins its pasted posts because there is nothing else to draw. Eight hand-picked posts can never read as \"8 calls, 8 missed\"",
    mixed.calls.length === 10 && mixed.added === 2 && mixed.tally.total === 8 && mixed.bySide.bull.total + mixed.bySide.bear.total === 8 && mixed.scanned && mixed.calls.filter((x) => x.origin === 'added').every((x) => !x.picked) &&
      mixed.words.headline.startsWith('@pantessa_test on BTC: 8 calls,') && mixed.words.added === '2 more posts were added by viewers. They are shown and not counted.' &&
      pasteOnly.calls.length === 10 && pasteOnly.added === 10 && pasteOnly.tally.total === 0 && pasteOnly.tally.right === 0 && pasteOnly.tally.wrong === 0 && !pasteOnly.scanned && pasteOnly.coverage === null && pasteOnly.words.coverage === null && pasteOnly.words.added === null &&
      pasteOnly.words.headline === '@pantessa_test on BTC: 10 posts added by a viewer. No scan yet, so no tally.' && pasteOnly.calls.some((x) => x.picked) && !/called it|missed/.test(pasteOnly.words.headline) &&
      recordHeadline('a', 'ETH', 'all', tallyOf([]), { scanned: false, added: 1 }) === '@a on ETH: 1 post added by a viewer. No scan yet, so no tally.' && addedLine(1) === '1 more post was added by viewers. It is shown and not counted.',
    `${mixed.tally.total}/${mixed.added} · ${pasteOnly.words.headline}`,
  )
  // ── Review R8: the record says what the scan read, not what the chart holds ──
  const capped = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts, candles: up, nowMs: NOW, scannedAt: NOW, postsRead: 400, coverage: { from: Date.UTC(2026, 7, 3), to: NOW, postsRead: 400, truncated: true } })
  check(
    'called-it coverage (review R8): a record carries what its scans read; a scan the cap ended early says how far back it got and that older posts were not read; with no coverage handed in it is the window and the posts read, not truncated; every line is ASCII',
    capped.words.coverage === 'Read the newest 400 matching posts, back to 3 Aug 2026. Older posts were not read.' && capped.coverage?.truncated === true &&
      coverageLine({ from: Date.UTC(2025, 10, 30), to: Date.UTC(2026, 10, 11), postsRead: 1, truncated: false }) === 'Read 1 matching post from 30 Nov 2025 to 11 Nov 2026.' && rec.coverage?.truncated === false && rec.coverage.postsRead === posts.length && rec.coverage.from === NOW - 365 * 86_400_000 &&
      fmtDay(Date.UTC(2026, 0, 1, 23, 59)) === '1 Jan 2026' && [capped.words.coverage ?? '', LABEL_CAVEAT, DELETED_NOTE, ADDED_MARK, addedLine(3)].every((x) => ASCII.test(x)) && /can be wrong/.test(LABEL_CAVEAT) && /model/.test(METHOD_LINE) && !/by its id/.test(METHOD_LINE),
    capped.words.coverage ?? '',
  )
  // ── The window is the scan's reach, not the chart's history (a stock's daily series holds five years) ──
  const fiveYears = bars((i) => 100 + i / 10, 1825)
  const onStock = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'AAPL', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts, candles: fiveYears, nowMs: NOW, scannedAt: NOW, postsRead: 11 })
  const oldPaste = buildRecord({ handle: FIXTURE_HANDLE, symbol: 'AAPL', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts: [...posts, { ...posts[0], id: '1349149096909668363', postedAt: Date.UTC(2021, 0, 13, 0, 19, 45), origin: 'added' as const }], candles: bars((i) => 100 + i / 10, 2200), nowMs: NOW, scannedAt: NOW, postsRead: 11 })
  check(
    "called-it window: on five years of daily bars the record's window is still the year a scan reaches, so pins are spaced against that year and the plot holds six of them (it held three when the spacing followed the chart's whole history); an older pasted post widens the window to hold it; the window never starts before the chart's first bar; the Ask pill stays off the share landing",
    onStock.window.from === NOW - 365 * 86_400_000 && onStock.calls.filter((x) => x.picked).length === PICK_MAX && onStock.coverage?.from === NOW - 365 * 86_400_000 &&
      oldPaste.window.from === Date.UTC(2021, 0, 13, 0, 19, 45) - 7 * 86_400_000 && oldPaste.calls.length === 11 && rec.window.from >= up[0].t * 1000 &&
      askDoorPillHidden('/x') && askDoorPillHidden('/x/cz_binance/BTC') && !askDoorPillHidden('/xyz') && !askDoorPillHidden('/t/BTC') && askDoorPillHidden('/dashboard'),
    `${onStock.calls.filter((x) => x.picked).length} pins · ${new Date(onStock.window.from).toISOString().slice(0, 10)}`,
  )
  // ── A hole inside the coverage is said (the fix lane's open question: an incremental scan that hit its cap) ──
  const D = 86_400_000
  const t0 = Date.UTC(2025, 10, 11)
  const whole = coverageOf([{ windowFrom: t0, windowTo: t0 + 200 * D, postsRead: 120, truncated: false, oldestPostAt: null }, { windowFrom: t0 + 200 * D - 3_600_000, windowTo: t0 + 365 * D, postsRead: 80, truncated: false, oldestPostAt: null }])
  const holed = coverageOf([{ windowFrom: t0, windowTo: t0 + 200 * D, postsRead: 120, truncated: false, oldestPostAt: null }, { windowFrom: t0 + 200 * D - 3_600_000, windowTo: t0 + 365 * D, postsRead: 400, truncated: true, oldestPostAt: t0 + 300 * D }])
  check(
    'called-it coverage gap: two scans that meet have no gap; when the later scan stopped at its cap before it reached where the first one ended, the record names the stretch nobody read, in words, and still reports the whole reach and the posts read',
    !!whole && whole.gap === undefined && whole.postsRead === 200 && !whole.truncated && !!holed && holed.gap?.from === t0 + 200 * D && holed.gap.to === t0 + 300 * D && holed.from === t0 && !holed.truncated && holed.postsRead === 520 &&
      coverageLine(holed) === 'Read 520 matching posts from 11 Nov 2025 to 11 Nov 2026. Posts between 30 May 2026 and 7 Sep 2026 were not read.' && coverageOf([]) === null && ASCII.test(coverageLine(holed)),
    holed ? coverageLine(holed) : 'null',
  )
  // ── Review R6: one fence for fake mode, and a fake claim is recognisable in the data ──
  check(
    'called-it fake mode (review R6): on only with XCALLS_FAKE=1 AND off every Vercel deployment (production and preview both set VERCEL); a user id written by the fake sign-in is recognisable as one',
    fakeModeOn({ XCALLS_FAKE: '1' }) && !fakeModeOn({}) && !fakeModeOn({ XCALLS_FAKE: '1', VERCEL: '1' }) && !fakeModeOn({ XCALLS_FAKE: '1', VERCEL: '1', VERCEL_ENV: 'preview' }) && !fakeModeOn({ XCALLS_FAKE: '1', VERCEL_ENV: 'production' }) && !fakeModeOn({ XCALLS_FAKE: 'true' }) &&
      isFakeXUserId('fake-pantessa_me') && !isFakeXUserId('44196397') && !isFakeXUserId(null) && !isFakeXUserId(undefined),
  )
  const ddl = read('prisma/ddl/2026-11-11-called-it.sql')
  const statements = ddl.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean)
  const schema = read('prisma/schema.prisma')
  check(
    'called-it DDL: sixteen statements (the four tables, then the review round\'s ledger columns), every one additive by the runner\'s own fence; the four tables are the four the schema maps',
    statements.length === 16 && statements.every((s) => additiveRefusal(s) === null) && ['x_handles', 'x_posts', 'x_calls', 'x_scans'].every((t) => ddl.includes(`CREATE TABLE IF NOT EXISTS ${t} (`) && schema.includes(`@@map("${t}")`)),
    statements.map((s) => additiveRefusal(s)).filter(Boolean).join(' | '),
  )
}

export async function calledCoordPinsServed(check: Check, BASE: string): Promise<void> {
  try {
    const get = async (qs: string) => {
      const r = await fetch(`${BASE}/api/x/record?${qs}`, { headers: { 'x-yf-internal-run': '1' } })
      return { status: r.status, body: (await r.json()) as RecordResponse }
    }
    const ok = await get(`handle=@${FIXTURE_HANDLE}&sym=btc`)
    const bear = await get(`handle=${FIXTURE_HANDLE}&sym=BTC&side=bear`)
    const bad = await get('handle=not%20a%20handle&sym=BTC')
    const rec = ok.body.status === 'ready' ? ok.body.record : null
    check(
      'called-it (served): the fixture handle answers a ready record on BTC judged on the real daily chart (ten calls, real prices, no link out to X, not verified); the bear toggle answers only bear calls; a string that is not a handle is refused by name with somewhere to go',
      ok.status === 200 && !!rec && rec.symbol === 'BTC' && rec.calls.length === 10 && rec.calls.every((c) => c.priceAt > 1000 && c.url === null) && rec.verified === null && rec.priceNow > 1000 &&
        bear.body.status === 'ready' && bear.body.record.calls.length === 4 && bear.body.record.calls.every((c) => c.stance === 'bear') && bad.status === 400 && bad.body.status === 'refused' && bad.body.next.length > 0,
      `${ok.status} ${ok.body.status} ${rec?.calls.length ?? '-'} · ${bad.status} ${bad.body.status}`,
    )
  } catch (err) {
    check('called-it (served): the server answered', false, err instanceof Error ? err.message : String(err))
  }
}

if (process.argv[1]?.endsWith('called-coord-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    calledCoordPins(check)
    if (process.env.BASE) await calledCoordPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} called-it contract pins failed` : `\nall ${n} called-it contract pins green${process.env.BASE ? '' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
