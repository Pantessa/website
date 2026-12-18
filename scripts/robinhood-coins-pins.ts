// ROBINHOOD CHAIN COINS, CHART ONLY — pins (2026-12-17). A coin on Robinhood
// Chain with no Hyperliquid perp charts from its own pinned pool
// (lib/robinhood-coins has the rules). Pinned here:
//
//   the rows      each is pinned by contract address, measured over the
//                 floor, and resolves to its own source and symbol
//   no collision  no row's ticker is a Coinbase product, a static or board
//                 perp, a stock ticker, an index name or a stable; the
//                 resolver asks the registry LAST
//   look only     no side, no venue row, no chip, no ticket; the refusal is
//                 the coin's own sentence, and an index keeps its own
//   the feed      no ten-second frame, no live tail; one host call prices
//                 every coin, and a look-alike token prices nothing
//   swap closed   the stock tape answers nothing for a coin, so the
//                 Robinhood Chain swap builder builds nothing
//   the sitemap   coins are NOT indexed, on purpose; search finds them
//
//   npx tsx scripts/robinhood-coins-pins.ts            (pure)
//   BASE=http://localhost:3000 npx tsx scripts/robinhood-coins-pins.ts   (+ the routes)
import { readFileSync } from 'node:fs'
import {
  CHART_FEED_LABELS,
  chainCoinSymbols,
  chartIndexFor,
  chartPairFor,
  chartableSymbols,
  hlChartTableFrom,
  isChainCoinPair,
  isIndexPair,
  isLookOnlyPair,
  isLookOnlySource,
  isLookOnlySymbol,
  lookOnlyRefusal,
  onRobinhoodChain,
  parseChartAsk,
  tfsForSource,
  type ChartPair,
} from '../lib/charts'
import { chartLiveFeed } from '../lib/chart-live'
import { POOL_MIN_QUOTE_USD } from '../lib/pool-feed'
import { coinPoolOf } from '../lib/pool-feed-server'
import {
  COIN_LOOK_VENUE,
  ROBINHOOD_COINS,
  ROBINHOOD_COIN_CHAIN_ID,
  ROBINHOOD_COIN_NETWORK,
  ROBINHOOD_COIN_SYMBOLS,
  coinLookRefusal,
  robinhoodCoinByPool,
  robinhoodCoinFor,
} from '../lib/robinhood-coins'
import { coinQuotesFrom } from '../lib/robinhood-coins-server'
import { ROBINHOOD_TICKER_SET } from '../lib/robinhood-tickers'
import { searchSymbols } from '../lib/symbol-search'
import { compoundLegKindsFor, missingVenueNotes, venuesFor } from '../lib/symbol-venues'
import { execSidesFor, sidesFor } from '../lib/trade-asks'
import { canTradeAsk, tradeRefusal } from '../lib/trade-venue-gate'

type Check = (name: string, ok: boolean, extra?: string) => void

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const pairOf = (s: string) => chartPairFor(s) as ChartPair

export function robinhoodCoinsPins(check: Check): void {
  const syms = [...ROBINHOOD_COIN_SYMBOLS]

  // ── the rows ──────────────────────────────────────────────────────────────
  check(
    'robinhood coins: the registry is short, on chain 4663, and every row is pinned by lower-case contract address (a 20-byte token; a 20-byte pool or a 32-byte pool id), measured over the pool floor on a dated day',
    ROBINHOOD_COINS.length >= 1 && ROBINHOOD_COINS.length <= 8 && ROBINHOOD_COIN_CHAIN_ID === 4663 && ROBINHOOD_COIN_NETWORK === 'robinhood' &&
      ROBINHOOD_COINS.every((c) => /^0x[0-9a-f]{40}$/.test(c.token) && /^0x([0-9a-f]{40}|[0-9a-f]{64})$/.test(c.pool) && c.measuredUsd >= POOL_MIN_QUOTE_USD && /^\d{4}-\d{2}-\d{2}$/.test(c.measured) && ['WETH', 'USDG'].includes(c.quote) && c.name.length > 0 && c.dex.length > 0),
    JSON.stringify(ROBINHOOD_COINS),
  )
  check(
    'robinhood coins: no two rows share a symbol, a token or a pool, and a symbol is plain upper-case letters and digits',
    new Set(syms).size === syms.length && new Set(ROBINHOOD_COINS.map((c) => c.token)).size === syms.length && new Set(ROBINHOOD_COINS.map((c) => c.pool)).size === syms.length && syms.every((s) => /^[A-Z0-9]{3,12}$/.test(s)),
    syms.join(','),
  )
  check(
    'robinhood coins: every row resolves to ITS OWN source and symbol — source rhcoin, the pair is the pinned pool, the label is "<SYM> / USD" — typed in any case, and the registry finds it by symbol and by pool',
    ROBINHOOD_COINS.every((c) => {
      const p = chartPairFor(c.symbol)
      const lower = chartPairFor(c.symbol.toLowerCase())
      return p?.source === 'rhcoin' && p.symbol === c.symbol && p.pair === c.pool && p.label === `${c.symbol} / USD` && lower?.symbol === c.symbol && lower.source === 'rhcoin' &&
        robinhoodCoinFor(c.symbol) === c && robinhoodCoinByPool(c.pool) === c && robinhoodCoinByPool(c.pool.toUpperCase().replace('0X', '0x')) === c
    }) && robinhoodCoinFor('ETH') === null && robinhoodCoinByPool('0x' + '0'.repeat(40)) === null,
    syms.map((s) => JSON.stringify(chartPairFor(s))).join(' '),
  )

  // ── no collision ──────────────────────────────────────────────────────────
  const charts = src('lib/charts.ts')
  const resolver = charts.slice(charts.indexOf('export function chartPairFor('))
  const resolverBody = resolver.slice(0, resolver.indexOf('\n}\n'))
  check(
    'robinhood coins: no symbol is a stock ticker, an index name, a stable or an indexed (static) chart name; the resolver asks the registry LAST, after Coinbase, the indexes, Hyperliquid and the stocks',
    syms.every((s) => !ROBINHOOD_TICKER_SET.has(s) && chartIndexFor(s) === null && !chartableSymbols().includes(s)) &&
      resolverBody.includes("source: 'rhcoin'") &&
      ['COINBASE_USD.has(', 'INDEX_BY_NAME.get(', "source: 'hyperliquid'", "source: 'robinhood'"].every((mark) => resolverBody.includes(mark) && resolverBody.lastIndexOf(mark) < resolverBody.indexOf("source: 'rhcoin'")) &&
      chartPairFor('ETH')?.source === 'coinbase' && chartPairFor('HYPE')?.source === 'hyperliquid' && chartPairFor('AAPL')?.source === 'robinhood' && chartPairFor('VIX')?.source === 'index' && chartPairFor('PONS')?.source === 'hyperliquid',
  )
  const table = hlChartTableFrom([...syms, 'PONS', 'ZETA'], syms.map((s) => `xyz:${s}`))
  check(
    'robinhood coins: a live Hyperliquid listing that wears a registry ticker never takes the name (main book or builder market) — the page resolves the same cold and warm, and a same-named perp is not presumed the same asset',
    syms.every((s) => !table.has(s)) && table.get('PONS') === 'PONS',
    [...table.keys()].join(','),
  )

  // ── look only ─────────────────────────────────────────────────────────────
  check(
    'robinhood coins: a coin is LOOK ONLY and is not an index — isLookOnlyPair and isChainCoinPair, never isIndexPair; it wears the chain mark; a stock, a coin and a perp are unchanged',
    syms.every((s) => isLookOnlyPair(pairOf(s)) && isChainCoinPair(pairOf(s)) && !isIndexPair(pairOf(s)) && isLookOnlySymbol(s) && onRobinhoodChain(pairOf(s).source)) &&
      isLookOnlySource('rhcoin') && isLookOnlySource('index') && !isLookOnlySource('robinhood') && !isLookOnlySource('coinbase') && !isLookOnlySource('hyperliquid') &&
      isIndexPair(chartPairFor('VIX')) && !isChainCoinPair(chartPairFor('VIX')) && !isLookOnlyPair(chartPairFor('AAPL')) && !isLookOnlyPair(chartPairFor('PONS')) && !isLookOnlySymbol('ETH') &&
      onRobinhoodChain('robinhood') && !onRobinhoodChain('hyperliquid') && !onRobinhoodChain('index') && !onRobinhoodChain('coinbase'),
  )
  check(
    'robinhood coins: NO side, NO venue row, NO compound leg on a coin — and the one note the venue map gives is the coin sentence',
    syms.every((s) => {
      const p = pairOf(s)
      const notes = missingVenueNotes(s, p)
      return sidesFor(p).length === 0 && execSidesFor(p).length === 0 && venuesFor(s, p).length === 0 && compoundLegKindsFor(s, p).length === 0 && notes.length === 1 && notes[0] === coinLookRefusal(s)
    }),
    syms.map((s) => `${s}: sides=${sidesFor(pairOf(s)).length} venues=${venuesFor(s, pairOf(s)).length} notes=${JSON.stringify(missingVenueNotes(s, pairOf(s)))}`).join(' | '),
  )
  check(
    'robinhood coins: the refusal says what the coin is and that Pantessa builds no trade for it — never "is an index" — and an index keeps its own sentence',
    syms.every((s) => lookOnlyRefusal(s) === coinLookRefusal(s) && lookOnlyRefusal(s.toLowerCase()) === coinLookRefusal(s) && lookOnlyRefusal(s).startsWith(`${s} is a coin on Robinhood Chain`) && /does not build a trade for it\.$/.test(lookOnlyRefusal(s)) && !/index|stock/i.test(lookOnlyRefusal(s))) &&
      /^VIX is an index: /.test(lookOnlyRefusal('VIX')) && !/Robinhood/.test(lookOnlyRefusal('VIX')),
    syms.map((s) => lookOnlyRefusal(s)).join(' | '),
  )
  // The sentence shapes the app composes (the ones scripts/macro-pins.ts holds an index to).
  const orders = (s: string) => [`Buy $5 of ${s}`, `Buy $5 of ${s} on robinhood chain`, `Buy $10 of ${s.toLowerCase()} with a card`, `Sell $50 of ${s}`, `Sell all my ${s}`, `Buy 2 ${s}`, `Buy ${s}`, `Long $25 of ${s} on Hyperliquid`, `2x Short $50 of ${s} on Hyperliquid`, `Protect my ${s} long with a 5% stop`, `Supply $50 of ${s} to Aave`, `Fund Robinhood Chain with 20 USDC from Base, then buy $20 of ${s}`]
  check(
    'robinhood coins: the chip gate refuses every order on a coin STRUCTURALLY — a buy, a sell, a card buy, a perp, a stop, a supply, the buy clause of a fund-then-buy — with the coin sentence, whatever the tradability map says',
    syms.every((s) => orders(s).every((a) => !canTradeAsk(a, null) && !canTradeAsk(a, {}) && tradeRefusal(a, null) === coinLookRefusal(s))),
    syms.map((s) => orders(s).map((a) => `${a} → ${canTradeAsk(a, null)} ${JSON.stringify(tradeRefusal(a, null))}`).join(' ; ')).join(' | '),
  )
  check(
    'robinhood coins: a chart ask takes a coin only when it is typed as a ticker ($hookr, HOOKR), so a lower-case word in a sentence never opens its chart',
    syms.every((s) => parseChartAsk(`${s} chart`)?.symbol === s && parseChartAsk(`show me the $${s.toLowerCase()} chart`)?.symbol === s && !parseChartAsk(`show me the ${s.toLowerCase()} chart`)?.pair),
    syms.map((s) => `${JSON.stringify(parseChartAsk(`${s} chart`))} ${JSON.stringify(parseChartAsk(`show me the ${s.toLowerCase()} chart`))}`).join(' | '),
  )

  // ── the feed ──────────────────────────────────────────────────────────────
  const tfs = tfsForSource('rhcoin').map((t) => t.key)
  check(
    'robinhood coins: the frames are 1m to 1d with NO ten-second frame, there is NO live tail, and the footer names the feed "Robinhood Chain pool"',
    !tfs.includes('10s' as (typeof tfs)[number]) && tfs.includes('1m') && tfs.includes('1h') && tfs.includes('1d') &&
      syms.every((s) => chartLiveFeed(pairOf(s)) === null) && CHART_FEED_LABELS.rhcoin === COIN_LOOK_VENUE && COIN_LOOK_VENUE === 'Robinhood Chain pool',
    tfs.join(','),
  )
  check(
    'robinhood coins: the candle read is given the PINNED pool and token (never a search by ticker), and a pair that names another pool gets none',
    ROBINHOOD_COINS.every((c) => {
      const r = coinPoolOf(pairOf(c.symbol))
      return !!r && r.token.toLowerCase() === c.token && r.info.address === c.pool && r.info.chainId === 4663 && r.info.base === c.symbol
    }) && coinPoolOf({ ...pairOf(syms[0]), pair: '0x' + '1'.repeat(40) }) === null && coinPoolOf(chartPairFor('ETH')!) === null && coinPoolOf({ ...pairOf(syms[0]), symbol: 'ETH' }) === null,
  )
  const hostRow = (pool: string, token: string, price: string, h24: string | null) => ({
    id: `robinhood_${pool}`,
    attributes: { address: pool, base_token_price_usd: price, price_change_percentage: h24 === null ? {} : { h24 } },
    relationships: { base_token: { data: { id: `robinhood_${token}` } } },
  })
  const first = ROBINHOOD_COINS[0]
  const body = { data: [...ROBINHOOD_COINS.map((c, i) => hostRow(c.pool, c.token, String(0.001 * (i + 1)), i === 0 ? '25' : null)), hostRow('0x' + '2'.repeat(40), first.token, '9', '1')] }
  const quotes = coinQuotesFrom(body, 1234)
  const lookAlike = coinQuotesFrom({ data: [hostRow(first.pool, '0x' + '3'.repeat(40), '0.5', '1')] })
  check(
    'robinhood coins (quotes, pure): one host answer prices EVERY coin; the day change comes from the 24-hour figure (flat when the host gives none); an unpinned pool, a look-alike base token, a zero price and a junk body price nothing',
    quotes.size === ROBINHOOD_COINS.length && quotes.get(first.symbol)?.last === 0.001 && Math.abs((quotes.get(first.symbol)?.prev ?? 0) - 0.0008) < 1e-12 && quotes.get(first.symbol)?.asOf === 1234 &&
      ROBINHOOD_COINS.slice(1).every((c) => { const q = quotes.get(c.symbol); return !!q && q.prev === q.last }) &&
      lookAlike.size === 0 && coinQuotesFrom({ data: [hostRow(first.pool, first.token, '0', '1')] }).size === 0 && coinQuotesFrom(null).size === 0 && coinQuotesFrom({ data: 'x' }).size === 0,
    JSON.stringify([...quotes]),
  )
  const coinsServer = src('lib/robinhood-coins-server.ts')
  const quotesLib = src('lib/quotes.ts')
  check(
    'robinhood coins (wiring): the quote read is ONE pools/multi call for every pinned pool, through the pool feed\'s lane and call budget (lib/pool-host), and lib/quotes settles every coin off that one read',
    coinsServer.includes("poolHostGet(`/networks/${ROBINHOOD_COIN_NETWORK}/pools/multi/${ROBINHOOD_COINS.map((c) => c.pool).join(',')}`)") && (coinsServer.match(/poolHostGet\(/g) ?? []).length === 1 && !/fetch\(/.test(coinsServer) &&
      (quotesLib.match(/readCoinQuotes\(\)/g) ?? []).length === 1 && src('lib/pool-feed-server.ts').includes("from './pool-host'") && !/fetch\(/.test(src('lib/pool-feed-server.ts')),
  )

  // ── swap closed ───────────────────────────────────────────────────────────
  const tape = src('lib/stock-tape.ts')
  check(
    'robinhood coins (swap closed): the stock tape answers NO FEED for a look-only pair before any quote is read, so a Robinhood Chain swap leg on a coin has nothing to check against and builds nothing; no row is in the stock listing the swap builder resolves tickers from',
    /if \(isLookOnlyPair\(pair\)\) return \{ miss: 'no-feed' \}/.test(tape) && syms.every((s) => !ROBINHOOD_TICKER_SET.has(s)),
  )

  // ── the sitemap, the search ───────────────────────────────────────────────
  check(
    'robinhood coins (sitemap decision): coins are NOT in chartableSymbols, so /t/<COIN> is not indexed (a thin pool can go quiet, and a page the sitemap promised should not be the one that goes dark); chainCoinSymbols lists them for the surfaces that name them',
    syms.every((s) => !chartableSymbols().includes(s)) && chainCoinSymbols().join(',') === syms.join(','),
    chainCoinSymbols().join(','),
  )
  check(
    'robinhood coins (search): each coin is found by its ticker and by its name, and the hit is the coin',
    ROBINHOOD_COINS.every((c) => searchSymbols(c.symbol.toLowerCase()).some((h) => h.symbol === c.symbol) && searchSymbols(c.name.toLowerCase().slice(0, 5)).some((h) => h.symbol === c.symbol)),
    ROBINHOOD_COINS.map((c) => `${c.symbol}: ${searchSymbols(c.symbol.toLowerCase()).map((h) => h.symbol).join(',')}`).join(' | '),
  )
}

/** The routes, on a running server: a real chart and price, nothing to act on, the swap path closed. */
export async function robinhoodCoinsLivePins(check: Check, base: string): Promise<void> {
  const json = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${base}${path}`, init)
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null }
  }
  const sym = ROBINHOOD_COIN_SYMBOLS[0]
  const candles = await json(`/api/charts/candles?symbol=${sym}&tf=1d`)
  const rows = (candles.body?.candles as { t: number; c: number }[] | undefined) ?? []
  // The data host is a free public one: an empty answer under its rate limit is a miss the page says, never a wrong chart.
  check(
    `GET /api/charts/candles?symbol=${sym}&tf=1d → the coin's own pool candles under source rhcoin (or an honest empty series when the data host did not answer)`,
    candles.status === 200 && candles.body?.source === 'rhcoin' && candles.body?.symbol === sym && (rows.length === 0 || (rows.length >= 20 && rows.every((r) => r.c > 0) && rows[rows.length - 1].t > rows[0].t)),
    `${candles.status} ${JSON.stringify(candles.body).slice(0, 300)}`,
  )
  // The data host's free tier refuses an ask older than 180 days. That is the END of history, never "feed down":
  // the chart library takes a failed older page as a dead feed and draws nothing at all.
  const old = await json(`/api/charts/candles?symbol=${sym}&tf=1d&before=${Math.floor(Date.now() / 1000) - 300 * 86_400}`)
  check(
    `GET /api/charts/candles?symbol=${sym}&tf=1d&before=<300 days ago> → the end of history (no bars, exhausted), not "feed unavailable"`,
    old.status === 200 && Array.isArray(old.body?.older) && (old.body?.older as unknown[]).length === 0 && old.body?.exhausted === true && old.body?.error === undefined,
    `${old.status} ${JSON.stringify(old.body).slice(0, 300)}`,
  )
  const tenSec = await json(`/api/charts/trades?symbol=${sym}`)
  check(`GET /api/charts/trades?symbol=${sym} → 400, a pool-charted coin has no print frame`, tenSec.status === 400 && /pool-charted coin/.test(String(tenSec.body?.error)), `${tenSec.status} ${JSON.stringify(tenSec.body)}`)
  const book = await json(`/api/markets/book?symbol=${sym}`)
  check(`GET /api/markets/book?symbol=${sym} → 400, a pool-charted coin has no order book`, book.status === 400 && /pool-charted coin/.test(String(book.body?.error)), `${book.status} ${JSON.stringify(book.body)}`)
  const routes = await json(`/api/markets/routes?symbol=${sym}`)
  check(
    `GET /api/markets/routes?symbol=${sym} → no venue row, and the one note is the coin sentence`,
    routes.status === 200 && Array.isArray(routes.body?.routes) && (routes.body?.routes as unknown[]).length === 0 && (routes.body?.notes as string[] | undefined)?.[0] === coinLookRefusal(sym) && routes.body?.source === 'rhcoin',
    `${routes.status} ${JSON.stringify(routes.body).slice(0, 300)}`,
  )
  const page = await fetch(`${base}/t/${sym}`)
  const html = await page.text()
  check(
    `GET /t/${sym} → the page renders with the coin sentence, no Trade tab and no index or stock copy`,
    page.status === 200 && html.includes('is a coin on Robinhood Chain') && !/is an index: the chart/.test(html) && !/NYSE|market is closed/i.test(html),
    `${page.status} coin=${html.includes('is a coin on Robinhood Chain')}`,
  )
  const smap = await (await fetch(`${base}/sitemap.xml`)).text()
  check('GET /sitemap.xml → no /t/<COIN> row for a pool-charted coin (the sitemap decision, live)', ROBINHOOD_COIN_SYMBOLS.every((s) => !new RegExp(`/t/${s}</loc>`).test(smap)) && /\/t\/ETH<\/loc>/.test(smap))
}

if (process.argv[1]?.endsWith('robinhood-coins-pins.ts')) {
  let failed = 0
  const check: Check = (name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  }
  const run = async () => {
    robinhoodCoinsPins(check)
    if (process.env.BASE) await robinhoodCoinsLivePins(check, process.env.BASE)
    console.log(failed ? `\n${failed} failed` : '\nall robinhood-coins pins green')
    process.exit(failed ? 1 : 0)
  }
  void run()
}
