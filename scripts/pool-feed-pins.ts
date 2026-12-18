// THE CHART'S POOL FEED — pins (2026-12-09). The chart can draw one Uniswap
// v3 pool on the chain its limits rest on, in place of the venue's candles
// (lib/pool-feed has the rules). Pinned here:
//
//   which coins   the chain is the one the chart's limit sentences name; a
//                 stock, an index, a perp-only market and an unlisted coin
//                 have no pool feed
//   which pool    the deepest by its quote side, over a floor
//   the candles   the data host's rows, cleaned
//   the words     the footer's name for the feed, and the "fills on" line
//                 saying what the chart is
//   the wiring    the datafeed never mixes the two markets; the server
//                 answers a miss without keeping it
//
//   npx tsx scripts/pool-feed-pins.ts            (pure)
//   BASE=http://localhost:3000 npx tsx scripts/pool-feed-pins.ts   (+ the route)
import { readFileSync } from 'node:fs'
import { CHART_LIMIT_CHAINS, chartLimitChain } from '../lib/chart-actions'
import { CHART_FEED_LABELS, chartableSymbols, isPrintTf, VENUE_TFS } from '../lib/charts'
import { fillsOnLine } from '../lib/fills-on'
import { POOL_FEED, POOL_HOST_FRAME, POOL_MIN_QUOTE_USD, POOL_NETWORK, POOL_POLL_MS, POOL_TFS, candlesFromPoolRows, pickPool, poolChainById, poolFeeWords, poolFeedChain, poolFeedWords, poolHasTf, poolHostUrl, poolPairWords, type PoolInfo } from '../lib/pool-feed'
import { TF_SECONDS } from '../lib/tv/resolution'

type Check = (name: string, ok: boolean, extra?: string) => void

const A = (n: number) => `0x${String(n).padStart(40, '0')}`
const UNI_POOL: PoolInfo = { chainId: 1, chain: 'Ethereum', address: A(1), fee: 3000, base: 'UNI', quote: 'WETH', quoteUsd: 1_400_000 }

export function poolFeedPins(check: Check): void {
  // ── which coins, which chain ──────────────────────────────────────────────
  check('pool feed: the chain is the coin\'s own (UNI Ethereum, ETH Base, ARB Arbitrum), or Base when its own chain has no CoW book (OP)',
    poolFeedChain('UNI')?.id === 1 && poolFeedChain('ETH')?.id === 8453 && poolFeedChain('ARB')?.id === 42161 && poolFeedChain('OP')?.id === 8453)
  const eligible = chartableSymbols().filter((s) => poolFeedChain(s))
  check('pool feed: for every coin that has one, the chain is the chain the chart\'s limit sentence names (the chart draws the market its own limit fills on)',
    eligible.length >= 20 && eligible.every((s) => poolFeedChain(s)?.id === chartLimitChain(s, 'buy')?.id),
    `${eligible.length} eligible`)
  check('pool feed: a stock, an index, a builder-dex market and a coin the home table does not list have none',
    poolFeedChain('AAPL') === null && poolFeedChain('US10Y') === null && poolFeedChain('GOLD') === null && poolFeedChain('ZRO') === null && poolFeedChain('NOPE') === null,
    ['AAPL', 'US10Y', 'GOLD', 'ZRO'].map((s) => `${s}:${poolFeedChain(s)?.word ?? 'none'}`).join(' '))
  check('pool feed: the data host has a name for exactly the chains a limit can rest on, and only those can be asked for by id',
    CHART_LIMIT_CHAINS.every((c) => !!POOL_NETWORK[c.id]) && Object.keys(POOL_NETWORK).length === CHART_LIMIT_CHAINS.length && poolChainById(10) === null && poolChainById(4663) === null && poolChainById(1)?.word === 'Ethereum')

  // ── the frames ────────────────────────────────────────────────────────────
  check('pool feed: it serves every venue frame and no print frame (10s is built from a venue\'s prints), each on the bar grid the chart uses',
    VENUE_TFS.every((t) => poolHasTf(t.key)) && POOL_TFS.every((t) => !isPrintTf(t)) && !poolHasTf('10s') && POOL_TFS.every((t) => POOL_HOST_FRAME[t]?.seconds === TF_SECONDS[t]))
  check('pool feed: the browser asks about once a minute (the data host allows about ten calls a minute for the whole server)', POOL_POLL_MS >= 30_000)

  // ── which pool ────────────────────────────────────────────────────────────
  const cands = [
    { address: A(1), fee: 500, quote: 'USDC', quoteUsd: 300_000 },
    { address: A(2), fee: 3000, quote: 'WETH', quoteUsd: 1_400_000 },
    { address: A(3), fee: 10000, quote: 'WETH', quoteUsd: 90_000 },
  ]
  check('pool feed: the pool holding the most of its quote side is the one drawn', pickPool(cands)?.address === A(2))
  check('pool feed: a pool under the floor is not drawn (a thin pool\'s candles are one wallet\'s trades), and the floor is at least $25,000',
    pickPool([{ address: A(1), fee: 3000, quote: 'WETH', quoteUsd: POOL_MIN_QUOTE_USD - 1 }]) === null && pickPool([{ address: A(1), fee: 3000, quote: 'WETH', quoteUsd: POOL_MIN_QUOTE_USD }])?.address === A(1) && POOL_MIN_QUOTE_USD >= 25_000)
  check('pool feed: the zero address, a malformed address and an unreadable balance are never picked',
    pickPool([{ address: `0x${'0'.repeat(40)}`, fee: 500, quote: 'USDC', quoteUsd: 9e9 }, { address: '0x12', fee: 500, quote: 'USDC', quoteUsd: 9e9 }, { address: A(4), fee: 500, quote: 'USDC', quoteUsd: NaN }]) === null && pickPool([]) === null)

  // ── the candles ───────────────────────────────────────────────────────────
  const rows = [
    [3600 * 3, 10, 12, 9, 11, 1100],
    [3600 * 2, 9, 10.5, 8.5, 10, 500],
    [3600 * 2, 9, 10.5, 8.5, 10, 500], // the same bar twice
    [3600, 0, 1, 1, 1, 5], // a zero open
    [7, 1, 1, 1], // short
    'junk',
    [1800, 1, 1, 1, 1, 1], // the oldest bar, listed out of order
    [3600 * 4, 11, 10, 12, 11.5, null], // high and low swapped by the host, no volume
  ]
  const c = candlesFromPoolRows(rows)
  check('pool feed: the host\'s rows (newest first) become candles oldest first, one per open time; a row with a zero price, a short row and junk are dropped',
    c.map((x) => x.t).join() === [1800, 7200, 10800, 14400].join(), c.map((x) => x.t).join())
  check('pool feed: a bar\'s high and low always hold its open and close, and a missing volume is zero, never a guess',
    c.every((x) => x.h >= Math.max(x.o, x.c) && x.l <= Math.min(x.o, x.c)) && c[3].h === 12 && c[3].l === 10 && c[3].v === 0)
  check('pool feed: dollar volume is turned into the coin\'s own units at the bar\'s typical price (the unit a venue\'s candles carry)',
    Math.abs(c[2].v - 1100 / ((12 + 9 + 11) / 3)) < 1e-9)
  check('pool feed: an older page holds only bars that opened strictly BEFORE the cursor (the host includes the bar AT it)',
    candlesFromPoolRows(rows, 10800).map((x) => x.t).join() === [1800, 7200].join() && candlesFromPoolRows(null).length === 0 && candlesFromPoolRows({}).length === 0)

  // ── the words ─────────────────────────────────────────────────────────────
  check('pool feed: the fee reads as a percent (100 → 0.01%, 500 → 0.05%, 3000 → 0.3%, 10000 → 1%)',
    [100, 500, 3000, 10000].map(poolFeeWords).join() === '0.01%,0.05%,0.3%,1%')
  check('pool feed: the footer names the venue, the pair, the fee and the chain; the feed\'s label is "Uniswap v3"',
    poolFeedWords(UNI_POOL) === 'Uniswap v3 · UNI/WETH 0.3% · Ethereum' && poolPairWords(UNI_POOL) === 'UNI/WETH 0.3%' && CHART_FEED_LABELS[POOL_FEED] === 'Uniswap v3')
  check('pool feed: the credit links the data host\'s own page for that pool, by address',
    poolHostUrl(UNI_POOL) === `https://www.geckoterminal.com/eth/pools/${A(1)}` && poolHostUrl({ chainId: 10, address: A(1) }) === null)

  const rest = { chainId: 1, chain: 'Ethereum', named: true }
  const venue = fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: null })
  const same = fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: null, chartPool: UNI_POOL })
  const other = fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest: { chainId: 8453, chain: 'Base', named: true }, last: 10, pool: null, chartPool: UNI_POOL })
  check('fills on: on the venue\'s candles the line still says the chart is a different market',
    /This chart is Coinbase, a different market\.$/.test(venue.where), venue.where)
  check('fills on: on the pool of the chain the order rests on, the line says the chart is ONE POOL IN THAT MARKET and names it; it never says the chart is the whole market (CoW fills from every pool on the chain)',
    /fills when the market on Ethereum reaches your price\. This chart is one pool in that market: UNI\/WETH 0\.3% on Uniswap v3\.$/.test(same.where) && !/different market/.test(same.where) && !/Coinbase/.test(same.where), same.where)
  const quote = { chainId: 1, usdPerToken: 10.1, poolFee: 3000, sizeUsd: 25 }
  check('fills on: the "a $25 buy pays" sentence is on the venue\'s chart and on another chain\'s pool, and is gone on the pool of the chain the order rests on (the chart shows that price itself)',
    fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: quote }).pool !== null && fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: quote, chartPool: UNI_POOL }).pool === null && fillsOnLine({ symbol: 'UNI', feed: 'coinbase', rest, last: 10, pool: quote, chartPool: { ...UNI_POOL, chainId: 8453, chain: 'Base' } }).pool !== null)
  check('fills on: on a pool of ANOTHER chain the chart is still a different market, and the line says which pool chain it is',
    /This chart is a Uniswap v3 pool on Ethereum, a different market\.$/.test(other.where) && /Rests on CoW Swap on Base/.test(other.where), other.where)

  // ── the wiring (read from source) ─────────────────────────────────────────
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const datafeed = read('lib/tv/datafeed.ts')
  check('datafeed: only the page\'s own symbol is drawn from the pool (a compared symbol stays on its venue), through /api/charts/pool with the chain in the address',
    /const onPool = \(symbol: string\) => poolChainId !== null && symbol\.toUpperCase\(\) === main/.test(datafeed) && /\/api\/charts\/pool\?symbol=\$\{encodeURIComponent\(symbol\)\}&tf=\$\{tf\}&chain=\$\{poolChainId\}/.test(datafeed))
  check('datafeed: a switch drops everything known about the main series and every read that started before it (two markets are never spliced into one chart)',
    /epoch\+\+/.test(datafeed) && /if \(at !== epoch\) throw new Error\('feed changed'\)/.test(datafeed) && /return await historyOnce\(symbol, tf, period, at\)\s*\} catch \(err\) \{\s*if \(at === epoch\) throw err/.test(datafeed) && /if \(sub\.dead \|\| at !== epoch \|\| !body\?\.candles\?\.length\) return/.test(datafeed) && /series\.delete\(k\)/.test(datafeed))
  check('datafeed: a venue\'s prints never fold into a pool\'s bar (the stream is closed on a switch and not opened under a pool), and a pool answers the ten-second frame empty',
    /if \(poolChainId !== null\) \{\s*hooks\.onTail\?\.\('idle'\)\s*return\s*\}/.test(datafeed) && /sub\.closeTape\?\.\(\)\s*sub\.closeTape = null\s*sub\.seenAt = 0/.test(datafeed) && /if \(pool && isPrintTf\(tf\)\) return \{ bars: \[\], meta: \{ noData: true \} \}/.test(datafeed))
  check('datafeed: a pool with nothing to draw says so once (the page goes back to the venue) instead of failing in a retry loop',
    /if \(pool && !body\?\.candles\?\.length\) \{\s*hooks\.onPoolMiss\?\.\(/.test(datafeed))

  const server = read('lib/pool-feed-server.ts')
  check('server: the pool comes from Uniswap\'s own factory by token address (never a search by ticker), against the chain\'s stable and wrapped ETH, every fee tier',
    /functionName: 'getPool', args: \[token\.address, q\.address, fee\]/.test(server) && /UNI_V3_FACTORY\[chainId\]/.test(server) && /POOL_FEE_TIERS\.map/.test(server))
  // RE-PINNED 2026-12-17: the lane moved to lib/pool-host so the Robinhood Chain coins (lib/robinhood-coins-server) share its one call budget.
  const host = read('lib/pool-host.ts')
  check('server: calls to the data host leave one at a time (the ONE lane in lib/pool-host, shared by every reader), a window is kept, and a refusal serves the last good window marked stale instead of nothing',
    /function inLane/.test(host) && /CALL_GAP_MS = 1_\d00/.test(host) && /poolHostGet\(/.test(server) && !/fetch\(/.test(server) && /return \{ candles: hit\.candles, stale: true \}/.test(server) && /WINDOW_TTL_MS = \d\d_000/.test(server))
  check('server: the data host is read without a key (nothing here reads the environment)', !/process\.env/.test(server) && !/process\.env/.test(host) && /https:\/\/api\.geckoterminal\.com\/api\/v2/.test(host))

  const route = read('app/api/charts/pool/route.ts')
  check('route: "is there a pool" never reads the data host (it answers before any candle read), and a miss is never kept by the CDN',
    route.indexOf("if (info) return NextResponse.json") > 0 && route.indexOf("if (info) return NextResponse.json") < route.indexOf('loadPoolWindow(pool, tf)') && /const miss = [\s\S]{0,400}headers: NO_STORE/.test(route))

  const shell = read('components/markets/chart/AdvancedChart.tsx')
  check('chart: the switch is offered only when the server found a pool; the foot names the pool and credits the data host while it is drawn; TradingView\'s credit stays',
    /poolHome && \(poolOffered \|\| poolChainId !== null\)/.test(shell) && /poolFeedWords\(poolInfo\)/.test(shell) && /data-pool-attribution/.test(shell) && /data-tv-attribution/.test(shell))
  check('chart: a pool that was asked for and has not drawn is asked for once more, then the chart goes back to the venue (never an empty plot)',
    /if \(poolChainId === null \|\| poolInfo \|\| !pair\) return[\s\S]{0,400}resetData\(\)[\s\S]{0,300}showFeedRef\.current\(null, `The pool feed did not answer/.test(shell))
  check('chart: choosing the ten-second frame on a pool goes back to the venue and says why; the ticket\'s line follows what the chart draws',
    /if \(isPrintTf\(next\) && feed\.poolChain\(\) !== null\) showFeedRef\.current\(null,/.test(shell) && /useChartPool\(sym\)/.test(read('components/markets/trade/OrderTicket.tsx')))
}

/** The route's own answers that need no chain and no data host. */
export async function poolFeedLivePins(check: Check, base: string): Promise<void> {
  const get = async (q: string) => {
    const res = await fetch(`${base}/api/charts/pool?${q}`)
    return { status: res.status, cache: res.headers.get('cache-control') ?? '', body: (await res.json().catch(() => null)) as Record<string, unknown> | null }
  }
  const stock = await get('symbol=AAPL&info=1')
  check('GET /api/charts/pool?symbol=AAPL&info=1 → no pool for a stock', stock.status === 200 && stock.body?.pool === null, JSON.stringify(stock.body))
  const stockCandles = await get('symbol=AAPL&tf=1h')
  check('GET /api/charts/pool?symbol=AAPL&tf=1h → an empty series that says "no pool feed", never kept',
    stockCandles.status === 200 && stockCandles.body?.error === 'no pool feed' && Array.isArray(stockCandles.body?.candles) && (stockCandles.body?.candles as unknown[]).length === 0 && /no-store/.test(stockCandles.cache), JSON.stringify(stockCandles.body))
  const tenSec = await get('symbol=UNI&tf=10s')
  check('GET /api/charts/pool?symbol=UNI&tf=10s → no ten-second frame on a pool', tenSec.status === 200 && tenSec.body?.error === 'no such frame on a pool', JSON.stringify(tenSec.body))
  const badChain = await get('symbol=UNI&tf=1h&chain=10')
  const badSym = await get('symbol=%3Cscript%3E&tf=1h')
  check('GET /api/charts/pool → 400 for a chain no limit can rest on (Optimism) and for a malformed symbol', badChain.status === 400 && badSym.status === 400, `${badChain.status} ${badSym.status}`)
  // The chain read: a pool on Ethereum, or an honest "none found" when the chain did not answer. Never another chain's pool.
  const uni = await get('symbol=UNI&info=1')
  const pool = uni.body?.pool as PoolInfo | null | undefined
  check('GET /api/charts/pool?symbol=UNI&info=1 → the pool is on Ethereum, with its address, fee and pair (or none when the chain did not answer)',
    uni.status === 200 && (pool === null || (pool?.chainId === 1 && /^0x[0-9a-fA-F]{40}$/.test(pool.address) && pool.base === 'UNI' && [100, 500, 3000, 10000].includes(pool.fee) && pool.quoteUsd >= POOL_MIN_QUOTE_USD)), JSON.stringify(uni.body))
}

if (process.argv[1]?.endsWith('pool-feed-pins.ts')) {
  let failed = 0
  const check: Check = (name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  }
  const run = async () => {
    poolFeedPins(check)
    if (process.env.BASE) await poolFeedLivePins(check, process.env.BASE)
    console.log(failed ? `\n${failed} failed` : '\nall pool-feed pins green')
    process.exit(failed ? 1 : 0)
  }
  void run()
}
