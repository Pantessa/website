// Pins for the Depth chart (lib/depth): the book model and its deltas, the
// venue wire shapes on verbatim samples, the window and the cumulative
// curve, the hover's numbers, where a print lands, the act at a level, the
// plan per chart, the words, the view's URL, and the wiring. Pure: no
// server, no socket, no DB. Called from scripts/test-api.ts, and runnable
// alone:
//   npx tsx scripts/depth-pins.ts
import { readFileSync } from 'node:fs'
import {
  DEFAULT_DEPTH_SETTINGS,
  DEPTH_TAPE_ROWS,
  DEFAULT_DEPTH_UNIT,
  DEFAULT_DEPTH_WINDOW_PCT,
  DEPTH_WINDOWS,
  asksBeyond,
  depthPct,
  depthWheelPct,
  EMPTY_BOOK,
  PRINT_FADE_MS,
  applyL2Changes,
  axisSteps,
  bookFromLevels,
  bookFromRoute,
  bookWords,
  costToMove,
  cumulate,
  depthPlanFor,
  depthWindow,
  fmtDepthPrice,
  fmtDepthSize,
  fmtDepthUsd,
  levelActsFor,
  levelAt,
  mirrorPrice,
  pctFromMid,
  limitAimAt,
  parseCoinbaseL2,
  parseCoinbaseTicker,
  parseHlBbo,
  parseDepthSettings,
  parseHlL2Book,
  printAlpha,
  printOnBook,
  printRadius,
  printWords,
  topQuote,
  topQuoteKey,
  wallsIn,
  withExactMid,
} from '../lib/depth'
import { bookProductFor } from '../lib/depth-feed'
import { depthCardMeta, depthCurveSvg, depthLean, depthOgPath, depthSourceWords, depthTweetHref, depthWindowWords, parseDepthOgQuery } from '../lib/depth-share'
import { fmtLimitPrice } from '../lib/order-ticket'
import { parseViewParam, viewUrl } from '../lib/markets'

type Check = (name: string, ok: boolean, extra?: string) => void

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps

/** A UNI-shaped book: bids under 7.24, asks over, in base units. */
const BOOK = bookFromLevels(
  [
    { px: 7.2418, size: 42.97 },
    { px: 7.2417, size: 11.23 },
    { px: 7.2400, size: 500 },
    { px: 7.1000, size: 1000 },
    { px: 6.5000, size: 20 },
  ],
  [
    { px: 7.246, size: 11.23 },
    { px: 7.25, size: 100 },
    { px: 7.30, size: 2000 },
    { px: 7.40, size: 50 },
    { px: 8.00, size: 10 },
  ],
  1_000,
)

export function depthPins(check: Check): void {
  // ── The book model ────────────────────────────────────────────────────
  check('depth: a book from raw levels sorts bids best-first down and asks best-first up, drops zero and negative sizes and prices, keeps the LAST size of a repeated price, and mids the spread',
    (() => {
      const b = bookFromLevels([{ px: 1, size: 5 }, { px: 3, size: 2 }, { px: 2, size: 0 }, { px: -1, size: 4 }, { px: 3, size: 7 }, { px: NaN, size: 1 }], [{ px: 9, size: 1 }, { px: 5, size: 0.5 }, { px: 5, size: 0 }, { px: 7, size: -2 }])
      return b.bids.map((l) => `${l.px}:${l.size}`).join(',') === '3:7,1:5' && b.asks.map((l) => `${l.px}:${l.size}`).join(',') === '9:1' && b.mid === 6
    })())
  check('depth: a crossed snapshot (a bid at or over the best ask) drops the crossing bids, never a negative spread; a one-sided book has no mid',
    (() => {
      const b = bookFromLevels([{ px: 10, size: 1 }, { px: 9, size: 1 }, { px: 8, size: 1 }], [{ px: 9, size: 1 }, { px: 11, size: 1 }])
      const one = bookFromLevels([{ px: 1, size: 1 }], [])
      return b.bids.map((l) => l.px).join(',') === '8' && b.asks.map((l) => l.px).join(',') === '9,11' && b.mid === 8.5 && one.mid === null && one.bids.length === 1
    })())
  check('depth: a venue delta sets a level, zero removes it, an unchanged delta returns the same book object, and the mid follows the best levels',
    (() => {
      const b0 = bookFromLevels([{ px: 10, size: 1 }], [{ px: 12, size: 1 }], 1)
      const b1 = applyL2Changes(b0, [{ side: 'bid', px: 11, size: 3 }], 2)
      const b2 = applyL2Changes(b1, [{ side: 'bid', px: 11, size: 0 }, { side: 'ask', px: 12, size: 0 }, { side: 'ask', px: 13, size: 2 }], 3)
      const same = applyL2Changes(b2, [{ side: 'bid', px: 10, size: 1 }, { side: 'bid', px: 99, size: 0 }], 4)
      return b1.mid === 11.5 && b1.at === 2 && b2.bids.length === 1 && b2.asks[0].px === 13 && b2.mid === 11.5 && same === b2 && applyL2Changes(b2, [], 5) === b2
    })())

  // ── Venue wire shapes, on verbatim samples (measured 2026-10-13) ──────
  check('depth: Coinbase Advanced Trade level2 parses its snapshot and update events (side bid/offer, price_level, new_quantity; 0 removes) and ignores everything else on the socket',
    (() => {
      const snap = { channel: 'l2_data', timestamp: '2026-10-13T12:23:32.48137932Z', sequence_num: 0, events: [{ type: 'snapshot', product_id: 'UNI-USD', updates: [{ side: 'bid', event_time: '2026-10-13T12:23:32.041691Z', price_level: '7.2378', new_quantity: '11.23' }, { side: 'offer', event_time: '2026-10-13T12:23:32.041691Z', price_level: '7.2460', new_quantity: '11.23' }] }] }
      const upd = { channel: 'l2_data', sequence_num: 2, events: [{ type: 'update', product_id: 'UNI-USD', updates: [{ side: 'bid', event_time: 't', price_level: '7.2378', new_quantity: '0' }, { side: 'offer', price_level: 'x', new_quantity: '1' }, { side: 'buy', price_level: '1', new_quantity: '1' }] }] }
      const s = parseCoinbaseL2(snap)
      const u = parseCoinbaseL2(upd)
      return s.length === 1 && s[0].kind === 'snapshot' && s[0].product === 'UNI-USD' && s[0].changes.map((c) => `${c.side}@${c.px}=${c.size}`).join(',') === 'bid@7.2378=11.23,ask@7.246=11.23' &&
        u.length === 1 && u[0].kind === 'update' && u[0].changes.length === 1 && u[0].changes[0].size === 0 &&
        parseCoinbaseL2({ channel: 'subscriptions', events: [{ subscriptions: {} }] }).length === 0 && parseCoinbaseL2({ channel: 'heartbeats' }).length === 0 && parseCoinbaseL2(null).length === 0 && parseCoinbaseL2('{}').length === 0
    })())
  check('depth: a Hyperliquid l2Book push (levels: [bids, asks] of {px, sz, n}) parses from the socket envelope and from the bare info body; a non-book message is null',
    (() => {
      const push = { channel: 'l2Book', data: { coin: 'HYPE', time: 1791894217862, levels: [[{ px: '80.871', sz: '48.94', n: 3 }, { px: '80.866', sz: '100.0', n: 1 }], [{ px: '80.88', sz: '5.33', n: 2 }]] } }
      const b = parseHlL2Book(push, 7)
      const bare = parseHlL2Book(push.data, 8)
      return !!b && b.bids.length === 2 && b.bids[0].px === 80.871 && b.bids[0].size === 48.94 && b.asks[0].px === 80.88 && near(b.mid!, (80.871 + 80.88) / 2) && b.at === 7 && !!bare && bare.at === 8 &&
        parseHlL2Book({ channel: 'subscriptionResponse', data: { method: 'subscribe' } }) === null && parseHlL2Book({ channel: 'pong' }) === null && parseHlL2Book({ data: { levels: [[], []] } }) === null
    })())
  check('depth: the site\'s own book routes carry dollars a level (spot-book, book): size = usd / px; a body with no sides is null',
    (() => {
      const b = bookFromRoute({ bids: [{ px: 2, usd: 10 }], asks: [{ px: 4, usd: 8 }], at: 3 })
      return !!b && b.bids[0].size === 5 && b.asks[0].size === 2 && b.at === 3 && bookFromRoute({ symbol: 'X', missing: 'Coinbase' } as never) === null && bookFromRoute(null) === null
    })())
  check('depth: the venue product spelling — Coinbase\'s product for a coinbase pair, SYMBOL-USD otherwise; Hyperliquid\'s coin for a perp, the symbol otherwise',
    bookProductFor('coinbase', { symbol: 'ETH', source: 'coinbase', pair: 'ETH-USD' }) === 'ETH-USD' && bookProductFor('coinbase', { symbol: 'HYPE', source: 'hyperliquid', pair: 'HYPE' }) === 'HYPE-USD' &&
      bookProductFor('hyperliquid', { symbol: 'HYPE', source: 'hyperliquid', pair: 'HYPE' }) === 'HYPE' && bookProductFor('hyperliquid', { symbol: 'UNI', source: 'coinbase', pair: 'UNI-USD' }) === 'UNI')

  // ── The curve ─────────────────────────────────────────────────────────
  check('depth: cumulate runs from the mid outward, monotone in units and dollars, skipping a zero size',
    (() => {
      const c = cumulate([{ px: 10, size: 1 }, { px: 9, size: 0 }, { px: 8, size: 2 }])
      return c.length === 2 && c[0].cum === 1 && c[0].cumUsd === 10 && c[1].cum === 3 && c[1].cumUsd === 26 && cumulate([]).length === 0
    })())
  check('depth: the window chips are 0.5 · 1 · 2 · 5 · 10 · 25 · 50 · All, the default ±2%, the size axis opens in dollars, the tape shows six whole rows (four on a phone)',
    DEPTH_WINDOWS.map((w) => w.label).join(',') === '0.5%,1%,2%,5%,10%,25%,50%,All' && DEPTH_WINDOWS[7].pct === null && DEFAULT_DEPTH_WINDOW_PCT === 2 && DEFAULT_DEPTH_UNIT === 'usd' && DEPTH_TAPE_ROWS === 6 && /\.dp__print:nth-child\(n \+ 5\) \{ display: none; \}/.test(readFileSync('components/markets/chart/depth.css', 'utf8')) && !/\.dp__tape \{[^}]*max-height/.test(readFileSync('components/markets/chart/depth.css', 'utf8')))
  check('depth: a ±2% window of the UNI book is symmetric about the mid, cumulated from the mid outward (the edge reads the window\'s own dollars, not the whole book\'s), with the far levels left out',
    (() => {
      const w = depthWindow(BOOK, 2)
      if (!w) return false
      const mid = (7.2418 + 7.246) / 2
      return near(w.mid, mid) && near(w.lo, mid * 0.98) && near(w.hi, mid * 1.02) && w.bids.length === 4 && w.asks.length === 3 && near(w.bids[3].cum, 42.97 + 11.23 + 500 + 1000) && near(w.asks[2].cum, 11.23 + 100 + 2000) &&
        near(w.bidUsd, 42.97 * 7.2418 + 11.23 * 7.2417 + 500 * 7.24 + 1000 * 7.1) && near(w.maxCum, 2111.23) && near(w.maxCumUsd, Math.max(w.bidUsd, w.askUsd))
    })())
  check('depth: the All window spans the whole book on a span symmetric about the mid; a book with no mid or a bad pct has no window',
    (() => {
      const w = depthWindow(BOOK, null)
      const mid = (7.2418 + 7.246) / 2
      return !!w && near(w.hi, 8) && near(w.lo, mid - (8 - mid)) && w.bids.length === 5 && w.asks.length === 5 && depthWindow(EMPTY_BOOK, 2) === null && depthWindow(BOOK, 0) === null && depthWindow(BOOK, -1) === null
    })())
  check('depth: the All window stops at ±100% — a far list-price ask never draws a negative price or pushes the mid off center — and asksBeyond counts what it left out',
    (() => {
      const b = bookFromLevels([{ px: 4.9, size: 10 }, { px: 0.01, size: 100 }], [{ px: 5.1, size: 10 }, { px: 9, size: 1 }, { px: 1500, size: 2 }])
      const w = depthWindow(b, null)!
      return near(w.lo, 0) && near(w.hi, 10) && w.bids.length === 2 && w.asks.length === 2 && asksBeyond(b, w) === 3000 && asksBeyond(b, { hi: 1500 }) === 0 && depthWindowWords(null) === '±100%'
    })())
  check('depth: the wheel zooms about the mid — down is out, up is in, small deltas add up, ±0.1% to ±100% — and any window in reach round-trips the URL',
    depthWheelPct(10, 100) > 10 && depthWheelPct(10, -100) < 10 && near(depthWheelPct(depthWheelPct(10, 50), -50), 10) && depthWheelPct(10, 1) > 10 && depthWheelPct(10, 3, 1) === depthWheelPct(10, 48) && depthWheelPct(10, 5, 0, true) > depthWheelPct(10, 5) &&
      depthWheelPct(99, 120) === 100 && depthWheelPct(0.11, -120) === 0.1 && depthWheelPct(10, NaN) === 10 && depthPct(37.44) === 37.4 && depthPct(0.333) === 0.33 && depthPct(500) === 100 && depthPct(0) === null &&
      parseDepthSettings('?win=37.4').pct === 37.4 && parseDepthSettings('?win=101').pct === 2 && parseDepthSettings('?win=0').pct === 2 && parseDepthSettings('?win=-5').pct === 2)
  check('depth: the wheel is a native non-passive listener and a zoom lands in the settings once it rests (no replaceState per tick); a chip ends it',
    (() => {
      const v = readFileSync('components/markets/chart/DepthChart.tsx', 'utf8')
      return /addEventListener\('wheel', onWheel, \{ passive: false \}\)/.test(v) && /setTimeout\(\(\) => \{[^]*?pct: depthPct\(next\)[^]*?\}, 250\)/.test(v) && /endZoom\(\)\s+onSettings\(\(s\) => \(\{ \.\.\.s, pct: next/.test(v)
    })())
  check('depth: levelAt is a step function — the last level at or nearer the mid than the price, null inside the spread, past the window, or at the mid',
    (() => {
      const w = depthWindow(BOOK, 2)!
      const a = levelAt(w, 7.27)
      const b = levelAt(w, 7.2405)
      return !!a && a.side === 'ask' && a.level.px === 7.25 && a.index === 1 && !!b && b.side === 'bid' && b.level.px === 7.2417 && b.index === 1 && levelAt(w, 7.2435) === null && levelAt(w, w.mid) === null && levelAt(w, 9) !== null && levelAt(w, 9)!.level.px === 7.3
    })())
  check('depth: costToMove sums the dollars resting between the mid and the price on the side the price is on; zero inside the spread or at the mid',
    near(costToMove(BOOK, 7.26), 11.23 * 7.246 + 100 * 7.25) && near(costToMove(BOOK, 7.2), 42.97 * 7.2418 + 11.23 * 7.2417 + 500 * 7.24) && costToMove(BOOK, BOOK.mid!) === 0 && costToMove(BOOK, 7.2435) === 0 && costToMove(EMPTY_BOOK, 5) === 0)
  check('depth: the hover mirrors to the same distance from the mid on the other side (Coinbase\'s double readout): null at the mid or past the window; the range reads signed percent',
    (() => {
      const w = depthWindow(BOOK, 2)!
      const m = mirrorPrice(w, w.mid - 0.05)
      const all = depthWindow(BOOK, null)!
      return m !== null && near(m, w.mid + 0.05) && mirrorPrice(w, w.mid) === null && mirrorPrice(w, w.mid * 0.97) === null && near(pctFromMid(w, w.mid * 1.01), 1) && near(pctFromMid(w, w.mid * 0.99), -1) && mirrorPrice(all, all.lo) !== null
    })())
  check('depth: a buy lifts the asks, a sell hits the bids; with no side the price decides, at the mid the asks',
    printOnBook({ price: 1, side: 'buy' }, 10) === 'ask' && printOnBook({ price: 100, side: 'sell' }, 10) === 'bid' && printOnBook({ price: 9 }, 10) === 'bid' && printOnBook({ price: 10 }, 10) === 'ask' && printOnBook({ price: 3 }, null) === 'ask')
  check('depth: the walls are the largest single levels by dollars, per side',
    (() => {
      const w = depthWindow(BOOK, 2)!
      const x = wallsIn(w, 2)
      return x.bids[0].px === 7.1 && x.bids[1].px === 7.24 && x.asks[0].px === 7.3 && x.asks[1].px === 7.25 && wallsIn(w, 0).bids.length === 0
    })())
  check('depth: a print fades 1 → 0 over eight seconds and a dot grows with the square root of its notional, floored and capped',
    PRINT_FADE_MS === 8_000 && printAlpha(1000, 1000) === 1 && near(printAlpha(1000, 5000), 0.5) && printAlpha(1000, 9000) === 0 && printAlpha(2000, 1000) === 1 && printRadius(100) === 3 && printRadius(10_000) === 10 && printRadius(2_500) === 5 && printRadius(1e9) === 18 && printRadius(NaN) === 3)

  // ── The act at a level ────────────────────────────────────────────────
  check('depth: clicking a bid aims a limit BUY at that price, an ask a limit SELL — the two orders that rest (the ticket\'s own rule); a bad price aims nothing; only a Coinbase-sourced coin with a CoW chain has the act',
    limitAimAt('bid', 7.2)?.side === 'buy' && limitAimAt('bid', 7.2)?.limitPrice === 7.2 && limitAimAt('ask', 7.3)?.side === 'sell' && limitAimAt('ask', 0) === null && limitAimAt('bid', NaN) === null &&
      levelActsFor({ source: 'coinbase' }, 2) && !levelActsFor({ source: 'coinbase' }, 0) && !levelActsFor({ source: 'hyperliquid' }, 2) && !levelActsFor({ source: 'robinhood' }, 2))

  check('depth: the ticket SHOWS an aimed limit at the book\'s own precision (a $7.2140 level is not the $7.21 level) while the sentence still carries units × USDC; the grammar\'s rounded defaults read as before',
    fmtLimitPrice(7.214) === '7.214' && fmtLimitPrice(7.2140) === '7.214' && fmtLimitPrice(7.23) === '7.23' && fmtLimitPrice(7) === '7' && fmtLimitPrice(80.8712) === '80.8712' && fmtLimitPrice(113.456) === '113.46' && fmtLimitPrice(0.0042) === '0.0042' && fmtLimitPrice(0) === '0')

  // ── The plan per chart ────────────────────────────────────────────────
  check('depth: a Coinbase coin draws Coinbase\'s book with the Hyperliquid perp offered when listed; a perp draws its own book alone; a tokenized stock has no book and says why',
    (() => {
      const uni = depthPlanFor({ source: 'coinbase', symbol: 'UNI' }, true)
      const aero = depthPlanFor({ source: 'coinbase', symbol: 'AERO' }, false)
      const hype = depthPlanFor({ source: 'hyperliquid', symbol: 'HYPE' }, true)
      const aapl = depthPlanFor({ source: 'robinhood', symbol: 'AAPL' }, false)
      return uni.main === 'coinbase' && uni.other === 'hyperliquid' && aero.other === null && hype.main === 'hyperliquid' && hype.other === null && aapl.main === null && /Uniswap pool/.test(aapl.why ?? '') && /Coinbase does not list it/.test(aapl.why ?? '') && depthPlanFor(null, false).main === null
    })())

  // ── Words and numbers ─────────────────────────────────────────────────
  check('depth: the foot names the book\'s feed and state — live, every Ns on the poll lane, not listed — and the prints as Dune\'s, waiting for the first print until one lands, "relay has no key" when the relay has none',
    bookWords('coinbase', 'live') === 'book · Coinbase level 2 · live' && bookWords('hyperliquid', 'polling') === 'book · Hyperliquid l2Book · every 5s' && bookWords('coinbase', 'missing') === 'book · Coinbase level 2 · not listed' && bookWords(null, 'live') === 'book · none' &&
      printWords('DEX prints', 'live', 0) === 'prints · DEX prints · waiting for the first print' && printWords('DEX prints', 'live', 3) === 'prints · DEX prints · live' && printWords('DEX prints', 'unconfigured', 0) === 'prints · relay has no key' && printWords(null, null, 0) === 'prints · none for this instrument' && printWords('Hyperliquid prints', 'connecting', 0) === 'prints · Hyperliquid prints · connecting')
  check('depth: prices print at the precision their magnitude needs (four decimals on a $7 coin), sizes to three figures, dollars short; the axis steps are round',
    fmtDepthPrice(7.3220) === '7.3220' && fmtDepthPrice(113_250.4) === '113250' && fmtDepthPrice(0.0042) === '0.00420' && fmtDepthPrice(80.871) === '80.8710' && fmtDepthSize(42.969) === '43.0' && fmtDepthSize(2.9412) === '2.94' && fmtDepthSize(0.00594) === '0.00594' && fmtDepthSize(12_400) === '12.4K' &&
      fmtDepthUsd(311) === '$311' && fmtDepthUsd(0.102) === '$0.10' && fmtDepthUsd(42.5) === '$42.50' && fmtDepthUsd(99.996) === '$100.00' && fmtDepthUsd(100) === '$100' && fmtDepthUsd(5_120) === '$5,120' && fmtDepthUsd(340_000) === '$340K' && fmtDepthUsd(1_234_567) === '$1.23M' && fmtDepthUsd(13_400_000) === '$13.4M' && fmtDepthUsd(9_780_000) === '$9.78M' && axisSteps(1000).join(',') === '250,500,750,1000' && axisSteps(0).length === 0 && axisSteps(7.3).join(',') === '2,4,6')

  // ── The URL and the wiring ────────────────────────────────────────────
  check('depth: the window · unit · overlay ride the URL (?win= ?unit= ?overlay=hl), spelled only when not the default, parsed back exactly, cleared off the Depth view, and unknown values are the default',
    (() => {
      const url = viewUrl('depth', null, '/t/ETH', '?tf=1h', { pct: 10, unit: 'base', overlay: true })
      const back = parseDepthSettings(url.split('?')[1])
      const dflt = viewUrl('depth', null, '/t/ETH', '', DEFAULT_DEPTH_SETTINGS)
      return url === '/t/ETH?tf=1h&view=depth&win=10&unit=base&overlay=hl' && back.pct === 10 && back.unit === 'base' && back.overlay === true && dflt === '/t/ETH?view=depth' &&
        viewUrl('depth', null, '/t/ETH', '', { pct: null, unit: 'usd', overlay: false }) === '/t/ETH?view=depth&win=all' && parseDepthSettings('?win=all').pct === null && parseDepthSettings('?win=0.5').pct === 0.5 &&
        viewUrl('candles', null, '/t/ETH', '?view=depth&win=10&unit=base&overlay=hl&vs=BTC') === '/t/ETH?vs=BTC' && viewUrl('field', 'spot', '/t/ETH', '?view=depth&win=10') === '/t/ETH?view=battlefield&board=spot' &&
        parseDepthSettings('?win=abc&unit=eth&overlay=yes').pct === 2 && parseDepthSettings('?win=abc&unit=eth&overlay=yes').unit === 'usd' && parseDepthSettings('?win=abc&unit=eth&overlay=yes').overlay === false && parseDepthSettings('').pct === DEFAULT_DEPTH_SETTINGS.pct
    })())
  check('depth: ?view=depth opens the chart on the Depth view and the switch mirrors it; the Battlefield keeps its deep link; the URL round-trips',
    parseViewParam('?view=depth') === 'depth' && parseViewParam('?view=battlefield') === 'field' && parseViewParam('?view=nope') === 'candles' && viewUrl('depth', null, '/t/UNI', '?tf=1h') === '/t/UNI?tf=1h&view=depth' && viewUrl('depth', 'spot', '/t/UNI', '') === '/t/UNI?view=depth' && viewUrl('candles', null, '/t/UNI', '?view=depth') === '/t/UNI')
  check('depth: the switch reads Candles | Depth — the Battlefield\'s button shows only while its deep link has it open (the code stays); the Depth view mounts over the engine; the limit aim rides ChartMount from the symbol page',
    (() => {
      const chart = readFileSync('components/markets/chart/MarketChart.tsx', 'utf8')
      const mount = readFileSync('components/markets/chart/ChartMount.tsx', 'utf8')
      const page = readFileSync('components/markets/shell/SymbolPage.tsx', 'utf8')
      return /switchView\('depth'\)/.test(chart) && /<span>Depth<\/span>/.test(chart) && /\{view === 'field' && \(/.test(chart) && /<span>Battlefield<\/span>/.test(chart) && !/switchView\('field'\)\}>\s*<Swords[^]*?<span>Battlefield<\/span>[^]*?<\/button>\s*<\/div>\s*\)\}\s*\{!altOn/.test(chart) &&
        /\{depthOn && tokens && <DepthChart/.test(chart) && /\{fieldOn && tokens && <FrontBoard/.test(chart) && /depthPrintRef\.current\?\.\(batch\)/.test(chart) && /tailIsLive\(tf, liveFeed\) \|\| depthOn/.test(chart) &&
        /onLimit=\{onLimit\}/.test(mount) && /battlefield onLimit=\{onLimit\}/.test(page) && /useOrderAim\.getState\(\)\.setAim\(\{ symbol: sym, side, limitPrice: price, at: Date\.now\(\) \}\)/.test(page)
    })())
  check('depth: the chart owns the settings — read from the URL on mount, mirrored on every switch with the view, handed to the view and to the Share popover\'s link',
    (() => {
      const chart = readFileSync('components/markets/chart/MarketChart.tsx', 'utf8')
      const share = readFileSync('components/markets/chart/ChartShare.tsx', 'utf8')
      const view = readFileSync('components/markets/chart/DepthChart.tsx', 'utf8')
      return /setDepthSettings\(parseDepthSettings\(window\.location\.search\)\)/.test(chart) && /syncViewParam\(view, view === 'field' \? board : null, view === 'depth' \? depthSettings : null\)/.test(chart) && /\[battlefield, view, board, depthSettings\]/.test(chart) &&
        /settings=\{depthSettings\} onSettings=\{setDepthSettings\}/.test(chart) && /depth=\{depthOn \? depthSettings : null\}/.test(chart) && /depth \?\? null\)\), via\)/.test(share) && !/useState<number \| null>\(DEFAULT_DEPTH_WINDOW_PCT\)/.test(view) && !/useState<DepthUnit>/.test(view) && /onSettings\(\(s\) => \(\{ \.\.\.s, overlay: !s\.overlay \}\)\)/.test(view) && !/onSettings\(\{ \.\.\.settings/.test(view)
    })())
  check('depth: the books are the browser\'s own sockets — Coinbase Advanced Trade level2 and Hyperliquid l2Book, keyless — with the site\'s book routes as the poll lane, and nothing stored',
    (() => {
      const feed = readFileSync('lib/depth-feed.ts', 'utf8')
      return /wss:\/\/advanced-trade-ws\.coinbase\.com/.test(feed) && /channel: 'level2'/.test(feed) && /type: 'l2Book', coin: product, nSigFigs: 3/.test(feed) && /\/api\/markets\/spot-book\?symbol=/.test(feed) && /\/api\/markets\/book\?symbol=/.test(feed) && !/localStorage|prisma|DUNE/.test(feed)
    })())
  check('depth: the ticket answers an aim — the rail unfolds and picks the side, the phone strip opens on it, the ticket turns into a limit at the price, each stamp once',
    (() => {
      const ticket = readFileSync('components/markets/trade/OrderTicket.tsx', 'utf8')
      const rail = readFileSync('components/markets/trade/RailTicket.tsx', 'utf8')
      const strip = readFileSync('components/markets/trade/ExecStrip.tsx', 'utf8')
      return /aimedRef\.current === aim\.at\) return/.test(ticket) && /patch\(\{ type: 'limit', limitPrice: aim\.limitPrice \}\)/.test(ticket) && /if \(!types\.includes\('limit'\)\) return/.test(ticket) &&
        /setOpen\(true\)\s*onSide\(aim\.side\)/.test(rail) && /if \(!sides\.includes\(aim\.side\)\) return/.test(rail) && /setTicket\(aim\.side\)/.test(strip) && /if \(!sideList\.includes\(aim\.side\)\) return/.test(strip)
    })())
  // ── Share the depth (2026-11-17): a Depth link names its own card ──
  {
    const at = Date.UTC(2026, 10, 17, 14, 5, 30)
    const href = depthOgPath('UNI', { pct: 10, unit: 'base', overlay: true }, at)
    const back = parseDepthOgQuery(href.slice(href.indexOf('?')))
    check('depth share: the image path carries the window + unit, never the overlay, and the page minute (X caches a card by its URL)',
      href === `/api/og/depth?symbol=UNI&win=10&unit=base&t=${Math.floor(at / 60_000)}` && depthOgPath('ETH', DEFAULT_DEPTH_SETTINGS) === '/api/og/depth?symbol=ETH' &&
        !!back && back.symbol === 'UNI' && back.settings.pct === 10 && back.settings.unit === 'base' && back.settings.overlay === false, href)
    check('depth share: the image route refuses a symbol the book routes would refuse',
      parseDepthOgQuery('?symbol=') === null && parseDepthOgQuery('?symbol=../x') === null && parseDepthOgQuery('?symbol=ABCDEFGHIJKLM') === null && parseDepthOgQuery('?symbol=hype')?.symbol === 'hype')
    check('depth share: the window in words', depthWindowWords(10) === '±10%' && depthWindowWords(0.5) === '±0.5%' && depthWindowWords(null) === '±100%')
    const lean = (bidUsd: number, askUsd: number) => depthLean({ bidUsd, askUsd })
    check('depth share: the lean names the heavier side and by how much; about even under 1.1×; one empty side said so',
      lean(954_000, 410_000).words === '2.3× more bids than asks' && lean(100, 2_500).words === '25× more asks than bids' && lean(100, 105).side === 'even' &&
        lean(0, 50).words === 'Only asks in this window' && lean(0, 0).words === 'Nothing resting in this window', lean(954_000, 410_000).words)
    const w = depthWindow(BOOK, 10)!
    const opt = { width: 1000, height: 200, unit: 'usd' as const, bid: '#0f0', ask: '#f00', bidFill: 'rgba(0,255,0,0.1)', askFill: 'rgba(255,0,0,0.1)', grid: '#222', mid: '#fff' }
    const c = depthCurveSvg(w, opt)
    const nums = [...c.svg.matchAll(/ d="([^"]+)"/g)].flatMap((m) => [...m[1].matchAll(/-?\d+(?:\.\d+)?/g)].map((n) => Number(n[0])))
    check('depth share: the curve is one SVG, both sides stepped and filled to the axis, the mid dashed, every coordinate inside the box',
      c.svg.startsWith('<svg') && (c.svg.match(/<path /g) ?? []).length === 4 && /stroke-dasharray/.test(c.svg) && / Z"/.test(c.svg) && !/<text/.test(c.svg) &&
        nums.every((n) => n >= -1 && n <= 1000.5) && c.midX > 0 && c.midX < 1000 && c.top > w.maxCumUsd, c.svg.slice(0, 160))
    check('depth share: one wall per side, labelled in the unit, placed on its own step; ticks are the two edges and the mid',
      c.walls.length === 2 && c.walls[0].side === 'bid' && c.walls[0].text === `wall ${fmtDepthUsd(7.1 * 1000)}` && c.walls[0].x < c.midX && c.walls[1].x > c.midX &&
        depthCurveSvg(w, { ...opt, unit: 'base' }).walls[0].text === `wall ${fmtDepthSize(1000)}` &&
        c.ticks.length === 3 && c.ticks[0].x === 0 && c.ticks[2].x === 1000 && c.ticks[1].text === fmtDepthPrice(w.mid), JSON.stringify(c.walls))
    const tweet = new URL(depthTweetHref('UNI', 'https://www.pantessa.com/t/UNI?view=depth&win=10', 10, true))
    check('depth share: the post on X carries the depth link and only promises a resting order where a level takes one',
      tweet.searchParams.get('url') === 'https://www.pantessa.com/t/UNI?view=depth&win=10' && /\$UNI order book/.test(tweet.searchParams.get('text') ?? '') && /±10%/.test(tweet.searchParams.get('text') ?? '') &&
        /rest an order/.test(tweet.searchParams.get('text') ?? '') && !/rest an order/.test(new URL(depthTweetHref('HYPE', 'x', 2, false)).searchParams.get('text') ?? '') &&
        /rest a limit/.test(depthCardMeta('UNI', DEFAULT_DEPTH_SETTINGS, true).description) && !/limit/.test(depthCardMeta('HYPE', DEFAULT_DEPTH_SETTINGS, false).description))
    check('depth share: the card foot names the book and the UTC minute', depthSourceWords('coinbase', at) === 'Book · Coinbase level 2 · read 2026-11-17 14:05 UTC' && depthSourceWords('hyperliquid', at).startsWith('Book · Hyperliquid l2Book'))
    check('depth share, wired: a ?view=depth page names /api/og/depth in og: + twitter: (only then), the route draws the server book and falls back to the symbol card, robots allows /api/og/, the dialog previews the card and posts the depth link',
      (() => {
        const page = readFileSync('app/t/[symbol]/page.tsx', 'utf8')
        const route = readFileSync('app/api/og/depth/route.tsx', 'utf8')
        const robots = readFileSync('app/robots.ts', 'utf8')
        const share = readFileSync('components/markets/chart/ChartShare.tsx', 'utf8')
        return /sp\.view === 'depth'/.test(page) && /depthOgPath\(depth\.symbol, settings, Date\.now\(\)\)/.test(page) && /twitter: \{[^}]*images: \[image\]/.test(page) &&
          /readServerDepthBook\(q\.symbol\)/.test(route) && /opengraph-image/.test(route) && !/status: 500/.test(route) &&
          /allow: \['\/', '\/api\/og\/'\]/.test(robots) &&
          /depthOgPath\(symbol, depth, Date\.now\(\)\)/.test(share) && /depthTweetHref\(symbol, chartUrl, depth\.pct, depthRests\)/.test(share) && /canPublish = lines\.length > 0 && !depth/.test(share)
      })())
  }
  check('depth: the view\'s canvas reads its inks from the chart tokens (never a color-mix into a fillStyle), draws nothing it has not measured, and the card gives it the Battlefield\'s room',
    (() => {
      const src = readFileSync('components/markets/chart/DepthChart.tsx', 'utf8')
      const css = readFileSync('components/markets/markets.css', 'utf8')
      return !/color-mix\(/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[^]*?\*\//g, '')) && /waiting for the first print/.test(src) && /tokens\.up/.test(src) && /tokens\.down/.test(src) && /openBookFeed\(plan\.main, pair/.test(src) &&
        /\.mkt-chart__canvas\.is-depth \{ height: 460px; \}/.test(css) && /:has\(\.mkt-chart__canvas\.is-depth\) \{ height: clamp\(/.test(css)
    })())

  // ── The top of the book: the header's price (2026-11-10) ──
  // Verbatim frames, read keyless off the venues on 2026-11-10.
  const CB_TICKER = '{"channel":"ticker","timestamp":"2026-11-10T15:18:14.83315177Z","sequence_num":4,"events":[{"type":"update","tickers":[{"type":"ticker","product_id":"UNI-USD","price":"7.0606","volume_24_h":"1355095.094263","low_24_h":"6.7178","high_24_h":"7.152","low_52_w":"2.316","high_52_w":"10.9321","price_percent_chg_24_h":"1.68646935983294","best_bid":"7.0524","best_ask":"7.0563","best_bid_quantity":"14.76","best_ask_quantity":"14.76"}]}]}'
  const CB_HEARTBEAT = '{"channel":"heartbeats","timestamp":"2026-11-10T15:18:13.930829509Z","sequence_num":3,"events":[{"current_time":"2026-11-10 15:18:13.929490649 +0000 UTC m=+4837.242219631","heartbeat_counter":4837}]}'
  const HL_BBO = '{"channel":"bbo","data":{"coin":"HYPE","time":1794323893837,"bbo":[{"px":"73.677","sz":"0.22","n":1},{"px":"73.678","sz":"9.25","n":4}]}}'
  const HL_BBO_XYZ = '{"channel":"bbo","data":{"coin":"xyz:SP500","time":1794323893837,"bbo":[{"px":"7527.1","sz":"3.265","n":1},{"px":"7527.4","sz":"8.972","n":1}]}}'
  const cbq = parseCoinbaseTicker(JSON.parse(CB_TICKER), 'UNI-USD')
  check('top of book: a Coinbase ticker frame is the best bid and ask as of the match, its mid, the last trade, stamped with the venue\'s own time; another product, a heartbeat or garbage is no quote',
    !!cbq && cbq.bid === 7.0524 && cbq.ask === 7.0563 && Math.abs(cbq.mid - 7.05435) < 1e-9 && cbq.last === 7.0606 && cbq.at === Date.parse('2026-11-10T15:18:14.83315177Z') &&
      parseCoinbaseTicker(JSON.parse(CB_TICKER), 'ETH-USD') === null && parseCoinbaseTicker(JSON.parse(CB_HEARTBEAT), 'UNI-USD') === null && parseCoinbaseTicker(null, 'UNI-USD') === null && parseCoinbaseTicker('x', 'UNI-USD') === null,
    JSON.stringify(cbq))
  const hlq = parseHlBbo(JSON.parse(HL_BBO), 'HYPE')
  const xyzq = parseHlBbo(JSON.parse(HL_BBO_XYZ), 'xyz:SP500')
  check('top of book: a Hyperliquid bbo frame is the exact best bid and ask (a builder dex\'s too), no last trade, the venue\'s time; another coin or a one-sided bbo is no quote',
    !!hlq && hlq.bid === 73.677 && hlq.ask === 73.678 && Math.abs(hlq.mid - 73.6775) < 1e-9 && hlq.last === null && hlq.at === 1794323893837 &&
      !!xyzq && Math.abs(xyzq.mid - 7527.25) < 1e-9 && parseHlBbo(JSON.parse(HL_BBO), 'UNI') === null &&
      parseHlBbo({ channel: 'bbo', data: { coin: 'HYPE', time: 1, bbo: [null, { px: '73.678' }] } }, 'HYPE') === null,
    JSON.stringify({ hlq, xyzq }))
  check('top of book: a crossed or locked book, a missing side or a non-number is no quote (the header keeps the one it had); a bad last is dropped, not the quote',
    topQuote(7.06, 7.05, null, 1) === null && topQuote(7.05, 7.05, null, 1) === null && topQuote(0, 7.05, null, 1) === null && topQuote(NaN, 7.05, null, 1) === null &&
      topQuote(7.04, 7.05, NaN, 1)?.last === null && topQuote(7.04, 7.05, 0, 1)?.last === null && topQuoteKey('coinbase', 'UNI-USD') === 'coinbase:UNI-USD')
  const coarse = bookFromLevels([{ px: 73.6, size: 100 }, { px: 73.5, size: 50 }], [{ px: 73.7, size: 80 }], 1)
  check('top of book: Hyperliquid\'s coarse depth book takes the exact bbo mid when it lies between the coarse best bid and ask (73.661, not 73.65 — measured), keeps its own outside them, and returns the SAME book when nothing changes',
    coarse.mid === 73.65 && withExactMid(coarse, 73.661).mid === 73.661 && withExactMid(coarse, 73.661).bids === coarse.bids &&
      withExactMid(coarse, 73.59) === coarse && withExactMid(coarse, 73.71) === coarse && withExactMid(coarse, null) === coarse && withExactMid(coarse, 73.65) === coarse && withExactMid(EMPTY_BOOK, 73.66) === EMPTY_BOOK &&
      depthWindow(withExactMid(coarse, 73.661), 2)?.mid === 73.661)
  check('top of book: wired — the chart opens the light feed (Coinbase ticker + heartbeats, Hyperliquid bbo) on its own venue only, publishes to lib/top-quote, and the depth view reports the MID it draws on a Coinbase book (a Hyperliquid header keeps the exact bbo), takes HL\'s exact mid for its line, and labels the venue\'s last trade',
    (() => {
      const feed = readFileSync('lib/depth-feed.ts', 'utf8')
      const mc = readFileSync('components/markets/chart/MarketChart.tsx', 'utf8')
      const dc = readFileSync('components/markets/chart/DepthChart.tsx', 'utf8')
      return /channel: 'ticker'/.test(feed) && /channel: 'heartbeats'/.test(feed) && /type: 'bbo', coin: product/.test(feed) && /onQuote\(null\)/.test(feed) &&
        /openTopOfBook\(topVenue, pair,/.test(mc) && /publishTopQuote\(key, q\)/.test(mc) && /emitMid\('book', sym, q\?\.mid \?\? null\)/.test(mc) && /onMid=\{onDepthMid\}/.test(mc) &&
        /pair\.source === 'coinbase' \? 'coinbase' : pair\.source === 'hyperliquid' \? 'hyperliquid' : null/.test(mc) && /lookOnly \|\| !pair \? null/.test(mc) &&
        /withExactMid\(main, exactMid\)/.test(dc) && /plan\.main === 'hyperliquid' \? \(top\?\.mid \?\? null\) : null/.test(dc) && /onMidRef\.current\?\.\(pair\.symbol, drawnMid\)/.test(dc) && /const drawnMid = plan\.main === 'coinbase' \? \(win\?\.mid \?\? null\) : null/.test(dc) && /last \$\{fmtDepthPrice\(lastShown\)\}/.test(dc)
    })())
}

if (process.argv[1]?.endsWith('depth-pins.ts')) {
  let failed = 0
  depthPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  })
  console.log(failed ? `\n${failed} failed` : '\nall depth pins green')
  process.exit(failed ? 1 : 0)
}
