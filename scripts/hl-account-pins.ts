// Pins for the Hyperliquid account view (squad hyper, lane `account`,
// 2026-12-14): the pure half of lib/hl-account.ts, on payloads shaped the way
// the venue's info API returned them on 2026-12-14, plus source fences on the
// section (it builds nothing, it reads only /info, the auto trades seat is
// where the contract puts it).
// Pure: no server, no chain, no network. Every address and figure is invented.
// Run:  npx tsx scripts/hl-account-pins.ts

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  hlAccountView,
  hlAvailableUsd,
  hlCanDo,
  hlDefaultStops,
  hlDexesSeen,
  hlFundingNextStart,
  hlFundingView,
  hlIsPerpCoin,
  hlPeriods,
  hlRoundPx,
  hlSparkPath,
  type HlAccountRaw,
  type RawHlFunding,
  type RawHlPortfolio,
  type RawHlState,
} from '../lib/hl-account'
import { hlStopOrderAsk, hlTargetOrderAsk } from '../lib/hl-asks'
import { hlCollateralUsd, parseHlIntent } from '../lib/hyperliquid-exec'
import { parseGuardianArm } from '../lib/hl-guardian'
import { hlCloseAsk, hlProtectAsk } from '../lib/apps-trade'

type Check = (name: string, ok: boolean, extra?: string) => void

const T0 = Date.UTC(2026, 11, 14, 12, 0, 0)
const H = 3_600_000

const main: RawHlState = {
  marginSummary: { accountValue: '1000.0', totalNtlPos: '2500.0', totalMarginUsed: '250.0' },
  withdrawable: '700.0',
  assetPositions: [
    {
      position: {
        coin: 'ETH',
        szi: '1.0',
        entryPx: '1400.0',
        positionValue: '1500.0',
        unrealizedPnl: '100.0',
        returnOnEquity: '0.6666',
        liquidationPx: '1200.0',
        marginUsed: '150.0',
        leverage: { type: 'cross', value: 10 },
        cumFunding: { sinceOpen: '2.5' },
      },
    },
    {
      position: {
        coin: 'BTC',
        szi: '-0.02',
        entryPx: '49000.0',
        positionValue: '1000.0',
        unrealizedPnl: '-20.0',
        returnOnEquity: '-0.2',
        liquidationPx: null,
        marginUsed: '100.0',
        leverage: { type: 'isolated', value: 10 },
        cumFunding: { sinceOpen: '-1.25' },
      },
    },
    { position: { coin: 'DUST', szi: '0.0', positionValue: '0.0' } },
  ],
}
const xyz: RawHlState = {
  marginSummary: { accountValue: '200.0', totalNtlPos: '300.0', totalMarginUsed: '60.0' },
  withdrawable: '100.0',
  assetPositions: [
    {
      position: {
        coin: 'xyz:TSLA',
        szi: '1.0',
        entryPx: '290.0',
        positionValue: '300.0',
        unrealizedPnl: '10.0',
        returnOnEquity: '0.1666',
        liquidationPx: '250.0',
        marginUsed: '60.0',
        leverage: { type: 'isolated', value: 5 },
        cumFunding: { sinceOpen: '0.0' },
      },
    },
  ],
}
const portfolio = (dayValue: string, dayPnl: string): RawHlPortfolio => {
  const series = (end: string): [number, string][] => [
    [T0 - 24 * H, '0.0'],
    [T0 - 12 * H, '-5.0'],
    [T0, end],
  ]
  const period = (pnl: string, vlm: string) => ({ accountValueHistory: [[T0 - 24 * H, '900.0'], [T0, dayValue]] as [number, string][], pnlHistory: series(pnl), vlm })
  return [
    ['day', period(dayPnl, '5000.0')],
    ['week', period('40.0', '20000.0')],
    ['month', period('-12.5', '90000.0')],
    ['allTime', period('310.0', '400000.0')],
    ['perpDay', period(dayPnl, '5000.0')],
  ]
}
const raw = (over: Partial<HlAccountRaw> = {}): HlAccountRaw => ({
  states: { '': main, xyz },
  orders: {
    '': [
      { coin: 'ETH', side: 'A', limitPx: '1150.0', sz: '0.0', oid: 11, timestamp: T0 - 2 * H, isTrigger: true, triggerPx: '1250.0', triggerCondition: 'Price below 1250', orderType: 'Stop Market', reduceOnly: true, isPositionTpsl: true },
      { coin: 'ETH', side: 'A', limitPx: '1600.0', sz: '1.0', oid: 12, timestamp: T0 - H, isTrigger: true, triggerPx: '1600.0', triggerCondition: 'Price above 1600', orderType: 'Take Profit Market', reduceOnly: true },
      { coin: 'SOL', side: 'B', limitPx: '50.0', sz: '2.0', oid: 13, timestamp: T0 - 3 * H, isTrigger: false, triggerPx: '0.0', triggerCondition: 'N/A', orderType: 'Limit', reduceOnly: false },
      { coin: 'BAD', side: 'B', limitPx: 'x', sz: '1', oid: 14 },
    ],
    xyz: [],
  },
  fills: [
    { coin: 'ETH', px: '1400.0', sz: '1.0', side: 'B', time: T0 - 5 * H, dir: 'Open Long', closedPnl: '0.0', fee: '0.63', feeToken: 'USDC', tid: 1, oid: 1 },
    { coin: 'SOL', px: '60.0', sz: '3.0', side: 'A', time: T0 - 4 * H, dir: 'Close Long', closedPnl: '-12.5', fee: '-0.002', feeToken: 'USDC', tid: 2, oid: 2 },
    { coin: '@107', px: '20.0', sz: '5.0', side: 'B', time: T0 - 3 * H, dir: 'Buy', closedPnl: '0.0', fee: '0.01', feeToken: 'HYPE', tid: 3, oid: 3 },
    { coin: '#156300', px: '0.4', sz: '10', side: 'B', time: T0 - 2 * H, dir: 'Open Long', closedPnl: '0.0', fee: '0', feeToken: 'USDC', tid: 4, oid: 4 },
  ],
  funding: {
    since: T0 - 7 * 24 * H,
    complete: true,
    rows: [
      { time: T0 - 3 * H, delta: { coin: 'ETH', usdc: '-0.40' } },
      { time: T0 - 2 * H, delta: { coin: 'ETH', usdc: '-0.60' } },
      { time: T0 - 2 * H, delta: { coin: 'BTC', usdc: '0.25' } },
      { time: T0 - H, delta: { coin: 'xyz:TSLA', usdc: '0.05' } },
    ],
  },
  portfolio: portfolio('1230.5', '18.25'),
  spot: { balances: [{ coin: 'USDC', total: '30.5', hold: '0.5' }] },
  abstraction: 'default',
  ...over,
})

function strip(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}
const near = (a: number | null | undefined, b: number, eps = 1e-6) => a != null && Math.abs(a - b) < eps

export function hlAccountPins(check: Check) {
  const a = hlAccountView(raw())

  // ── Positions ──
  check('account: every position across the dexes, largest first', a.positions.map((p) => p.coin).join(',') === 'ETH,BTC,xyz:TSLA', a.positions.map((p) => p.coin).join(','))
  const eth = a.positions[0]
  const btc = a.positions[1]
  const tsla = a.positions[2]
  check('account: a long reads side, size, entry, the venue mark and value', eth.side === 'long' && eth.size === 1 && eth.entryPx === 1400 && eth.markPx === 1500 && eth.valueUsd === 1500)
  check('account: return on margin is a percent', near(eth.roePct, 66.66) && near(btc.roePct, -20))
  check('account: liquidation price and the distance from the mark', eth.liqPx === 1200 && near(eth.liqDistancePct, 20))
  check('account: a null liquidation price stays null, never zero', btc.liqPx === null && btc.liqDistancePct === null)
  check('account: a short reads short with an unsigned size', btc.side === 'short' && btc.size === 0.02 && near(btc.markPx, 50000))
  check('account: funding is money to the trader (the venue counts paid as positive)', eth.fundingUsd === -2.5 && btc.fundingUsd === 1.25 && tsla.fundingUsd === 0)
  check('account: a builder-dex position carries its dex and a bare ticker', tsla.dex === 'xyz' && tsla.ticker === 'TSLA' && eth.dex === '' && eth.ticker === 'ETH')
  check('account: leverage and its type', eth.leverage === 10 && eth.leverageType === 'cross' && btc.leverageType === 'isolated')
  check('account: a zero-size row is not a position', !a.positions.some((p) => p.coin === 'DUST'))

  // ── The band ──
  check('account: value is the venue total (perps and spot) when the portfolio answered', a.accountUsd === 1230.5 && a.accountScope === 'all' && a.perpUsd === 1200)
  const noPf = hlAccountView(raw({ portfolio: undefined }))
  check('account: without the portfolio the value is the perp ledgers, and says so', noPf.accountUsd === 1200 && noPf.accountScope === 'perps' && noPf.periods === null && !noPf.unread.includes('P&L history'))
  check('account: unrealized P&L is the sum over every position', near(a.unrealizedUsd, 90))
  check('account: margin in use, summed over the dexes, as a share of the perp account', a.marginUsedUsd === 310 && near(a.marginSharePct, (310 / 1200) * 100))
  check('account: leverage is notional over value', near(a.leverage, 2800 / 1230.5))
  check('account: periods carry P&L, volume and both series', !!a.periods && a.periods.day.pnlUsd === 18.25 && a.periods.week.pnlUsd === 40 && a.periods.month.pnlUsd === -12.5 && a.periods.allTime.volumeUsd === 400000 && a.periods.day.pnl.length === 3 && a.periods.day.value.length === 2)
  check('account: a portfolio missing a period is not read', hlPeriods([['day', { pnlHistory: [], accountValueHistory: [], vlm: '0' }]]) === null)

  // ── Available to trade: the collateral rule ──
  check('account: classic account, available is the perp ledger', a.availableUsd === 700)
  const unified = hlAccountView(raw({ abstraction: 'unifiedAccount', spot: { balances: [{ coin: 'USDC', total: '5000.0', hold: '1000.0' }] }, states: { '': { ...main, withdrawable: '3.2' }, xyz } }))
  check('account: unified account, available is free spot USDC, not withdrawable', unified.availableUsd === 4000 && unified.unified)
  check('account: available waits for the account mode (no wrong small number)', hlAccountView(raw({ abstraction: undefined })).availableUsd === null)
  const modeFailed = hlAccountView(raw({ abstraction: null }))
  check('account: a failed mode read falls back to the perp ledger and is named', modeFailed.availableUsd === 700 && modeFailed.unread.includes('account mode'))
  let same = true
  for (const abstraction of ['default', 'disabled', 'unifiedAccount', 'portfolioMargin', null]) {
    for (const [w, free] of [[0, 0], [12.5, 0], [0.4, 900], [800, 25], [3, -40]] as const) {
      const mine = hlAvailableUsd({ withdrawable: w, abstraction, spotUsdcFree: free })
      const theirs = hlCollateralUsd({ perpWithdrawable: w, abstraction, spotUsdcFree: free })
      if (mine !== theirs) same = false
    }
  }
  check('account: available equals the order layer\'s hlCollateralUsd on every mode', same)

  // ── Orders ──
  check('account: orders newest first, a malformed row dropped', a.orders.map((o) => o.oid).join(',') === '12,11,13', a.orders.map((o) => o.oid).join(','))
  const stop = a.orders.find((o) => o.oid === 11)!
  const target = a.orders.find((o) => o.oid === 12)!
  const limit = a.orders.find((o) => o.oid === 13)!
  check('account: a stop reads its trigger price and side of the mark', stop.kind === 'stop' && stop.price === 1250 && stop.triggerWhen === 'below' && stop.side === 'sell' && stop.reduceOnly)
  check('account: a position-wide stop has no size of its own', stop.size === null && target.size === 1)
  check('account: a target and a limit read their kinds', target.kind === 'target' && target.triggerWhen === 'above' && limit.kind === 'limit' && limit.price === 50 && limit.side === 'buy' && limit.triggerWhen === null)
  check('account: a position knows the stop and target resting on it', eth.stop?.oid === 11 && eth.target?.oid === 12 && btc.stop === null && btc.target === null)
  const failedOrders = hlAccountView(raw({ orders: { '': null, xyz: [] } }))
  check('account: a failed orders read is named, never an empty list in silence', failedOrders.orders.length === 0 && failedOrders.unread.includes('open orders'))

  // ── Fills ──
  check('account: perp fills only, newest first, the rest counted', !!a.fills && a.fills.map((f) => f.coin).join(',') === 'SOL,ETH' && a.fillsSkipped === 2, `${a.fills?.map((f) => f.coin).join(',')} skipped ${a.fillsSkipped}`)
  check('account: a fill that opened carries no closed P&L; a close carries the venue figure', a.fills![1].closedPnlUsd === null && a.fills![0].closedPnlUsd === -12.5 && a.fills![0].dir === 'Close Long')
  check('account: a rebate keeps its sign', a.fills![0].fee === -0.002 && a.fills![1].fee === 0.63)
  check('account: spot and outcome names are not perps', !hlIsPerpCoin('@107') && !hlIsPerpCoin('#156300') && !hlIsPerpCoin('PURR/USDC') && hlIsPerpCoin('kPEPE') && hlIsPerpCoin('xyz:TSLA'))
  check('account: fills not read yet are null, not an empty list', hlAccountView(raw({ fills: undefined })).fills === null && !hlAccountView(raw({ fills: undefined })).unread.includes('fills') && hlAccountView(raw({ fills: null })).unread.includes('fills'))

  // ── Funding ──
  const f = a.funding!
  check('account: funding paid, received and net over the window', near(f.paidUsd, 1) && near(f.receivedUsd, 0.3) && near(f.netUsd, -0.7) && f.complete)
  check('account: funding per market, largest net first', f.markets.map((m) => m.coin).join(',') === 'ETH,BTC,xyz:TSLA' && near(f.markets[0].netUsd, -1) && near(f.markets[0].paidUsd, 1) && f.markets[2].ticker === 'TSLA')
  check('account: no funding rows is an empty view, not a failure', hlFundingView({ rows: [], since: 0, complete: true }).markets.length === 0)
  // The page boundary: every market's row of one hour shares a timestamp.
  const page: RawHlFunding[] = [
    { time: 1000, delta: { coin: 'A', usdc: '1' } },
    { time: 1000, delta: { coin: 'B', usdc: '1' } },
    { time: 2000, delta: { coin: 'A', usdc: '1' } },
  ]
  const next = hlFundingNextStart(page, 500)
  check('account: the next funding page re-reads the split hour whole', next === 2000 && page.length === 2 && page.every((r) => r.time === 1000))
  const stuck: RawHlFunding[] = [{ time: 2000, delta: { coin: 'A', usdc: '1' } }]
  check('account: a page that cannot advance stops the paging', hlFundingNextStart(stuck, 2000) === null)

  // ── No account, and what was not read ──
  const zero: RawHlState = { marginSummary: { accountValue: '0.0', totalNtlPos: '0.0', totalMarginUsed: '0.0' }, withdrawable: '0.0', assetPositions: [] }
  const zeroPf: RawHlPortfolio = (['day', 'week', 'month', 'allTime'] as const).map((k) => [k, { accountValueHistory: [[T0 - H, '0.0'], [T0, '0.0']], pnlHistory: [[T0 - H, '0.0'], [T0, '0.0']], vlm: '0.0' }])
  const none = hlAccountView({ states: { '': zero, xyz: zero }, orders: { '': [], xyz: [] }, fills: [], funding: { rows: [], since: 0, complete: true }, portfolio: zeroPf, spot: { balances: [] }, abstraction: 'default' })
  check('account: an address with no account has no account', !none.hasAccount && none.stateRead && none.positions.length === 0 && none.accountUsd === 0)
  const flat = hlAccountView({ states: { '': zero }, orders: { '': [] }, portfolio: portfolio('0.0', '0.0'), spot: { balances: [] }, abstraction: 'default' })
  check('account: an account that traded once and holds nothing is still an account', flat.hasAccount)
  const spotOnly = hlAccountView({ states: { '': zero }, orders: {}, spot: { balances: [{ coin: 'USDC', total: '250.0', hold: '0.0' }] }, abstraction: 'unifiedAccount' })
  check('account: spot collateral alone is an account', spotOnly.hasAccount && spotOnly.availableUsd === 250)
  const failed = hlAccountView({ states: { '': null }, orders: {} })
  check('account: a failed state read is not "no account"', !failed.stateRead && failed.unread.includes('account') && failed.accountUsd === null && failed.unrealizedUsd === null)
  const partial = hlAccountView(raw({ states: { '': main, xyz: null }, portfolio: null, funding: null, spot: null }))
  check('account: every failed part is named', ['xyz positions', 'P&L history', 'funding', 'spot balances'].every((w) => partial.unread.includes(w)), partial.unread.join(' | '))

  // ── Other builder dexes ──
  const seen = hlDexesSeen(raw({ funding: { since: 0, complete: true, rows: [{ time: 1, delta: { coin: 'io:NVDA', usdc: '1' } }, { time: 1, delta: { coin: 'xyz:TSLA', usdc: '1' } }] }, fills: [{ coin: 'para:DRV' }, { coin: 'ETH' }] }))
  check('account: a dex first seen in fills or funding is read next', seen.join(',') === 'io,para', seen.join(','))

  // ── Default stop and target prices ──
  const ls = hlDefaultStops({ side: 'long', markPx: 1500, liqDistancePct: 20 })
  check('account: a long\'s stop is under the mark and above liquidation, its target twice as far over', !!ls && ls.stop === 1425 && ls.target === 1650, JSON.stringify(ls))
  const ss = hlDefaultStops({ side: 'short', markPx: 50000, liqDistancePct: null })
  check('account: a short\'s stop is over the mark, its target under', !!ss && ss.stop === 52500 && ss.target === 45000, JSON.stringify(ss))
  const tight = hlDefaultStops({ side: 'long', markPx: 100, liqDistancePct: 4 })
  check('account: a stop never sits past the liquidation price', !!tight && tight.stop === 98 && tight.stop > 96 && tight.target === 104, JSON.stringify(tight))
  check('account: no default when liquidation is too close, or the mark is unknown', hlDefaultStops({ side: 'long', markPx: 100, liqDistancePct: 0.2 }) === null && hlDefaultStops({ side: 'long', markPx: null, liqDistancePct: 20 }) === null)
  check('account: prices are four significant figures', hlRoundPx(46584.2) === 46580 && hlRoundPx(0.0031434) === 0.003143 && hlRoundPx(0) === 0)
  check('account: the stop sentence carries the default price', hlStopOrderAsk({ coin: 'ETH', side: 'long', price: ls!.stop }) === 'Place a stop order at 1425 on my ETH long on Hyperliquid' && hlTargetOrderAsk({ coin: 'ETH', side: 'long', price: ls!.target }) === 'Place a target order at 1650 on my ETH long on Hyperliquid')

  // ── The row asks that already build today ──
  const closeXyz = parseHlIntent(hlCloseAsk({ coin: tsla.ticker, side: tsla.side }))
  check('account: a builder-dex Close carries the bare ticker and parses as a close', hlCloseAsk({ coin: tsla.ticker, side: tsla.side }) === 'Close my TSLA long on Hyperliquid' && closeXyz?.kind === 'close' && closeXyz.coin === 'TSLA', JSON.stringify(closeXyz))
  const protect = parseGuardianArm(hlProtectAsk({ coin: eth.ticker, side: eth.side }))
  check('account: Protect is the Guardian\'s ask, on the position\'s coin', protect?.coin === 'ETH' && protect.kind === 'stop_loss', JSON.stringify(protect))

  // ── The line ──
  const sp = hlSparkPath([[0, -5], [50, 0], [100, 15]], 200, 40, 0)
  check('account: the P&L line spans the box and marks zero', !!sp && sp.d === 'M0.0 40.0 L100.0 30.0 L200.0 0.0' && sp.zeroY === 30 && sp.min === -5 && sp.max === 15, sp?.d)
  check('account: no line for one point or a series that never moves', hlSparkPath([[0, 1]], 10, 10) === null && hlSparkPath([[0, 0], [1, 0], [2, 0]], 10, 10) === null)
  check('account: no zero mark when the series never crosses it', hlSparkPath([[0, 1], [1, 3]], 10, 10)?.zeroY === null)

  // ── What one sentence can do ──
  const can = hlCanDo('ETH', 1442, null)
  check('account: three examples, each a sentence the order layer names the venue in', can.length === 3 && can.every((c) => / on Hyperliquid/.test(c.ask)) && can.map((c) => c.id).join(',') === 'limit,stop,auto')
  const limitPx = Number(can[0].ask.match(/ at ([\d.]+) on Hyperliquid$/)?.[1])
  check('account: the limit example rests below the mark (it would not fill at once)', limitPx > 0 && limitPx < 1442 && can[0].ask === `Long $25 of ETH at ${limitPx} on Hyperliquid`, can[0].ask)
  check('account: the auto example starts with the word Auto', /^Auto long \$50 of ETH on Hyperliquid when it falls to \d+$/.test(can[2].ask), can[2].ask)
  check('account: no mark, no examples (never an invented price)', hlCanDo('ETH', null, null).length === 0 && hlCanDo('ETH', 0, null).length === 0)
  const canHeld = hlCanDo('ETH', 1442, btc)
  check('account: the stop example is the wallet\'s own position when it has one', /on my BTC short on Hyperliquid$/.test(canHeld[1].ask), canHeld[1].ask)

  // ── Source fences ──
  const read = (p: string) => strip(readFileSync(join(process.cwd(), p), 'utf8'))
  const lib = read('lib/hl-account.ts')
  const hook = read('components/apps/hl/use-hl-account.ts')
  const parts = read('components/apps/hl/account.tsx')
  const section = read('components/apps/sections/hyperliquid.tsx')
  check('account: the reads go to /info and nowhere else', /api\.hyperliquid\.xyz\/info/.test(lib) && !/\/exchange/.test(lib + hook + parts + section) && (lib.match(/fetch\(/g) ?? []).length === 1 && !/fetch\(/.test(hook + parts + section))
  check('account: nothing here signs or sends', !/useSendTransaction|useSignTypedData|useWriteContract|signTypedData|signMessage|SignHlActionButton|walletClient/.test(lib + hook + parts + section))
  check('account: a hidden tab reads nothing', /document\.hidden/.test(hook) && /visibilitychange/.test(hook) && /clearInterval/.test(hook) && /abort\(\)/.test(hook))
  const literals = ((parts + section).match(/'[^'\n]*'|`[^`\n]*`|>[^<>{}\n]+</g) ?? []).join('\n')
  check('account: copy has no em dash, arrow or old name', !/[—→–]|Yeetful/i.test(literals), (literals.match(/.*[—→–].*/g) ?? []).join(' | '))
  const fullSrc = readFileSync(join(process.cwd(), 'components/apps/sections/hyperliquid.tsx'), 'utf8')
  const body = fullSrc.slice(fullSrc.indexOf('  // full'))
  const iOrders = body.indexOf('<OrdersBlock')
  const iAuto = body.indexOf('<AutoTrades')
  const iFills = body.indexOf('<FillsBlock')
  check('account: the auto trades seat sits after the open orders and before the fills', iOrders > 0 && iAuto > iOrders && iFills > iAuto && (body.match(/<AutoTrades address=\{address\} density=\{density\} onAsk=\{onAsk\} \/>/g) ?? []).length === 2, `${iOrders} ${iAuto} ${iFills}`)
  check('account: the section still draws from the tile until the live read lands', /live\.account \?\? accountFromTiles\(v, live\.failed\)/.test(section))
  check('account: a failed read is never drawn as "no account"', /const cantRead = !a && !reading && \(live\.failed \|\| !!v\.error\)/.test(section) && /live\.account\s*\?\s*'This wallet has no Hyperliquid account yet/.test(section))
  const css = readFileSync(join(process.cwd(), 'components/apps/hl/account.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  check('account: the stylesheet is flat (no gradient, shadow, blur or glow)', !/gradient|box-shadow|text-shadow|blur\(|drop-shadow/.test(css))
  // The one rule that starts on a shared class is the markets table's own
  // phone columns, scoped to `.hlx-mkt`.
  const heads = (css.match(/^\s*\.[a-z][\w-]*/gm) ?? []).map((c) => c.trim())
  check('account: every rule in the stylesheet starts on an hlx- class', heads.every((c) => c.startsWith('.hlx-') || c === '.apgt-tbl--mkt') && /\.apgt-tbl--mkt\.hlx-mkt/.test(css) && !/\.apgt-tbl--mkt(?!\.hlx-mkt)/.test(css), heads.filter((c) => !c.startsWith('.hlx-')).join(' '))
}

if (process.argv[1] && /hl-account-pins\.ts$/.test(process.argv[1])) {
  let pass = 0
  let fail = 0
  hlAccountPins((name, ok, extra) => {
    if (ok) pass += 1
    else fail += 1
    console.log(`${ok ? '✅' : '❌'} ${name}${extra ? `\n     ${extra}` : ''}`)
  })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
