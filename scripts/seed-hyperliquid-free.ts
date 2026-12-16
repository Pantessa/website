#!/usr/bin/env tsx
// Seed the FREE (non-gated) first-party Hyperliquid MCP — `hyperliquid-free`
// (repo Yeetful/free-mcps, service `hyperliquid`) — as a directory row with
// one mcp_endpoints child per TOOL, mirroring seed-cow-free.ts exactly
// (endpoint url convention `<base>/<toolName>` where base = <origin>/mcp;
// the planner posts tools/call to the /mcp base — see lib/endpoint-planner.ts
// mcpToolOf). priceUsd '0' = explicitly free; calls skip the 402 handshake
// but stay policy-gated + ledgered.
//
// Tool names + param names below MIRROR the shipped zod schemas in
// free-mcps/services/hyperliquid/lib/tools.ts — the planner sends tools/call
// arguments by these exact names. Re-align if the service surface changes.
//
// source:'yeetful' keeps db:ingest/db:audit from pruning or diffing it.
// Idempotent: upserts by slug, replaces endpoints. Run:
//   DATABASE_URL=... npx tsx scripts/seed-hyperliquid-free.ts
// Local-dev overlay without touching Neon:
//   npx tsx scripts/seed-hyperliquid-free.ts --print-extra-env
import { Prisma } from '@prisma/client'

type Param = {
  group: 'body'
  name: string
  type: string
  description: string
  required: boolean
}

const p = (name: string, type: string, description: string, required = false): Param => ({
  group: 'body',
  name,
  type,
  description,
  required,
})

const HL_BASE = process.env.FREE_HYPERLIQUID_MCP_BASE ?? 'https://hyperliquid-mcp.pantessa.com/mcp'

const user = () =>
  p(
    'user',
    'string',
    "EVM address (0x…) of the Hyperliquid account — for the connected user's own portfolio/orders/fills use \"$USER_ADDRESS\".",
    true,
  )

const coins = () =>
  p(
    'coins',
    'string',
    'Coin filter, comma-separated, e.g. "BTC,ETH". Builder-dex perps are "dex:TICKER" ("xyz:TSLA"); a bare "TSLA" resolves to wherever it trades most. Spot pairs like "PURR/USDC" also resolve.',
  )

const first = () => p('first', 'number', 'How many to return (default ~20, max 100).')

const dex = () =>
  p(
    'dex',
    'string',
    'Which perp book: "main" (default, crypto perps), a builder dex name such as "xyz" (stocks, commodities, FX; list them with dexes), or "all".',
  )

const optUser = (what: string) => p('user', 'string', `${what} Use "$USER_ADDRESS" for the connected user.`)

const SERVICE = {
  slug: 'hyperliquid-free',
  name: 'Hyperliquid (Free)',
  description:
    'Hyperliquid, free and non-gated: every perp market (the main book and the builder dexes: stocks, indices, commodities, FX), spot and outcome markets, prices, L2 orderbooks, candles, the public tape, funding (with cross-venue predictions), a pre-trade check that places nothing, vaults, staking, borrow and lend, and the full per-address account surface — positions, margin, PnL, open orders, fills, USDC ledger — plus await_settlement, a real-time WebSocket watch that returns the moment an order fills. Read-only by construction (never touches /exchange, nothing signable). Rate-limited. By Pantessa.',
  category: 'Trading',
  kind: 'data',
  priceUsd: '0',
  networks: ['Hyperliquid'],
  websiteUrl: 'https://github.com/Pantessa/free-mcps',
  // callable:false like the sibling free rows — free MCP rows are
  // PLANNER-driven: the endpoint planner picks among the mcp_endpoints
  // children below (a callable data row without a wired `tool` matches none
  // of the chat orchestrator's dispatch buckets and would go dead).
  callable: false,
  protocol: 'mcp',
  endpoint: HL_BASE,
  tags: ['trading', 'perps', 'spot', 'stocks', 'funding', 'portfolio', 'pnl', 'orderbook', 'realtime'],
  exampleQueries: [
    'what are my positions on Hyperliquid?',
    "what's the BTC funding rate?",
    'show the HYPE/USDC orderbook',
    'can I trade Tesla on Hyperliquid?',
    'how did my Hyperliquid account do this week?',
  ],
  source: 'yeetful',
}

const TOOLS: Array<{ name: string; description: string; params: Param[]; plannable?: boolean }> = [
  {
    name: 'markets',
    description:
      "Hyperliquid perpetual markets: mark/mid/oracle price, 24h change + volume, open interest (USD), hourly + annualized funding, max leverage. Default = top main-book markets by 24h volume; pass coins for specific ones. sort reorders (gainers, losers, funding_high, funding_low, open_interest); dex picks the book (main, a builder dex such as xyz for stocks, or all). Answers \"what's trading on Hyperliquid\" / \"top gainers\" / \"which stocks trade on Hyperliquid\".",
    params: [
      coins(),
      first(),
      p('sort', 'string', 'Order: volume (default), gainers, losers, funding_high, funding_low, open_interest.'),
      dex(),
      p('minVolumeUsd', 'number', 'Leave out markets that traded less than this today.'),
    ],
  },
  {
    name: 'spot_markets',
    description:
      "Hyperliquid spot pairs (HYPE/USDC, PURR/USDC, …): mark/mid price, 24h change + volume. Native '@N' pair names are resolved to token names; the returned nativeName is what orderbook/candles/await_settlement expect for spot coins.",
    params: [coins(), first()],
  },
  {
    name: 'price',
    description:
      'Live mid prices. With coins, resolves perp names (BTC) and spot aliases (PURR, HYPE/USDC) in one call — the cheapest way to answer "what\'s ETH at?". Builder-dex perps resolve too (xyz:TSLA, or bare TSLA). Without coins, returns the main-book perp mids; pass dex for a builder dex or all.',
    params: [coins(), dex()],
  },
  {
    name: 'orderbook',
    description:
      'L2 orderbook for one coin (perp or spot): best bid/ask, mid, spread %, and up to 20 aggregated levels per side.',
    params: [
      p('coin', 'string', 'Coin: a perp ("ETH"), a builder-dex perp ("xyz:TSLA", or bare "TSLA"), or a spot pair ("HYPE/USDC", "@107").', true),
      p('depth', 'number', 'Levels per side (default 10, max 20).'),
      p('nSigFigs', 'number', 'Aggregate price levels to N significant figures (2–5; omit for full precision).'),
    ],
  },
  {
    name: 'candles',
    description:
      'OHLCV candle history for one coin (perp or spot). Choose an interval and either hoursBack (default 24) or explicit startTime/endTime (ms). Keep interval × window sane — the response is capped.',
    params: [
      p('coin', 'string', 'Coin: a perp ("BTC"), a builder-dex perp ("xyz:TSLA", or bare "TSLA"), or a spot pair ("HYPE/USDC").', true),
      p('interval', 'string', 'Candle interval: 1m 3m 5m 15m 30m 1h 2h 4h 8h 12h 1d 3d 1w 1M.', true),
      p('hoursBack', 'number', 'Lookback window in hours (default 24).'),
      p('startTime', 'number', 'Window start, ms since epoch (overrides hoursBack).'),
      p('endTime', 'number', 'Window end, ms since epoch (default now).'),
    ],
  },
  {
    name: 'funding',
    description:
      'Funding for one perp: recent hourly funding history plus the PREDICTED next rate on Hyperliquid vs Binance/Bybit (cross-venue basis). Rates are hourly fractions — ×24×365 for APR.',
    params: [
      p('coin', 'string', 'Perp coin name, e.g. "ETH", "kPEPE", "xyz:TSLA".', true),
      p('hoursBack', 'number', 'History window in hours (default 24).'),
    ],
  },
  {
    name: 'portfolio',
    description:
      'Full Hyperliquid account view for an address: perp positions (size, entry, liquidation px, unrealized PnL, leverage), margin + withdrawable USDC, spot balances, and day/week/month/all-time PnL. perp.positions is the main book; positions on builder dexes (stocks, commodities, FX) are under perp.dexes. THE tool for "what are my positions" / "how is my account doing" (user:"$USER_ADDRESS").',
    params: [user()],
  },
  {
    name: 'open_orders',
    description:
      'An address\'s resting orders on every dex (main book, builder dexes, spot) with full detail: side, size, limit price, order type, trigger/TP-SL info, reduce-only flag, oid + cloid. Answers "what orders do I have open?" (user:"$USER_ADDRESS").',
    params: [user()],
  },
  {
    name: 'fills',
    description:
      'An address\'s executed trades (fills): price, size, side, direction (Open Long / Close Short…), closed PnL, fee, oid, tx hash. Most recent first; optionally time-bounded. Answers "what did I trade today?" / "did my order execute?".',
    params: [
      user(),
      p('startTime', 'number', 'Only fills at/after this ms timestamp.'),
      p('endTime', 'number', 'Only fills at/before this ms timestamp.'),
      first(),
    ],
  },
  {
    name: 'order_status',
    description:
      'Status of ONE order by oid or cloid: open / filled / canceled / rejected (+ the order\'s details and status timestamp). For live "tell me when it settles", use await_settlement instead.',
    params: [user(), p('oid', 'string', 'Order id: the numeric oid from open_orders/fills, or the 0x… cloid.', true)],
  },
  {
    name: 'ledger',
    description:
      "An address's USDC ledger: kind=funding for funding payments paid/received per position, kind=transfers for deposits, withdrawals, transfers and liquidations. Defaults to the last 7 days.",
    params: [
      user(),
      p('kind', 'string', '"funding" = funding payments; "transfers" = deposits/withdrawals/transfers/liquidations.', true),
      p('startTime', 'number', 'Window start, ms since epoch (default 7 days ago).'),
      p('endTime', 'number', 'Window end, ms since epoch (default now).'),
    ],
  },
  {
    name: 'await_settlement',
    description:
      'BLOCK until an order settles, then report it — the real-time "did it go through?" tool. Subscribes to the address\'s fills + order updates over WebSocket and returns as soon as a matching fill or terminal status lands, or after timeoutSeconds (default 30, max 45). With oid it watches that order (checking first whether it ALREADY settled); with just coin or nothing it resolves on the address\'s next fill.',
    params: [
      user(),
      p('oid', 'string', 'Order id to watch: numeric oid or 0x… cloid (optional).'),
      p('coin', 'string', 'Only settle on events for this coin (perp name or spot nativeName).'),
      p('timeoutSeconds', 'number', 'Max seconds to wait (default 30, max 45).'),
    ],
  },
  {
    name: 'account',
    description:
      'The WHOLE Hyperliquid account for an address in ONE call, with the numbers worked out: total value, available to trade, margin used and its share of value, account leverage, unrealized P&L, P&L and volume by day / week / month / all time, every position on every dex with liquidation distance, open orders, recent fills, funding paid and received, fee rates, spot balances. Use it for "how is my Hyperliquid account doing" when one answer should cover everything (user:"$USER_ADDRESS"). Heavier than portfolio: prefer portfolio or positions for a narrow question.',
    params: [user()],
  },
  {
    name: 'positions',
    description:
      'Only the open perp positions of an address, on every dex (main book and builder dexes), each with side, size, entry, mark, value, unrealized P&L in USD and as return on margin, leverage and its type, liquidation price and the percent the mark must move to reach it, margin used, and funding paid since open. Answers "how close am I to liquidation" / "what is my P&L on ETH" (user:"$USER_ADDRESS").',
    params: [user(), p('coin', 'string', 'Only this coin ("ETH", "xyz:TSLA" or bare "TSLA").')],
  },
  {
    name: 'pnl',
    description:
      'An address\'s account value and P&L as a series over a period (day, week, month or allTime), at most 60 points, with the start, the end, the change, the best and worst point, and the largest drawdown. Answers "how did my account do this week" / "what was my worst drawdown" (user:"$USER_ADDRESS").',
    params: [
      user(),
      p('period', 'string', 'day, week (default), month or allTime.'),
      p('scope', 'string', 'all (default: perps + spot) or perp (perps only).'),
    ],
  },
  {
    name: 'order_history',
    description:
      'An address\'s recent orders, one row per order with its FINAL status (filled, canceled, rejected, triggered or still open) and the reason in plain words. Answers "why did my order not go through" / "what happened to my stop" (user:"$USER_ADDRESS").',
    params: [
      user(),
      first(),
      p('coin', 'string', 'Only this coin ("ETH", "xyz:TSLA").'),
      p('outcome', 'string', 'Only orders that ended this way: open, filled, canceled, rejected or triggered.'),
    ],
  },
  {
    name: 'twap',
    description:
      'An address\'s TWAP orders (a large order the venue works in small slices): coin, side, size, how much has executed and at what average price, duration, status, plus the latest slice fills. Answers "how is my TWAP going" (user:"$USER_ADDRESS").',
    params: [user(), p('first', 'number', 'How many TWAPs and slice fills to return (default 10, max 50).')],
  },
  {
    name: 'fees',
    description:
      'What an address pays to trade on Hyperliquid: its perp and spot taker and maker rates, the base rates, staking and referral discounts, 14-day volume and how much more volume reaches the next fee tier. Answers "what are my fees" (user:"$USER_ADDRESS").',
    params: [user()],
  },
  {
    name: 'dexes',
    description:
      'The builder dexes on Hyperliquid: separate perp books that list what the main book does not: stocks (TSLA, NVDA), indices, commodities (gold, oil), FX. For each: name, collateral token, live market count, today\'s volume and open interest, and its busiest markets. Answers "can I trade stocks on Hyperliquid" / "what trades on xyz".',
    params: [p('top', 'number', 'Busiest markets to list per dex (default 5, max 15).')],
  },
  {
    name: 'order_preview',
    description:
      'A pre-trade check for a perp market order. PLACES NOTHING: it reads the live book and the market\'s rules and does arithmetic. Give coin, side and a USD size (and leverage): get the estimated fill price walking the book, slippage, the size after rounding, margin needed, an estimated liquidation price, the estimated fee, and flags (below the $10 minimum, above the market\'s leverage limit, thin book). Answers "what would a $1,000 ETH long cost me" / "where would I be liquidated".',
    params: [
      p('coin', 'string', 'Perp coin: "ETH", "xyz:TSLA", or bare "TSLA".', true),
      p('side', 'string', 'long (or buy) / short (or sell).', true),
      p('usd', 'number', 'Order size in US dollars of position value (not margin).', true),
      p('leverage', 'number', 'Leverage to assume (default: the account\'s setting for this coin when user is given, else 1).'),
      optUser('An address, to use its leverage setting and fee rates.'),
    ],
  },
  {
    name: 'funding_scan',
    description:
      'Rank funding across Hyperliquid perp markets: the highest (longs pay most) and the lowest (shorts pay most) hourly funding rates, annualized, with volume and open interest, and beside each the predicted next rate on Hyperliquid, Binance and Bybit. Thin markets are left out. Answers "where is funding highest" / "which perps pay shorts".',
    params: [
      p('first', 'number', 'How many at each end (default 10, max 50).'),
      dex(),
      p('minVolumeUsd', 'number', 'Skip markets that traded less than this today (default 1,000,000).'),
    ],
  },
  {
    name: 'trades',
    description:
      'The recent public trades of one coin on Hyperliquid (perp on any dex, or spot): time, taker side, price, size and USD value, plus buy and sell volume and the average price over the trades read. Answers "what just traded" / "is it mostly buying or selling right now".',
    params: [
      p('coin', 'string', 'Coin: a perp ("ETH"), a builder-dex perp ("xyz:TSLA"), or a spot pair ("HYPE/USDC").', true),
      p('first', 'number', 'How many trades to list (default 20, max 100).'),
    ],
  },
  {
    name: 'outcomes',
    description:
      'Hyperliquid\'s outcome (prediction) markets: sports results, rate decisions, price levels by a date. For each market: what is asked, each side (Yes / No, or a team) with its price between 0 and 1, and the coin name to read its book. Answers "what prediction markets are on Hyperliquid" / "odds that BTC touches a price".',
    params: [
      p('query', 'string', 'Words that must all appear in the market (team, coin, competition).'),
      p('template', 'string', 'Only this template, e.g. "binaryPrice", "priceTouch", "sportsContestWinner".'),
      first(),
    ],
  },
  {
    name: 'vaults',
    description:
      'Hyperliquid vaults. With no arguments: HLP, the protocol\'s own vault (APR from past returns, value locked, P&L by period). With vaultAddress: that vault\'s detail. With user: the vaults that address has money in. Answers "what does HLP earn" / "what vaults am I in".',
    params: [
      optUser('An address, to see the vaults it has money in.'),
      p('vaultAddress', 'string', "A vault's address (0x…), for its detail."),
    ],
  },
  {
    name: 'staking',
    description:
      'HYPE staking: the validators by stake (name, stake, commission, active or jailed, predicted APR), and with user that address\'s delegations, pending withdrawals and rewards over the last 30 days. Answers "who can I stake HYPE with" / "what am I earning from staking".',
    params: [
      optUser('An address, to add its delegations and rewards.'),
      p('first', 'number', 'How many validators to list (default 10, max 50).'),
    ],
  },
  {
    name: 'borrow_lend',
    description:
      'Hyperliquid\'s borrow/lend market: for each token the yearly supply and borrow rates, utilization and totals; with user, that address\'s supplied and borrowed balances and interest. Answers "what does USDC earn on Hyperliquid" / "what am I borrowing".',
    params: [optUser('An address, to add its balances and interest.')],
  },
  {
    name: 'info_query',
    description:
      'Escape hatch: run any READ-ONLY Hyperliquid /info request for data the other tools don\'t cover (sub-accounts, referral state, a vault\'s followers, deploy auctions…). Pass the JSON body, e.g. {"type":"userFees","user":"$USER_ADDRESS"}. Allowlisted types only; read-only by construction.',
    params: [
      p('request', 'string', 'The /info request body as JSON, e.g. {"type":"vaultDetails","vaultAddress":"0x…"}.', true),
    ],
  },
]

/** Print the local-dev env overlays derived from the SAME tool table (no DB). */
function printExtraEnv() {
  const rows = [{ ...SERVICE, gated: false }]
  const endpoints = TOOLS.filter((t) => t.plannable !== false).map((t) => ({
    serverSlug: SERVICE.slug,
    serverName: SERVICE.name,
    method: 'POST',
    url: `${HL_BASE}/${t.name}`,
    description: t.description,
    priceUsd: '0',
    parameters: t.params,
    category: SERVICE.category,
    tags: SERVICE.tags,
    exampleQueries: SERVICE.exampleQueries,
  }))
  console.log(`EXTRA_MCP_ROWS='${JSON.stringify(rows)}'`)
  console.log(`EXTRA_MCP_ENDPOINTS='${JSON.stringify(endpoints)}'`)
}

async function main() {
  const { default: prisma } = await import('../lib/db')
  const server = await prisma.mcpServer.upsert({
    where: { slug: SERVICE.slug },
    create: { ...SERVICE, gated: false },
    update: { ...SERVICE, gated: false },
  })

  await prisma.mcpEndpoint.deleteMany({ where: { serverId: server.id } })
  await prisma.mcpEndpoint.createMany({
    data: TOOLS.map((t, i) => ({
      serverId: server.id,
      method: 'POST',
      // Path style (`/mcp/<tool>`) — matches the x402 fleet's endpoint
      // display; buildSmartRequest posts the tools/call to the /mcp base.
      url: `${HL_BASE}/${t.name}`,
      description: t.description,
      priceUsd: '0',
      scheme: 'exact',
      network: 'Hyperliquid',
      provider: 'Pantessa (free)',
      position: i,
      parameters: t.plannable === false ? Prisma.DbNull : (t.params as unknown as object),
    })),
  })
  console.log(`✓ ${SERVICE.slug}: ${TOOLS.length} tool endpoints @ ${HL_BASE}`)
  await prisma.$disconnect()
}

if (process.argv.includes('--print-extra-env')) {
  printExtraEnv()
} else {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
