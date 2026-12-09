// WHERE A LIMIT FILLS — pins (2026-12-09). The line under a drawing card and
// in the order ticket's limit mode (lib/fills-on): which chain a resting CoW
// order rests on, what that chain's best Uniswap v3 pool pays now, and the
// coin's own chain when the order rests somewhere else. All pure.
//
//   npx tsx scripts/fills-on-pins.ts
import { readFileSync } from 'node:fs'
import { composeLineActions } from '../lib/chart-actions'
import { fillsOnLine, fmtPoolFee, isLimitAsk, limitRestChain, poolGapWords, poolNowFrom, restOnChain } from '../lib/fills-on'
import { composeTicketAsk, freshTicket } from '../lib/order-ticket'
import { limitAtLevel, type RoutesResponse } from '../lib/symbol-venues'
import { chartPairFor } from '../lib/charts'
import { DEFAULT_CHAIN_ID } from '../lib/chains'

type Check = (name: string, ok: boolean, extra?: string) => void

const routes = (rows: Partial<RoutesResponse['routes'][number]>[], amountUsd = 25): RoutesResponse =>
  ({ symbol: 'ETH', source: 'coinbase', amountUsd, last: 2400, leverage: null, routes: rows as RoutesResponse['routes'], notes: [], failed: [], updatedAt: '' })
const spotBuy = (chainId: number, value: number | null, poolFee?: number) =>
  ({ kind: 'spot' as const, venue: 'uniswap', side: 'buy' as const, chainId, quote: value == null ? null : { kind: 'price' as const, value, label: '' }, ...(poolFee ? { poolFee } : {}) })

export function fillsOnPins(check: Check): void {
  // ── the chain is read, never guessed ──────────────────────────────────────
  const level = composeLineActions({ symbol: 'ETH', source: 'coinbase', price: 2300, last: 2400 }).find((o) => o.action.kind === 'limit')!
  check('fills on: a chart level\'s limit sentence names no chain, so it rests where the chat route puts a limit: the picked chain, else the default (Base)',
    !!level && isLimitAsk(level.action.ask) && !/\bon \w+$/.test(level.action.ask) && limitRestChain(level.action.ask)?.chainId === DEFAULT_CHAIN_ID && limitRestChain(level.action.ask)?.chain === 'Base' && limitRestChain(level.action.ask)?.named === false && limitRestChain(level.action.ask, 42161)?.chain === 'Arbitrum' && limitRestChain(level.action.ask, 1)?.chain === 'Ethereum',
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
    limitRestChain(level.action.ask, 10) === null && limitRestChain(level.action.ask, 4663) === null && limitRestChain('limit order: buy 1 ETH for at most 100 USDC on Mars') === null && limitRestChain('Buy $25 of ETH') === null && limitRestChain('Protect my spot ETH if it drops to $2300') === null && restOnChain('Optimism') === null && restOnChain('base')?.chainId === 8453)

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
