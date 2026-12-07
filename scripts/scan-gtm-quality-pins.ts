// Pins for squad scan-gtm, lane QUALITY (2026-12-01): what a Called it record shows is true.
// Five things were found on live records; each has pins here that were red on the tree before its fix.
//   1. an asset id from X's API ("ethereum:native") showing where the post said "$ETH";
//   2. a habit ("I DCA weekly") quoted as a call;
//   3. a tally from a partial read standing as the account's whole record;
//   4. a record on a market with almost no price history saying nothing about it;
//   5. stocks: weekends, holidays, after hours, the feed's first candle, and a close that is not final yet.
// Pure: no server, no database, no model, no network.
//   npx tsx scripts/scan-gtm-quality-pins.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Candle } from '@/lib/charts'
import { carriesAssetId, postWords } from '@/lib/called-it/clean'
import { postForPrompt, readAnswer, systemPrompt } from '@/lib/called-it/classify'
import { callDescription, headlineParts, headlineTally, splitQuote } from '@/lib/called-it/card-layout'
import { hitRateWords, type BoardEntry } from '@/lib/called-it/gtm'
import { outreachKit, tallyWords, xWeight } from '@/lib/called-it/outreach'
import { readRecord, type RecordDeps } from '@/lib/called-it/record'
import * as Share from '@/lib/share-posts'
import { CALLED_POST_MAX } from '@/lib/share-posts'
import { profileLine, rateSentence } from '@/app/x/_lib/profile-rules'
import {
  JUDGE_DAYS,
  METHOD_LINE,
  MIN_CALL_CONVICTION,
  MIN_HISTORY_CANDLES,
  SETTLE_DAYS,
  TWITTER_EPOCH_MS,
  barIndexAt,
  buildRecord,
  coverageLine,
  headlineScope,
  historyLine,
  historyTooThin,
  movesFor,
  partialLine,
  partialScope,
  quoteIsFromPost,
  recordHeadline,
  shownQuote,
  type CalledTally,
  type Coverage,
  type LabeledPost,
  type XProfile,
} from '@/lib/called-it/spec'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const DAY = 86_400_000
const HOUR = 3_600_000
const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min)

const H = 'somebody'
const PROFILE: XProfile = { handle: H, name: 'Somebody', avatarUrl: null, followers: 9000, blue: false, xUserId: '42' }
/** A post id whose own clock says `ms` (spec postTimeAgrees holds a post to it). */
const idAt = (ms: number, n = 0) => ((BigInt(ms - TWITTER_EPOCH_MS) << BigInt(22)) + BigInt(n)).toString()
let seq = 0
function post(ms: number, text: string, label: { stance?: 'bull' | 'bear'; conviction?: 1 | 2 | 3; quote: string }, origin: 'scan' | 'added' = 'scan'): LabeledPost {
  return { id: idAt(ms, ++seq), handle: H, text, postedAt: ms, likes: 50, replies: 3, reposts: 5, isReply: false, source: 'x-api', label: { stance: label.stance ?? 'bull', conviction: label.conviction ?? 2, quote: label.quote }, origin }
}

/** Every day, midnight UTC (a market that never closes). `close(i)` is the day's close. */
function everyDay(fromMs: number, days: number, close: (i: number) => number = () => 100): Candle[] {
  return Array.from({ length: days }, (_, i) => {
    const c = close(i)
    return { t: (fromMs + i * DAY) / 1000, o: c, h: c, l: c, c, v: 1 }
  })
}

/** US market holidays inside the pinned calendar (2026): the session is closed, so the feed has no bar. */
const HOLIDAYS = new Set([utc(2026, 7, 3), utc(2026, 9, 7), utc(2026, 11, 26), utc(2026, 12, 25)])
/**
 * A stock's daily bars on the real 2026 calendar: Monday to Friday, no bar on a holiday. `stampHour` is where the
 * feed stamps a day's bar: 0 for the first feed (midnight UTC), 13.5 for the fallback (the session's open). The
 * close of a day is its day of the month plus 100 times its month, so a pin can name the close it expects.
 */
function stockDays(fromMs: number, toMs: number, stampHour = 0): Candle[] {
  const out: Candle[] = []
  for (let day = fromMs; day <= toMs; day += DAY) {
    const dow = new Date(day).getUTCDay()
    if (dow === 0 || dow === 6 || HOLIDAYS.has(day)) continue
    const c = closeOf(day)
    out.push({ t: (day + stampHour * HOUR) / 1000, o: c, h: c, l: c, c, v: 1 })
  }
  return out
}
const closeOf = (dayMs: number) => (new Date(dayMs).getUTCMonth() + 1) * 100 + new Date(dayMs).getUTCDate()

function record(posts: LabeledPost[], candles: Candle[], nowMs: number, extra: { coverage?: Coverage | null; symbol?: string; side?: 'all' | 'bull' | 'bear' } = {}) {
  return buildRecord({ handle: H, symbol: extra.symbol ?? 'ETH', side: extra.side ?? 'all', profile: PROFILE, verified: null, posts, candles, nowMs, scannedAt: nowMs - HOUR, postsRead: posts.length, coverage: extra.coverage })
}

export function scanGtmQualityPins(check: Check): void {
  // ── 1. An asset id is never shown where the post said a cashtag ──────────
  {
    const raw = 'Never been an easier time to buy.\n\nHigher ethereum:native soon'
    check(
      'quality 1: postWords reads an asset id X\'s API wrote in a cashtag\'s place as the cashtag (ethereum:native → $ETH, bitcoin:native → $BTC), in place, and changes nothing else',
      postWords(raw) === 'Never been an easier time to buy.\n\nHigher $ETH soon' && postWords('bitcoin:native is back above the 50W MA, zcash:native too') === '$BTC is back above the 50W MA, $ZEC too' && postWords('Plain words: nothing here, $ETH stays') === 'Plain words: nothing here, $ETH stays' && postWords(postWords(raw)) === postWords(raw),
      postWords(raw),
    )
    const contract = 'Just bought ethereum:0x232ce3bd40fcd6f80f3d55a522d03f25df784ee2 here'
    check(
      'quality 1: an id postWords cannot name is never guessed at (a contract address, an unknown coin), and a link or a word with a colon is not an id',
      postWords(contract) === contract && postWords('unknowncoin:native up') === 'unknowncoin:native up' && carriesAssetId(contract) && !carriesAssetId('Higher ethereum:native soon') && postWords('see https://example.com/ethereum:native and note:native') === 'see https://example.com/ethereum:native and note:native' && postWords('constructor:native') === 'constructor:native',
      postWords('see https://example.com/ethereum:native and note:native'),
    )
    check(
      'quality 1: the quote check reads both sides as the post\'s reader does: a label stored with the id and a label that quotes "$ETH" both match the post X returned with the id; a span the post never had still fails',
      quoteIsFromPost('Higher ethereum:native soon', raw) && quoteIsFromPost('Higher $ETH soon', raw) && !quoteIsFromPost('Lower $ETH soon', raw) && !quoteIsFromPost('Higher $BTC soon', raw),
    )
    const now = utc(2026, 12, 1, 12)
    const candles = everyDay(utc(2025, 10, 1), 427)
    const stored = [
      post(utc(2026, 9, 2, 10), 'It is a gift to be able to buy at these lows\n\nHigher ethereum:native soon', { quote: 'Higher ethereum:native soon' }),
      post(utc(2026, 9, 6, 10), 'Brilliant breakdown below, long all ethereum:native', { quote: 'long all ethereum:native' }),
      post(utc(2026, 9, 14, 10), 'Opened ethereum:native call spread, staying long', { conviction: 3, quote: 'Opened ethereum:native call spread' }),
      post(utc(2026, 9, 20, 10), 'Doomer headline. Just bought ethereum:0x232ce3bd40fcd6f80f3d55a522d03f25df784ee2 here', { conviction: 3, quote: 'Just bought ethereum:0x232ce3bd40fcd6f80f3d55a522d03f25df784ee2' }),
      post(utc(2026, 9, 21, 10), 'Loading up now, kinetiq:native', { quote: 'kinetiq:native' }),
    ]
    const rec = record(stored, candles, now)
    const quotes = rec.calls.map((c) => c.quote)
    check(
      'quality 1: a record built from rows stored with the id shows the post\'s own words: "Higher $ETH soon", "long all $ETH", "Opened $ETH call spread", in the quote and in the post alike',
      quotes[0] === 'Higher $ETH soon' && quotes[1] === 'long all $ETH' && quotes[2] === 'Opened $ETH call spread' && rec.calls[0].text.endsWith('Higher $ETH soon') && !rec.calls.slice(0, 3).some((c) => /:native/.test(c.text + c.quote)),
      JSON.stringify(quotes),
    )
    check(
      'quality 1: no quote a record shows carries an asset id, and every quote shown is a span of the post as shown (a stored span around an id it cannot name is cut to its plain words, or shown as nothing)',
      rec.calls.every((c) => !carriesAssetId(c.quote) && !/0x[0-9a-f]{40}|:native/i.test(c.quote) && (c.quote === '' || splitQuote(c.text, c.quote) !== null)) && quotes[3] === 'Just bought' && quotes[4] === '',
      JSON.stringify(quotes),
    )
    check('quality 1: what is shown never decides what is counted: all five stored calls are still on the record and in its tally', rec.calls.length === 5 && rec.tally.total === 5, JSON.stringify(rec.tally))
    check('quality 1: shownQuote refuses a span that is not in the post as shown', shownQuote('to the moon', 'Higher $ETH soon') === '' && shownQuote('Higher ethereum:native soon', 'Higher $ETH soon') === 'Higher $ETH soon')
    // The labeler reads the cashtag, so the span it quotes is the post's own words from now on.
    const prompted = postForPrompt(raw)
    const read = readAnswer('[{"i":1,"stance":"bull","conviction":2,"quote":"Higher $ETH soon","target":null}]', [{ id: '1', text: raw }])
    check(
      'quality 1: the labeler is shown "$ETH" (never the id), and a label that quotes "$ETH" is kept for a post X returned with the id',
      prompted.includes('Higher $ETH soon') && !prompted.includes('ethereum:native') && read?.[0].label.stance === 'bull' && read?.[0].label.quote === 'Higher $ETH soon',
      `${prompted} | ${JSON.stringify(read)}`,
    )
  }

  // ── 2. A habit, a holding and a disclosure are not calls ────────────────
  {
    const sys = systemPrompt()
    check(
      'quality 2: the labeler\'s rules name a holding, a habit and a disclosure as conviction 1 (a remark), with "I DCA weekly" as the example, and tell it to quote the words that make a call, never the habit',
      /A holding, a habit and a disclosure are conviction 1, never a call/.test(sys) && sys.includes('"I DCA weekly"') && sys.includes('"I am long"') && sys.includes('"disclosure: I own this"') && /quote THOSE words, never the holding or the habit/.test(sys),
    )
    check('quality 2: one trade just made is still a call ("just bought"); the rule that only a call counts is unchanged (MIN_CALL_CONVICTION 2)', sys.includes('one trade they say they just made ("just bought"') && MIN_CALL_CONVICTION === 2 && /When unsure between 1 and 2, choose 1/.test(sys))
    const now = utc(2026, 12, 1, 12)
    const habit = post(utc(2026, 10, 27, 10), 'I DCA weekly into BTC + ETH', { conviction: 1, quote: 'I DCA weekly into BTC + ETH' })
    const rec = record([habit], everyDay(utc(2025, 10, 1), 427), now)
    check('quality 2: a habit labeled as a remark is never on a record: not shown, not counted, not a miss', rec.calls.length === 0 && rec.tally.total === 0 && rec.tally.wrong === 0)
    // What the new rules answered on the real post (2026-12-02, two passes, same answer both times): the post is still a call,
    // for its OTHER words ("it's time to buy"), and the record quotes those words, around ids X wrote that nobody can name.
    const mixed = "I'm shopping for tokens to long for 12 months.\n\nThe rise of 🐻's on my timeline means it's time to buy.\n\nI'm already giga-long: $ETH , $BTC, ethereum:0xb1d1eae60eea9525032a6dcb4c1ce336a1de71be, kinetiq:native\n\nI DCA weekly into BTC + ETH."
    const relabeled = record([post(utc(2026, 10, 27, 10), mixed, { conviction: 2, quote: "The rise of 🐻's on my timeline means it's time to buy." })], everyDay(utc(2025, 10, 1), 427), now)
    check(
      'quality 2: a post that holds a habit AND a call stays a call, quoted by the call\'s words (never the habit), and the ids X wrote stay in the post as written',
      relabeled.calls.length === 1 && relabeled.calls[0].quote === "The rise of 🐻's on my timeline means it's time to buy." && !/DCA/.test(relabeled.calls[0].quote) && relabeled.calls[0].text.includes('ethereum:0xb1d1eae60eea9525032a6dcb4c1ce336a1de71be'),
      JSON.stringify(relabeled.calls.map((c) => c.quote)),
    )
  }

  // ── 3. A tally from a partial read says so wherever it is shown ─────────
  {
    const tally: CalledTally = { total: 18, right: 9, wrong: 5, flat: 1, open: 3 }
    const from = utc(2026, 8, 6, 2)
    const capped: Coverage = { from, to: utc(2026, 11, 16), postsRead: 150, truncated: true }
    const whole: Coverage = { from: utc(2025, 11, 16), to: utc(2026, 11, 16), postsRead: 90, truncated: false }
    const holed: Coverage = { ...whole, gap: { from: utc(2026, 3, 1), to: utc(2026, 5, 1) } }
    const scope = partialScope(capped)
    const head = recordHeadline(H, 'ETH', 'all', tally, { scanned: true, added: 0, scope })
    check(
      'quality 3: a record whose scan stopped at its cap says the scope in its headline, before the counts: "@h on ETH, posts since 6 Aug 2026: 18 calls, ..."',
      scope === 'posts since 6 Aug 2026' && head === '@somebody on ETH, posts since 6 Aug 2026: 18 calls, 9 called it, 5 missed, 1 no real move, 3 too early to say.' && headlineScope(head) === scope,
      head,
    )
    check(
      'quality 3: a whole read says nothing new (its headline is to the letter what it was), and a stretch nobody read is "some posts not read"',
      partialScope(whole) === null && partialLine(whole) === null && recordHeadline(H, 'ETH', 'all', tally, { scanned: true, added: 0, scope: partialScope(whole) }) === '@somebody on ETH: 18 calls, 9 called it, 5 missed, 1 no real move, 3 too early to say.' && partialScope(holed) === 'some posts not read' && partialLine(holed) === 'Partial record: posts between 1 Mar 2026 and 1 May 2026 were not read.' && partialLine(capped) === 'Partial record: only posts since 6 Aug 2026 were read.' && partialScope(null) === null,
    )
    const parts = headlineParts(head)
    check(
      'quality 3: the headline still cuts into who and counts (every page that draws it keeps working), and its tally half keeps the scope: "... 3 too early to say (posts since 6 Aug 2026)."',
      !!parts && parts.who === '@somebody on ETH, posts since 6 Aug 2026: ' && parts.counts.length === 5 && parts.counts[0].text === '18 calls' && headlineTally(head) === '18 calls, 9 called it, 5 missed, 1 no real move, 3 too early to say (posts since 6 Aug 2026).' && headlineTally('@somebody on ETH: 2 calls, 1 called it.') === '2 calls, 1 called it.',
      headlineTally(head),
    )
    const sided = recordHeadline(H, 'ETH', 'bull', tally, { scanned: true, added: 0, scope })
    check('quality 3: a one-sided headline carries the scope too, and a record nobody scanned never does', headlineScope(sided) === scope && sided.startsWith('@somebody, bullish on ETH, posts since 6 Aug 2026: ') && headlineScope(recordHeadline(H, 'ETH', 'all', tally, { scanned: false, added: 2, scope })) === null, sided)
    // buildRecord wires it: the headline, words.partial, and the coverage line as before.
    const now = utc(2026, 12, 1, 12)
    const candles = everyDay(utc(2025, 10, 1), 427)
    const posts = [post(utc(2026, 9, 2, 10), 'Higher from here', { quote: 'Higher from here' }), post(utc(2026, 9, 9, 10), 'This is the bottom', { quote: 'This is the bottom' })]
    const rec = record(posts, candles, now, { coverage: capped })
    const full = record(posts, candles, now, { coverage: whole })
    check(
      'quality 3: buildRecord puts the scope in the record\'s own words: the headline, words.partial, and the coverage line; a whole read has none of it',
      headlineScope(rec.words.headline) === 'posts since 6 Aug 2026' && rec.words.partial === 'Partial record: only posts since 6 Aug 2026 were read.' && rec.words.coverage === coverageLine(capped) && headlineScope(full.words.headline) === null && full.words.partial === null && full.words.headline === '@somebody on ETH: 2 calls, 2 no real move.',
      `${rec.words.headline} | ${full.words.headline}`,
    )
    // "9 of 14" never travels alone.
    check(
      'quality 3: a hit rate from a partial read says its scope in the same phrase ("9 of 14 judged calls in posts since 6 Aug 2026"); from a whole read it is as before',
      hitRateWords(tally, scope) === '9 of 14 judged calls in posts since 6 Aug 2026' && hitRateWords(tally, 'some posts not read') === '9 of 14 judged calls, some posts not read' && hitRateWords(tally) === '9 of 14 judged calls' && hitRateWords(tally, null) === '9 of 14 judged calls' && rateSentence(tally, scope) === 'Called it on 9 of 14 judged calls in posts since 6 Aug 2026.' && rateSentence(tally) === 'Called it on 9 of 14 judged calls.',
      String(hitRateWords(tally, scope)),
    )
    // The account page's summed line.
    const e = (symbol: string, headline: string) => ({ tally, headline, symbol })
    const sumPartial = profileLine(H, [e('ETH', head), e('BTC', recordHeadline(H, 'BTC', 'all', tally))])
    const sumWhole = profileLine(H, [e('ETH', recordHeadline(H, 'ETH', 'all', tally)), e('BTC', recordHeadline(H, 'BTC', 'all', tally))])
    check(
      'quality 3: an account\'s line across markets says "some posts not read" when any one market was read in part, and one market alone is that record\'s own headline',
      sumPartial.startsWith('@somebody across 2 markets, some posts not read: 36 calls') && headlineScope(sumPartial) === 'some posts not read' && !!headlineParts(sumPartial) && sumWhole.startsWith('@somebody across 2 markets: 36 calls') && headlineScope(sumWhole) === null && profileLine(H, [e('ETH', head)]) === head,
      sumPartial,
    )
    // The link card's description and the outreach drafts.
    const call = { priceAt: 2000, verdict: 'right' as const, judgedPct: 0.12, now: 0.2, target: null }
    const descPartial = callDescription({ symbol: 'ETH', words: { headline: head, standing: 'Not verified. Plotted by a viewer from public posts.' } }, call)
    const descWhole = callDescription({ symbol: 'ETH', words: { headline: recordHeadline(H, 'ETH', 'all', tally), standing: 'Not verified. Plotted by a viewer from public posts.' } }, call)
    check(
      'quality 3: what unfurls under a call\'s link says "Record: ... (posts since 6 Aug 2026)." for a partial read and "Full record: ..." only for a whole one',
      descPartial.includes('. Record: 18 calls') && descPartial.includes('(posts since 6 Aug 2026).') && !/Full record/.test(descPartial) && descWhole.includes('. Full record: 18 calls') && !descWhole.includes('posts since'),
      descPartial,
    )
    const best = { postId: idAt(utc(2026, 9, 2, 10), 7), url: null, text: 'Higher from here', quote: 'Higher from here', postedAt: utc(2026, 9, 2, 10), stance: 'bull' as const, verdict: 'right' as const, verdictWords: 'called it', move: '+12.0% in 30 days, +20.0% since', priceAt: 2000, likes: 50 }
    const entry = (headline: string): BoardEntry => ({ handle: H, symbol: 'ETH', name: 'Somebody', avatarUrl: null, followers: 9000, verified: false, scannedAt: now, tally, headline, coverage: null, hitRate: null, line: '', dots: [], best, worst: null })
    const kit = outreachKit(entry(head), 'https://www.pantessa.com')
    const kitWhole = outreachKit(entry(recordHeadline(H, 'ETH', 'all', tally)), 'https://www.pantessa.com')
    const drafts = kit ? [kit.reply.text, kit.dm.text, kit.post.text] : []
    check(
      'quality 3: no outreach draft for a partial record says "whole record" or "full record", every one says the scope, and each still fits a post; a whole record\'s drafts are worded as before',
      drafts.length === 3 && drafts.every((t) => !/whole record|full record/i.test(t) && t.includes('posts since 6 Aug 2026') && xWeight(t) <= CALLED_POST_MAX) && !!kitWhole && /whole record|full record/.test(kitWhole.dm.text) && !kitWhole.dm.text.includes('posts since') && tallyWords(head) === '18 calls, 9 called it, 5 missed, 1 no real move, 3 too early to say, posts since 6 Aug 2026.',
      drafts.map((t) => `${xWeight(t)}: ${t}`).join(' || '),
    )
    // The pictures and the call page: "full record" only behind the scope check.
    const card = src('app/api/og/called/card.tsx')
    const lead = src('components/called/CallLead.tsx')
    check(
      'quality 3 (source): the link card prints the scope beside the count and "FULL RECORD" only when the headline has no scope; the call page labels a partial read "The record"',
      /headlineScope\(record\.words\.headline\) \? `RECORD, /.test(card) && !/>FULL RECORD</.test(card) && /\$\{total\}\$\{scope \? ` · \$\{scope\}` : ''\}/.test(card) && /record\.words\.partial \? 'The record' : 'The full record'/.test(lead) && !/<span>The full record<\/span>/.test(lead),
    )
  }

  // ── 4. A market with almost no price history says so ────────────────────
  {
    // A newly listed stock, as measured on production on 2026-12-01: seven daily closes, 19 to 30 Nov 2026.
    const thin = stockDays(utc(2026, 11, 19), utc(2026, 11, 30))
    const now = utc(2026, 12, 1, 22)
    check('quality 4: the floor is ONE constant, 2 x JUDGE_DAYS daily candles, and seven candles are under it', MIN_HISTORY_CANDLES === JUDGE_DAYS * 2 && thin.length === 7 && historyTooThin(thin) && !historyTooThin(everyDay(utc(2026, 1, 1), MIN_HISTORY_CANDLES)) && historyTooThin(everyDay(utc(2026, 1, 1), MIN_HISTORY_CANDLES - 1)))
    const posts = [
      post(utc(2026, 6, 1, 15), 'Loading up before the listing', { quote: 'Loading up' }),
      post(utc(2026, 11, 10, 15), 'This goes higher from here', { quote: 'higher from here' }),
      post(utc(2026, 11, 20, 15), 'Bottom is in', { quote: 'Bottom is in' }),
      post(utc(2026, 11, 5, 15), 'pasted and early', { quote: 'pasted and early' }, 'added'),
    ]
    const rec = record(posts, thin, now, { symbol: 'ANT' })
    const line = rec.words.history ?? ''
    check(
      'quality 4: a record on a seven-candle market says why nothing is judged: when the price history starts, how many closes there are, and the first day a call can be judged',
      line.startsWith("ANT's price history here starts 19 Nov 2026 (7 daily closes). A call is judged on the close 30 days after it, so no call here can be judged before 19 Dec 2026.") && rec.tally.total === 1 && rec.tally.open === 1,
      line,
    )
    check(
      'quality 4: calls the scan found from before the first close are counted and said, never dropped in silence (a pasted post is not counted among them)',
      rec.unpinned === 2 && line.endsWith('2 calls posted before 19 Nov 2026 are not on this record: there is no price to pin them to.') && rec.calls.length === 1,
      `${rec.unpinned} ${line}`,
    )
    check('quality 4: the line rides in the coverage words, so every surface that prints what the scan read prints it too', !!rec.words.coverage && rec.words.coverage.endsWith(line) && rec.words.coverage.startsWith('Read 4 matching posts'), String(rec.words.coverage))
    const deep = record(posts.slice(1), everyDay(utc(2025, 10, 1), 427), now)
    check('quality 4: a market with a long chart says none of it (the coverage words are to the letter what they were)', deep.words.history === null && deep.unpinned === 0 && !!deep.coverage && deep.words.coverage === coverageLine(deep.coverage))
    const older = stockDays(utc(2026, 10, 12), utc(2026, 11, 30))
    check('quality 4: once the first close is 30 days old the line says only a few weeks can have a result, and one early call reads in the singular', historyLine('ANT', older, now, 1) === "ANT's price history here starts 12 Oct 2026 (35 daily closes). A call is judged on the close 30 days after it, so only a few weeks of calls can have a result yet. 1 call posted before 12 Oct 2026 is not on this record: there is no price to pin it to." && historyLine('ANT', [], now) === null, String(historyLine('ANT', older, now, 1)))
  }

  // ── 5. Stocks: the real weekday calendar ────────────────────────────────
  {
    const from = utc(2026, 6, 1)
    const feed = (to: number, stampHour = 0) => stockDays(from, to, stampHour)
    const dayOf = (c: Candle[], ms: number) => {
      const i = barIndexAt(c, ms)
      return i < 0 ? null : Math.floor((c[i].t * 1000) / DAY) * DAY
    }
    const all = feed(utc(2026, 12, 1))
    check(
      'quality 5: a post on a Saturday, a Sunday or a holiday stands on the last trading day before it (Sat 10 Oct → Fri 9 Oct; Labor Day Mon 7 Sep → Fri 4 Sep; Thanksgiving Thu 26 Nov → Wed 25 Nov)',
      dayOf(all, utc(2026, 10, 10, 15)) === utc(2026, 10, 9) && dayOf(all, utc(2026, 10, 11, 23)) === utc(2026, 10, 9) && dayOf(all, utc(2026, 9, 7, 15)) === utc(2026, 9, 4) && dayOf(all, utc(2026, 11, 26, 15)) === utc(2026, 11, 25),
    )
    // Before the open, during the session and after hours are all "the day it was posted", on either feed's stamps.
    const fallback = feed(utc(2026, 12, 1), 13.5)
    const sameDay = (c: Candle[]) => [utc(2026, 10, 6, 9), utc(2026, 10, 6, 15), utc(2026, 10, 6, 23, 30)].every((ms) => dayOf(c, ms) === utc(2026, 10, 6))
    check(
      'quality 5: a post before the open, in the session or after hours stands on that day\'s bar, whichever feed served it (one stamps a day at midnight UTC, the fallback at the session\'s open)',
      sameDay(all) && sameDay(fallback) && dayOf(fallback, utc(2026, 10, 10, 15)) === utc(2026, 10, 9),
      `${dayOf(fallback, utc(2026, 10, 6, 9))}`,
    )
    // Judged 30 days later on the last close on or before that day.
    const now = utc(2026, 12, 1, 12)
    const m = (postedAt: number, c: Candle[] = all, n = now) => movesFor(c, postedAt, n)
    const sat = m(utc(2026, 10, 10, 15)) // pinned Fri 9 Oct; +30d = Mon 9 Nov
    const thu = m(utc(2026, 10, 8, 15)) // +30d = Sat 7 Nov → Fri 6 Nov's close
    const tgv = m(utc(2026, 10, 27, 15)) // +30d = Thu 26 Nov (Thanksgiving) → Wed 25 Nov's close
    const near = (a: number | null | undefined, b: number) => typeof a === 'number' && Math.abs(a - b) < 1e-9
    check(
      'quality 5: a Saturday post is priced at Friday\'s close and judged on the close 30 days after the post (Mon 9 Nov)',
      !!sat && sat.priceAt === closeOf(utc(2026, 10, 9)) && sat.barTime === utc(2026, 10, 9) / 1000 && near(sat.d30, closeOf(utc(2026, 11, 9)) / closeOf(utc(2026, 10, 9)) - 1),
      JSON.stringify(sat),
    )
    check(
      'quality 5: when the 30th day is a Saturday the result is Friday\'s close, and when it is a holiday the close before it (Thanksgiving → Wed 25 Nov)',
      !!thu && near(thu.d30, closeOf(utc(2026, 11, 6)) / closeOf(utc(2026, 10, 8)) - 1) && !!tgv && near(tgv.d30, closeOf(utc(2026, 11, 25)) / closeOf(utc(2026, 10, 27)) - 1),
      `${JSON.stringify(thu)} ${JSON.stringify(tgv)}`,
    )
    const fb = m(utc(2026, 10, 6, 9), fallback)
    const main = m(utc(2026, 10, 6, 9))
    check('quality 5: the same post gets the same price and the same result from either feed', !!fb && !!main && fb.priceAt === main.priceAt && fb.priceAt === closeOf(utc(2026, 10, 6)) && near(fb.d30, main.d30 as number), `${JSON.stringify(fb)} ${JSON.stringify(main)}`)
    // Only a finished close is a result.
    const posted = utc(2026, 10, 9, 15) // Fri 9 Oct; +30d = Sun 8 Nov 15:00 → Fri 6 Nov's close
    const onTheDay = m(utc(2026, 10, 7, 15), feed(utc(2026, 11, 6)), utc(2026, 11, 6, 16)) // +30d = Fri 6 Nov 15:00, and that bar is still trading
    const nextBar = m(utc(2026, 10, 7, 15), feed(utc(2026, 11, 9)), utc(2026, 11, 9, 16))
    const lateFeed = m(utc(2026, 10, 7, 15), feed(utc(2026, 11, 5)), utc(2026, 11, 7, 1)) // the 30th day's bar has not been served yet
    check(
      'quality 5: a result is read only from a finished close: on the 30th day itself (its bar still trading) and while the feed has not served that day\'s bar, the call is still open; once a later bar shows, it is judged on the 30th day\'s close and stays there',
      !!onTheDay && onTheDay.d30 === null && !!lateFeed && lateFeed.d30 === null && !!nextBar && near(nextBar.d30, closeOf(utc(2026, 11, 6)) / closeOf(utc(2026, 10, 7)) - 1) && near(m(utc(2026, 10, 7, 15))?.d30, closeOf(utc(2026, 11, 6)) / closeOf(utc(2026, 10, 7)) - 1),
      `${JSON.stringify(onTheDay)} ${JSON.stringify(lateFeed)} ${JSON.stringify(nextBar)}`,
    )
    const stopped = feed(utc(2026, 11, 6))
    check(
      `quality 5: a market that stopped printing bars is still judged, ${SETTLE_DAYS} days after the 30th day, on its last close; over the weekend before that it stays open`,
      m(posted, stopped, utc(2026, 11, 9, 1))?.d30 === null && near(m(posted, stopped, utc(2026, 11, 8, 15) + SETTLE_DAYS * DAY)?.d30, closeOf(utc(2026, 11, 6)) / closeOf(utc(2026, 10, 9)) - 1),
    )
    // The record: a post from before the feed's first candle is said, and the words name the closed-day rule.
    const young = stockDays(utc(2026, 8, 3), utc(2026, 12, 1))
    const rec = record([post(utc(2026, 7, 20, 15), 'Buying before it lists', { quote: 'Buying before it lists' }), post(utc(2026, 10, 10, 15), 'Higher from here', { quote: 'Higher from here' })], young, now, { symbol: 'NVDA' })
    check(
      'quality 5: a call posted before the feed\'s first candle is not pinned or counted, and the record says so; a Saturday call is on it, pinned to Friday',
      rec.calls.length === 1 && rec.calls[0].barTime === utc(2026, 10, 9) / 1000 && rec.unpinned === 1 && rec.words.history === '1 call posted before 3 Aug 2026 is not on this record: there is no price to pin it to.' && rec.calls[0].verdict !== 'open',
      `${rec.words.history} ${JSON.stringify(rec.calls.map((c) => [c.barTime, c.verdict]))}`,
    )
    check('quality 5: the method line says which close is used when the market was closed', METHOD_LINE.includes(`daily close ${JUDGE_DAYS} days after the post; on a day the market was closed, the last close before it.`))
  }
}

/** What production's stored rows read as after the deploy, through the same door the pages use (no database: a store double holding rows shaped like the stored ones). */
export async function scanGtmQualityPinsRecord(check: Check): Promise<void> {
  const now = utc(2026, 12, 1, 12)
  const handle = 'zz_pin_q5_ids'
  const p = (ms: number, n: number, text: string) => ({ id: idAt(ms, n), handle, text, postedAt: ms, likes: 10, replies: 1, reposts: 1, isReply: false, source: 'x-api' as const, xUserId: null })
  const posts = [p(utc(2026, 9, 2, 10), 1, 'Never been an easier time to buy\n\nHigher ethereum:native soon'), p(utc(2026, 9, 14, 10), 2, 'Opened ethereum:native call spread this week')]
  const labels = [
    { postId: posts[0].id, symbol: 'ETH', stance: 'bull' as const, conviction: 2 as const, quote: 'Higher ethereum:native soon', target: null, model: 'claude-haiku-5-5', origin: 'scan' as const },
    { postId: posts[1].id, symbol: 'ETH', stance: 'bull' as const, conviction: 3 as const, quote: 'Opened ethereum:native call spread', target: null, model: 'claude-haiku-5-5', origin: 'scan' as const },
  ]
  const store = {
    getHandle: async () => ({ handle, name: handle, avatarUrl: null, followers: 10, blue: false, xUserId: null, isProtected: false, claimedXUserId: null, claimedAt: null, readAt: now, hiddenAt: null, missingAt: null }),
    postsFor: async () => posts,
    labelsFor: async () => labels,
    latestScan: async () => ({ id: 'xs_double', handle, symbol: 'ETH', status: 'done' as const, postsRead: 150, callsFound: 2, costUsd: 0, note: null, startedAt: now - 5000, finishedAt: now - 4000 }),
    finishedScans: async () => [{ id: 'xs_double', windowFrom: now - 365 * DAY, windowTo: now - 4000, finishedAt: now - 4000, postsRead: 150, truncated: true, oldestPostAt: utc(2026, 8, 6, 2) }],
  } as unknown as RecordDeps['store']
  const deps: RecordDeps = { store, candles: async () => everyDay(utc(2025, 10, 1), 427), scansAvailable: () => true, now: () => now, market: async () => ({ ok: true, symbol: 'ETH' }) as never }
  const saved = process.env.XCALLS_FAKE
  delete process.env.XCALLS_FAKE
  const answer = await readRecord({ handle, symbol: 'ETH' }, deps)
  if (saved !== undefined) process.env.XCALLS_FAKE = saved
  const body = answer.body
  const rec = body.status === 'ready' ? body.record : null
  const json = JSON.stringify(body)
  check(
    'quality 1 + 3 (the read door): rows stored as production holds them (the id in the post and in the quote, a scan that stopped at its cap) come back with no asset id anywhere in the answer, the quotes as the post\'s own words, and the scope in the headline',
    !!rec && rec.calls.length === 2 && rec.calls[0].quote === 'Higher $ETH soon' && rec.calls[1].quote === 'Opened $ETH call spread' && !/ethereum:native/.test(json) && rec.words.headline.startsWith(`@${handle} on ETH, posts since 6 Aug 2026: 2 calls`) && rec.words.partial === 'Partial record: only posts since 6 Aug 2026 were read.',
    json.slice(0, 400),
  )
  // A young market, through the same door: the store is asked for posts from where the SCAN began, not from the chart's first bar.
  const early = [p(utc(2026, 6, 1, 15), 3, 'Loading up before this lists'), p(utc(2026, 11, 10, 15), 4, 'This one goes higher from here'), p(utc(2026, 11, 20, 15), 5, 'The bottom is in on this one')]
  const quotes = ['Loading up before this lists', 'goes higher from here', 'The bottom is in']
  const thinStore = {
    ...(store as unknown as Record<string, unknown>),
    postsFor: async (_h: string, fromMs: number) => early.filter((x) => x.postedAt >= fromMs),
    labelsFor: async () => early.map((x, k) => ({ postId: x.id, symbol: 'ANT', stance: 'bull' as const, conviction: 2 as const, quote: quotes[k], target: null, model: 'claude-haiku-5-5', origin: 'scan' as const })),
    finishedScans: async () => [{ id: 'xs_double', windowFrom: now - 365 * DAY, windowTo: now - 4000, finishedAt: now - 4000, postsRead: 3, truncated: false, oldestPostAt: null }],
  } as unknown as RecordDeps['store']
  const thinAnswer = await readRecord({ handle, symbol: 'ANT' }, { ...deps, store: thinStore, candles: async () => stockDays(utc(2026, 11, 19), utc(2026, 11, 30)), market: async () => ({ ok: true, symbol: 'ANT' }) as never })
  const thinRec = thinAnswer.body.status === 'ready' ? thinAnswer.body.record : null
  check(
    'quality 4 (the read door): on a seven-candle market the record still learns of the calls posted before the first close (2 here), says so, and shows the one it can pin as too early to say',
    !!thinRec && thinRec.unpinned === 2 && thinRec.calls.length === 1 && thinRec.tally.open === 1 && /2 calls posted before 19 Nov 2026 are not on this record/.test(thinRec.words.history ?? '') && /no call here can be judged before 19 Dec 2026/.test(thinRec.words.coverage ?? ''),
    JSON.stringify(thinAnswer.body).slice(0, 300),
  )
  // A store that did not answer is not a server with no records (QA's drive: a dropped connection read "Records are not kept on this server yet").
  const boom = async () => {
    throw new Error('connection dropped')
  }
  const down = { getHandle: boom, postsFor: boom, labelsFor: boom, latestScan: boom, finishedScans: boom } as unknown as RecordDeps['store']
  const hiccup = await readRecord({ handle, symbol: 'ETH' }, { ...deps, store: down, storeConfigured: () => true })
  const bare = await readRecord({ handle, symbol: 'ETH' }, { ...deps, store: down, storeConfigured: () => false })
  check(
    'quality (QA): a record read the database did not answer is a named refusal with a way on (503, "The record did not load. Try again in a moment."), never "Records are not kept"; only a server with no database says that',
    hiccup.http === 503 && hiccup.body.status === 'refused' && hiccup.body.reason === 'The record did not load. Try again in a moment.' && hiccup.body.next.length > 0 && bare.http === 200 && bare.body.status === 'unscanned' && bare.body.canScan === false && /not kept on this server/.test(bare.body.reason ?? ''),
    `${JSON.stringify(hiccup.body).slice(0, 160)} | ${JSON.stringify(bare.body).slice(0, 160)}`,
  )
}

/** The share words keep a partial read's scope (requests.md, quality item 3; fix lane round 2). */
export function scanGtmQualityPinsShare(check: Check): void {
  const standing = 'Not verified. Nobody has claimed this handle.'
  const whole = { handle: 'somebody_new', symbol: 'ETH', side: 'all' as const, words: { headline: '@somebody_new on ETH: 18 calls, 9 called it, 5 missed.', standing } }
  const part = { ...whole, words: { headline: '@somebody_new on ETH, posts since 6 Aug 2026: 18 calls, 9 called it, 5 missed.', standing } }
  const call = { postId: '1', postedAt: Date.UTC(2026, 7, 10), stance: 'bull' as const, verdict: 'hit' as const, judgedPct: 24.1, origin: 'scan' as const } as unknown as Parameters<typeof Share.calledCallPost>[1]
  const texts = (r: typeof whole) => [Share.calledPost(r).text, Share.myCalledPost(r).text, Share.calledCallPost(r, call).text, Share.myCalledCallPost(r, call).text]
  const w = texts(whole)
  const p = texts(part)
  check(
    'quality share: a record read in part keeps its scope in every share text ("(posts since 6 Aug 2026)") and is never called the "full record"; the record\'s own link line says "Record, hits and misses"',
    p.every((t) => t.includes('18 calls, 9 called it, 5 missed (posts since 6 Aug 2026).') && !/full record/i.test(t)) && (Share as unknown as Record<string, unknown>).CALLED_RECORD_AT_LINK === 'Record, hits and misses, at the link:',
    p.join(' | '),
  )
  check(
    'quality share: a whole read says what it always said (the tally as before, "Full record" / "My full record")',
    w.every((t) => t.includes(': 18 calls, 9 called it, 5 missed.') && !/posts since/.test(t)) && w[2].includes('Full record: 18 calls') && w[3].includes('My full record: 18 calls'),
    w.join(' | '),
  )
  const board = readFileSync(join(process.cwd(), 'components/markets/community/CalledBoard.tsx'), 'utf8')
  check('quality share: a board card with under 3 judged calls (no hit rate) still prints the scope of a partial read', /!e\.hitRate && parts && headlineScope\(e\.headline\)/.test(board))
}

if (process.argv[1]?.endsWith('scan-gtm-quality-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    scanGtmQualityPins(check)
    scanGtmQualityPinsShare(check)
    await scanGtmQualityPinsRecord(check)
    console.log(failed ? `\n${failed} of ${n} scan-gtm quality pins failed` : `\nall ${n} scan-gtm quality pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
