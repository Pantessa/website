// WHERE A LIMIT FILLS — pins (2026-12-09). Two things, both pure:
//
//   the chain   a limit drawn on the chart rests on the coin's OWN chain and
//               names it in its sentence, as the order ticket does
//               (lib/chart-actions chartLimitChain)
//   the line    under a drawing card and in the ticket's limit mode
//               (lib/fills-on): which chain the order rests on, what that
//               chain's best Uniswap v3 pool pays now, and the coin's own
//               chain when the order rests somewhere else
//
//   npx tsx scripts/fills-on-pins.ts
import { readFileSync } from 'node:fs'
import { CHART_LIMIT_CHAINS, actionKindsFor, chartLimitChain, composeLineActions, composeZoneActions } from '../lib/chart-actions'
import { fillsOnLine, fmtPoolFee, isLimitAsk, limitRestChain, poolGapWords, poolNowFrom, restOnChain } from '../lib/fills-on'
import { composeTicketAsk, freshTicket, limitChainsFor } from '../lib/order-ticket'
import { SPOT_CHAINS, limitAtLevel, type RoutesResponse } from '../lib/symbol-venues'
import { chartPairFor, chartableSymbols } from '../lib/charts'
import { canSellAsk, chainNamedInAsk, heldChainIdsOf } from '../lib/sell-gate'
import { spotChainsFor } from '../lib/token-home'
import { planAsks, planFor } from '../lib/tv/plan'
import type { HeldSymbol } from '../lib/watchlists'
import { buildsNatively } from './ask-ladder'
import { DEFAULT_CHAIN_ID } from '../lib/chains'

type Check = (name: string, ok: boolean, extra?: string) => void

const routes = (rows: Partial<RoutesResponse['routes'][number]>[], amountUsd = 25): RoutesResponse =>
  ({ symbol: 'ETH', source: 'coinbase', amountUsd, last: 2400, leverage: null, routes: rows as RoutesResponse['routes'], notes: [], failed: [], updatedAt: '' })
const spotBuy = (chainId: number, value: number | null, poolFee?: number) =>
  ({ kind: 'spot' as const, venue: 'uniswap', side: 'buy' as const, chainId, quote: value == null ? null : { kind: 'price' as const, value, label: '' }, ...(poolFee ? { poolFee } : {}) })

export function fillsOnPins(check: Check): void {
  // ── a chart limit rests on the coin's own chain ───────────────────────────
  const limitOf = (symbol: string, price: number, last: number, heldChainIds?: readonly number[]) =>
    composeLineActions({ symbol, source: 'coinbase', price, last, heldChainIds }).find((o) => o.action.kind === 'limit')?.action.ask ?? ''
  check('chart limit: the sentence names the coin\'s own chain: ETH on Base, UNI and LINK on Ethereum, ARB on Arbitrum (a chainless limit built on the default chain, which for UNI was Base)',
    / USDC on Base$/.test(limitOf('ETH', 2300, 2400)) && / USDC on Ethereum$/.test(limitOf('UNI', 9, 10)) && / USDC on Ethereum$/.test(limitOf('LINK', 11, 10)) && / USDC on Arbitrum$/.test(limitOf('ARB', 0.4, 0.5)),
    [limitOf('ETH', 2300, 2400), limitOf('UNI', 9, 10), limitOf('LINK', 11, 10), limitOf('ARB', 0.4, 0.5)].join(' | '))
  check('chart limit: a coin whose own chain has no CoW book (OP: Optimism) rests on Base, the ticket\'s first chain for it',
    chartLimitChain('OP', 'buy')?.word === 'Base' && limitChainsFor('OP')[0]?.word === 'Base' && / USDC on Base$/.test(limitOf('OP', 1, 1.2)))
  const limitCoins = (chartableSymbols() as string[]).map((s) => chartPairFor(s)).filter((p): p is NonNullable<typeof p> => !!p && actionKindsFor(p.symbol, p.source).has('limit'))
  const listed = limitCoins.filter((p) => spotChainsFor(p.symbol))
  const unlisted = limitCoins.filter((p) => !spotChainsFor(p.symbol))
  check('chart limit: for every charted coin the home table lists, the chart rests a limit on the chain the order ticket opens on',
    listed.length >= 20 && listed.every((p) => chartLimitChain(p.symbol, 'buy')?.word === limitChainsFor(p.symbol)[0]?.word && chartLimitChain(p.symbol, 'sell')?.word === limitChainsFor(p.symbol)[0]?.word),
    listed.filter((p) => chartLimitChain(p.symbol, 'buy')?.word !== limitChainsFor(p.symbol)[0]?.word).map((p) => p.symbol).join(' '))
  check('chart limit: a coin the home table does not list keeps a chainless sentence (nothing here knows where it trades)',
    chartLimitChain('NOTLISTEDCOIN', 'buy') === null && unlisted.every((p) => { const a = limitOf(p.symbol, 0.9, 1); return a !== '' && !chainNamedInAsk(a).named }),
    unlisted.map((p) => limitOf(p.symbol, 0.9, 1)).filter((a) => chainNamedInAsk(a).named).join(' | '))
  check('chart limit: its three chains are the CoW rows of the venue map\'s chain table, in the same order (that file imports this one, so the rows are written twice)',
    JSON.stringify(CHART_LIMIT_CHAINS) === JSON.stringify(SPOT_CHAINS.filter((c) => c.cow).map((c) => ({ id: c.id, word: c.word }))))
  const holds = (chainIds: number[]): HeldSymbol[] => [{ symbol: 'UNI', valueUsd: 100, amount: 10, chains: chainIds.map(String), chainIds } as HeldSymbol]
  const sellOn = (chainIds: number[]) => limitOf('UNI', 11, 10, heldChainIdsOf(holds(chainIds), 'UNI'))
  check('chart limit: a SELL rests where the wallet holds the coin when that is not its own chain, so the chip is never hidden from a wallet that can fill it',
    / USDC on Base$/.test(sellOn([8453])) && canSellAsk(sellOn([8453]), holds([8453])) && / USDC on Ethereum$/.test(sellOn([1, 8453])) && / USDC on Arbitrum$/.test(sellOn([42161])) && / USDC on Ethereum$/.test(sellOn([10])) && / USDC on Ethereum$/.test(limitOf('UNI', 11, 10)) && heldChainIdsOf(null, 'UNI') === undefined && heldChainIdsOf(holds([8453]), 'LINK') === undefined,
    [sellOn([8453]), sellOn([1, 8453]), sellOn([42161]), sellOn([10])].join(' | '))
  check('chart limit: a BUY ignores where the wallet holds the coin (it rests on the coin\'s own chain)',
    / USDC on Ethereum$/.test(limitOf('UNI', 9, 10, [8453])))
  const drawn = [
    ...composeLineActions({ symbol: 'UNI', source: 'coinbase', price: 9, last: 10 }),
    ...composeLineActions({ symbol: 'UNI', source: 'coinbase', price: 11, last: 10, heldChainIds: [8453] }),
    ...composeZoneActions({ symbol: 'LINK', source: 'coinbase', p1: 8, p2: 9, last: 10 }),
    ...composeZoneActions({ symbol: 'ARB', source: 'coinbase', p1: 0.6, p2: 0.7, last: 0.5 }),
  ].map((o) => o.action.ask)
  const box = planAsks(planFor([{ id: 'box1', name: 'long_position', points: [{ price: 9 }], props: { stopLevel: 5000, profitLevel: 20000 } }], { symbol: 'UNI', source: 'coinbase', last: 10, pricescale: 10_000 }))
  check('chart limit: every sentence a level, a zone and a position box now write still builds natively, and each limit among them names a chain the sell gate and the line read the same way',
    [...drawn, ...box].every((a) => buildsNatively(a)) && [...drawn, ...box].filter(isLimitAsk).length >= 5 && [...drawn, ...box].filter(isLimitAsk).every((a) => chainNamedInAsk(a).chainId !== null && chainNamedInAsk(a).chainId === limitRestChain(a)?.chainId),
    [...drawn, ...box].filter((a) => !buildsNatively(a)).join(' | '))

  // ── the chain is read, never guessed ──────────────────────────────────────
  const level = composeLineActions({ symbol: 'ETH', source: 'coinbase', price: 2300, last: 2400 }).find((o) => o.action.kind === 'limit')!
  const bare = level.action.ask.replace(/ on Base$/, '')
  check('fills on: a limit sentence that names no chain (a coin the home table does not list) rests where the chat route puts a limit: the picked chain, else the default (Base)',
    !!level && isLimitAsk(bare) && !chainNamedInAsk(bare).named && limitRestChain(bare)?.chainId === DEFAULT_CHAIN_ID && limitRestChain(bare)?.chain === 'Base' && limitRestChain(bare)?.named === false && limitRestChain(bare, 42161)?.chain === 'Arbitrum' && limitRestChain(bare, 1)?.chain === 'Ethereum' && limitRestChain(level.action.ask, 42161)?.chain === 'Base' && limitRestChain(level.action.ask)?.named === true,
    level?.action.ask)
  check('fills on: the chat route still skips home-chain inference and the spend retarget for a limit (the line\'s "picked chain, else default" rule is the route\'s own)',
    (() => {
      const src = readFileSync('app/api/chat/route.ts', 'utf8')
      return /const targetChain = namedNative \?\? pickerChain \?\? chainById\(DEFAULT_CHAIN_ID\)!/.test(src) && /buildChain\.id === targetChain\.id && swapIntent\.mode !== 'limit' && !swapIntent\.problem/.test(src) && /allowRetarget = [^\n]*swapIntent\.mode !== 'limit'/.test(src)
    })())
  const table = limitAtLevel('UNI', 'Ethereum', 25, 9, 10)!
  const pair = chartPairFor('UNI')
  const ticket = pair ? composeTicketAsk(pair, { ...freshTicket(pair, 'buy', { usd: 25, last: 10, type: 'limit' }) }, 10) : null
  check('fills on: a sentence that names its chain (the route table\'s, the ticket\'s) rests there, whatever is picked',
    limitRestChain(table.ask, 8453)?.chain === 'Ethereum' && limitRestChain(table.ask)?.named === true && !!ticket && ticket.ok && limitRestChain(ticket.ask, 42161)?.named === true,
    `${table.ask} | ${ticket && ticket.ok ? ticket.ask : 'no ticket ask'}`)
  check('fills on: no line for a chain with no CoW book (Optimism, Robinhood Chain), an unknown chain, or a sentence that is not a limit',
    limitRestChain(bare, 10) === null && limitRestChain(bare, 4663) === null && limitRestChain('limit order: buy 1 ETH for at most 100 USDC on Mars') === null && limitRestChain('Buy $25 of ETH') === null && limitRestChain('Protect my spot ETH if it drops to $2300') === null && restOnChain('Optimism') === null && restOnChain('base')?.chainId === 8453)

  // ── the pool is the venue map's own quote, on the order's chain only ──────
  const r = routes([spotBuy(8453, 2403.12, 500), spotBuy(1, 2401, 3000), spotBuy(42161, null), { kind: 'spot', venue: 'uniswap', side: 'sell', chainId: 10, quote: { kind: 'price', value: 2400, label: '' }, poolFee: 500 }])
  check('fills on: the pool is the Uniswap buy quote on the order\'s chain, with the pool fee that quote came from and the size it was quoted at',
    poolNowFrom(r, 8453)?.poolFee === 500 && poolNowFrom(r, 8453)?.usdPerToken === 2403.12 && poolNowFrom(r, 8453)?.sizeUsd === 25 && poolNowFrom(r, 1)?.poolFee === 3000)
  check('fills on: no pool where the map has no quote, no pool fee, or only a sell row (the line then says where and stops)',
    poolNowFrom(r, 42161) === null && poolNowFrom(r, 10) === null && poolNowFrom(routes([spotBuy(8453, 2400)]), 8453) === null && poolNowFrom(null, 8453) === null)
  check('fills on: a pool fee reads as a percent (100 → 0.01%, 500 → 0.05%, 3000 → 0.3%, 10000 → 1%)',
    fmtPoolFee(100) === '0.01%' && fmtPoolFee(500) === '0.05%' && fmtPoolFee(3000) === '0.3%' && fmtPoolFee(10000) === '1%')
  check('fills on: the gap says over or under the chart, and under a hundredth of a percent it says level',
    poolGapWords(2403.12, 2400) === '0.13% over this chart' && poolGapWords(2388, 2400) === '0.50% under this chart' && poolGapWords(2400.05, 2400) === 'level with this chart' && poolGapWords(0, 2400) === null && poolGapWords(2400, 0) === null)

  // ── the line ──────────────────────────────────────────────────────────────
  const rest = limitRestChain(level.action.ask)!
  const eth = fillsOnLine({ symbol: 'ETH', feed: 'coinbase', rest, last: 2400, pool: poolNowFrom(r, rest.chainId) })
  check('fills on: the line names the venue, the chain and the feed the chart draws, and says they are different markets',
    eth.where === 'Rests on CoW Swap on Base and fills when the market on Base reaches your price. This chart is Coinbase, a different market.', eth.where)
  check('fills on: with a quote it adds what the same dollars pay in that chain\'s best pool, the pool fee and the gap from the chart',
    eth.pool === 'A $25 buy on Uniswap v3 on Base pays $2,403.12 per ETH now (the 0.05% pool), 0.13% over this chart.' && eth.text === `${eth.where} ${eth.pool}`, eth.pool ?? 'no pool')
  check('fills on: ETH\'s own chain is Base, so an order resting on Base carries no "trades deepest" note; without a quote or a chart price the line still stands',
    eth.home === null && fillsOnLine({ symbol: 'ETH', feed: 'coinbase', rest, last: null, pool: null }).text === eth.where && /pays \$2,403\.12 per ETH now \(the 0\.05% pool\)\.$/.test(fillsOnLine({ symbol: 'ETH', feed: 'coinbase', rest, last: null, pool: poolNowFrom(r, 8453) }).pool ?? ''))
  check('fills on: a pool on another chain is never quoted for this order',
    fillsOnLine({ symbol: 'ETH', feed: 'coinbase', rest, last: 2400, pool: poolNowFrom(r, 1) }).pool === null)
  check('fills on: a UNI level drawn on the chart now rests on Ethereum, so its card line names Ethereum and carries no "trades deepest" note',
    (() => { const r2 = limitRestChain(limitOf('UNI', 9, 10)); return !!r2 && r2.chain === 'Ethereum' && fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest: r2, last: 10, pool: null }).home === null })())
  const uni = fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: null })
  const uniTicket = fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: null, seat: 'ticket' })
  check('fills on: a coin whose own chain is elsewhere (UNI: Ethereum) says so when the order rests on Base, and points at the seat that can move it',
    uni.home === 'UNI trades deepest on Ethereum. The order ticket can rest it there.' && uniTicket.home === 'UNI trades deepest on Ethereum. Pick Ethereum above to rest it there.' && fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest: restOnChain('Ethereum')!, last: 10, pool: null }).home === null,
    uni.home ?? 'no home note')
  check('fills on: a coin the home table does not list gets no "trades deepest" claim',
    fillsOnLine({ symbol: 'NOTLISTEDCOIN', feed: 'coinbase', rest, last: 1, pool: null }).home === null)
  check('fills on: the line is plain text a wallet-less reader can take in: no dash punctuation, no address, no promise of a fill',
    [eth.text, uni.text, uniTicket.text].every((t) => !/[—–]/.test(t) && !/0x[0-9a-fA-F]{6}/.test(t) && !/\bwill fill\b|\bguarantee/i.test(t)))

  // ── the seats ─────────────────────────────────────────────────────────────
  const chart = readFileSync('components/markets/chart/AdvancedChart.tsx', 'utf8')
  const ticketSrc = readFileSync('components/markets/trade/OrderTicket.tsx', 'utf8')
  const route = readFileSync('app/api/markets/routes/route.ts', 'utf8')
  check('fills on (sources): a drawing card and the ticket\'s limit mode both draw the line from lib/fills-on, and the chart reads the chain picker the chat route reads',
    /fillsOnLine\(/.test(chart) && /data-fills-on=/.test(chart) && /useYeetfulStore\(\(s\) => s\.selectedChainId\)/.test(chart) && /fillsOnLine\(/.test(ticketSrc) && /restOnChain\(st\.limitChain\)/.test(ticketSrc) && /data-fills-on=/.test(ticketSrc))
  check('fills on (sources): the venue map sends the pool fee its Uniswap quote came from',
    /poolFee = FEE_TIERS\[i\]/.test(route) && /poolFee: q\.poolFee/.test(route))
}

if (process.argv[1]?.endsWith('fills-on-pins.ts')) {
  let failed = 0
  fillsOnPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  })
  console.log(failed ? `\n${failed} failed` : '\nall fills-on pins green')
  process.exit(failed ? 1 : 0)
}
