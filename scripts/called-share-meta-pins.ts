// Pins for the Called it link previews (2026-12-09): what every link to a
// Called it record unfurls as, so a link Nate sends cannot quietly go back to
// the plain symbol card.
//   npx tsx scripts/called-share-meta-pins.ts            (npm run pins:called-share-meta)
//   BASE=http://localhost:PORT npx tsx scripts/called-share-meta-pins.ts
//     (the server under test started with XCALLS_FAKE=1, so the fixture has a record)
//
// The link forms (each must unfurl as a Called it card, X's large card, a
// 1200x630 PNG well under X's 5 MB):
//   /x                                   the feature's card
//   /x/<handle>                          the account's card
//   /x/<handle>/<SYM>[?side=][&pins=]    the record's card
//   /x/<handle>/<SYM>?call=<id>          the call's card (the outreach link)
//   /t/<SYM>?x=<handle>[&side=][&pins=]  the record's card (lib/called-it/plot-meta)
//   /t/<SYM>?x=<handle>&call=<id>        the call's card
// and the ones that must NOT: a plain /t/<SYM>, and /t/<SYM>?x= with a handle
// nobody scanned or that is not a handle, keep the plain symbol card.
//
// Pure half: plotMeta's rules and the plotted chart's share words. Served
// half: the tags of every form, as a crawler gets them, and each image.
import { FIXTURE_HANDLE, FIXTURE_PROFILE, fixturePosts } from '../lib/called-it/fixture'
import { buildRecord, type CalledRecord, type RecordResponse } from '../lib/called-it/spec'
import { bestCallOf, chartCallHref } from '../lib/called-it/gtm'
import { calledImageHref, callDescription, callHeadline } from '../lib/called-it/card-layout'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLOT_META_BUDGET_MS, PLOT_META_HOLD_S, plotCanonicalPath, plotDescription, plotMeta, plotPath, recordDescription } from '../lib/called-it/plot-meta'
import { chartTweetHref } from '../lib/chart-calls'
import { CALLED_POST_MAX, SHARE_ASCII_RE, calledCallPost, calledPost, myCalledCallPost, myCalledPost, xPostWeight } from '../lib/share-posts'
import type { Candle } from '../lib/charts'

type Check = (name: string, ok: boolean, extra?: string) => void

const DAY = 86_400
const NOW = Date.UTC(2026, 11, 9, 12)

function bars(f: (i: number) => number, n = 400): Candle[] {
  const end = Math.floor(NOW / 1000 / DAY) * DAY
  return Array.from({ length: n }, (_, i) => {
    const c = f(i)
    return { t: end - (n - 1 - i) * DAY, o: c, h: c * 1.01, l: c * 0.99, c, v: 1 }
  })
}

export function calledShareMetaPins(check: Check): void {
  const posts = fixturePosts(NOW)
  const candles = bars((i) => 100 + 30 * Math.sin(i / 17) + i * 0.05)
  const rec = (extra: Partial<Parameters<typeof buildRecord>[0]> = {}): CalledRecord =>
    buildRecord({ handle: FIXTURE_HANDLE, symbol: 'BTC', side: 'all', profile: FIXTURE_PROFILE, verified: null, posts, candles, nowMs: NOW, scannedAt: NOW, postsRead: posts.length, ...extra })
  const fx = rec()
  const best = bestCallOf(fx.calls)
  const miss = fx.calls.find((c) => c.verdict === 'wrong') ?? null

  // ── A plotted chart link: the record's card ──
  const m = plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'all', pins: [], record: fx, call: null })
  check(
    'called share (plot meta): /t/<SYM>?x=<handle> on a scanned record unfurls as the record\'s Called it card: the record\'s own headline as the title, the record image (handle and market, nothing else), the chart address as og:url, and words that say what the link opens with the standing line last',
    !!m && m.kind === 'record' && m.title === fx.words.headline && m.image.url === calledImageHref(FIXTURE_HANDLE, 'BTC') && m.image.width === 1200 && m.image.height === 630 && m.image.type === 'image/png' &&
      m.path === `/t/BTC?x=${FIXTURE_HANDLE}` && m.description.startsWith('The live BTC chart with every call by @') && m.description.endsWith(fx.words.standing) && !/\d+ calls/.test(m.description.split('.')[0]),
    JSON.stringify(m),
  )
  const sided = plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'bull', pins: ['1234567890123'], record: rec({ side: 'bull' }), call: null })
  check(
    'called share (plot meta): the toggle and a viewer\'s pins ride on the image and the address, as on the record page',
    !!sided && sided.image.url === calledImageHref(FIXTURE_HANDLE, 'BTC', 'bull', ['1234567890123']) && sided.path === `/t/BTC?x=${FIXTURE_HANDLE}&side=bull&pins=1234567890123` && sided.description.includes('every bullish call'),
    JSON.stringify(sided),
  )

  // 2026-12-15: the plotted chart's canonical is the record page, never the bare symbol page (Telegram drew the plain card).
  check(
    'called share (plot canonical): a plotted chart names the RECORD page as its canonical: the record address for a record card (its toggle kept), the whole record for a call card, the symbol upper-cased, never a /t address',
    plotCanonicalPath('record', 'eth', 'dcinvestor', 'all') === '/x/dcinvestor/ETH' && plotCanonicalPath('record', 'BTC', FIXTURE_HANDLE, 'bull') === `/x/${FIXTURE_HANDLE}/BTC?side=bull` && plotCanonicalPath('call', 'BTC', FIXTURE_HANDLE, 'bear') === `/x/${FIXTURE_HANDLE}/BTC`,
  )

  // ── One call named: the call leads, the tally stays ──
  const c = best ? plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'bull', pins: ['1'], record: fx, call: best }) : null
  check(
    'called share (plot meta): a link that names a call the scan found leads with THAT call: its own sentence as the title, the call image (handle, market, call; no side, no pins), the call\'s chart address, and the record\'s WHOLE tally and standing line in the text',
    !!best && !!c && c.kind === 'call' && c.title === callHeadline(FIXTURE_HANDLE, 'BTC', best) && c.title.endsWith('called it.') && c.image.url === calledImageHref(FIXTURE_HANDLE, 'BTC', 'all', [], best.postId) &&
      c.path === chartCallHref(FIXTURE_HANDLE, 'BTC', best.postId) && c.description === callDescription(fx, best) && c.image.alt.includes(fx.words.headline),
    JSON.stringify(c),
  )
  const cm = miss ? plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'all', pins: [], record: fx, call: miss }) : null
  check(
    'called share (plot meta): a miss named by its address is shared as a miss ("called it" only of a hit)',
    !!cm && cm.kind === 'call' && cm.title.endsWith('missed.') && !cm.title.includes('called it'),
    cm?.title,
  )

  // ── What keeps the plain card ──
  const pasted = rec({ scannedAt: null })
  check(
    'called share (plot meta): a record nobody scanned (posts a viewer pasted, no tally) is null: the chart link keeps the plain symbol card',
    pasted.scanned === false && plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'all', pins: [], record: pasted, call: null }) === null &&
      plotMeta({ symbol: 'BTC', handle: FIXTURE_HANDLE, side: 'all', pins: [], record: pasted, call: pasted.calls[0] ?? null }) === null,
    `scanned=${pasted.scanned}`,
  )
  check(
    'called share (plot meta): a scanned record with no calls says so in words, with no tally of its own',
    plotDescription({ ...fx, tally: { ...fx.tally, total: 0 } }, 'all', 'btc').startsWith(`The live BTC chart. The scan found no calls by @${FIXTURE_HANDLE} on BTC.`) && plotPath('eth', 'a', 'bear', [], null) === '/t/ETH?x=a&side=bear',
  )

  // ── The card is not lost to a slow read (prod, 2026-12-09: at a 2.5s budget the same link unfurled as the plain card on half the crawls) ──
  const pageSrc = readFileSync(join(__dirname, '..', 'app', 't', '[symbol]', 'page.tsx'), 'utf8')
  check(
    'called share (plot meta): the plotted card gets at least 6 seconds before the plain card is served, a card that was read is held (1 to 60 minutes), and a held "no card" is read again live',
    PLOT_META_BUDGET_MS >= 6_000 && PLOT_META_HOLD_S >= 60 && PLOT_META_HOLD_S <= 3_600 && pageSrc.includes("unstable_cache(async () => ({ card: await (live = read()) }), ['plotted-card-v1'") && pageSrc.includes('if (held?.card) return held.card') && pageSrc.includes('return live ?? read()') && !/PLOT_META_BUDGET_MS\s*=/.test(pageSrc),
    `${PLOT_META_BUDGET_MS}ms ${PLOT_META_HOLD_S}s`,
  )

  // ── The record page's own description (/x/<handle>/<SYM>): short enough to read in a Telegram or iMessage card ──
  const rd = recordDescription(fx)
  check(
    'called share (record words): the record page\'s description opens with the standing line, says what the page shows in one sentence, ends with the record\'s coverage line, and is not the method paragraph (under 300 characters)',
    rd.startsWith(fx.words.standing) && rd.includes(`Every call by @${FIXTURE_HANDLE} on BTC, pinned to the day it was posted`) && (!fx.words.coverage || rd.endsWith(fx.words.coverage)) && !rd.includes(fx.words.method) && rd.length < 300 &&
      recordDescription(rec({ scannedAt: null })).includes('No scan yet, so nothing is counted.'),
    `${rd.length} ${rd}`,
  )

  // ── The plotted chart's own Share (components/markets/chart/ChartShare) ──
  const long = 'abcdefghijklmno'
  const tweet = new URL(chartTweetHref('BTC', '1D', `https://www.pantessa.com/t/BTC?x=${long}`, long))
  const text = tweet.searchParams.get('text') ?? ''
  check(
    'called share (chart Share on a plotted chart): the words name whose calls the link opens, never open with an @mention, carry no link and no hashtag, are printable ASCII, and weigh under the house limit with the link last',
    text.startsWith('$BTC') && text.includes(`@${long}'s calls`) && !/https?:\/\//.test(text) && !text.includes('#') && SHARE_ASCII_RE.test(text) && xPostWeight(text) <= CALLED_POST_MAX && tweet.searchParams.get('url') === `https://www.pantessa.com/t/BTC?x=${long}`,
    `${xPostWeight(text)} ${text}`,
  )

  // ── Under 270, strictly (the brand brief: "Keep posts under 270 characters (a link counts as 23)") ──
  const h15 = 'abcdefghijklmn_'
  const big = rec({ handle: h15, profile: { ...FIXTURE_PROFILE, handle: h15 }, posts: posts.map((p) => ({ ...p, handle: h15 })) })
  const texts = [calledPost(big), myCalledPost(big), ...big.calls.flatMap((x) => [calledCallPost(big, x), myCalledCallPost(big, x)])].map((p) => p.text)
  const heaviest = Math.max(...texts.map(xPostWeight))
  check(
    'called share (words): every Called it post on a 15-character handle weighs UNDER 270 with its link (269 at most), opens with no @mention and carries no hashtag',
    texts.length > 4 && heaviest < CALLED_POST_MAX && texts.every((t) => !t.startsWith('@') && !t.includes('#') && SHARE_ASCII_RE.test(t)),
    `heaviest ${heaviest}`,
  )
}

// ── Served ───────────────────────────────────────────────────────────────

/** The user agents of the link-preview crawlers a Called it link meets. */
export const CRAWLERS: Record<string, string> = {
  x: 'Twitterbot/1.0',
  telegram: 'TelegramBot (like TwitterBot)',
  imessage: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
  discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  linkedin: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
}

const HEAD = { 'x-yf-internal-run': '1' }
const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" }
const decodeEnt = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (m) => ENT[m])
export const metaOf = (html: string, key: string): string | null => {
  const m = new RegExp(`<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"`).exec(html) ?? new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${key}"`).exec(html)
  return m ? decodeEnt(m[1]) : null
}
const canonicalOf = (html: string): string | null => /<link[^>]+rel="canonical"[^>]+href="([^"]*)"/.exec(html)?.[1] ?? null

export async function calledShareMetaPinsServed(check: Check, base: string): Promise<void> {
  const page = async (path: string, ua = CRAWLERS.x) => {
    const r = await fetch(`${base}${path}`, { headers: { ...HEAD, 'user-agent': ua }, redirect: 'manual' })
    return { status: r.status, html: r.status < 300 ? await r.text() : '' }
  }
  const image = async (abs: string) => {
    const u = new URL(abs)
    const r = await fetch(`${base}${u.pathname}${u.search}`, { headers: { ...HEAD, 'user-agent': CRAWLERS.x }, redirect: 'manual' })
    const buf = Buffer.from(await r.arrayBuffer())
    const png = buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47
    return { status: r.status, type: r.headers.get('content-type'), card: r.headers.get('x-pantessa-card'), w: png ? buf.readUInt32BE(16) : 0, h: png ? buf.readUInt32BE(20) : 0, bytes: buf.length }
  }
  const tags = (html: string) => ({
    title: metaOf(html, 'og:title'),
    desc: metaOf(html, 'og:description'),
    url: metaOf(html, 'og:url'),
    og: metaOf(html, 'og:image'),
    tw: metaOf(html, 'twitter:image'),
    card: metaOf(html, 'twitter:card'),
    twTitle: metaOf(html, 'twitter:title'),
    w: metaOf(html, 'og:image:width'),
    h: metaOf(html, 'og:image:height'),
    canonical: canonicalOf(html),
  })
  const H = FIXTURE_HANDLE
  try {
    const api = (await (await fetch(`${base}/api/x/record?handle=${H}&sym=BTC`, { headers: HEAD })).json()) as RecordResponse
    const rec = api.status === 'ready' ? api.record : null
    const best = rec ? bestCallOf(rec.calls) : null
    if (!rec || !rec.scanned || !best) {
      check('called share (served): the fixture on BTC is a scanned record with a hit (start the server with XCALLS_FAKE=1)', false, rec ? rec.words.headline : api.status)
      return
    }
    const okPng = (i: Awaited<ReturnType<typeof image>>) => i.status === 200 && i.type === 'image/png' && i.w === 1200 && i.h === 630 && i.bytes > 20_000 && i.bytes < 5_000_000
    const recordImg = `/api/og/called?handle=${H}&sym=BTC`
    const callImg = `/api/og/called?handle=${H}&sym=BTC&call=${best.postId}`

    // Every Called it form, as X's crawler gets it: the large card, both images the Called it image, 1200x630.
    const forms: { path: string; img: string; title: string; card: string }[] = [
      { path: `/x/${H}/BTC`, img: recordImg, title: rec.words.headline, card: 'record' },
      { path: `/x/${H}/BTC?call=${best.postId}`, img: callImg, title: callHeadline(H, 'BTC', best), card: 'call' },
      { path: `/t/BTC?x=${H}`, img: recordImg, title: rec.words.headline, card: 'record' },
      { path: `/t/BTC?x=${H}&tf=1h&via=abcd1234`, img: recordImg, title: rec.words.headline, card: 'record' },
      { path: `/t/BTC?x=@${H.toUpperCase()}`, img: recordImg, title: rec.words.headline, card: 'record' },
      { path: `/t/BTC?x=${H}&call=${best.postId}`, img: callImg, title: callHeadline(H, 'BTC', best), card: 'call' },
      { path: `/t/BTC?x=${H}&side=bear&call=${best.postId}`, img: callImg, title: callHeadline(H, 'BTC', best), card: 'call' },
    ]
    for (const f of forms) {
      const p = await page(f.path)
      const t = tags(p.html)
      const img = t.og ? await image(t.og) : null
      check(
        `called share (served ${f.path}): unfurls as the Called it ${f.card} card: twitter:card summary_large_image, og:image and twitter:image the same Called it image (1200x630 PNG under 5 MB), og:title and twitter:title the ${f.card}'s own sentence`,
        p.status === 200 && t.card === 'summary_large_image' && !!t.og && t.og.endsWith(f.img) && t.tw === t.og && t.w === '1200' && t.h === '630' && t.title === f.title && t.twTitle === f.title && !!img && okPng(img) && img.card === f.card,
        `${p.status} ${JSON.stringify(t)} ${img ? `${img.status}:${img.card}:${img.w}x${img.h}:${img.bytes}` : 'no image'}`,
      )
    }

    // The chart forms name the RECORD page as canonical (2026-12-15; it was the symbol page, and a preview service
    // that resolves the canonical drew the plain symbol card). The plain chart stays self-canonical (seo-assets-pins).
    const tp = tags((await page(`/t/BTC?x=${H}`)).html)
    const tpCall = tags((await page(`/t/BTC?x=${H}&side=bear&call=${best.postId}&via=abcd1234`)).html)
    const tpNobody = tags((await page('/t/BTC?x=zz_nobody_plotted')).html)
    check(
      'called share (served): a plotted chart link names the record page as its canonical (a call names the whole record; no via, no call), an unscanned handle keeps the symbol page\'s; og:url is the plotted address (no tf, no via), and the description says what the link opens',
      !!tp.canonical && tp.canonical.endsWith(`/x/${H}/BTC`) && !!tpCall.canonical && tpCall.canonical.endsWith(`/x/${H}/BTC`) && !!tpNobody.canonical && /\/t\/BTC$/.test(tpNobody.canonical) &&
        (tp.url ?? '').endsWith(`/t/BTC?x=${H}`) && (tp.desc ?? '').startsWith('The live BTC chart with every call by @'),
      JSON.stringify({ tp, tpCall: tpCall.canonical, tpNobody: tpNobody.canonical }),
    )

    // What keeps the plain card: a plain chart, a handle nobody scanned, a string that is not a handle.
    for (const path of ['/t/BTC', '/t/BTC?x=zz_nobody_plotted', '/t/BTC?x=%3Cscript%3E', `/t/BTC?call=${best.postId}`]) {
      const t = tags((await page(path)).html)
      check(
        `called share (served ${path}): keeps the plain symbol card (the folder's own image, never a Called it one, never a missing one)`,
        t.card === 'summary_large_image' && !!t.og && /\/t\/BTC\/opengraph-image/.test(t.og) && !!t.tw && /\/t\/BTC\/twitter-image/.test(t.tw) && !(t.title ?? '').includes('@'),
        JSON.stringify(t),
      )
    }

    // The same tags whoever asks: X, Telegram, iMessage, Discord, LinkedIn.
    const seen = await Promise.all(Object.entries(CRAWLERS).map(async ([who, ua]) => [who, tags((await page(`/t/BTC?x=${H}&call=${best.postId}`, ua)).html)] as const))
    check(
      'called share (served): Telegram, iMessage, Discord and LinkedIn get the same Called it call card as X on a chart call link',
      seen.every(([, t]) => !!t.og && t.og.endsWith(callImg) && t.title === callHeadline(H, 'BTC', best) && t.card === 'summary_large_image'),
      seen.map(([w, t]) => `${w}:${t.og}`).join(' '),
    )
  } catch (err) {
    check('called share (served): the server answered', false, err instanceof Error ? err.message : String(err))
  }
}

if (process.argv[1]?.endsWith('called-share-meta-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    calledShareMetaPins(check)
    if (process.env.BASE) await calledShareMetaPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} called share pins failed` : `\nall ${n} called share pins green${process.env.BASE ? '' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
