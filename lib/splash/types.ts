// Splash dashboard: the shape a connected MCP contributes to the "you just
// jumped in" screen, and the render primitives the client knows how to draw.
//
// The design goal is scale: a new MCP shouldn't need new frontend. It ships an
// "overview" read tool, its source (lib/splash/sources.ts) maps that tool's
// output onto ONE of these render primitives, and the tile draws itself. Add a
// genuinely new shape → add a primitive here + a renderer; reuse an existing
// shape → zero UI work.

import type { RowBasis, TilePnl } from '@/lib/cost-basis'

export interface SuggestedPrompt {
  /** Chip label shown to the user. */
  label: string
  /** Full text dropped into the chat input when the chip is picked. */
  prompt: string
}

interface TileBase {
  /** Stable id (usually the mcp slug + render kind). */
  id: string
  mcpSlug: string
  mcpName: string
  title: string
  subtitle?: string
  /** Suggested prompts that carry this tile's context into chat. */
  prompts: SuggestedPrompt[]
  /** The card's chart, as NUMBERS (the one place a tile ships numbers: the
   *  display rows stay pre-formatted strings, the viz is a typed chart
   *  contract the client draws — see TileViz). Absent → rows only. */
  viz?: TileViz
  /** What this card knows about where the wallet's money sits, for the
   *  splash hero's money map. Buckets are disjoint BY CONSTRUCTION (see
   *  MoneyBucket) so summing every card's facts never double-counts. */
  facts?: MoneyFact[]
}

// ── The money map ────────────────────────────────────────────────────────────
// One bar across the top of the splash: every dollar the cards can see,
// bucketed by what it's DOING. Ownership rule (never overlap):
//   · the wallet briefing owns ETH + USDC on the funding-scan chains, every
//     perp position, and stranded balances;
//   · protocol cards own what they hold (Aave/Lido → earning; Robinhood →
//     stocks + its own USDG/ETH, since 4663 is outside the scan);
//   · the holdings card owns the long tail (everything that is NOT ETH/USDC
//     and not a protocol receipt token).
// A bucket a card can't price contributes nothing (Morpho has no USD in its
// payload) — the map is "what's on this screen", never a net-worth claim.
export type MoneyBucket = 'earning' | 'protected' | 'stocks' | 'spot' | 'idle' | 'risk' | 'stuck'

export interface MoneyFact {
  bucket: MoneyBucket
  usd: number
  /** Where/what ("USDC on Base", "AAPL on Robinhood Chain", "supplied on Aave"). */
  label: string
}

export interface MoneyMap {
  facts: MoneyFact[]
  /** Chain words the wallet-level scan actually read — the coverage line. */
  readChains: string[]
  /** Chains whose read failed: unknown, never "empty". */
  failedChains: string[]
}

// ── Tile visualizations (numbers the client charts) ──────────────────────────

export interface VizSlice {
  label: string
  usd: number
  /** Token symbol behind the slice (drives the mark + sparkline). */
  symbol?: string
}

export type TileViz =
  /** Holdings distribution — a segmented bar + legend (portfolio cards). */
  | { kind: 'allocation'; slices: VizSlice[]; totalUsd: number }
  /** Lending book: supplied vs borrowed twin bars + a health-factor gauge
   *  (Aave, Morpho). Nulls = unknown/unpriced, drawn as absent, never zero. */
  | { kind: 'lending'; suppliedUsd: number | null; borrowedUsd: number | null; healthFactor: number | null; netApyPct: number | null }
  /** A single earning principal at a rate → the 12-month projection (Lido). */
  | { kind: 'yield'; principalUsd: number; aprPct: number; caption: string }
  /** Perp positions: PnL bars + distance-to-liquidation (Hyperliquid). */
  | {
      kind: 'positions'
      accountUsd: number | null
      items: { coin: string; side: 'long' | 'short'; valueUsd: number; pnlUsd: number; leverage: number | null; liqDistancePct: number | null }[]
    }
  /** Recurring buys: what's committed per period + each schedule's state. */
  | {
      kind: 'cadence'
      monthlyUsd: number
      items: { token: string; buyUsd: number; cadence: string; state: 'due' | 'live' | 'bought' | 'paused' | 'auto' | 'auto-error' }[]
    }

export interface HoldingRow {
  symbol: string
  address: string
  balance: string
  priceUsd: number | null
  valueUsd: number | null
  native?: boolean
  /** Chain this holding lives on (multichain portfolios). Absent = single-chain. */
  chain?: string
  /** Per-row "act on this holding" prompts — the row expands to reveal them
   *  (e.g. tap AAPL → Buy more / Sell). Each drops its `prompt` into the
   *  composer, same as a tile chip. Absent → the row stays display-only. */
  actions?: SuggestedPrompt[]
  /** External detail page for this line item (explorer token page). Every row
   *  primitive shares this contract: the client renders it as the MCP rail's
   *  ⓘ affordance — a labeled link chip alongside the row's actions, or a
   *  hover ⓘ on display-only rows. Absent → no link. */
  infoUrl?: string | null
  /** ⓘ link label ("View on Basescan"). Falls back to "More info". */
  infoLabel?: string
  /** What the wallet paid for this holding, read from its own transfer
   *  history (lib/cost-basis). Absent → the row says nothing about cost. */
  basis?: RowBasis
}

/** One recent transaction (asset transfer) for the activity tile. */
export interface ActivityRow {
  hash: string
  /** Human chain label (Ethereum, Base, Arbitrum). */
  chain: string
  /** Direction relative to the connected wallet. */
  direction: 'in' | 'out' | 'self'
  /** Token symbol moved. */
  asset: string
  /** Human amount, pre-formatted (empty when unknown). */
  amount: string
  /** Short counterparty address (the other side of the transfer). */
  counterparty: string
  /** Unix seconds of the block, or 0 when unknown. */
  timestamp: number
  /** Block-explorer link for the tx hash. */
  explorerUrl: string
}

export interface ProposalRow {
  id: string
  title: string
  spaceId: string
  spaceName: string
  /** Resolved logo URL (Snapshot stamp service — always resolvable by space id). */
  avatarUrl: string
  choices: string[]
  /** Index of the currently leading choice, or null when no votes yet. */
  leadingChoice: string | null
  /** Unix seconds the vote closes. */
  endsAt: number
  /** Snapshot voting type (single-choice | basic | approval | ranked-choice |
   *  weighted | quadratic) — drives the choice encoding when a surface offers
   *  inline voting (App Mode's governance panel). Absent on rows cached
   *  before this field existed → treat as single-choice. */
  type?: string
  /** The leading choice's share of the vote so far (0–100), or null when no
   *  votes yet — drawn as a thin bar under the row. */
  leadingPct?: number | null
}

export interface SpaceRow {
  id: string
  name: string
  avatarUrl: string
}

/** A portfolio-style holdings table (Uniswap, and any balances-bearing MCP). */
export type HoldingsTile = TileBase & {
  render: 'holdings'
  totalUsd: number | null
  chain: string
  holdings: HoldingRow[]
  /** Gain or loss across every holding with a known cost and a live price
   *  (the whole portfolio, not only the rows listed). Absent → not shown. */
  pnl?: TilePnl
}

/** A "things to act on" list with logos (Snapshot proposals, and any
 *  action-queue MCP). */
export type ProposalsTile = TileBase & {
  render: 'proposals'
  spaces: SpaceRow[]
  proposals: ProposalRow[]
}

/** A source that resolved but has nothing to show (empty wallet, no follows). */
export type EmptyTile = TileBase & { render: 'empty'; message: string }

/** A wallet's recent transactions across chains (in/out asset transfers). */
export type ActivityTile = TileBase & {
  render: 'activity'
  rows: ActivityRow[]
}

/** A source that FAILED to load — surfaced as a retryable card instead of
 *  silently vanishing (the old `.catch(() => null)` behaviour). */
export type ErrorTile = TileBase & { render: 'error'; message: string }

export interface StatRow {
  /** Left column — what the row is (e.g. "ETH long 2.5x", "WETH → USDC"). */
  label: string
  /** Right column — the headline value (e.g. "$1,204", "62% filled"). */
  value?: string
  /** Small print under the label (e.g. "entry $2,410 · liq $1,980"). */
  sub?: string
  /** Tint the value (PnL green/red). */
  tone?: 'pos' | 'neg'
  /** Per-row "act on this" prompts — the row expands to reveal them (e.g. tap
   *  an open CoW order → Cancel / Check status). Absent → display-only. */
  actions?: SuggestedPrompt[]
  /** External detail page for this line item — same ⓘ contract as
   *  HoldingRow.infoUrl. */
  infoUrl?: string | null
  infoLabel?: string
  /** Token symbol behind this row (an HL position's coin, a DCA buy's token)
   *  — lets the client offer the uniform chart button on rows whose label
   *  isn't itself a symbol. Chartability is decided client-side by
   *  lib/charts' resolver; unresolvable symbols show nothing. */
  chartSymbol?: string | null
  /** 0–100 progress behind the row (an order's fill, a queue's progress) —
   *  drawn as a thin bar under the row. Null/absent → no bar. */
  progressPct?: number | null
}

/** One owned NFT for the gallery tile. Values are PRE-FORMATTED strings
 *  (floor etc.) — the client never does money math on these. */
export interface NftRow {
  /** Display name ("Pudgy Penguin #2489"). */
  name: string
  /** Collection slug + human collection label. */
  collection: string
  collectionName: string
  /** Thumbnail URL (OpenSea CDN), or null → lettermark fallback. */
  imageUrl: string | null
  /** Human chain label (Ethereum, Base, Arbitrum). */
  chain: string
  contract: string
  tokenId: string
  standard: 'erc721' | 'erc1155'
  /** Pre-formatted floor line ("floor 4.26 ETH"), or null when unknown. */
  floor: string | null
  /** Per-NFT "act on this" prompts (Sell / Transfer) — same contract as
   *  HoldingRow.actions; each drops its prompt into the composer. */
  actions?: SuggestedPrompt[]
  /** The NFT's own OpenSea item page — same ⓘ contract as HoldingRow.infoUrl
   *  (the source always resolves one: API-supplied or built from
   *  chain/contract/tokenId). */
  infoUrl?: string | null
  infoLabel?: string
}

/** A wallet's NFT gallery (the opensea source): image-led rows that expand
 *  into sell/transfer chips. */
export type NftsTile = TileBase & {
  render: 'nfts'
  nfts: NftRow[]
}

/** A generic label/value list — positions, open orders, fills; any MCP whose
 *  overview is "a few rows of account state" reuses this with zero new UI. */
export type RowsTile = TileBase & {
  render: 'rows'
  /** Optional headline stat above the rows (e.g. account value). */
  headline?: { value: string; caption: string }
  rows: StatRow[]
}

export type SplashTile = HoldingsTile | ProposalsTile | RowsTile | ActivityTile | NftsTile | EmptyTile | ErrorTile

export interface SplashResponse {
  address: string
  tiles: SplashTile[]
  /** The wallet-level money map (absent on serversOnly delta scans; null
   *  when the wallet scan failed). Card facts merge into it client-side. */
  map?: MoneyMap | null
}

/** Which servers can paint a splash/action tile — mirror of the source
 *  matchers in lib/splash/sources.ts, importable from client components
 *  (sources.ts itself is server-only: it pulls in the MCP caller). Servers
 *  outside the hand-coded set still qualify when they carry featured ("ping
 *  first") endpoints — `splashReady`, derived server-side in lib/catalog. */
export function splashCapable(s: { slug: string; name: string; splashReady?: boolean }): boolean {
  return !!s.splashReady || /uniswap|snapshot|cow|hyperliquid|aave|morpho|lido|robinhood|opensea|funding|finance/i.test(`${s.slug} ${s.name}`)
}

/** Does this app earn a card in the chat flow? A card is for an app the
 *  person opened to LOOK at: one that can paint a tile, or one they picked by
 *  hand. An app an ASK turned on (the symbol page's handoff, a chip, the
 *  route's belt) is there to run that ask, and its card under the reply was
 *  noise: "Nothing here yet, try one of these" below a job waiting on a
 *  signature (Nate, 2026-11-17). `askAdded` = the ids asks turned on in this
 *  conversation; it wins over a hand pick remembered from an earlier day. */
export function earnsChatCard(
  s: { id: string; slug: string; name: string; splashReady?: boolean },
  manualSlugs: readonly string[],
  askAdded: ReadonlySet<string>,
): boolean {
  if (askAdded.has(s.id)) return false
  return splashCapable(s) || manualSlugs.includes(s.slug)
}

/** Which apps earn a card once the conversation has messages: only the ones
 *  the person switched on BY HAND since it began. `covered` = ids that already
 *  have a card or were on when the conversation opened; `manualAtStart` = the
 *  hand picks that were on before the first message. An app the boot brings in
 *  late (the default fleet, the wallet's saved set landing after an ask that
 *  ran on arrival) is not news: its card used to land under the reply, a
 *  wallet dashboard below a job waiting on a signature (Nate, 2026-11-25). */
export function midChatCardServers<T extends { id: string; slug: string }>(
  splashable: readonly T[],
  covered: ReadonlySet<string>,
  manualSlugs: readonly string[],
  manualAtStart: ReadonlySet<string>,
): T[] {
  return splashable.filter((s) => !covered.has(s.id) && manualSlugs.includes(s.slug) && !manualAtStart.has(s.slug))
}
