// Pins for the cost-basis rules (lib/cost-basis.ts, 2026-12-01): what a
// wallet paid for a holding, read from its own transfer history, and the
// words the apps page says it with. Pure: no server, no chain, no DB. The
// harness calls this (scripts/test-api.ts).
// Runnable alone:  npx tsx scripts/cost-basis-pins.ts

import fs from 'node:fs'
import path from 'node:path'
import { boughtPriceText, boughtText, boughtWhenText, buyDateText, costBasisOf, pnlTone, priceText, rowBasisOf, signedPctText, signedUsdText, tilePnlOf, type BasisLeg, type BasisRules } from '../lib/cost-basis'

type Check = (name: string, ok: boolean, extra?: string) => void

const USDG = '0xusdg'
const WETH = '0xweth'
const AAPL = '0xaapl'
const MSFT = '0xmsft'
const RULES: BasisRules = { stables: new Set([USDG]), wrappedNative: WETH, ethUsdAt: (ts) => (ts >= 1000 ? 2000 : null) }
const DAY = 86_400
// 2026-09-18T08:19:28Z
const T0 = 1_789_719_568

let n = 0
const leg = (hash: string, ts: number, direction: 'in' | 'out', contract: string | null, amount: number): BasisLeg => ({ hash, ts, direction, contract, amount })
const buy = (ts: number, token: string, units: number, usd: number): BasisLeg[] => {
  const hash = `0xbuy${n++}`
  return [leg(hash, ts, 'out', USDG, usd), leg(hash, ts, 'in', token, units)]
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps

export function costBasisPins(check: Check) {
  const p = (name: string, ok: boolean, extra?: string) => check(`cost basis: ${name}`, ok, extra)

  // One buy: paid over received is the price.
  {
    const b = costBasisOf(buy(T0, MSFT, 0.05, 25), RULES).get(MSFT)!
    p('one buy keeps its units, cost and date', near(b.units, 0.05) && near(b.costUsd, 25) && b.buys === 1 && b.firstBuyAt === T0 && b.lastBuyAt === T0 && b.unpricedUnits === 0)
    const row = rowBasisOf(b, 0.05, 520)!
    p('one buy prices at paid over received', row.kind === 'bought' && near(row.avgPriceUsd, 500))
    p('gain is today minus paid', row.kind === 'bought' && near(row.pnlUsd!, 1) && near(row.pnlPct!, 4) && !row.partial)
    p('a loss is negative', (() => { const r = rowBasisOf(b, 0.05, 450)!; return r.kind === 'bought' && near(r.pnlUsd!, -2.5) && near(r.pnlPct!, -10) })())
    p('no live price, no gain (the cost still shows)', (() => { const r = rowBasisOf(b, 0.05, null)!; return r.kind === 'bought' && r.pnlUsd === null && r.pnlPct === null && near(r.costUsd, 25) })())
  }

  // Several buys average; legs may arrive in any order.
  {
    const legs = [...buy(T0 + DAY, AAPL, 0.04, 12), ...buy(T0, AAPL, 0.01, 2)]
    const b = costBasisOf(legs, RULES).get(AAPL)!
    p('two buys average their cost', near(b.units, 0.05) && near(b.costUsd, 14) && b.buys === 2)
    p('the first buy is the oldest, whatever order the legs came in', b.firstBuyAt === T0 && b.lastBuyAt === T0 + DAY)
  }

  // A sale takes its share of the cost and leaves the average alone.
  {
    const legs = [...buy(T0, AAPL, 0.1, 30), leg('0xsell', T0 + DAY, 'out', AAPL, 0.04), leg('0xsell', T0 + DAY, 'in', USDG, 13)]
    const b = costBasisOf(legs, RULES).get(AAPL)!
    p('a partial sale keeps the average price', near(b.units, 0.06) && near(b.costUsd, 18) && near(b.costUsd / b.units, 300))
    p('money coming in on a sale is not a buy', b.buys === 1)
  }

  // Sold to zero, then bought again: a fresh position.
  {
    const legs = [...buy(T0, AAPL, 0.1, 30), leg('0xout', T0 + DAY, 'out', AAPL, 0.1), ...buy(T0 + 2 * DAY, AAPL, 0.2, 80)]
    const b = costBasisOf(legs, RULES).get(AAPL)!
    p('a position sold to zero starts again', near(b.units, 0.2) && near(b.costUsd, 80) && b.buys === 1 && b.firstBuyAt === T0 + 2 * DAY)
  }

  // Transfers in have no price.
  {
    const only = costBasisOf([leg('0xgift', T0, 'in', AAPL, 1)], RULES).get(AAPL)!
    p('a transfer in has no cost', only.units === 0 && only.costUsd === 0 && near(only.unpricedUnits, 1))
    p('a holding that only ever arrived by transfer says so', rowBasisOf(only, 1, 300)?.kind === 'transferred')
    const mixed = costBasisOf([...buy(T0, AAPL, 1, 300), leg('0xgift', T0 + DAY, 'in', AAPL, 1)], RULES).get(AAPL)!
    const row = rowBasisOf(mixed, 2, 330)!
    p('a part transferred in is left out of the gain and flagged', row.kind === 'bought' && row.partial && near(row.costUsd, 300) && near(row.pnlUsd!, 30))
    p('a token the history never saw says nothing', rowBasisOf(undefined, 1, 300) === null && rowBasisOf(costBasisOf([], RULES).get(AAPL), 1, 300) === null)
  }

  // Never a cost for more units than are held.
  {
    const b = costBasisOf(buy(T0, AAPL, 1, 300), RULES).get(AAPL)!
    const row = rowBasisOf(b, 0.5, 320)!
    p('the cost covers at most the units held today', row.kind === 'bought' && near(row.costUsd, 150) && near(row.pnlUsd!, 10))
    p('a zero balance says nothing', rowBasisOf(b, 0, 320) === null)
  }

  // Money: stables at a dollar, the native coin at its price that day.
  {
    const eth = costBasisOf([leg('0xe', 2000, 'out', null, 0.01), leg('0xe', 2000, 'in', AAPL, 0.05)], RULES).get(AAPL)!
    p('a buy paid in ETH is priced at ETH that day', near(eth.costUsd, 20) && eth.buys === 1)
    const weth = costBasisOf([leg('0xw', 2000, 'out', WETH, 0.01), leg('0xw', 2000, 'in', AAPL, 0.05)], RULES).get(AAPL)!
    p('wrapped ETH counts as ETH', near(weth.costUsd, 20))
    const old = costBasisOf([leg('0xo', 10, 'out', null, 0.01), leg('0xo', 10, 'in', AAPL, 0.05)], RULES).get(AAPL)!
    p('ETH with no price that day gives no cost (never a guess)', old.units === 0 && near(old.unpricedUnits, 0.05))
    const noFeed = costBasisOf([leg('0xn', 2000, 'out', null, 0.01), leg('0xn', 2000, 'in', AAPL, 0.05)], { ...RULES, ethUsdAt: undefined }).get(AAPL)!
    p('no ETH price feed gives no cost', noFeed.units === 0 && near(noFeed.unpricedUnits, 0.05))
    const refund = costBasisOf([leg('0xr', T0, 'out', USDG, 12), leg('0xr', T0, 'in', USDG, 0.5), leg('0xr', T0, 'in', AAPL, 0.04)], RULES).get(AAPL)!
    p('money back in the same transaction comes off the price', near(refund.costUsd, 11.5))
    const all = costBasisOf([...buy(T0, AAPL, 1, 300), leg('0xb', T0, 'out', null, 0.01), leg('0xb', T0, 'in', USDG, 20)], RULES)
    p('money tokens get no entry of their own', !all.has(USDG) && !all.has(WETH) && all.size === 1)
  }

  // What is not a clean buy is not priced.
  {
    const swap = costBasisOf([...buy(T0, AAPL, 1, 300), leg('0xs', T0 + DAY, 'out', AAPL, 1), leg('0xs', T0 + DAY, 'in', MSFT, 0.6)], RULES)
    p('a token-for-token swap gives the new token no cost', swap.get(MSFT)!.units === 0 && near(swap.get(MSFT)!.unpricedUnits, 0.6) && swap.get(AAPL)!.units === 0)
    const two = costBasisOf([leg('0x2', T0, 'out', USDG, 50), leg('0x2', T0, 'in', AAPL, 0.1), leg('0x2', T0, 'in', MSFT, 0.05)], RULES)
    p('one payment for two tokens cannot be split, so neither is priced', two.get(AAPL)!.units === 0 && two.get(MSFT)!.units === 0)
    const junk = costBasisOf([leg('', T0, 'in', AAPL, 1), leg('0xz', T0, 'in', AAPL, 0), leg('0xz', T0, 'in', AAPL, Number.NaN)], RULES)
    p('legs with no hash or no amount are skipped', junk.size === 0)
    const lookalike = costBasisOf([leg('0xl', T0, 'out', '0xfakeusdg', 10), leg('0xl', T0, 'in', AAPL, 1)], RULES).get(AAPL)!
    p('a lookalike dollar is not money: the buy has no price', lookalike.units === 0 && near(lookalike.unpricedUnits, 1))
  }

  // The tile's total.
  {
    const a = rowBasisOf(costBasisOf(buy(T0, AAPL, 1, 300), RULES).get(AAPL), 1, 330)
    const m = rowBasisOf(costBasisOf(buy(T0, MSFT, 1, 500), RULES).get(MSFT), 1, 450)
    const unpriced = rowBasisOf(costBasisOf(buy(T0, MSFT, 1, 500), RULES).get(MSFT), 1, null)
    const t = tilePnlOf([a, m, unpriced, null, { kind: 'transferred' }])!
    p('the total adds gains and losses over what was paid', near(t.pnlUsd, -20) && near(t.costUsd, 800) && near(t.pnlPct, -2.5) && t.positions === 2)
    p('no row with a cost and a price, no total', tilePnlOf([unpriced, null, { kind: 'transferred' }]) === null && tilePnlOf([]) === null)
  }

  // Words.
  {
    const now = Date.UTC(2026, 11, 1)
    p('a date this year has no year', buyDateText(T0, now) === 'Sep 18')
    p('a date in another year carries it', buyDateText(Date.UTC(2025, 6, 15, 12) / 1000, now) === 'Jul 15, 2025')
    p('a date is written in UTC (server and browser agree)', buyDateText(Date.UTC(2026, 8, 18, 23, 59) / 1000, now) === 'Sep 18')
    p('a price shows cents', priceText(500.049) === '$500.05' && priceText(1234.5) === '$1,234.50' && priceText(0.01234) === '$0.0123')
    const one = rowBasisOf(costBasisOf(buy(T0, MSFT, 0.05, 25), RULES).get(MSFT), 0.05, 520)!
    p('one buy reads as a date and a price', boughtText(one, now) === 'Bought Sep 18 at $500.00', boughtText(one, now))
    const many = rowBasisOf(costBasisOf([...buy(T0, AAPL, 0.04, 12), ...buy(T0 + DAY, AAPL, 0.04, 14)], RULES).get(AAPL), 0.08, 330)!
    p('several buys read as a count and an average', boughtText(many, now) === '2 buys since Sep 18, avg $325.00', boughtText(many, now))
    p('a transfer reads as one', boughtText({ kind: 'transferred' }, now) === 'Transferred in')
    p('the row splits the line: the date by the asset, the price by the amount', boughtWhenText(one, now) === 'Bought Sep 18' && boughtPriceText(one) === 'at $500.00' && boughtWhenText(many, now) === 'Since Sep 18' && boughtPriceText(many) === 'avg $325.00')
    p('a transfer has a date half and no price half', boughtWhenText({ kind: 'transferred' }, now) === 'Transferred in' && boughtPriceText({ kind: 'transferred' }) === null)
    p('a gain wears a plus, a loss a real minus', signedUsdText(3.124) === '+$3.12' && signedUsdText(-0.48) === '−$0.48' && signedUsdText(-1234.4) === '−$1,234')
    p('a gain under half a cent is flat, with no sign', signedUsdText(0.004) === '$0.00' && signedUsdText(-0.004) === '$0.00' && pnlTone(0.004) === null)
    p('percent keeps one place', signedPctText(6.34) === '+6.3%' && signedPctText(-1.25) === '−1.3%' && signedPctText(0.04) === '0.0%')
    p('tone follows the sign', pnlTone(1) === 'pos' && pnlTone(-1) === 'neg' && pnlTone(null) === null)
  }

  // Source fences: the rules stay pure, the page uses the market's colours,
  // and a history cut short is never priced.
  {
    const root = path.resolve(__dirname, '..')
    const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8')
    const rules = read('lib/cost-basis.ts')
    p('the rules file is pure (imports nothing, fetches nothing)', !/^import\s/m.test(rules) && !/\bfetch\(/.test(rules))
    const css = read('components/apps/portfolio.css')
    p('a gain is the market green, a loss the market red', /\.apgp-pnl--pos\s*\{\s*color:\s*var\(--up\)/.test(css) && /\.apgp-pnl--neg\s*\{\s*color:\s*var\(--sell\)/.test(css))
    p('a gain never wears the brand colours', !/\.apgp-pnl[^{]*\{[^}]*var\(--(accent|hot)\)/.test(css))
    const glue = read('lib/robinhood-basis.ts')
    p('a history cut short gives no cost', /if \(!complete\) return null/.test(glue))
    p('a failed read gives no cost (never a throw to the tile)', /\.catch\(\(\) => null\)/.test(glue))
    p('a stock is matched by contract, through the chain list', /dynamicTokenBySymbol\(/.test(glue) && /basis\.get\(contract\)/.test(glue))
    const src = read('lib/splash/sources.ts')
    p('only stocks and ETFs get a cost line', /h\.kind !== 'stock' && h\.kind !== 'etf'\)\) return null/.test(src))
    p('the total covers every holding, not only the rows listed', /const bases = holdings\.map\(basisOf\)/.test(src) && /tilePnlOf\(bases\)/.test(src))
    const reader = read('lib/alchemy.ts')
    p('the transfer reader throws on no answer and reports a cut history', /transfers unavailable/.test(reader) && /complete: sent\.complete && received\.complete/.test(reader))
  }
}

if (require.main === module) {
  let fail = 0
  let pass = 0
  costBasisPins((name, ok, extra) => {
    if (ok) pass++
    else {
      fail++
      console.log(`FAIL ${name}${extra ? ` (${extra})` : ''}`)
    }
  })
  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
