// THE DIAL — pins (2026-12-08). The paper run's rules are pure (lib/dial), so
// everything a person is told on /dial is checked here with no server, no DB
// and no network:
//
//   the presets    every phase has one; a phase that does not buy has no bid
//   the planner    a bid sits below the close and an ask above it, by the
//                  preset's share of a day's range; the day's limit and the
//                  wallet's cash are never passed; a coin near its share is
//                  left alone
//   the replay     an order placed tonight can fill only tomorrow, only if
//                  tomorrow traded through its price; nothing after a bar is
//                  read to decide it; cash and units never go below zero;
//                  the fee tally is the sum of the fills' fees
//   the brake      once the wallet is that far under its peak, nothing more
//                  is placed
//
//   npx tsx scripts/dial-pins.ts
import {
  DIAL_ATR_BARS,
  DIAL_BAND,
  DIAL_DEFAULT_LIMITS,
  DIAL_MAX_COINS,
  DIAL_PHASES,
  DIAL_PRESETS,
  alignBars,
  atrAt,
  basketRefusal,
  clampDays,
  clampLimits,
  parseBasket,
  planOrders,
  replayDial,
  targetShare,
  walletValue,
  type DialBar,
  type DialLimits,
} from '../lib/dial'

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++
  else {
    fail++
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b))

// A seeded walk, so a red names the same bars every run.
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
const DAY = 86_400
const T0 = 1_750_000_000 - (1_750_000_000 % DAY)
function walk(seed: number, n: number, start: number, drift = 0, vol = 0.04): DialBar[] {
  const r = rng(seed)
  const out: DialBar[] = []
  let c = start
  for (let i = 0; i < n; i++) {
    const o = c
    c = Math.max(0.0001, o * (1 + drift + (r() - 0.5) * 2 * vol))
    const h = Math.max(o, c) * (1 + r() * vol * 0.5)
    const l = Math.min(o, c) * (1 - r() * vol * 0.5)
    out.push({ t: T0 + i * DAY, o, h, l, c })
  }
  return out
}
/** Flat bars with a fixed daily range, so the average range is known exactly. */
function flat(n: number, price: number, range: number): DialBar[] {
  return Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: price, h: price + range / 2, l: price - range / 2, c: price }))
}
const L = (over: Partial<DialLimits> = {}): DialLimits => ({ ...DIAL_DEFAULT_LIMITS, ...over })

export function runDialPins() {
  // ── The presets ──────────────────────────────────────────────────────────
  for (const p of DIAL_PHASES) {
    const pre = DIAL_PRESETS[p]
    check(`preset ${p}: exists under its own key`, !!pre && pre.key === p)
    check(`preset ${p}: cash is a share`, pre.cash >= 0 && pre.cash <= 1)
    check(`preset ${p}: a phase that does not buy has no bid`, pre.buys ? pre.buyStep > 0 && pre.bidAtr > 0 : pre.buyStep === 0)
    check(`preset ${p}: a phase that does not sell has no ask`, pre.sells ? pre.sellStep > 0 && pre.askAtr > 0 : pre.sellStep === 0)
    check(`preset ${p}: says what it does in plain ASCII`, /^[\x20-\x7E]+$/.test(pre.does) && pre.does.length > 20)
    check(`preset ${p}: promises nothing`, !/profit|guarantee|beat|outperform|returns?\b/i.test(pre.does))
  }
  check('presets: labels are distinct', new Set(DIAL_PHASES.map((p) => DIAL_PRESETS[p].label)).size === DIAL_PHASES.length)

  // ── The share ────────────────────────────────────────────────────────────
  check('share: what is not cash, split evenly', near(targetShare('accumulation', 3, 1), 0.2))
  check('share: never past the per-coin limit', near(targetShare('accumulation', 2, 0.25), 0.25) && near(targetShare('greed', 2, 0.1), 0.1))
  check('share: no coins, no share', targetShare('greed', 0, 1) === 0)

  // ── The range ────────────────────────────────────────────────────────────
  {
    const bars = walk(7, 60, 10)
    check('range: none until there are enough bars', atrAt(bars, DIAL_ATR_BARS - 1) === null && atrAt(bars, DIAL_ATR_BARS) !== null)
    const before = atrAt(bars, 30)
    const tampered = bars.map((b, i) => (i > 30 ? { ...b, h: b.h * 3, l: b.l / 3, c: b.c * 2 } : b))
    check('range: reads nothing after its own bar', before !== null && atrAt(tampered, 30) === before)
    check('range: flat bars give the bar range', near(atrAt(flat(40, 100, 4), 20) ?? 0, 4))
  }

  // ── The planner ──────────────────────────────────────────────────────────
  {
    const coins = ['AAA', 'BBB', 'CCC']
    const px = { AAA: 100, BBB: 10, CCC: 1 }
    const atr = { AAA: 4, BBB: 1, CCC: 0.1 }
    const cashWallet = { cash: 100_000, units: { AAA: 0, BBB: 0, CCC: 0 } }
    const acc = planOrders({ phase: 'accumulation', coins, wallet: cashWallet, px, atr, limits: L({ maxCoin: 1 }) })
    check('planner: all cash in accumulation rests one bid per coin', acc.length === 3 && acc.every((o) => o.side === 'buy'))
    check('planner: a bid sits half a range below the close', near(acc[0].limit, 98) && near(acc[1].limit, 9.5) && near(acc[2].limit, 0.95))
    check('planner: a bid is the day step, not the whole gap', acc.every((o) => near(o.usd, 3000)))
    check('planner: every order says why, in plain ASCII', acc.every((o) => /^[\x20-\x7E]+$/.test(o.why) && o.why.includes(o.coin)))

    const tight = planOrders({ phase: 'accumulation', coins, wallet: cashWallet, px, atr, limits: L({ maxCoin: 1, maxTurnover: 0.05 }) })
    check('planner: the day limit covers all orders together', near(tight.reduce((s, o) => s + o.usd, 0), 5000))

    const poor = planOrders({ phase: 'bear_trap', coins, wallet: { cash: 500, units: { AAA: 500, BBB: 0, CCC: 0 } }, px, atr, limits: L({ maxCoin: 1, maxTurnover: 1 }) })
    const poorCost = poor.filter((o) => o.side === 'buy').reduce((s, o) => s + o.usd * (1 + DIAL_DEFAULT_LIMITS.fee), 0)
    check('planner: bids never ask for more cash than there is', poorCost <= 500 + 1e-6, `${poorCost}`)

    check('planner: greed does not buy from cash', planOrders({ phase: 'greed', coins, wallet: cashWallet, px, atr, limits: L() }).length === 0)

    const heavy = { cash: 10_000, units: { AAA: 600, BBB: 1500, CCC: 15_000 } } // 60k / 15k / 15k of 100k
    const trim = planOrders({ phase: 'greed', coins, wallet: heavy, px, atr, limits: L({ maxCoin: 0.3 }) })
    check('planner: greed trims only the coin past its share', trim.length === 1 && trim[0].coin === 'AAA' && trim[0].side === 'sell')
    check('planner: an ask sits a range above the close', near(trim[0].limit, 104) && near(trim[0].usd, 3000))

    const trap = planOrders({ phase: 'bear_trap', coins, wallet: heavy, px, atr, limits: L({ maxCoin: 0.3 }) })
    check('planner: bear trap never sells', trap.every((o) => o.side === 'buy'))

    // 20% target per coin; AAA at 19% is inside the band and is left alone.
    const nearShare = { cash: 41_000, units: { AAA: 190, BBB: 2000, CCC: 20_000 } }
    check('planner: a coin near its share is left alone', DIAL_BAND >= 0.01 && planOrders({ phase: 'accumulation', coins, wallet: nearShare, px, atr, limits: L({ maxCoin: 1 }) }).length === 0)

    check('planner: no range yet, no order', planOrders({ phase: 'accumulation', coins, wallet: cashWallet, px, atr: { AAA: null, BBB: null, CCC: null }, limits: L() }).length === 0)
    check('planner: an empty wallet places nothing', planOrders({ phase: 'accumulation', coins, wallet: { cash: 0, units: {} }, px, atr, limits: L() }).length === 0)
  }

  // ── The fill rule ────────────────────────────────────────────────────────
  {
    // Flat at 100 with a range of 4: the accumulation bid rests at 98.
    const base = flat(DIAL_ATR_BARS + 1, 100, 4)
    const day = (i: number, o: number, h: number, l: number, c: number): DialBar => ({ t: T0 + i * DAY, o, h, l, c })
    const i = DIAL_ATR_BARS + 1
    const lim = L({ maxCoin: 1, fee: 0.001 })
    const run = (next: DialBar) =>
      replayDial({ phase: 'accumulation', coins: ['AAA', 'BBB'], bars: { AAA: [...base, next], BBB: [...flat(DIAL_ATR_BARS + 1, 50, 2), day(i, 50, 50.2, 49.9, 50)] }, limits: lim })

    const missed = run(day(i, 100, 101, 98.5, 100))
    check('fill: a bid the next day never reached lapses', missed.fills.filter((f) => f.coin === 'AAA').length === 0 && missed.stats.lapsed >= 1)

    const touched = run(day(i, 100, 101, 97.5, 99))
    const f1 = touched.fills.find((f) => f.coin === 'AAA')
    check('fill: a bid the next day reached fills at the bid', !!f1 && near(f1.price, 98) && f1.t === T0 + i * DAY)
    check('fill: the fee is the venue rate on the fill', !!f1 && near(f1.feeUsd, f1.usd * 0.001))

    const gapped = run(day(i, 95, 96, 94, 95))
    const f2 = gapped.fills.find((f) => f.coin === 'AAA')
    check('fill: an open already under the bid fills at the open', !!f2 && near(f2.price, 95))

    check('fill: nothing fills on the day it was placed', replayDial({ phase: 'accumulation', coins: ['AAA', 'BBB'], bars: { AAA: base, BBB: flat(DIAL_ATR_BARS + 1, 50, 2) }, limits: lim }).fills.length === 0)
  }

  // ── The replay, on seeded walks ──────────────────────────────────────────
  for (const phase of DIAL_PHASES) {
    for (const start of ['cash', 'basket'] as const) {
      const coins = ['AAA', 'BBB', 'CCC']
      const bars = { AAA: walk(11, 140, 100), BBB: walk(22, 140, 8, 0.002), CCC: walk(33, 140, 0.5, -0.002, 0.06) }
      const limits = L({ start, brake: 0 })
      const r = replayDial({ phase, coins, bars, limits })
      const tag = `replay ${phase}/${start}`
      check(`${tag}: one day per bar past the warm-up`, r.days.length === 140 - DIAL_ATR_BARS)
      check(`${tag}: cash never goes below zero`, r.wallet.cash >= -1e-6, `${r.wallet.cash}`)
      check(`${tag}: units never go below zero`, coins.every((c) => (r.wallet.units[c] ?? 0) >= -1e-9))
      check(`${tag}: the fee tally is the fills' fees`, near(r.stats.feesUsd, r.fills.reduce((s, f) => s + f.feeUsd, 0)))
      check(`${tag}: counts match the fills`, r.stats.buys + r.stats.sells === r.fills.length)
      const px = Object.fromEntries(coins.map((c) => [c, bars[c as 'AAA'][139].c]))
      check(`${tag}: the last day is the wallet's value`, near(r.stats.dialUsd, walletValue(r.wallet, px)))
      check(`${tag}: fills come in day order`, r.fills.every((f, k) => k === 0 || f.t >= r.fills[k - 1].t))
      if (!DIAL_PRESETS[phase].buys) check(`${tag}: a phase that does not buy never buys`, r.stats.buys === 0)
      if (!DIAL_PRESETS[phase].sells) check(`${tag}: a phase that does not sell never sells`, r.stats.sells === 0)
      if (start === 'basket') check(`${tag}: left alone is the even basket`, r.days.every((d) => near(d.alone, d.basket)))
      if (start === 'cash') check(`${tag}: cash left alone stays the starting dollars`, r.days.every((d) => near(d.alone, limits.startUsd)))

      // No look-ahead: cutting the bars short must not change any earlier day.
      const short = replayDial({ phase, coins, bars: { AAA: bars.AAA.slice(0, 90), BBB: bars.BBB.slice(0, 90), CCC: bars.CCC.slice(0, 90) }, limits })
      check(`${tag}: later bars change no earlier day`, short.days.every((d, k) => near(d.dial, r.days[k].dial)))
    }
  }
  {
    const coins = ['AAA', 'BBB']
    const bars = { AAA: walk(5, 100, 100), BBB: walk(6, 100, 20) }
    const free = replayDial({ phase: 'accumulation', coins, bars, limits: L({ fee: 0 }) })
    check('replay: no fee, no fees', free.stats.feesUsd === 0 && free.fills.length > 0)
    const idle = replayDial({ phase: 'greed', coins, bars, limits: L() })
    check('replay: greed from cash does nothing, and says so in the numbers', idle.fills.length === 0 && near(idle.stats.dialUsd, DIAL_DEFAULT_LIMITS.startUsd))
    check('replay: too few bars is an empty run, not a throw', replayDial({ phase: 'greed', coins, bars: { AAA: bars.AAA.slice(0, 10), BBB: bars.BBB.slice(0, 10) }, limits: L() }).days.length === 0)
  }

  // ── The brake ────────────────────────────────────────────────────────────
  {
    const coins = ['AAA', 'BBB']
    const bars = { AAA: walk(41, 120, 100, -0.03, 0.03), BBB: walk(42, 120, 20, -0.03, 0.03) }
    const braked = replayDial({ phase: 'bear_trap', coins, bars, limits: L({ brake: 0.1, maxCoin: 1 }) })
    check('brake: a falling wallet trips it', braked.stats.brakedAt !== null)
    check('brake: nothing fills after the day it tripped', braked.fills.every((f) => f.t <= (braked.stats.brakedAt ?? 0)))
    check('brake: nothing is left resting', braked.resting.length === 0)
    const open = replayDial({ phase: 'bear_trap', coins, bars, limits: L({ brake: 0, maxCoin: 1 }) })
    check('brake: off means off', open.stats.brakedAt === null && open.fills.length > braked.fills.length)
  }

  // ── What a person typed ──────────────────────────────────────────────────
  check('basket: tickers in the order given, once each', parseBasket('near, uni $eth  near').join() === 'NEAR,UNI,ETH')
  check('basket: junk is dropped', parseBasket('near; <script> uni').join() === 'NEAR,UNI' || parseBasket('near; <script> uni').every((s) => /^[A-Z0-9.]+$/.test(s)))
  check('basket: one coin is refused', basketRefusal(['NEAR']) !== null)
  check('basket: six coins are refused', basketRefusal(Array.from({ length: DIAL_MAX_COINS + 1 }, (_, i) => `C${i}`)) !== null)
  check('basket: two to five pass', basketRefusal(['A', 'B']) === null && basketRefusal(['A', 'B', 'C', 'D', 'E']) === null)
  {
    const c = clampLimits({ startUsd: -5, maxCoin: 9, maxTurnover: 0, fee: 1, brake: 5 })
    check('limits: pulled into range', c.startUsd === 100 && c.maxCoin === 1 && c.maxTurnover === 0.005 && c.fee === 0.02 && c.brake === 0.9)
    check('limits: nothing typed is the default', JSON.stringify(clampLimits({})) === JSON.stringify(DIAL_DEFAULT_LIMITS))
    check('limits: days are bounded', clampDays(1) === 30 && clampDays(9999) === 365 && clampDays(undefined) === 90)
  }
  {
    const a = [0, 1, 2, 3].map((i) => ({ t: T0 + i * DAY, o: 1, h: 1, l: 1, c: 1 }))
    const b = [3, 1, 1, 0].map((i) => ({ t: T0 + i * DAY + 3600, o: 2, h: 2, l: 2, c: 2 }))
    const al = alignBars({ A: a, B: b })
    check('align: only the days every coin has, oldest first, once each', al.A.length === 3 && al.B.length === 3 && al.B[0].t < al.B[1].t && al.B[1].t < al.B[2].t)
    const bad = alignBars({ A: a, B: [0, 1, 2, 3].map((i) => ({ t: T0 + i * DAY, o: 2, h: 2, l: i === 2 ? 0 : 2, c: 2 })) })
    check('align: a bad bar drops that day from every coin', bad.A.length === 3 && bad.B.length === 3)
  }

  return { pass, fail, failures }
}

if (process.argv[1] && /dial-pins/.test(process.argv[1])) {
  const r = runDialPins()
  for (const f of r.failures) console.log(`❌ ${f}`)
  console.log(`dial pins: ${r.pass} passed, ${r.fail} failed`)
  process.exit(r.fail ? 1 : 0)
}
