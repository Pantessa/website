// ─────────────────────────────────────────────────────────────────────────
//  MARKETS — the words. ONE source for every Markets surface (landing hero,
//  the Markets band, /markets, /t/<symbol>, /compare, /docs/markets, the
//  watchlist rail, the technicals + news + community tabs). Lanes import
//  these instead of inventing a second phrasing; a string that lives here
//  is the phrasing the site says everywhere.
//
//  Pure + client-safe (no env, no fetch). Numbers that are FEES come from
//  lib/fees so the killer line can never drift from what the builders stamp.
// ─────────────────────────────────────────────────────────────────────────

import { HL_BUILDER_FEE_TENTH_BPS, SWAP_FEE_BPS, SWAP_FEE_PCT } from '@/lib/fees'

/** The nav word — landing nav, app spine, footer. */
export const MARKETS_NAV_WORD = 'Markets'

/** The hero (README default, 2026-09-11). Nate picks the final line from
 *  the PR's three options; whichever wins lands HERE and every surface
 *  follows. */
export const HERO_LINE = 'The chart that executes.'
export const HERO_SUB =
  'A window to digital equities. Stocks 24/7, perps, spot and yield in one wallet. You keep the pen.'

/** <title> for the homepage — the hero line, no suffix (pinned in test-api). */
export const HOME_TITLE = `Pantessa — ${HERO_LINE}`
export const HOME_DESCRIPTION =
  'Live charts for tokenized stocks (24/7 on Robinhood Chain), crypto spot and Hyperliquid perps — and every chart is the order form. Buy, sell or protect from a chip; Pantessa builds the guarded transaction, your own wallet signs. Unlimited watchlists and alerts, free.'

// ── THE SPLASH (squad front-door, 2026-10-06) — `/` is the app ────────────
// Nate: "the landing page falls a bit flat … put the user directly on the
// app right away". The markets index renders at `/` in the app shell, with
// the live pulse on top; the brochure moved to /story. A visitor landing
// cold still has to know in one glance what this is, so the splash opens on
// a claim block: HERO_LINE as the page's visible h1, ONE sentence under it
// (every phrase below is HERO_SUB's or HOME_DESCRIPTION's — no new slogan),
// and the door to the story. The words live here so the harness, the
// social card and the page can never disagree.
export const SPLASH = {
  /** The claim — the page's h1, visible (the roster pin reads it on `/`).
   *  Its own line since 2026-11-19 (the mosaic hero, Nate: "something
   *  powerful like, trading for the AI age"); HERO_LINE stays the <title>,
   *  the social card and /story's hero. */
  h1: 'Trading for the AI age.',
  /** One sentence, from HERO_SUB + HOME_DESCRIPTION. A stranger reads it at
   *  every width (2026-11-10, the hero); the returning visitor's one-line
   *  claim folds it away. Always in the server HTML for a crawler. */
  sub: 'Stocks 24/7, perps, spot and yield in one wallet — every chart is the order form, and you keep the pen.',
  /** The door to the long-form story. */
  door: 'What is this?',
  // ── THE HERO (squad landing, 2026-11-10; lane HERO) ──
  // A stranger's page opens on a real hero (components/home/SplashClaim +
  // hero.css); someone who uses the app keeps the one line. The words below
  // are the stranger's and say nothing the product does not do today.
  /** Whose page this is, then what kind of thing it is (the spine wears the
   *  mark, never the name). Mono, over the h1; a phone has no room for it. */
  eyebrow: ['Pantessa', 'An intent is all you need'],
  /** Three short proofs: a bold lead and the rest of its sentence. Looking
   *  needs no wallet and no account (lib/app-entry isPublicAppPath); an
   *  action asks for the wallet (lib/use-connect-to-act); nothing is held
   *  for you; UNLIMITED_LINE is the price of looking. */
  proofs: [
    { lead: 'No custody.', rest: 'Your wallet signs.' },
    { lead: 'No sign-up', rest: 'to look.' },
    { lead: 'Free', rest: 'charts, watchlists and alerts.' },
  ],
  /** The stranger's primary door: down to the tour on this page (`#tour`). */
  tourDoor: 'See everything it does',
  /** The second door: a real chart, the claim made concrete. Short: it
   *  shares a phone's row with the primary door. */
  chartDoor: 'Open a chart',
  /** The chart it opens (/t/<symbol>): a tokenized stock leads, as it does on the story's hero. */
  chartSymbol: 'AAPL',
  /** The returning visitor's small door back to the tour. */
  returnTour: 'Tour',
  /** /story's own <title> + description + the line back to the app. */
  storyTitle: 'Pantessa — the story behind the chart that executes',
  storyDescription:
    'Why a chart should execute: the rehearsing chart, every dapp around one symbol, receipt-grade numbers, their meters against ours, and the links economy — the long-form story behind Pantessa.',
  storyTopline: 'You are reading the story. The app is one tap away',
  storyToplineCta: 'Open Pantessa',
} as const

/** The value line against a metered charting subscription. Never add a cap. */
export const UNLIMITED_LINE = 'Unlimited watchlists · unlimited tickers · unlimited alerts · free'

/** The chip contract, said once. In the app a chip SENDS on click; from a
 *  page or a link the ask PREFILLS and you send it. A URL never fires a turn. */
export const CHIP_CONTRACT = 'A chip sends. A link prefills. The signature is the gate.'

/** Every number the Markets surfaces compute — gauges, movers, pivots,
 *  performance tiles — wears this footnote. */
export const TAPE_FOOTNOTE = 'Computed from our own tape · not advice'

/** Where the candles come from, said honestly on every chart. */
export const FEED_NOTE =
  'Stocks: Robinhood’s 24/7 market-data tape (the print the on-chain token tracks; Yahoo Finance when it’s down, and the chart says so). Crypto: Coinbase spot. Perps: Hyperliquid. Indexes (the 10-year yield, the VIX, the dollar index, the Nasdaq 100, the Dow, the Russell 2000): index data from that same fallback feed, delayed up to 15 minutes. These are charts to read, with no order on them.'

// ── Session lines ─────────────────────────────────────────────────────────
// Robinhood-Chain stocks trade 24/7 on-chain while the underlying tape
// closes — every stock header shows BOTH, never just one.

export type SessionKind = 'stock' | 'spot' | 'perp' | 'index' | 'chaincoin'

/** NYSE regular session in ET, weekdays — good enough for a header line;
 *  the venue's own `session` from /api/quotes wins when present. */
export function nyseOpen(now: Date = new Date()): boolean {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const day = et.getDay()
  if (day === 0 || day === 6) return false
  const mins = et.getHours() * 60 + et.getMinutes()
  return mins >= 9 * 60 + 30 && mins < 16 * 60
}

/** The header's session line. Stocks: "Token trades 24/7 · NYSE closed". */
export function sessionLine(kind: SessionKind, opts: { exchangeOpen?: boolean; now?: Date } = {}): string {
  if (kind === 'stock') {
    const open = opts.exchangeOpen ?? nyseOpen(opts.now)
    return `Token trades 24/7 · NYSE ${open ? 'open' : 'closed'}`
  }
  if (kind === 'perp') return '24/7 · Hyperliquid perps'
  if (kind === 'index') return 'Index data · delayed'
  // A pool-charted Robinhood Chain coin (lib/robinhood-coins): no exchange session, and no venue here trades it.
  if (kind === 'chaincoin') return '24/7 · Robinhood Chain pool'
  return '24/7 · Coinbase spot'
}

/** Which session kind a chart source implies. */
export function sessionKindFor(source: 'coinbase' | 'hyperliquid' | 'robinhood' | 'index' | 'rhcoin' | null | undefined): SessionKind {
  if (source === 'robinhood') return 'stock'
  if (source === 'hyperliquid') return 'perp'
  if (source === 'index') return 'index'
  if (source === 'rhcoin') return 'chaincoin'
  return 'spot'
}

// ── Empty states ──────────────────────────────────────────────────────────
export const EMPTY = {
  watchlist: 'Nothing watched yet. Add a ticker — there is no limit, and there never will be.',
  watchlistGuest: 'Your watchlist lives in this browser until you sign in; signing in keeps it.',
  news: (symbol: string) => `No headlines pinned to the ${symbol} tape yet.`,
  community: (symbol: string) => `No charts posted on ${symbol} yet. Draw a level, post it — a reader can sign it.`,
  technicals: 'Not enough bars to compute a verdict yet.',
  chart: (symbol: string) => `No live chart for ${symbol} yet.`,
  alerts: 'No alerts armed. An alert here can notify you — or act.',
  movers: 'Movers appear once the tape has a full day behind it.',
} as const

// ── Alerts ────────────────────────────────────────────────────────────────
/** The alert form's three choices, in the words the form itself shows
 *  (components/markets/watchlist/AlertForm.tsx): a ping; a ping that also
 *  hands you a chip to send (your wallet signs); or, instead of an alert,
 *  arm a Guardian or a CoW limit order that runs by itself. The alert itself
 *  never trades. Read by /docs/markets; keep in step with the form. */
export const ALERT_MODES = {
  notify: 'Notify me',
  chip: '…and hand me',
  auto: 'Or let it run by itself',
} as const

// ── TradingView import ────────────────────────────────────────────────────
// The competitor is NAMED here because the import target is their export
// format — plain text, no marks (rule 7).
export const TV_IMPORT = {
  cta: 'Import your TradingView watchlist',
  sub: 'Paste the export. Every symbol we can chart lights up; the rest are listed as not tradable here yet.',
  placeholder: 'NASDAQ:AAPL, NASDAQ:TSLA, COINBASE:ETHUSD\n###Perps\nHYPERLIQUID:HYPE',
  notTradable: 'Not tradable here yet',
} as const

// ── Attribution ───────────────────────────────────────────────────────────
/** What each chart engine's own foot says (text + link only, never a logo
 *  lockup, rule 7). The main chart on /t is TradingView's Advanced Charts
 *  when the build ships the library (lib/tv/config engineFor); its foot reads
 *  `text` (components/markets/chart/AdvancedChart.tsx). The built-in chart
 *  (the Depth / Tape / Heatmap / Wall views, and the fallback) is
 *  Lightweight Charts; its foot reads `classic`
 *  (components/markets/chart/MarketChart.tsx). Docs cite both. */
export const CHART_ATTRIBUTION = {
  text: 'Charts by TradingView',
  classic: 'Charts by TradingView Lightweight Charts™',
  href: 'https://www.tradingview.com/',
} as const

// ── /compare: their meters, verbatim, dated ───────────────────────────────
/** TradingView’s pricing page (annual billing, EUR) as read on this date.
 *  Quoted numbers — update the date when you update a cell. */
export const TV_PRICING_AS_OF = '2026-09-11'
export const TV_PRICING_AS_OF_LABEL = 'September 11, 2026'

export interface PricingRow {
  tier: string
  eurPerMonth: number
  chartsPerTab: string
  indicators: string
  bars: string
  priceAlerts: string
  watchlistAlerts: string
}

export const TV_PRICING_TABLE: PricingRow[] = [
  { tier: 'Free', eurPerMonth: 0, chartsPerTab: '1', indicators: '2', bars: '~5K', priceAlerts: '1', watchlistAlerts: '0' },
  { tier: 'Essential', eurPerMonth: 12.95, chartsPerTab: '2', indicators: '5', bars: '10K', priceAlerts: '20', watchlistAlerts: '0' },
  { tier: 'Plus', eurPerMonth: 29.95, chartsPerTab: '4', indicators: '10', bars: '10K', priceAlerts: '100', watchlistAlerts: '0' },
  { tier: 'Premium', eurPerMonth: 59.95, chartsPerTab: '8', indicators: '25', bars: '20K', priceAlerts: '400', watchlistAlerts: '2' },
  { tier: 'Ultimate', eurPerMonth: 199.95, chartsPerTab: '16', indicators: '50', bars: '40K', priceAlerts: '1,000', watchlistAlerts: '15' },
]

/** Our column, every tier: the same six meters, un-metered. */
export const PANTESSA_PRICING_ROW: PricingRow = {
  tier: 'Pantessa',
  eurPerMonth: 0,
  chartsPerTab: '∞',
  indicators: '∞',
  bars: '∞',
  priceAlerts: '∞',
  watchlistAlerts: '∞',
}

/** The six things a charting subscription cannot sell at any price
 *  (BUSINESS-MODEL-chart-first §1). Title + one sentence each. */
export const SIX_LINES: { title: string; body: string }[] = [
  {
    title: 'The alert comes with the trade.',
    body: 'Their alert pings your phone. Ours hands you the trade to sign when it fires. Or arm a Guardian stop or a limit order now, and it watches the price for you.',
  },
  {
    title: 'The idea executes.',
    body: 'A posted chart is a link the reader signs in one tap, and the author is paid on every trade it produces, for life.',
  },
  {
    title: '24/7 stocks next to perps, spot and yield, one wallet.',
    body: 'AAPL at 3am on a Sunday. HYPE 2x with a stop. USDC earning on Aave. One chart surface, one signature model, no broker linking.',
  },
  {
    title: 'The line is the order.',
    body: 'Draw a level and it becomes a limit order or a stop.',
  },
  {
    title: 'Say it.',
    body: '“Show me the AAPL chart, buy ten dollars.” The mic is in the composer.',
  },
  {
    title: 'You keep the pen.',
    body: 'No custody, no broker account, no sign-up to look. Pantessa builds the trade and your wallet signs. It never holds your money.',
  },
]

// ── The killer line — derived from the fee source, never typed ────────────
const ULTIMATE_EUR_PER_YEAR = 199.95 * 12 // 2,399.40
const fmtEurRound = (n: number) => `€${Math.round(n).toLocaleString('en-US')}`
const fmtEurCompact = (n: number) =>
  n >= 1_000_000 ? `€${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 1_000 ? `€${Math.round(n / 1000)}K` : fmtEurRound(n)

/** Volume through Pantessa whose organic fee equals a year of their top tier. */
export const VOLUME_TO_MATCH_ULTIMATE_EUR = ULTIMATE_EUR_PER_YEAR / (SWAP_FEE_BPS / 10_000)

export const KILLER_LINE = {
  ultimatePerYear: fmtEurRound(ULTIMATE_EUR_PER_YEAR),
  volume: fmtEurCompact(VOLUME_TO_MATCH_ULTIMATE_EUR),
  feePct: SWAP_FEE_PCT,
  /** "Ultimate is €2,399 a year. You would have to trade €1.2M through Pantessa to pay us that." */
  sentence: `Ultimate is ${fmtEurRound(ULTIMATE_EUR_PER_YEAR)} a year. You would have to trade ${fmtEurCompact(VOLUME_TO_MATCH_ULTIMATE_EUR)} through Pantessa to pay us that.`,
  /** The small trader’s number: a year of Ultimate’s price, traded once, costs €4.80. */
  smallTraderFee: `€${(ULTIMATE_EUR_PER_YEAR * (SWAP_FEE_BPS / 10_000)).toFixed(2)}`,
}

// ── The honest column: what they have that we don’t ───────────────────────
export const THEY_HAVE: { title: string; body: string }[] = [
  { title: 'Pine Script.', body: 'A whole language for custom indicators and strategies, with a library of thousands. We have none.' },
  { title: 'Screeners.', body: 'Stock, crypto and forex screeners across every listed market. We chart what we can trade.' },
  { title: 'Drawing depth.', body: 'A hundred-plus drawing tools, templates, replay. Ours are the lines that become orders.' },
  { title: 'Broker links.', body: 'Trade through your existing brokerage from their chart. We are the venue-side: one wallet, on-chain.' },
  { title: 'Coverage.', body: 'Forex, futures, indices, most global equities. We cover the tokenized stocks on Robinhood Chain, crypto majors and Hyperliquid perps.' },
  { title: 'Fifteen years.', body: 'A community of tens of millions and native apps on every platform. We opened this month.' },
]

// ── Risks, said out loud (BUSINESS-MODEL §6) ──────────────────────────────
export const HONEST_RISKS: { title: string; body: string }[] = [
  {
    title: 'A brokerage app charges $0 commission on stocks. We charge a fee.',
    body: `Organic trades pay ${SWAP_FEE_PCT} to Pantessa, on-chain and visible. What you get for it is 24/7, non-custodial, one wallet across venues — not a lower price.`,
  },
  {
    title: 'On-chain stock liquidity is thin.',
    body: 'The chart is the tape; the sign card quotes the pool. If the two disagree, the card is the truth and you can decline it.',
  },
  {
    title: 'Tokenized stocks are regional.',
    body: 'Robinhood Chain stock tokens are issued under regional rules; the pools are permissionless but your access to the tokens depends on where you are. Check before you buy.',
  },
  {
    title: 'Not advice.',
    body: `Every gauge, mover and pivot is ${TAPE_FOOTNOTE.toLowerCase()}. Nothing here is a recommendation.`,
  },
]

/** The regional note, alone, for surfaces that show stocks to a stranger. */
export const REGIONAL_NOTE =
  'Tokenized stock access is regionally gated by the issuer; the on-chain pools are permissionless. Check your eligibility before buying.'

// ─────────────────────────────────────────────────────────────────────────
//  LANDING (mk2, 2026-09-15) — the front door's words. The hero performs a
//  rehearsal of the product; every ask below is a sentence a native layer
//  parses (the same family the house links carry — a typed example must
//  never dead-end when pasted).
// ─────────────────────────────────────────────────────────────────────────

/** The eyebrow over the hero claim. */
export const LANDING_EYEBROW = 'Stocks 24/7 · perps · spot · yield · one wallet'

/** The lede under the hero claim — what a TradingView user is missing. */
export const LANDING_LEDE =
  'A chart is a window. This one is a door: every dapp your wallet can act on a symbol through, side by side, live — and the ask compiles into one signed job. You keep the pen.'

/** A rehearsal beat: the ask the hero types, the route it draws across
 *  dapps (ONE receipt line per leg: venue · what · fee), and how it ends.
 *  Fees come from lib/fees — never typed. Fills are ILLUSTRATIVE and the
 *  strip says so: a rehearsal never impersonates a receipt. */
export interface ReelBeat {
  /** The symbol the chart follows for this beat (must chart). */
  symbol: string
  ask: string
  legs: { venue: string; line: string }[]
  ending: { kind: 'receipt' | 'armed'; line: string }
}

const HL_FEE_PCT = `${(HL_BUILDER_FEE_TENTH_BPS / 1000).toFixed(2)}%`

/** The reel leads with a tokenized stock on Robinhood Chain (Nate,
 *  2026-09-16: "change the main example of ETH to AAPL on robinhood"). Beat
 *  0 is the front door's main example: the first frame, the crawler's
 *  sentence, the social card. Venues are what the build settles on today
 *  (GET /api/markets/routes?symbol=AAPL: "Uniswap v3 on Robinhood Chain (USDG
 *  pool)"; the Base funding row: "two funding legs + a wait + the buy — one
 *  job card", no Pantessa fee on the funding legs, so that leg names none). */
export const HERO_REEL: ReelBeat[] = [
  {
    symbol: 'AAPL',
    ask: 'Buy $50 of AAPL',
    legs: [{ venue: 'Uniswap', line: `Uniswap v3 · Robinhood Chain · $50 → AAPL · fee ${SWAP_FEE_PCT}` }],
    ending: { kind: 'receipt', line: 'filled · signed by your wallet · receipted' },
  },
  {
    symbol: 'AAPL',
    ask: 'Fund Robinhood Chain with $50 from Base including gas, then buy $40 of AAPL',
    legs: [
      { venue: 'LiFi', line: 'LiFi · Base → Robinhood Chain · $50 → USDG + gas' },
      { venue: 'Uniswap', line: `Uniswap v3 · Robinhood Chain · $40 → AAPL · fee ${SWAP_FEE_PCT}` },
    ],
    ending: { kind: 'receipt', line: 'one job · waited for the bridge · bought' },
  },
  {
    symbol: 'HYPE',
    ask: '2X long $12 of HYPE, then protect my HYPE long with a 5% stop',
    legs: [
      { venue: 'Hyperliquid', line: `Hyperliquid · 2x · $12 · fee ${HL_FEE_PCT}` },
      { venue: 'Guardian', line: 'Guardian · stop 5% under entry · checked every minute' },
    ],
    ending: { kind: 'armed', line: 'ARMED · one signature · runs while you sleep' },
  },
]

/** The HUD's honesty stamp — a rehearsal is not a receipt. */
export const REEL_STAMP = 'REHEARSAL · illustrative · the real card quotes the pool'

/** "Every dapp, one chart": a venue around the symbol, its live number
 *  (from /api/markets/routes when EXEC's route lands; the `stat` here is the
 *  honest fallback WORD, never a fabricated figure), and the ask its chip
 *  prefills. Chain words + asks round-trip the parsers. */
export interface LandingVenue {
  key: string
  name: string
  kind: string
  chain: string
  ask: string
  /** What the live number IS, said honestly when we can't read it. */
  stat: string
  /** The symbol whose route feeds this card when it isn't VENUE_BAND.symbol
   *  (Robinhood Chain has no ETH row — the stock card reads AAPL's). */
  symbol?: string
}

export const LANDING_VENUES: LandingVenue[] = [
  { key: 'uniswap', name: 'Uniswap', kind: 'spot', chain: 'Base', ask: 'Buy $50 of ETH', stat: 'pool quote' },
  { key: 'cow', name: 'CoW Swap', kind: 'limit', chain: 'Ethereum', ask: 'Sell $50 of ETH', stat: 'MEV-protected fill' },
  { key: 'hyperliquid', name: 'Hyperliquid', kind: 'perp', chain: 'perps', ask: '2x long $12 of ETH', stat: 'mark · funding' },
  { key: 'aave', name: 'Aave', kind: 'lend', chain: 'Ethereum', ask: 'Supply $50 of USDC to Aave', stat: 'supply APY' },
  { key: 'lido', name: 'Lido', kind: 'stake', chain: 'Ethereum', ask: 'Stake 0.05 ETH with Lido', stat: 'staking APR' },
  { key: 'near', name: 'NEAR Intents', kind: 'fund', chain: 'cross-chain', ask: 'Swap 20 USDC from base to arbitrum', stat: 'route · ETA' },
  { key: 'robinhood', name: 'Robinhood Chain', kind: 'stock', chain: '24/7 stocks', ask: 'Buy $10 of AAPL', stat: 'AAPL · on-chain', symbol: 'AAPL' },
  // The standing card is the Guardian, not a recurring buy (2026-09-16): a
  // DCA only reminds the wallet to sign each period; the Guardian keeps
  // watching after the one signature.
  { key: 'guardian', name: 'Guardian', kind: 'protect', chain: 'standing', ask: 'Protect my ETH long with a 5% stop', stat: 'watches every minute' },
]

export const VENUE_BAND = {
  /** The symbol the band orbits. ETH on purpose, while the hero leads with
   *  AAPL: the band's claim is "every way your wallet can act on it", and ETH
   *  has the most ways (spot, limit, perp, lend, stake, fund, protect). A
   *  Robinhood Chain stock has buy, sell and funding (lib/symbol-venues), so
   *  its card here reads AAPL's own route. */
  symbol: 'ETH',
  eyebrow: 'EVERY DAPP, ONE CHART',
  h2: 'One symbol. Every way your wallet can act on it.',
  sub: 'Spot, limit, perp, lend, stake, fund, 24/7 stock, stop — each venue live around the chart, one chip each, and a compound ask compiles into one signed job. A charting subscription shows you the window. This is the door.',
  // 2026-11-17 (squad lane1, the jobs audit): was "Buy $50 of ETH, then stake
  // 0.05 ETH with Lido", which never compiled as a job for anyone (a chainless
  // dollar buy has no job segment; the chat answered the stake alone and
  // dropped the buy). This one compiles (two steps: the order, then the
  // Guardian stop) and has completed on prod in its HYPE form.
  compound: '2x Long $12 of ETH on Hyperliquid, then protect my ETH long with a 5% stop',
} as const

export const MAP_TEASER = {
  eyebrow: 'THE WHOLE INDEX',
  h2: 'Every market we can trade, on one screen.',
  cta: 'Open Markets',
} as const

export const HONESTY = {
  eyebrow: 'RECEIPT-GRADE',
  lead: 'Every number on this page is a signed on-chain fact or it is not on this page.',
  labels: { moved: 'Moved, real wallets', signed: 'Signed transactions', venues: 'Venues', chains: 'Chains' },
  note: 'Our own harness and drills are stamped internal and excluded. Unverified receipts count nothing.',
} as const

export const COMPARE_BAND = {
  eyebrow: 'THEIR METERS · OUR ANSWER',
  h2: 'Everything a charting subscription meters. Unlimited, free.',
  sub: 'TradingView sells the view, one cap at a time. We earn only when a chart becomes a trade you signed — so looking is free at every tier, forever.',
  cta: 'Their pricing page vs ours',
} as const

/** The below-fold hand-off: links + embed are the distribution story. */
export const SHARE_BAND = {
  eyebrow: 'SHARE A TRADE · EMBED THE CHART',
  h2: 'A chart you post is a trade your reader signs.',
} as const
