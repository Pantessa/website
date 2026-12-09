// SEO pins, lane `assets` (squad seo, 2026-11-30) — the /t/<SYM> pages as a
// search engine reads them.
//
// What is pinned is every RULE that keeps an asset page findable and honest:
//
//   · one title and one description rule per family (coin, stock token,
//     perp, index), inside a result page's width, with "price" or "chart";
//   · the facts under the cockpit are built from the repo's own tables and
//     never say a stock token is a share, that funding is a yield, or that a
//     venue's maximum leverage is a suggestion;
//   · a live number is words plus the time it was read, and no number at
//     all when the read did not land;
//   · every asset page links to 8–12 others, none to itself, each to a page
//     that exists, and every page in a family is linked from its family;
//   · the JSON-LD parses and holds only what the page shows (a FAQPage that
//     IS the visible Q&A; never a FinancialProduct or an Offer);
//   · one address per page: `/t/btc` answers 308 to `/t/BTC` with its query,
//     an unknown symbol answers 404, a known token without a chart keeps its
//     honest 200 + noindex.
//
//   npx tsx scripts/seo-assets-pins.ts                              # the pure half
//   BASE=http://localhost:4731 npx tsx scripts/seo-assets-pins.ts   # + the served half (a `next start`, never the dev server)
//
// The served half fetches as Googlebot and reads the HTML with no script run.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chartPairFor, chartableSymbols, normalizeChartSymbol, perpTwinOf, primeHlPerps, type ChartPair } from '../lib/charts'
import { PERP_FEE_PCT, assetFacts, assetFamilies, assetFamilyOf, assetJsonLd, assetLiveText, fmtAssetPrice, fmtAssetStamp, relatedCount, relatedMarkets, stockHoursLine, RELATED_MAX, RELATED_MIN, type AssetLive } from '../lib/asset-seo'
import { perpRowsFrom, readAssetLive } from '../lib/asset-seo-live'
import { canonicalAssetSegment } from '../lib/asset-seo-path'
import { SWAP_FEE_PCT } from '../lib/fees'
import { resetHlUniverse } from '../lib/hl-universe'
import { REGIONAL_NOTE } from '../lib/markets-copy'
import { fmtLivePrice } from '../lib/markets-quotes'
import { ASSET_DESCRIPTION_MAX, ASSET_HUBS_LIVE, ASSET_HUB_PATHS, ASSET_TITLE_MAX, assetHubFor, symbolPageSeo } from '../lib/markets-seo'
import { SITE_URL } from '../lib/site-url'

type Check = (name: string, ok: boolean, extra?: string) => void

const src = (p: string) => readFileSync(p, 'utf8')
const pairOf = (s: string): ChartPair => {
  const p = chartPairFor(s)
  if (!p) throw new Error(`no pair for ${s}`)
  return p
}
type Ld = { '@type'?: string; [k: string]: unknown }
const parseLd = (s: string): Ld[] => JSON.parse(s) as Ld[]
const typesOf = (s: string): string[] => parseLd(s).map((n) => String(n['@type']))

/** Every stylesheet in the repo (the class-prefix check). */
function stylesheets(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) stylesheets(p, out)
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

const LIVE = (over: Partial<AssetLive> = {}): AssetLive => ({ at: Date.UTC(2026, 10, 30, 14, 5), readAt: Date.UTC(2026, 10, 30, 14, 5), last: 97123.4, unit: 'usd', chg: 1190, chgPct: 1.24, basis: '24h', feed: 'coinbase', perp: null, ...over })

export function seoAssetsPins(check: Check): void {
  const all = chartableSymbols()
  const seos = all.map((s) => symbolPageSeo(s))

  // ── Titles and descriptions ───────────────────────────────────────────
  const longTitle = seos.filter((x) => x.title.length > ASSET_TITLE_MAX)
  const longDesc = seos.filter((x) => x.description.length > ASSET_DESCRIPTION_MAX)
  check(
    `seo/assets (titles): all ${all.length} chartable pages have a title of at most ${ASSET_TITLE_MAX} characters that says "price" or "chart", and a description of at most ${ASSET_DESCRIPTION_MAX}`,
    all.length > 250 && longTitle.length === 0 && longDesc.length === 0 && seos.every((x) => /\b(?:price|chart)\b/i.test(x.title)),
    `long titles ${longTitle.length}${longTitle[0] ? ` (${longTitle[0].title})` : ''}, long descriptions ${longDesc.length}`,
  )
  check('seo/assets (titles): no two pages share a title or a description', new Set(seos.map((x) => x.title)).size === seos.length && new Set(seos.map((x) => x.description)).size === seos.length)
  const btc = symbolPageSeo('BTC')
  const nvda = symbolPageSeo('NVDA')
  const hype = symbolPageSeo('HYPE')
  const xmr = symbolPageSeo('XMR')
  const us10y = symbolPageSeo('US10Y')
  check(
    'seo/assets (titles): one rule per family — a coin leads with name and ticker and says price; a stock token says "24/7 stock token" (24/7 is the token\'s trading, never the chart\'s: review S1), never "stock" alone; a perp leads with "<TICKER> perp"; an index is a chart, with no "price", "live" or "trade"',
    btc.title === 'Bitcoin (BTC) price and live chart | Pantessa' &&
      symbolPageSeo('eth').title === 'Ethereum (ETH) price and live chart | Pantessa' &&
      nvda.title === 'NVIDIA (NVDA) 24/7 stock token: price chart | Pantessa' &&
      seos.filter((x) => x.pair?.source === 'robinhood').every((x) => !/24\/7 (?:price )?chart|chart[^|]*24\/7/i.test(x.title) && !/24\/7 (?:price )?chart/i.test(x.description)) &&
      hype.title === 'HYPE perp: live price chart on Hyperliquid | Pantessa' &&
      xmr.title === 'XMR perp: Monero live price chart on Hyperliquid | Pantessa' &&
      us10y.title === 'US10Y chart — US 10-year Treasury yield | Pantessa Markets' &&
      !/\b(?:price|live|trade|buy|sell|24\/7)\b/i.test(us10y.title),
    [btc.title, nvda.title, hype.title, us10y.title].join(' · '),
  )
  check(
    'seo/assets (titles): a long company name still fits (the brand goes first, then "price"; the name and ticker stay), and a coin with no name is titled by its ticker once',
    symbolPageSeo('AMC').title.length <= ASSET_TITLE_MAX && /^AMC Entertainment Holdings Inc\. \(AMC\) 24\/7 stock token/.test(symbolPageSeo('AMC').title) && symbolPageSeo('VIRTUAL').title === 'VIRTUAL price and live chart | Pantessa',
    symbolPageSeo('AMC').title,
  )
  check(
    'seo/assets (descriptions): each says what a visitor can do — a stock token names Robinhood Chain and that access is regional, a perp says long or short, an index says delayed and here to read and offers no side',
    /Robinhood Chain/.test(nvda.description) && /Access is regional/.test(nvda.description) && /stock token/.test(nvda.description) &&
      /long or short/.test(hype.description) && /Hyperliquid/.test(hype.description) &&
      /Coinbase spot/.test(btc.description) && /your wallet signs/.test(btc.description) &&
      /delayed/.test(us10y.description) && /here to read/.test(us10y.description) && !/\b(?:buy|sell|swap|long|short)\b/i.test(us10y.description),
  )
  check(
    'seo/assets (titles): the name in a title is the name in the H1 (lib/markets COIN_NAMES) — "Ethereum", not a second spelling',
    /Ethereum \(ETH\)/.test(symbolPageSeo('ETH').title) && symbolPageSeo('ETH').name === 'Ethereum' && !/COIN_NAMES: Record/.test(src('lib/markets-seo.ts')),
  )
  check(
    'seo/assets (unlisted): an unknown symbol and a known token with no chart keep their honest titles, and neither has a pair (so neither is indexed)',
    /is not listed/.test(symbolPageSeo('ZZZZNOTREAL').title) && symbolPageSeo('ZZZZNOTREAL').pair === null && symbolPageSeo('USDC').pair === null && !/price|chart \|/.test(symbolPageSeo('USDC').title),
  )

  // ── The facts ─────────────────────────────────────────────────────────
  const now = new Date('2026-11-28T15:00:00Z') // a Saturday
  const facts = all.map((s) => assetFacts(pairOf(s), { now }))
  const everyWord = facts.map((f) => [f.subject, ...f.rows.map((r) => r.text), ...f.faq.flatMap((q) => [q.q, q.a]), f.twin?.note ?? ''].join(' '))
  const banned = /\b(?:best|guarantee[ds]?|profits?|returns?|recurring|invest(?:ment)?|should (?:buy|sell)|Yeetful|Dune)\b/i
  const bad = everyWord.findIndex((t) => banned.test(t))
  check(
    `seo/assets (honesty): across all ${facts.length} pages the block never says best, profit, returns, a recurring buy, an investment, "should buy", the old name or Dune, and has no empty sentence`,
    bad === -1 && facts.every((f) => f.rows.length >= 3 && f.rows.every((r) => r.text.trim().length > 20 && !/undefined|null|NaN/.test(r.text)) && f.faq.length >= 2),
    bad === -1 ? '' : `${facts[bad].symbol}: ${banned.exec(everyWord[bad])?.[0]}`,
  )
  const stocks = facts.filter((f) => f.family === 'stock')
  check(
    `seo/assets (stock tokens): all ${stocks.length} stock pages say the token is not a share, carry the regional note the product already prints, name Robinhood Chain and USDG, and never call the token a share or its price "the stock price"`,
    stocks.length > 190 &&
      stocks.every((f) => {
        const t = [...f.rows.map((r) => r.text), ...f.faq.flatMap((q) => [q.q, q.a])].join(' ')
        return /It is a token, not a share\./.test(t) && t.includes(REGIONAL_NOTE) && /Robinhood Chain/.test(t) && /settle in USDG/.test(t) && !/\bis a share\b|\bthe stock(?:’s|'s)? price\b|\banyone\b|\beveryone\b|\bshareholder\b/i.test(t) && /does not predict the next open/.test(t)
      }),
  )
  check(
    'seo/assets (stock hours): the hours line is fixed words — regular hours, holidays excepted, the chart\'s feed weekdays only — with no open/closed verdict a search snippet could show days late or a holiday could make false (review S2), whatever the clock',
    stockHoursLine() === assetFacts(pairOf('NVDA'), { now: new Date('2026-11-26T15:00:00Z') }).rows.find((r) => r.id === 'hours')!.text &&
      stockHoursLine() === assetFacts(pairOf('NVDA'), { now }).rows.find((r) => r.id === 'hours')!.text &&
      /9:30 to 16:00 ET on weekdays, except market holidays/.test(stockHoursLine()) && /prints on weekdays only/.test(stockHoursLine()) &&
      !/\bopen now\b|\bclosed now\b|next opens|By that clock/.test(stockHoursLine()) && !/nyseSession/.test(src('lib/asset-seo.ts')),
    stockHoursLine().slice(0, 110),
  )
  check(
    'seo/assets (stock feed): no stock page says its chart or feed runs 24/7, overnight or on weekends (the tape prints on weekdays only: lib/quotes RH_WIDE_WINDOW); the weekend Q&A answers No and says the token itself can trade at any hour (review M2)',
    stocks.every((f) => {
      const t = [...f.rows.map((r) => r.text), ...f.faq.flatMap((q) => [q.q, q.a])].join(' ')
      const wk = f.faq.find((q) => /move on weekends/.test(q.q))
      return !/24\/7 (?:market-data )?tape|prints overnight|prints on weekends|chart (?:runs|moves) 24\/7/i.test(t) && !!wk && /^No\. /.test(wk.a) && /weekdays only/.test(wk.a) && /token can trade on-chain at any hour/.test(wk.a)
    }),
  )
  const perps = facts.filter((f) => f.family === 'perp')
  check(
    `seo/assets (perps): every perp page says a perp is a contract with margin in USDC, that funding is a payment between longs and shorts and not a yield, and states the builder fee from lib/fees (${PERP_FEE_PCT})`,
    perps.length >= 5 &&
      perps.every((f) => {
        const t = f.rows.map((r) => r.text).join(' ')
        return /perpetual contract on Hyperliquid/.test(t) && /margin is in USDC/.test(t) && /it is not a yield/.test(t) && !/\bearn\b|\bincome\b|\bAPY\b/i.test(t) && (!PERP_FEE_PCT || t.includes(`up to ${PERP_FEE_PCT} of the fill`)) && !/on Hyperliquid on Hyperliquid/.test(t)
      }),
  )
  const btcFacts = assetFacts(pairOf('BTC'), { now })
  const solFacts = assetFacts(pairOf('SOL'), { now })
  const ethFacts = assetFacts(pairOf('ETH'), { now })
  check(
    'seo/assets (coins): "trades on" is the venue map\'s own answer — BTC swaps on Uniswap and rests limits on CoW Swap; ETH adds Aave and Lido; SOL, which lives on Solana, gets no spot sentence and no swap fee, only the perp',
    /Uniswap on Base, Ethereum and Arbitrum/.test(btcFacts.rows.find((r) => r.id === 'where')!.text) && /CoW Swap/.test(btcFacts.rows.find((r) => r.id === 'where')!.text) &&
      /Aave/.test(ethFacts.rows.find((r) => r.id === 'where')!.text) && /Lido/.test(ethFacts.rows.find((r) => r.id === 'where')!.text) && !/Lido|Aave/.test(btcFacts.rows.find((r) => r.id === 'where')!.text) &&
      /SOL lives on Solana, so Pantessa builds no spot swap/.test(solFacts.rows.find((r) => r.id === 'where')!.text) && !/Uniswap/.test(solFacts.rows.find((r) => r.id === 'where')!.text) &&
      btcFacts.rows.find((r) => r.id === 'fee')!.text.includes(SWAP_FEE_PCT) && !solFacts.rows.find((r) => r.id === 'fee')!.text.includes(SWAP_FEE_PCT),
  )
  const ixFacts = assetFacts(pairOf('US10Y'), { now })
  check(
    'seo/assets (indexes): an index page says it is here to read, offers no way to act and no fee, names its nearest listed thing, and its data as delayed',
    ixFacts.canOrder === false && !ixFacts.rows.some((r) => r.id === 'fee' || r.id === 'where') && /here to read/.test(ixFacts.rows[0].text) && ixFacts.near.length > 0 && chartPairFor(ixFacts.near[0].symbol) !== null && /delayed up to 15 minutes/.test(ixFacts.rows.find((r) => r.id === 'feed')!.text),
  )

  // ── The live line ─────────────────────────────────────────────────────
  const coinUp = assetLiveText(pairOf('BTC'), LIVE())
  const coinDown = assetLiveText(pairOf('BTC'), LIVE({ chgPct: -2.5 }))
  const coinFlat = assetLiveText(pairOf('BTC'), LIVE({ chgPct: 0.001 }))
  check(
    'seo/assets (live): a coin\'s line is its price in dollars, the move in words over the last 24 hours, the feed by name and the time it was read',
    coinUp.lead === 'BTC price' && coinUp.value === '$97,123' && coinUp.change === 'up 1.24% in the last 24 hours' && coinDown.change === 'down 2.50% in the last 24 hours' && coinFlat.change === 'unchanged in the last 24 hours' &&
      coinUp.source === 'Coinbase' && coinUp.stamp === '14:05 UTC, 30 Nov 2026' && coinUp.perp === null && fmtAssetStamp(Date.UTC(2026, 0, 2, 3, 4)) === '03:04 UTC, 2 Jan 2026',
    `${coinUp.lead}: ${coinUp.value}, ${coinUp.change} · ${coinUp.source} · ${coinUp.stamp}`,
  )
  const stockTape = assetLiveText(pairOf('NVDA'), LIVE({ last: 142.31, chgPct: 1.2, basis: 'prev-close', feed: 'robinhood' }))
  const stockYahoo = assetLiveText(pairOf('NVDA'), LIVE({ last: 142.31, chgPct: 1.2, basis: 'prev-close', feed: 'yahoo' }))
  check(
    'seo/assets (live): a stock token\'s number is the extended-hours tape\'s, measured from the previous close, never "the stock price"; when the fallback feed answered, the line says it is a regular-session price and names Yahoo Finance',
    stockTape.lead === 'NVDA last on the extended-hours tape' && stockTape.value === '$142.31' && stockTape.change === 'up 1.20% from the previous close' && stockTape.source === 'Robinhood' &&
      stockYahoo.lead === 'NVDA last regular-session price' && stockYahoo.source === 'Yahoo Finance',
  )
  const perpLive = assetLiveText(pairOf('HYPE'), LIVE({ last: 34.1234, chgPct: -2.1, feed: 'hyperliquid', perp: { fundingHr: 0.0000125, oiUsd: 1_234_000_000, maxLeverage: 10 } }))
  const perpBare = assetLiveText(pairOf('HYPE'), LIVE({ last: 34.1234, chgPct: null, feed: 'hyperliquid', perp: { fundingHr: null, oiUsd: null, maxLeverage: null } }))
  const perpNeg = assetLiveText(pairOf('HYPE'), LIVE({ feed: 'hyperliquid', perp: { fundingHr: -0.00002, oiUsd: 0, maxLeverage: null } }))
  check(
    'seo/assets (live): a perp\'s line is its mark price, funding as the venue states it (per hour, beside "settled every hour"; never "/ 8h") with who pays whom, open interest in dollars, and the venue\'s maximum leverage as a limit and not a suggestion; a number the venue did not state is left out, never printed as zero',
    perpLive.lead === 'HYPE perp mark price' && perpLive.value === '$34.1234' &&
      perpLive.perp === 'Funding: +0.0013% per hour, longs pay shorts. Open interest: $1.23B. The venue’s maximum leverage on this market is 10x. That is the venue’s limit, not a suggestion.' &&
      perpBare.perp === null && perpBare.change === '' && /shorts pay longs/.test(perpNeg.perp ?? '') && !/Open interest/.test(perpNeg.perp ?? '') && !/leverage/.test(perpNeg.perp ?? ''),
    perpLive.perp ?? '',
  )
  const ixOpen = assetLiveText(pairOf('US10Y'), LIVE({ last: 4.837, unit: 'yield', chg: -0.018, chgPct: -0.37, basis: 'index-open', feed: 'index' }))
  const ixShut = assetLiveText(pairOf('NDX'), LIVE({ last: 27495.25, unit: 'level', chg: 120, chgPct: 0.44, basis: 'index-closed', feed: 'index' }))
  check(
    'seo/assets (live): an index prints in its own unit — a yield in percent, moved in basis points — with no dollar sign, measured since its last close (or over its last session once shut), and its source is "index data, delayed"',
    ixOpen.value === '4.837%' && ixOpen.change === '−1.8 bp since the last close' && ixOpen.lead === 'US10Y last value' && /delayed up to 15 minutes/.test(ixOpen.source) &&
      ixShut.value === '27,495.25' && ixShut.change === '+0.44% in its last session' && !/\$/.test(ixShut.value),
    `${ixOpen.value} ${ixOpen.change} · ${ixShut.value} ${ixShut.change}`,
  )
  check(
    'seo/assets (live): the price ladder is the header\'s own (lib/markets-quotes fmtLivePrice), so the text and the header print one number',
    [0.00001234, 0.0123, 0.5, 1, 7.1329, 99.99, 100, 2365.123, 9999.5, 10000, 97123.4, NaN].every((n) => fmtAssetPrice(n) === fmtLivePrice(n)) && fmtAssetPrice(null) === '—',
  )
  const rows = perpRowsFrom([
    { universe: [{ name: 'BTC', maxLeverage: 40 }, { name: 'kPEPE', maxLeverage: 10 }, { name: 'GONE', maxLeverage: 3, isDelisted: true }, { name: 'ZERO', maxLeverage: 3 }] },
    [
      { markPx: '97000.5', prevDayPx: '96000', funding: '0.0000125', openInterest: '1000' },
      { markPx: '0.012', prevDayPx: '0', funding: 'x', openInterest: '5' },
      { markPx: '1', prevDayPx: '1', funding: '0', openInterest: '1' },
      { markPx: '0', prevDayPx: '1', funding: '0', openInterest: '1' },
    ],
  ])
  check(
    'seo/assets (live): the venue\'s answer is read by position — mark, day-ago price, hourly funding, open interest in dollars, max leverage — a delisted or unpriced market is dropped, a field the venue left out is null, and a broken payload reads as no rows',
    rows.size === 2 && rows.get('BTC')!.mark === 97000.5 && rows.get('BTC')!.prevDay === 96000 && rows.get('BTC')!.fundingHr === 0.0000125 && rows.get('BTC')!.oiUsd === 97000500 && rows.get('BTC')!.maxLeverage === 40 &&
      rows.get('kPEPE')!.prevDay === null && rows.get('kPEPE')!.fundingHr === null && !rows.has('GONE') && !rows.has('ZERO') &&
      perpRowsFrom(null).size === 0 && perpRowsFrom({}).size === 0 && perpRowsFrom([{ universe: 'x' }, []]).size === 0,
  )
  check(
    'seo/assets (live): the read is raced against a short clock, never throws, and the page hands the block null when it loses (source)',
    /Promise\.race\(\[read, clock\]\)/.test(src('lib/asset-seo-live.ts')) && /\.catch\(\(\) => null\)/.test(src('lib/asset-seo-live.ts')) && /ASSET_LIVE_TIMEOUT_MS = 1_500/.test(src('lib/asset-seo-live.ts')) &&
      // RE-PINNED 2026-12-01 (fix2): a third member may warm the perp table for an index page, in the same wait.
      // RE-PINNED 2026-12-08 (squad asset-page): a fourth reads the scanned-accounts count for the strip's held
      // height; it is raced against its own 400ms clock and never throws, so it cannot hold the page longer.
      /Promise\.all\(\[readTradability\(\), readAssetLive\(pair\)(?:, nearLive \? warmHlPerps\(\) : null)?(?:, pair \? scannedExpectFor\(pair\.symbol\) : undefined)?\]\)/.test(src('app/t/[symbol]/page.tsx')) &&
      /return Promise\.race\(\[scannedCount\(symbol\)\.catch\(\(\) => undefined\), new Promise<undefined>\(\(r\) => setTimeout\(\(\) => r\(undefined\), 400\)\)\]\)/.test(src('app/t/[symbol]/page.tsx')) && /\{text && \(/.test(src('components/markets/seo/AssetAbout.tsx')),
  )

  // ── Related markets ───────────────────────────────────────────────────
  const families = assetFamilies()
  const members = Object.values(families).flat()
  const inbound = new Map<string, number>()
  let relBad = ''
  let relMin = Infinity
  let relMax = 0
  for (const s of members) {
    const pair = pairOf(s)
    const groups = relatedMarkets(pair)
    const links = groups.flatMap((g) => g.links)
    const n = relatedCount(groups)
    relMin = Math.min(relMin, n)
    relMax = Math.max(relMax, n)
    const syms = links.map((l) => l.symbol)
    if (n < RELATED_MIN || n > RELATED_MAX) relBad ||= `${s}: ${n} links`
    if (syms.includes(pair.symbol)) relBad ||= `${s}: links to itself`
    if (new Set(syms).size !== syms.length) relBad ||= `${s}: a duplicate`
    if (links.some((l) => chartPairFor(l.symbol)?.symbol !== l.symbol || l.href !== `/t/${l.symbol}` || !l.name)) relBad ||= `${s}: a link to no page`
    for (const l of links) inbound.set(l.symbol, (inbound.get(l.symbol) ?? 0) + 1)
  }
  check(
    `seo/assets (related): each of the ${members.length} pages a family lists links to ${RELATED_MIN}–${RELATED_MAX} other asset pages — none to itself, none twice, each to a symbol that charts cold under that exact address`,
    members.length >= all.length && relBad === '',
    relBad || `min ${relMin}, max ${relMax}`,
  )
  const orphan = all.filter((s) => (inbound.get(s) ?? 0) < 3)
  check(
    `seo/assets (related): every one of the ${all.length} sitemap symbols is linked from at least three other asset pages (the ring), so no page hangs off the home board alone`,
    orphan.length === 0 && all.every((s) => members.includes(s)),
    orphan.length ? `fewer than 3: ${orphan.slice(0, 8).join(', ')}` : `fewest inbound: ${Math.min(...all.map((s) => inbound.get(s) ?? 0))}`,
  )
  check(
    'seo/assets (related): the families are the boards\' own order with everything else the resolver charts cold after it, and a page leads with its own family before the doors into the others',
    families.stock[0] === 'AAPL' && families.spot[0] === 'BTC' && families.perp[0] === 'HYPE' && families.index.length === 6 && families.spot.includes('VIRTUAL') && families.perp.includes('BRETT') &&
      relatedMarkets(pairOf('NVDA')).find((g) => g.id === 'family')!.links.every((l) => assetFamilyOf(pairOf(l.symbol)) === 'stock') &&
      relatedMarkets(pairOf('US10Y'))[0].id === 'near',
  )

  // ── JSON-LD ───────────────────────────────────────────────────────────
  const ldBtc = assetJsonLd(btc, btcFacts, { modifiedAt: Date.UTC(2026, 10, 30, 14, 5) })
  const ldIx = assetJsonLd(us10y, ixFacts, {})
  const faqOf = (s: string) => (parseLd(s).find((n) => n['@type'] === 'FAQPage')?.mainEntity as { name: string; acceptedAnswer: { text: string } }[] | undefined) ?? []
  check(
    'seo/assets (json-ld): a page\'s one script parses as WebPage + Dataset + BreadcrumbList + FAQPage; the FAQPage is the visible Q&A word for word; the WebPage dates itself only when the page\'s numbers were read; an index has no Dataset; nothing is a FinancialProduct or an Offer',
    typesOf(ldBtc).join(',') === 'WebPage,Dataset,BreadcrumbList,FAQPage' &&
      JSON.stringify(faqOf(ldBtc).map((q) => [q.name, q.acceptedAnswer.text])) === JSON.stringify(btcFacts.faq.map((q) => [q.q, q.a])) &&
      parseLd(ldBtc)[0].dateModified === '2026-11-30T14:05:00.000Z' && parseLd(ldBtc)[0].url === `${SITE_URL}/t/BTC` && parseLd(ldBtc)[0].name === btc.title &&
      typesOf(ldIx).join(',') === 'WebPage,BreadcrumbList,FAQPage' && !('dateModified' in parseLd(ldIx)[0]) &&
      all.every((s) => !/FinancialProduct|"Offer"|AggregateRating|"price"/.test(assetJsonLd(symbolPageSeo(s), assetFacts(pairOf(s), { now }), {}))) &&
      typesOf(assetJsonLd(symbolPageSeo('USDC'), null)).join(',') === 'BreadcrumbList' && !/</.test(ldBtc),
    typesOf(ldBtc).join(','),
  )

  // ── Hubs ──────────────────────────────────────────────────────────────
  const crumbsOf = (s: string) => (parseLd(s).find((n) => n['@type'] === 'BreadcrumbList')?.itemListElement as { name: string; item: string }[]) ?? []
  const off = symbolPageSeo('NVDA', { hubs: false })
  const on = symbolPageSeo('NVDA', { hubs: true })
  const onPerp = symbolPageSeo('HYPE', { hubs: true })
  const same = (x: typeof nvda) => JSON.stringify(crumbsOf(x.jsonLd).map((c) => [c.name, c.item])) === JSON.stringify(x.trail.map((c) => [c.name, c.url]))
  check(
    'seo/assets (hubs): the hub URLs are named constants (stock pages → /stocks, perp pages → /perps, the rest → the markets index) behind ONE switch — off, the trail is Markets → SYM; on, it is Markets → Stocks → SYM (Perps for a perp, nothing extra for a coin or an index) — and either way the visible trail and the BreadcrumbList are one list',
    ASSET_HUB_PATHS.robinhood === '/stocks' && ASSET_HUB_PATHS.hyperliquid === '/perps' && ASSET_HUB_PATHS.coinbase === '/' && ASSET_HUB_PATHS.index === '/' &&
      assetHubFor(pairOf('NVDA'), false) === null && assetHubFor(pairOf('NVDA'), true)?.url === `${SITE_URL}/stocks` && assetHubFor(pairOf('BTC'), true) === null && assetHubFor(null, true) === null &&
      off.trail.length === 2 && off.trail[0].url === SITE_URL && off.trail[1].url === `${SITE_URL}/t/NVDA` && same(off) &&
      on.trail.map((c) => c.name).join(' / ') === 'Markets / Stocks / NVDA' && on.trail[1].url === `${SITE_URL}/stocks` && same(on) &&
      onPerp.trail.map((c) => c.name).join(' / ') === 'Markets / Perps / HYPE' && onPerp.trail[1].url === `${SITE_URL}/perps` &&
      symbolPageSeo('BTC', { hubs: true }).trail.length === 2 && symbolPageSeo('US10Y', { hubs: true }).trail.length === 2 &&
      nvda.trail.length === (ASSET_HUBS_LIVE ? 3 : 2) && same(nvda),
    `switch is ${ASSET_HUBS_LIVE ? 'on' : 'off'}: ${nvda.trail.map((c) => c.name).join(' / ')}`,
  )
  check(
    'seo/assets (hubs): no file of this lane writes a hub route by hand — the block links to a hub only through the trail, so the switch is the one place that can name a page that does not exist',
    !/['"`]\/(?:stocks|perps)['"`/]/.test(src('components/markets/seo/AssetAbout.tsx') + src('lib/asset-seo.ts') + src('app/t/[symbol]/page.tsx') + src('app/t/[symbol]/layout.tsx')),
  )

  // ── One address per page ──────────────────────────────────────────────
  const spell: [string, string | null][] = [['btc', 'BTC'], ['Btc', 'BTC'], ['BTC', null], ['ANT-PERP', 'ANTPERP'], ['%24eth', 'ETH'], ['weth', 'WETH'], ['WETH', null], ['kPEPE', 'KPEPE'], ['---', null], ['%E0%A4%A', 'E0A4A'], ['us10y', 'US10Y']]
  check(
    'seo/assets (address): the spelling rule is lib/charts normalizeChartSymbol and nothing more — upper case, letters and digits; an address already spelled that way is left alone; an alias is NOT resolved here (the page does that, with the venue\'s listing in hand)',
    spell.every(([seg, want]) => canonicalAssetSegment(seg) === want) && ['btc', 'ANT-PERP', 'us10y', 'Sol'].every((s) => canonicalAssetSegment(s) === normalizeChartSymbol(s)) && !/^import /m.test(src('lib/asset-seo-path.ts')),
    spell.filter(([seg, want]) => canonicalAssetSegment(seg) !== want).map(([s]) => s).join(','),
  )
  const proxy = src('proxy.ts')
  const layout = src('app/t/[symbol]/layout.tsx')
  const page = src('app/t/[symbol]/page.tsx')
  const unlisted = src('lib/asset-unlisted.ts')
  const notFoundPage = src('app/global-not-found.tsx')
  check(
    // RE-PINNED 2026-12-01 (squad seo fix2): the 404 moved from a notFound() in the layout to the proxy. A notFound() thrown
    // outside a Suspense boundary fails React's server render, so Next sent its bare error document (no theme, no text, the
    // home's title). The proxy now rewrites an unlisted symbol to an address no route matches, so the root not-found renders
    // on the server. That part of the proxy reads the chart tables (and, for a symbol the static tables lack, the venue's
    // listing); the spelling rule still reads none. The rule itself is the layout's, unchanged.
    'seo/assets (address): the 308 and the 404 are decided before the page renders (it renders under loading.tsx, where a redirect or a notFound reaches the browser as a 200) — the proxy matches /t/* (and the Called it record address, lib/campaign-landing) and keeps the query; the 404 only with the venue\'s listing in hand, never for a name the page redirects or a token known without a chart, and never for a sub-path; the layout throws no notFound()',
    // RE-PINNED 2026-12-09 (campaign landing): the matcher adds the Called it record address, two segments under /x and no deeper.
    /matcher: \['\/t\/:path\*', '\/x\/:handle\/:symbol'\]/.test(proxy) && /request\.nextUrl\.clone\(\)/.test(proxy) && /NextResponse\.redirect\(url, 308\)/.test(proxy) && !/fetch\(/.test(proxy) &&
      /if \(match\[2\]\) return NextResponse\.next\(\)/.test(proxy) && /await unlistedSymbol\(match\[1\]\)/.test(proxy) && /NextResponse\.rewrite\(new URL\(UNLISTED_REWRITE_PATH, request\.url\), \{ request: \{ headers \} \}\)/.test(proxy) &&
      /if \(pair \|\| chartSymbolByName\(norm\) \|\| symbolStanding\(norm\) !== 'unknown'\) return null/.test(unlisted) && /if \(!\(hlPerpUniverseFresh\('main'\) && hlPerpUniverseFresh\('xyz'\)\)\) return null/.test(unlisted) &&
      /\^\[A-Z0-9\]\{1,12\}\$/.test(unlisted) && /unlistedFromHeader\(/.test(notFoundPage) && /return <RootLayout>/.test(notFoundPage) && !/headers\(\)/.test(src('app/not-found.tsx')) &&
      !/notFound\(\)/.test(layout.replace(/^\s*\/\/.*$/gm, '')) && /permanentRedirect\(/.test(page) && /redirect\(`\/t\/\$\{named\}/.test(page),
  )

  // ── The page ──────────────────────────────────────────────────────────
  const shell = src('components/markets/shell/SymbolPage.tsx')
  const block = src('components/markets/seo/AssetAbout.tsx')
  const css = src('components/markets/seo/asset-about.css')
  check(
    'seo/assets (page): the block is a server component handed to the cockpit as a slot under the tab\'s body (the cockpit keeps its place), the heading names the ticker, and the page writes one JSON-LD script',
    !/^'use client'/m.test(block) && /below=\{below\}/.test(page) && /\{below\}\s*<\/div>\s*<\/div>\s*<\/main>/.test(shell) &&
      /<h1 className="sym__name truncate">\s*\{name\}\s*<span className="sr-only">/.test(shell) && (page.match(/application\/ld\+json/g) ?? []).length === 1 && /__html: jsonLd/.test(page),
  )
  check(
    'seo/assets (page): the header\'s seed price is the pair\'s own feed only, stamped with the time the server READ it (reads are held for minutes), stands until the chart\'s first number, and is dropped once that read is a minute old (checked before paint, so the first render still matches the server\'s)',
    /live\.feed === pair\.source \? \{ last: live\.last, at: live\.readAt \}/.test(page) && /SEED_FRESH_MS = 60_000/.test(shell) && /useLayoutEffect\(\(\) => \{\s*setSeedFresh\(!seed \|\| Date\.now\(\) - seed\.at < SEED_FRESH_MS\)/.test(shell) && /useState\(true\)/.test(shell) && /data-seed=""/.test(shell),
  )
  const others = stylesheets('.').filter((p) => !p.endsWith('components/markets/seo/asset-about.css'))
  const clash = others.filter((p) => /\.aseo\b/.test(src(p)))
  check(
    // RE-PINNED 2026-12-08 (squad asset-page): the block is set as part of the page. Its heading is a real display
    // line, each question is a native <details> row (a closed answer is still text in the HTML, which the served
    // half reads against the JSON-LD), and a phone's fold of the facts is a checkbox and a label: no script, every
    // row in the HTML.
    'seo/assets (page): the questions are native <details> rows and the phone\'s facts fold is script-free (the block stays a server component with every fact and answer in its HTML)',
    /<details key=\{f\.q\} className="aseo__q">\s*<summary>\{f\.q\}<\/summary>\s*<p>\{f\.a\}<\/p>/.test(block) && /<input type="checkbox" id=\{`\$\{id\}-all`\} className="aseo__all"/.test(block) && !/useState|useEffect|onClick/.test(block) &&
      /\.aseo__all:not\(:checked\) ~ \.aseo__facts > div:nth-child\(n \+ 3\) \{ display: none; \}/.test(css) && /^\.aseo__all, \.aseo__all-k \{ display: none; \}/m.test(css),
  )
  check(
    `seo/assets (css): the block's class prefix \`aseo\` is in no other stylesheet (${others.length} read), every rule in its own sheet is under that prefix, it steps aside off the Overview tab, and its links are 44px tall on a phone`,
    others.length > 20 && clash.length === 0 && [...css.matchAll(/^\s*([.@][^{]+)\{/gm)].every((m) => m[1].startsWith('@media') || /\.aseo/.test(m[1])) &&
      /\.sym__body:not\(\[data-tab='overview'\]\) > \.aseo \{ display: none; \}/.test(css) && /\.aseo__link \{ min-height: 44px/.test(css),
    clash.join(', '),
  )

  // ── The twin, both ways (LAST: it primes the live perp table) ─────────
  const filler = Array.from({ length: 60 }, (_, i) => `COIN${i}`)
  primeHlPerps({ main: ['BTC', 'ETH', 'HYPE', ...filler], xyz: ['xyz:NVDA', 'xyz:TSLA', ...filler.map((f) => `xyz:${f}`)] })
  const twin = perpTwinOf('NVDA')
  const twinPair = chartPairFor('NVDAPERP')
  const stockSide = twin ? assetFacts(pairOf('NVDA'), { perpTwin: twin, now }) : null
  const perpSide = twinPair ? assetFacts(twinPair, { now }) : null
  const twinSeo = symbolPageSeo('NVDAPERP')
  check(
    'seo/assets (twin): a share with a stock token and a perp links both ways — the stock page to its perp, the perp page to its stock — first in the related list and in a sentence that says each is not the other; the perp is titled "NVDA perp" and is never called a share',
    twin === 'NVDAPERP' && !!twinPair && !!stockSide && !!perpSide &&
      stockSide.twin?.symbol === 'NVDAPERP' && stockSide.twin.kind === 'perp' && /It is not this token/.test(stockSide.twin.note) &&
      perpSide.twin?.symbol === 'NVDA' && perpSide.twin.kind === 'stock' && /It is not this contract/.test(perpSide.twin.note) && /not a share and not the NVDA stock token/.test(perpSide.rows[0].text) &&
      relatedMarkets(pairOf('NVDA'), { perpTwin: twin })[0].links[0].symbol === 'NVDAPERP' && relatedMarkets(pairOf('NVDA'), { perpTwin: twin })[0].links[0].ticker === 'NVDA perp' &&
      relatedMarkets(twinPair)[0].id === 'twin' && relatedMarkets(twinPair)[0].links[0].symbol === 'NVDA' &&
      relatedCount(relatedMarkets(pairOf('NVDA'), { perpTwin: twin })) <= RELATED_MAX && relatedCount(relatedMarkets(twinPair)) >= RELATED_MIN &&
      twinSeo.title === 'NVDA perp: NVIDIA live price chart on Hyperliquid | Pantessa' && twinSeo.canonical.endsWith('/t/NVDAPERP') && assetFacts(pairOf('NVDA'), { now }).twin === null,
    `${twin} · ${twinSeo.title}`,
  )
  resetHlUniverse()
}

// ── Served: the HTML a crawler gets, no script run ─────────────────────────

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const esc = (s: string) => s.replace(/&/g, '&amp;')

export async function seoAssetsServedPins(check: Check, base: string): Promise<void> {
  const get = (path: string, redirect: RequestRedirect = 'manual') => fetch(`${base}${path}`, { headers: { 'user-agent': GOOGLEBOT, 'x-yf-internal-run': '1' }, redirect })

  for (const sym of ['BTC', 'NVDA', 'HYPE', 'US10Y']) {
    const res = await get(`/t/${sym}`)
    const html = await res.text()
    const seo = symbolPageSeo(sym)
    const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]).trim())
    // Read across the whole document, never as one contiguous block: on a cold
    // server React streams the block in segments (each router link inside it
    // is a client reference that resolves a tick later), so its parts sit in
    // separate hidden divs until the page's inline script joins them. Every
    // part is in the HTML either way, which is what a crawler reads.
    const blocks = (html.match(/<section class="aseo"/g) ?? []).length
    const links = [...new Set([...html.matchAll(/<a[^>]+class="aseo__link"[^>]+href="(\/t\/[A-Z0-9]+)"/g)].map((m) => m[1]))]
    const ldRaw = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1])
    let ld: Ld[] = []
    let parses = ldRaw.length === 1
    try {
      ld = parseLd(ldRaw[0] ?? '[]')
    } catch {
      parses = false
    }
    const types = ld.map((n) => String(n['@type']))
    const faq = (ld.find((n) => n['@type'] === 'FAQPage')?.mainEntity as { name: string; acceptedAnswer: { text: string } }[] | undefined) ?? []
    const body = text(html)
    const want = sym === 'US10Y' ? ['WebPage', 'BreadcrumbList', 'FAQPage'] : ['WebPage', 'Dataset', 'BreadcrumbList', 'FAQPage']
    const ticker = sym
    check(
      `seo/assets (served /t/${sym}): 200 to Googlebot, indexable, self-canonical, and the <title> is the family's rule`,
      res.status === 200 && html.includes(`<title>${esc(seo.title)}</title>`) && new RegExp(`rel="canonical" href="[^"]*/t/${sym}"`).test(html) && !/<meta name="robots" content="[^"]*noindex/.test(html) && html.includes(`content="${esc(seo.description)}"`),
      `${res.status} · ${/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'no title'}`,
    )
    check(`seo/assets (served /t/${sym}): exactly one H1, and it carries the name and the ticker`, h1s.length === 1 && h1s[0].includes(seo.name) && h1s[0].includes(ticker), h1s.join(' | '))
    check(
      `seo/assets (served /t/${sym}): the facts block is in the HTML with its heading, its fact rows and ${RELATED_MIN}–${RELATED_MAX} crawlable links to other asset pages, none to itself`,
      blocks === 1 && /<h2[^>]*class="aseo__title sk-display"/.test(html) && (html.match(/data-fact="/g) ?? []).length >= 3 && links.length >= RELATED_MIN && links.length <= RELATED_MAX && !links.includes(`/t/${sym}`),
      `${links.length} links: ${links.map((l) => l.slice(3)).join(',')}`,
    )
    check(
      `seo/assets (served /t/${sym}): one JSON-LD script that parses (${want.join(' + ')}), no FinancialProduct or Offer, and every FAQ question and answer is visible text on the page`,
      parses && want.every((t) => types.includes(t)) && !/FinancialProduct|"Offer"/.test(ldRaw.join('')) && faq.length >= 2 && faq.every((q) => body.includes(q.name) && body.includes(q.acceptedAnswer.text)),
      types.join(','),
    )
    // The live line is fail-soft: when it is there it must be dated, and the header must then hold a number too.
    const liveLine = /<p class="aseo__live"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1]
    check(
      `seo/assets (served /t/${sym}): the last price is text in the HTML with the time it was read, both kept out of search snippets (data-nosnippet) (fail-soft: no number when the feed did not answer, and then no date on the WebPage either)`,
      liveLine ? /<strong>[^<]*\d[^<]*<\/strong>/.test(liveLine) && /<p class="aseo__live"[^>]*data-nosnippet/.test(html) && /<p class="aseo__stamp" data-nosnippet="">[\s\S]*?<time dateTime="20\d\d-[^"]+">\d\d:\d\d UTC, /.test(html) && typeof ld.find((n) => n['@type'] === 'WebPage')?.dateModified === 'string' : !('dateModified' in (ld.find((n) => n['@type'] === 'WebPage') ?? {})),
      liveLine ? text(liveLine).trim() : 'no live number on this render',
    )
  }
  const nvda = await (await get('/t/NVDA')).text()
  check(
    'seo/assets (served /t/NVDA): the stock page says in plain HTML that the token is not a share, the regular hours (no open/closed verdict), that the chart\'s feed prints on weekdays only, and that access is regional',
    /It is a token, not a share\./.test(nvda) && /9:30 to 16:00 ET on weekdays, except market holidays/.test(nvda) && /prints on weekdays only/.test(nvda) && !/By that clock|market is (?:open|closed) now/.test(nvda) && nvda.includes(esc(REGIONAL_NOTE)) && /data-fact="hours"/.test(nvda),
  )
  const hype = await (await get('/t/HYPE')).text()
  check('seo/assets (served /t/HYPE): the perp page says funding is not a yield, and a leverage number, when one was read, is called the venue\'s limit', /it is not a yield/.test(hype) && (!/maximum leverage on this market is \d+x/.test(hype) || /not a suggestion/.test(hype)))

  // ── One address per page ──
  const lower = await get('/t/btc')
  const lowerQ = await get('/t/btc?tab=news&x=someone')
  const dashed = await get('/t/ANT-PERP')
  check(
    'seo/assets (served address): /t/btc answers 308 to /t/BTC and keeps its query; /t/ANT-PERP answers 308 to /t/ANTPERP',
    lower.status === 308 && /\/t\/BTC$/.test(lower.headers.get('location') ?? '') && lowerQ.status === 308 && /\/t\/BTC\?tab=news&x=someone$/.test(lowerQ.headers.get('location') ?? '') && dashed.status === 308 && /\/t\/ANTPERP$/.test(dashed.headers.get('location') ?? ''),
    `${lower.status} ${lower.headers.get('location')} · ${lowerQ.status} ${lowerQ.headers.get('location')} · ${dashed.status} ${dashed.headers.get('location')}`,
  )
  const unknown = await get('/t/ZZZZNOTREAL')
  const unknownLower = await get('/t/zzzznotreal', 'follow')
  const tooLong = await get('/t/ABCDEFGHIJKLMNOP')
  check('seo/assets (served address): a symbol nothing lists answers a real 404, however it is spelled', unknown.status === 404 && unknownLower.status === 404 && tooLong.status === 404, `${unknown.status} ${unknownLower.status} ${tooLong.status}`)
  // fix2: the 404 is a page, rendered on the server inside the site's own document (theme bootstrap included).
  const unknownHtml = await unknown.text()
  const tooLongHtml = await tooLong.text()
  check(
    'seo/assets (served 404): /t/ZZZZNOTREAL is the site\'s own not-found document (not Next\'s bare error page), titled "ZZZZNOTREAL is not listed | Pantessa", noindex, with "We don’t list ZZZZNOTREAL." and links to /markets, /stocks and /perps in the served HTML',
    !/id="__next_error__"/.test(unknownHtml) && /<title>ZZZZNOTREAL is not listed \| Pantessa<\/title>/.test(unknownHtml) && /<meta name="robots" content="noindex/.test(unknownHtml) &&
      /We don’t list (?:<!-- -->)?ZZZZNOTREAL(?:<!-- -->)?\./.test(unknownHtml) && ['/markets', '/stocks', '/perps'].every((h) => unknownHtml.includes(`href="${h}"`)) && /prefers-color-scheme/.test(unknownHtml),
    /<title>([^<]*)<\/title>/.exec(unknownHtml)?.[1],
  )
  check(
    'seo/assets (served 404): a segment too long to be a symbol prints no symbol in the page (the router\'s own URL in the script payload aside; title "Not found | Pantessa", "We don’t list that symbol.")',
    !/id="__next_error__"/.test(tooLongHtml) && /<title>Not found \| Pantessa<\/title>/.test(tooLongHtml) && /We don’t list (?:<!-- -->)?that symbol/.test(tooLongHtml) && !/ABCDEFGHIJKLMNOP/.test(tooLongHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')),
    /<title>([^<]*)<\/title>/.exec(tooLongHtml)?.[1],
  )
  const usdc = await get('/t/USDC')
  const usdcHtml = await usdc.text()
  check('seo/assets (served address): a known token with no chart keeps its honest page — 200, noindex, and no facts block', usdc.status === 200 && /noindex/.test(usdcHtml) && !/class="aseo"/.test(usdcHtml), String(usdc.status))
  const weth = await get('/t/weth', 'follow')
  const wethHtml = await weth.text()
  check('seo/assets (served address): an alias still lands and canonicalizes onto its market (/t/weth → the ETH page)', weth.status === 200 && /rel="canonical" href="[^"]*\/t\/ETH"/.test(wethHtml), String(weth.status))
  const named = await get('/t/bitcoin', 'follow')
  const namedHtml = await named.text()
  check('seo/assets (served address): a household name is not a 404 — /t/bitcoin still sends the visitor to /t/BTC', named.status === 200 && /\/t\/BTC/.test(namedHtml), String(named.status))
  const og = await get('/t/BTC/opengraph-image')
  const ogLower = await get('/t/btc/opengraph-image')
  check('seo/assets (served address): the social card is untouched (/t/BTC/opengraph-image is a PNG) and the spelling rule keeps the rest of the path', og.status === 200 && /image\/png/.test(og.headers.get('content-type') ?? '') && ogLower.status === 308 && /\/t\/BTC\/opengraph-image$/.test(ogLower.headers.get('location') ?? ''), `${og.status} · ${ogLower.status} ${ogLower.headers.get('location')}`)
  const tabbed = await (await get('/t/BTC?tab=news')).text()
  check('seo/assets (served address): a deep link keeps working and keeps the canonical on the bare page (/t/BTC?tab=news)', /rel="canonical" href="[^"]*\/t\/BTC"/.test(tabbed) && /data-tab="news"/.test(tabbed))
}

if (process.argv[1]?.endsWith('seo-assets-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    seoAssetsPins(check)
    if (process.argv.includes('--live')) {
      // The feeds, live: each family's read lands inside the page's own clock (or the pin says which did not).
      for (const s of ['BTC', 'NVDA', 'HYPE', 'US10Y']) {
        const t0 = Date.now()
        const live = await readAssetLive(pairOf(s), 6_000)
        check(`seo/assets (live read ${s}): the feed answers with a price and a time`, !!live && live.last > 0 && live.at > 0, live ? `${live.last} from ${live.feed} in ${Date.now() - t0}ms${live.perp ? ` · funding ${live.perp.fundingHr} · oi ${live.perp.oiUsd} · max ${live.perp.maxLeverage}x` : ''}` : `no answer in ${Date.now() - t0}ms`)
      }
    }
    if (process.env.BASE) await seoAssetsServedPins(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} seo/assets pins failed` : `\nall ${n} seo/assets pins green${process.env.BASE ? ' (pure + served)' : process.argv.includes('--live') ? ' (pure + live)' : ' (pure half only)'}`)
    process.exit(failed ? 1 : 0)
  })()
}
