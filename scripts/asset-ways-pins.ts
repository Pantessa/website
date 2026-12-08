// asset-ways pins (squad asset-page, lane ways, 2026-12-08): the honesty rules of the Ways picture, pure.
// A chain whose read failed is unread, never nothing; a chain pays only when the plan gave it a row;
// every button carries a row's own ask; no wallet draws no balance. Run: npx tsx scripts/asset-ways-pins.ts
import { readFileSync } from 'node:fs'
import { coinWalletChains, stockWalletChains } from '../components/markets/asset/ways-wallet'
import { wayModes, wayPlan } from '../components/markets/asset/ways-plan'
import { coinFundRoutes, stockFundRoutes } from '../lib/fund-routes'


type Check = (name: string, ok: boolean, extra?: string) => void

/** The ways pins in the harness's (check) shape; the CLI below prints them. */
export function assetWaysPins(check: Check): void {
  const ok = (name: string, cond: boolean, extra?: unknown) => check(`asset-ways: ${name}`, cond, cond ? undefined : JSON.stringify(extra))
  const src = (chainId: number, chainWord: string, token: string, usd: number) => ({ chainId, chainWord, token, balance: usd, usd })

  // A coin: Base (the buy's chain) failed to read, Arbitrum holds $6 USDC, Optimism has USDC and no gas, Ethereum nothing.
  const scan = { sources: [src(42161, 'Arbitrum', 'USDC', 6.1)], stranded: [src(10, 'Optimism', 'USDC', 40)], failedChains: ['Base'] }
  const plan = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan })
  const chains = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan, routes: plan.routes })
  const by = Object.fromEntries(chains.map((c) => [c.name, c]))
  ok('a failed chain is unread, never nothing', by.Base.status === 'unread' && by.Base.usd === null, by.Base)
  ok('a holding under the size is short', by.Arbitrum.status === 'short' && by.Arbitrum.token === 'USDC', by.Arbitrum)
  ok('USDC with no gas is stuck', by.Optimism.status === 'stuck', by.Optimism)
  ok('a read chain with neither token is nothing', by.Ethereum.status === 'nothing', by.Ethereum)
  ok('no chain pays unless the plan gave it a row', chains.every((c) => c.status !== 'pays') && plan.routes.length === 0)

  const buy = { id: 'spot:uniswap:8453:buy', kind: 'spot', venue: 'uniswap', chainId: 8453, label: 'Buy on Base', ask: 'Buy $20 of BTC on Base', side: 'buy', fee: 'swap', feeBps: 20, quote: { kind: 'price', value: 1, label: '$1' }, best: true, ticket: { out: '0.0004 BTC' } } as never
  const body = { symbol: 'BTC', amountUsd: 20, ...plan, chains, updatedAt: '', cached: false }
  const wp = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body })!
  ok('short wallet: quiet button, the row\'s own ask, no green line', wp.primaryQuiet && wp.primary?.ask === 'Buy $20 of BTC on Base' && !wp.canPay && wp.path.length === 0, wp)
  ok('the unread chain says could not read', wp.nodes.find((n) => n.title === 'Base')?.value === 'could not read' && /Could not read Base/.test(wp.sentence), wp.sentence)
  ok('no em dash or arrow in a sentence', !/[—→]/.test(wp.sentence))

  // Rows: Arbitrum covers it.
  const scan2 = { sources: [src(42161, 'Arbitrum', 'USDC', 60), src(8453, 'Base', 'ETH', 5)], stranded: [], failedChains: [] }
  const plan2 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan2 })
  const chains2 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan2, routes: plan2.routes })
  const wp2 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan2, chains: chains2 } })!
  ok('bridge: the button sends the funding row\'s own ask', wp2.primary?.ask === plan2.routes[0].ask && wp2.canPay && wp2.path.join() === 'chain:42161,chain:8453', [wp2.primary, wp2.path])
  ok('bridge: the settle chain sits first, the payer second', wp2.nodes[0].title === 'Base' && wp2.nodes[1].title === 'Arbitrum')

  // Enough ETH on the buy's own chain (squad asset-page, lane polish): the funding plan makes no row from it
  // (it counts USDC there, and rows only from other chains), so it never pays in the picture, and the words say why.
  const scan4 = { sources: [src(42161, 'Arbitrum', 'USDC', 60), src(8453, 'Base', 'ETH', 4428)], stranded: [], failedChains: [] }
  const plan4 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan4 })
  const chains4 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan4, routes: plan4.routes })
  const wp4 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan4, chains: chains4 } })!
  ok('ETH on the buy\'s chain: the plan gives it no row, so it does not pay', plan4.routes.every((r) => r.chainId !== 8453) && chains4.find((c) => c.settle)?.status === 'idle', chains4)
  ok('ETH on the buy\'s chain, another chain pays: the sentence says it is left alone and why', /Your \$4,428 of ETH on Base is left alone: the buy on Base pays in USDC, not ETH\./.test(wp4.sentence) && wp4.nodes[0].word === 'RUNS HERE · NOT SPENT', [wp4.sentence, wp4.nodes[0]])
  const scan5 = { sources: [src(8453, 'Base', 'ETH', 4428)], stranded: [], failedChains: [] }
  const plan5 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan5 })
  const chains5 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan5, routes: plan5.routes })
  const wp5 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan5, chains: chains5 } })!
  ok('only ETH on the buy\'s chain: never "no chain covers it", the token is the reason, the button stays quiet', !/No one chain/.test(wp5.sentence) && /is more than \$20, but the buy on Base pays in USDC/.test(wp5.sentence) && wp5.primaryQuiet && !wp5.canPay && wp5.nodes.find((n) => n.title === 'Base')?.word === 'NOT USDC', [wp5.sentence, wp5.nodes])

  // No wallet: no balance anywhere.
  const wp3 = wayPlan('market', 'BTC', 20, [buy], { kind: 'none' })!
  ok('no wallet: nodes carry quotes, never a balance', wp3.nodes.every((n) => n.tone === 'venue') && !/\$\d+ (USDC|ETH)/.test(JSON.stringify(wp3.nodes)), wp3.nodes)
  ok('modes: only what the rows hold', wayModes([buy]).join() === 'market')

  // A stock: covered on Robinhood Chain; an origin holding more than the size is idle, not "not enough".
  const o = (chainId: number, word: string, token: string, usd: number) => ({ chainId, word, token, usd, gasEth: 1, spendable: true })
  const sscan = { hasGas: true, origins: [o(8453, 'Base', 'ETH', 4000)], gaslessOrigins: [], failedOrigins: ['Optimism'] }
  const sp = stockFundRoutes({ sym: 'ANT', buyUsd: 20, holdingUsd: 60, scan: sscan })
  const sc = stockWalletChains({ buyUsd: 20, needUsd: 20, holdingUsd: 60, scan: sscan, routes: sp.routes })
  ok('stock covered: home pays, a rich origin is idle, a failed origin is unread', sc[0].status === 'pays' && sc.find((c) => c.name === 'Base')?.status === 'idle' && sc.find((c) => c.name === 'Optimism')?.status === 'unread', sc)

  // The preview wallet exists only outside production, and the component opens no wallet itself.
  const data = readFileSync(new URL('../components/markets/asset/ways-data.ts', import.meta.url), 'utf8')
  const comp = readFileSync(new URL('../components/markets/asset/WaysToAct.tsx', import.meta.url), 'utf8')
  const radar = readFileSync(new URL('../components/markets/asset/ways-radar.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../components/markets/asset/ways-to-act.css', import.meta.url), 'utf8')
  ok('preview wallet: read only behind NODE_ENV, twice', (data.match(/process\.env\.NODE_ENV === 'production'/g) ?? []).length >= 2 && /if \(process\.env\.NODE_ENV === 'production'\) return\n\s+const v = new URLSearchParams/.test(data))
  ok('acting goes through onAsk only: no wallet modal, no connect hook, no builder', !/useConnectModal|openConnectModal|useConnect\b|wagmi|sendTransaction|signMessage/.test(comp + radar + data))
  ok('every button carries data-ask and sends that ask', /data-ask=\{a\.ask\}/.test(comp) && /onAsk\(a\.ask\)/.test(comp))
  ok('the full table is one press away', /<RouteTable symbol=\{symbol\} pair=\{pair\} onAsk=\{onAsk\}/.test(comp) && /data-routes-all/.test(comp))
  ok('the stylesheet is flat: no gradient, shadow blur, filter or infinite loop', !/gradient\(|blur\(|drop-shadow|infinite/.test(css) && !/box-shadow:(?! inset 0 -1px 0)/.test(css))
  ok('motion only for a visitor who has not asked for less', /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*\.wta--play \.wta-arm/.test(css) && !/^\.wta--play/m.test(css.split('@media (prefers-reduced-motion: no-preference)')[0]))
}

if (process.argv[1]?.endsWith('asset-ways-pins.ts')) {
  let bad = 0
  assetWaysPins((name, cond, extra) => { if (!cond) bad++; console.log(`${cond ? 'ok ' : 'BAD'} ${name}`, cond ? '' : extra ?? '') })
  console.log(bad === 0 ? 'all asset-ways pins green' : `${bad} asset-ways pins FAILED`)
  process.exit(bad ? 1 : 0)
}
