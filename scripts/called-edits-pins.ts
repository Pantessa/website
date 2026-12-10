// Pins for honesty rule 7 (2026-12-10): a post and its edits are ONE call.
//
// X gives every edit of a post a new id and keeps the older versions readable,
// and its search returns every version. A scan stored and labeled each one, so
// a record counted one call two or three times (14 of 85 calls on one live
// record). lib/called-it/spec foldEdits folds the versions; buildRecord keeps
// the newest one the scan found and counts the post once.
//
// The posts below are written for this file; none is anybody's real post. The
// shapes are the ones measured on live records: a typo fixed, a mention added,
// a paragraph put in front, three versions in four minutes, and (not edits)
// two different posts or a thread inside the same hour.
// Pure: no server, no DB. Called from scripts/test-api.ts, and runnable alone:
//   npx tsx scripts/called-edits-pins.ts
import { readFileSync } from 'node:fs'
import type { Candle } from '../lib/charts'
import { callById, leadCallOf } from '../lib/called-it/gtm'
import { EDITED_NOTE, EDIT_SAME_WORDS, EDIT_WINDOW_MS, TWITTER_EPOCH_MS, buildRecord, foldEdits, postTimeAgrees, sameWordsShare, type LabeledPost } from '../lib/called-it/spec'

type Check = (name: string, ok: boolean, extra?: string) => void

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const DAY = 86_400
const NOW = Date.UTC(2026, 11, 10, 12)
const MIN = 60_000

/** 400 daily bars ending today, rising 0.2% a day: a bull call 60 days old reads "called it". */
function bars(n = 400): Candle[] {
  const end = Math.floor(NOW / 1000 / DAY) * DAY
  return Array.from({ length: n }, (_, i) => {
    const c = 1000 * Math.pow(1.002, i)
    return { t: end - (n - 1 - i) * DAY, o: c, h: c * 1.01, l: c * 0.99, c, v: 1 }
  })
}

/** A post id whose own clock says `ms` (spec postTimeAgrees), `n` telling two posts of one millisecond apart. */
const idAt = (ms: number, n = 0) => ((BigInt(ms - TWITTER_EPOCH_MS) << BigInt(22)) | BigInt(n)).toString()

const T0 = NOW - 60 * 86_400_000

function post(atMs: number, text: string, quote: string, more: Partial<LabeledPost> = {}): LabeledPost {
  return { id: idAt(atMs), handle: 'zz_pin_edits', text, postedAt: atMs, likes: 10, replies: 1, reposts: 0, isReply: false, source: 'x-api', label: { stance: 'bull', conviction: 2, quote }, origin: 'scan', ...more }
}

const LONG = `I have thought for a long time that the price got ahead of the network in the last cycle, by a lot.

So five quiet years were a healthy correction that let the fundamentals catch up, and the ratio needed the time to cool off too.

This is one good spot for long term buyers. I am adding every week from here.`

const QUOTE = 'This is one good spot for long term buyers.'

export function calledEditsPins(check: Check) {
  // ── the words two posts share ──────────────────────────────────────────
  const typo = LONG.replace('got ahead', 'got far ahead').replace('catch up', 'catch up at last')
  const mention = LONG.replace('the network', '@some_network')
  const fronted = `"Why now, if nothing is at risk today?"\n\n${LONG}`
  const other = 'Stablecoin supply on the network made a new high this week. Builders keep shipping through the quiet.'
  check('called edits: versions of one post share most of their words (a typo fixed, a mention added, a paragraph put in front); two different posts share almost none; the bar sits between',
    [typo, mention, fronted].every((v) => sameWordsShare(LONG, v) >= 0.7) && sameWordsShare(LONG, other) <= 0.2 && EDIT_SAME_WORDS > 0.2 && EDIT_SAME_WORDS < 0.7,
    [typo, mention, fronted, other].map((v) => sameWordsShare(LONG, v).toFixed(2)).join(' '))
  check('called edits: a link does not count as a word (X rewrites it on every edit), case does not matter, and a post with no words is the same only as itself',
    sameWordsShare('ETH outperformance is inevitable https://t.co/aaaa', 'eth outperformance is inevitable https://t.co/bbbb') === 1 &&
      sameWordsShare('https://t.co/aaaa', 'https://t.co/aaaa') === 1 && sameWordsShare('https://t.co/aaaa', 'https://t.co/bbbb') === 0 && sameWordsShare('', 'Higher.') === 0)
  check('called edits: the window is X\'s own, one hour from the ORIGINAL post', EDIT_WINDOW_MS === 60 * MIN)

  // ── folding ────────────────────────────────────────────────────────────
  const a = post(T0, LONG, QUOTE, { likes: 5 })
  const b = post(T0 + 2 * MIN, typo, QUOTE, { likes: 2 })
  const c = post(T0 + 4 * MIN, fronted, QUOTE, { likes: 120 })
  const sep = post(T0 + 20 * MIN, other, 'made a new high this week')
  const folded = foldEdits([c, sep, a, b])
  check('called edits: three versions in four minutes fold into one entry, the NEWEST stands, the older ids ride on it oldest first, and a different post inside the same hour stays its own',
    folded.length === 2 && folded[0].post.id === c.id && folded[0].versions.join() === [a.id, b.id].join() && folded[1].post.id === sep.id && folded[1].versions.length === 0)
  const late = post(T0 + 61 * MIN, LONG, QUOTE)
  const chained = [a, post(T0 + 40 * MIN, typo, QUOTE), post(T0 + 80 * MIN, typo, QUOTE)]
  check('called edits: the same words an hour and a minute later are a new post (X no longer allows an edit), and the hour is counted from the first version, never from the one before',
    foldEdits([a, late]).length === 2 && foldEdits(chained).length === 2 && foldEdits(chained)[0].versions.length === 1)
  const thread = [post(T0, 'Why I am long here, a thread. First: supply on exchanges is at a five year low.', 'I am long here'), post(T0 + MIN, 'Second: the ratio has cooled off for five years and the network earns more than it ever has.', 'the network earns more'), post(T0 + 2 * MIN, 'Third: every large fund that can buy it now does. I keep adding weekly.', 'I keep adding weekly')]
  check('called edits: a thread posted inside one hour is three posts', foldEdits(thread).length === 3 && foldEdits(thread).every((g) => g.versions.length === 0))
  check('called edits: nothing to fold comes back as it went in, date ascending; an empty list is an empty list',
    foldEdits([sep, a]).map((g) => g.post.id).join() === [a.id, sep.id].join() && foldEdits([]).length === 0)
  const pastedNewer: LabeledPost = { ...c, origin: 'added' }
  const pastedOlder: LabeledPost = { ...a, origin: 'added' }
  check('called edits: `prefer` picks the newest version that passes it, so a pasted newer version never replaces what the scan found',
    foldEdits([a, b, pastedNewer], (p) => p.origin === 'scan')[0].post.id === b.id && foldEdits([a, b, pastedNewer], (p) => p.origin === 'scan')[0].versions.join() === [a.id, pastedNewer.id].join() &&
      foldEdits([pastedOlder, pastedNewer], (p) => p.origin === 'scan')[0].post.id === c.id)

  // ── the record ─────────────────────────────────────────────────────────
  const candles = bars()
  const build = (posts: LabeledPost[], pins: string[] = []) => buildRecord({ handle: 'zz_pin_edits', symbol: 'ETH', side: 'all', profile: { handle: 'zz_pin_edits', name: 'Pin', avatarUrl: null, followers: 9000, blue: false, xUserId: null }, verified: null, posts, candles, nowMs: NOW, scannedAt: NOW, postsRead: posts.length, pins })
  const before = build([a, sep])
  const rec = build([a, b, c, sep])
  const kept = rec.calls.find((k) => k.postId === c.id)
  check('called edits (record): ids are real post ids for their times, so nothing here is dropped by the clock check', [a, b, c, sep].every((p) => postTimeAgrees(p.id, p.postedAt)))
  check('called edits (record): one post edited twice is ONE call: the tally, the headline and the side tally count it once, the newest version is the call shown (its words, its likes, its link), and the older ids are named on it',
    rec.calls.length === 2 && rec.tally.total === 2 && rec.tally.right === before.tally.right && rec.bySide.bull.total === 2 && /: 2 calls, /.test(rec.words.headline) &&
      !!kept && kept.likes === 120 && kept.text === fronted && kept.url === `https://x.com/zz_pin_edits/status/${c.id}` && kept.versions?.join() === [a.id, b.id].join() &&
      rec.calls.find((k) => k.postId === sep.id)?.versions === undefined,
    `${rec.words.headline} ${JSON.stringify(rec.tally)}`)
  check('called edits (record): a call that was never edited carries no `versions` key at all (the JSON of an old record does not change)', before.calls.every((k) => !('versions' in k)))
  const withPaste = build([a, b, pastedNewer, sep])
  check('called edits (record): pasting a newer version of a call the scan found takes nothing out of the tally: the scan\'s newest version stands and is counted, and no "added" post appears',
    withPaste.tally.total === 2 && withPaste.added === 0 && withPaste.calls.some((k) => k.postId === b.id && k.origin === 'scan') && !withPaste.calls.some((k) => k.postId === c.id))
  const pasteOnly = build([pastedOlder, pastedNewer])
  check('called edits (record): two pasted versions of one post are one pasted post, shown and not counted', pasteOnly.calls.length === 1 && pasteOnly.added === 1 && pasteOnly.tally.total === 0 && pasteOnly.calls[0].postId === c.id)
  const remark = post(T0 + 4 * MIN, fronted, QUOTE, { label: { stance: 'none', conviction: 0, quote: null } })
  check('called edits (record): when the labeler read the newest version as no call, the newest version that IS a call stands (the call is not lost, and still counted once)',
    build([a, b, remark, sep]).tally.total === 2 && build([a, b, remark, sep]).calls.some((k) => k.postId === b.id && k.versions?.join() === a.id))
  const pinned = build([a, b, c, sep], [a.id])
  check('called edits (record): a pin that names an older version is a pin on the version that stands', pinned.calls.find((k) => k.postId === c.id)?.picked === true && pinned.calls.find((k) => k.postId === sep.id)?.picked === false)
  const old = [post(NOW - 500 * 86_400_000, LONG, QUOTE), post(NOW - 500 * 86_400_000 + 2 * MIN, typo, QUOTE)]
  check('called edits (record): an edited post from before the chart\'s first close is one call the record could not pin, not two', build([...old, sep]).unpinned === 1)

  // ── one call's address ─────────────────────────────────────────────────
  check('called edits (address): a link that names an older version leads with the call it was folded into; an id the record never held still names nothing',
    callById(rec.calls, a.id)?.postId === c.id && callById(rec.calls, c.id)?.postId === c.id && leadCallOf(rec, b.id)?.postId === c.id && callById(rec.calls, idAt(T0 + 9 * MIN)) === null && callById(rec.calls, null) === null)

  // ── the words, and where they are said ─────────────────────────────────
  const spec = read('lib/called-it/spec.ts')
  check('called edits (words): the note is ASCII, says once and newest, and is printed with the rules on the record page, the docs page and the chart panel; the spec lists it as honesty rule 7',
    /^[\x20-\x7e]+$/.test(EDITED_NOTE) && /counts once/.test(EDITED_NOTE) && /newest version/.test(EDITED_NOTE) &&
      /\{EDITED_NOTE\}/.test(read('app/x/_lib/parts.tsx')) && /\{EDITED_NOTE\}/.test(read('app/docs/called-it/page.tsx')) && /\{EDITED_NOTE\}/.test(read('components/called/CallsPanel.tsx')) &&
      /\/\/ {3}7\. A post and its edits are ONE call\./.test(spec) && /foldEdits\(callPosts, \(v\) => v\.origin === 'scan'\)/.test(spec))
}

if (process.argv[1]?.endsWith('called-edits-pins.ts')) {
  let failed = 0
  calledEditsPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  })
  console.log(failed ? `\n${failed} failed` : '\nall called-edits pins green')
  process.exit(failed ? 1 : 0)
}
