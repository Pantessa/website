// Apps follow the ask — the dapps a COMPOSED ask needs in the chat's set, and
// how to find them in whichever directory the page loaded.
//
// A chip is a sentence one of our own surfaces wrote: a /markets row, the
// EARN board, a /t order, a chart level, a clarify chip, the ask door. The
// venue gates in the chat route refuse to build without their dapp in the
// set — "Supplying to Aave runs right here — it just needs the Aave dapp in
// this chat's set" answered a tap on the EARN board's Aave row, and "2x Short
// $25 of HYPE on Hyperliquid" hit the same wall (prod, 2026-09-16,
// /p/WVONZuJSbfra). The page that composed the sentence knows what it needs,
// so before a chip's ask sends, the set gains the dapps that sentence
// composes: the SAME set an intent link for it opens with (lib/intent-links
// composeMcps, uncapped), NEAR Intents riding along as the funding companion
// for an ask that has to bridge first.
//
// A TYPED ask lights the first-party apps its sentence needs too, under the
// narrower typedAskAppSlugs rule (2026-09-24); the route's belt (followAskApps)
// covers a send that didn't, and the add-the-dapp door is what an EMBED turn
// (host-owned set) still meets.
//
// Pure: no browser APIs, no server imports. The harness proves every chip a
// surface composes lands on its gate with these apps (scripts/test-api.ts,
// "apps follow the ask").

import { composeMcps, isCrossChainAsk } from '@/lib/intent-links'
import { moneyShaped } from '@/lib/ask-failure-shape'
import { chainMentions } from '@/lib/chain-lexicon'
import { asksAboutOwnWallet, parseChainReadAsk } from '@/lib/own-wallet-read'
import { parseAnswersAsk } from '@/lib/answers-ask'

/**
 * A CORE CHAIN ACTION (squad chain-actions, 2026-12-01): a send to an address
 * or ENS name on one chain, a wrap or unwrap, an allowance revoke/read, or a
 * wallet/chain read. Pantessa builds or answers these itself, so they light
 * NO app: the share /p/1Mx4fBSTKL0g showed "Added NEAR Intents for this ask"
 * on a same-chain send because an ask that came in through a page (the ask
 * door, a parked ?prompt=, any chip) takes askAppSlugs, and composeMcps adds
 * NEAR Intents to EVERY sentence as the funding companion.
 *
 * A SHAPE check, deliberately: this file ships in the client bundle, and the
 * strict grammars (lib/transfer-exec, lib/core-actions) import the RPC and DB
 * layers. The route's own core layers still decide what builds; this only
 * decides which apps a sentence lights. It errs toward "not core" (a
 * bridge, a second chain, a compound "then", an NFT keeps its apps).
 */
export function coreChainActionShape(ask: string): boolean {
  const a = ask.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim()
  if (!a) return false
  if (parseChainReadAsk(a)) return true
  // Pantessa's own credit (the answers balance, the pack): answered from the ledger, so it lights no app either.
  if (parseAnswersAsk(a)) return true
  if (/\b(?:then|after that|afterwards)\b|;/.test(a)) return false
  // "on Base mainnet" names ONE chain; chainMentions would also read Ethereum.
  const oneChain = (s: string) => chainMentions(s.replace(/\b(base|arbitrum|arb|optimism|op|robinhood|arc|ethereum|eth)\s+(?:mainnet|network|chain|one)\b/g, '$1')).length <= 1
  const recipient = /\b0x[0-9a-f]{40}\b|\b(?:[a-z0-9-]+\.)+eth\b/.test(a)
  if (/^(?:please\s+)?(?:send|transfer|pay|tip|move|give|wire|forward)\b/.test(a) && recipient) {
    return oneChain(a) && !/\b(?:nfts?|#\d+|token id)\b/.test(a)
  }
  if (/^(?:please\s+)?(?:wrap|unwrap)\b/.test(a) && /\bw?eth\b/.test(a)) return oneChain(a)
  if (/\b(?:swap|convert|turn|trade|exchange)\b/.test(a) && (/\beth\b.*\b(?:to|for|into|as)\s+weth\b/.test(a) || /\bweth\b.*\b(?:to|for|into|as)\s+eth\b/.test(a))) return oneChain(a)
  if (/^(?:revoke|remove|cancel|clear|reset)\b.*\b(?:approvals?|allowances?)\b/.test(a)) return true
  if (/\ballowance\b/.test(a) && /\b0x[0-9a-f]{40}\b/.test(a)) return true
  return false
}

/** The first-party wallet tool: the planner's reader for the own-wallet long
 *  tail no core layer answers ("did my last tx go through"). */
export const WALLET_APP_SLUG = 'yeetful-tool-wallet'

/** The slugs a chip's ask runs with — composeMcps without the link cap (a
 *  link carries ≤4; a chip only ADDS to a set that's already there). */
export function askAppSlugs(ask: string): string[] {
  if (coreChainActionShape(ask)) return []
  return composeMcps(ask, Infinity)
}

/**
 * The slugs a TYPED ask runs with (2026-09-24). Until now a typed ask kept
 * the user's own set and met the add-the-dapp door: "Supply $25 of USDC to
 * Aave" on the default set answered "it just needs the Aave dapp — click
 * here, then press send again", two extra steps on a phone for a visitor
 * who never knew the rail was a prerequisite. The rail is a RECORD of what
 * the chat used now, not a checklist: a money-shaped ask adds the
 * first-party apps its sentence composes, additively, before it sends.
 *
 * Narrower than a chip's rule on purpose:
 *   - only a MONEY-SHAPED ask (lib/ask-failure-shape, the intent net's own
 *     door) — "how long does a bridge take" never lights Hyperliquid on
 *     the word "long";
 *   - NEAR Intents rides only when the sentence IS a cross-chain move. A
 *     same-chain buy that turns out to need a funding leg gets NEAR from
 *     the route's own belt (followAskApps) at the door, not from here.
 * The embed never reaches this: its set is its host's.
 */
export function typedAskAppSlugs(ask: string): string[] {
  if (coreChainActionShape(ask)) return []
  // An own-wallet read no core layer answers goes to the planner, which can
  // only read the wallet through the first-party wallet tool: light it.
  // (An NFT gallery ask is the NFT layer's, which reads the chain itself.)
  if (!moneyShaped(ask)) return asksAboutOwnWallet(ask) && !/\bnfts?\b/i.test(ask) ? [WALLET_APP_SLUG] : []
  const slugs = askAppSlugs(ask)
  return isCrossChainAsk(ask) ? slugs : slugs.filter((s) => !NEAR_APP_SLUGS.has(s))
}

/** NEAR Intents on every spelling the databases use: the funding companion. */
export const NEAR_APP_SLUGS: ReadonlySet<string> = new Set(['near-intents-mcp-yeetful', 'near-intents-free', 'near-intents'])

/**
 * The first-party FREE apps a send may turn on without asking. The catalog
 * carries custom rows (a user's own MCP, gated:false once approved) and paid
 * x402 rows; neither is ever added to a set on a sentence's say-so — those
 * keep the door (SECURITY-AUDIT-2026-09-08 §A: only the user lights a
 * third-party row). The list is the free fleet + the internal
 * `yeetful-tool-*` utilities, on every spelling the databases use
 * (APP_FAMILIES).
 */
export const FIRST_PARTY_APP_SLUGS: ReadonlySet<string> = new Set([
  'uniswap-free',
  'snapshot-free',
  'cow-free',
  'hyperliquid-free',
  'hyperliquid',
  'opensea-free',
  'robinhood-free',
  'aave',
  'aave-free',
  'morpho-free',
  'morpho',
  'lido-free',
  'lido',
  'near-intents-mcp-yeetful',
  'near-intents-free',
  'near-intents',
  'basenames-free',
])

export function isFirstPartyApp(row: AppRow): boolean {
  return row.gated === false && (FIRST_PARTY_APP_SLUGS.has(row.slug) || row.slug.startsWith('yeetful-tool-'))
}

/**
 * The route's belt behind typedAskAppSlugs: the apps a typed ask needs that
 * the set it arrived with doesn't carry, resolved against the live directory
 * and fenced to first-party free rows. Pure — the route hands it the catalog
 * it already loaded. Every door site (Aave, Morpho, Lido, the guardian, the
 * cross-chain swap) reads `activeServers` for its agent, so adding the row
 * here answers the BUILD where the door used to be; the response echoes
 * `addedMcps` so the client lights the rail and offers the undo.
 */
export function followAskApps<T extends AppRow>(ask: string, active: readonly T[], catalog: readonly T[]): T[] {
  const slugs = typedAskAppSlugs(ask)
  if (slugs.length === 0) return []
  const firstParty = catalog.filter(isFirstPartyApp)
  const activeIds = new Set(active.map((r) => r.id))
  const activeSlugs = new Set(active.map((r) => r.slug))
  const out: T[] = []
  for (const id of resolveAppIds(slugs, firstParty)) {
    const row = firstParty.find((r) => r.id === id)
    if (!row || activeIds.has(row.id) || activeSlugs.has(row.slug) || out.some((r) => r.id === row.id)) continue
    out.push(row)
  }
  return out
}

/** The directory fields the resolver reads — satisfied by McpServer. */
export interface AppRow {
  id: string
  slug: string
  name: string
  endpoint?: string | null
  gated?: boolean
}

/**
 * One dapp, however a database spelled it. The route recognizes a venue's
 * dapp by NAME (lib/aave-supply aaveAgentOf `/\baave\b/`, lib/morpho-supply
 * morphoAgentOf, lib/lido-stake lidoAgentOf, lib/hyperliquid-exec hlAgentOf,
 * lib/swap-intent crossChainAgentOf), while the slugs drift: prod's Aave row
 * is `aave` but the seed script and the route's own "Add Aave with this ask
 * ready" link say `aave-free`; NEAR Intents is `near-intents-mcp-yeetful` on
 * prod and `near-intents-free` in the seed; lib/symbol-venues says
 * `near-intents`. A slug in a family resolves to the first alias the loaded
 * directory has, then to a FREE row the route would recognize — never a paid
 * catalog row that merely shares the word.
 */
const APP_FAMILIES: ReadonlyArray<{ slugs: readonly string[]; recognizes: (r: AppRow) => boolean }> = [
  { slugs: ['aave', 'aave-free'], recognizes: (r) => /\baave\b/i.test(`${r.slug} ${r.name}`) },
  { slugs: ['morpho-free', 'morpho'], recognizes: (r) => /\bmorpho\b/i.test(`${r.slug} ${r.name}`) },
  { slugs: ['lido-free', 'lido'], recognizes: (r) => /\blido\b/i.test(`${r.slug} ${r.name}`) },
  // hlAgentOf reads the slug `hyperliquid-free` or the NAME, never another slug.
  { slugs: ['hyperliquid-free', 'hyperliquid'], recognizes: (r) => /hyperliquid/i.test(r.name) },
  // crossChainAgentOf also accepts "cross-chain" anywhere in a description;
  // the resolver only lights a row that IS NEAR Intents.
  { slugs: ['near-intents-mcp-yeetful', 'near-intents-free', 'near-intents'], recognizes: (r) => /\bnear[\s-]?intents\b/i.test(`${r.slug} ${r.name}`) },
  // The wallet tool: the fleet row is `yeetful-tool-wallet`, named "Pantessa wallet".
  { slugs: [WALLET_APP_SLUG], recognizes: (r) => /yeetful-tool-wallet|(?:yeetful|pantessa)\s*wallet/i.test(`${r.slug} ${r.name}`) },
]

function resolveOne<T extends AppRow>(slug: string, rows: readonly T[]): T | null {
  const exact = rows.find((r) => r.slug === slug)
  if (exact) return exact
  const family = APP_FAMILIES.find((f) => f.slugs.includes(slug))
  if (!family) return null
  for (const alias of family.slugs) {
    const hit = rows.find((r) => r.slug === alias)
    if (hit) return hit
  }
  // A free row the route recognizes by name — one with an endpoint first (the
  // route calls an add-MCP shell row "not fully connected" and builds nothing).
  const named = rows.filter((r) => r.gated === false && family.recognizes(r))
  return named.find((r) => !!r.endpoint) ?? named[0] ?? null
}

/** Directory ids for these slugs, deduped, in order. An unknown slug is
 *  skipped: the send still goes, and the route's refusal names what to add. */
export function resolveAppIds<T extends AppRow>(slugs: readonly string[], rows: readonly T[]): string[] {
  const ids: string[] = []
  for (const slug of slugs) {
    const row = resolveOne(slug, rows)
    if (row && !ids.includes(row.id)) ids.push(row.id)
  }
  return ids
}

/** The ids a send still has to turn on before it fires. */
export function missingAppIds<T extends AppRow>(slugs: readonly string[], rows: readonly T[], activeIds: readonly string[]): string[] {
  return resolveAppIds(slugs, rows).filter((id) => !activeIds.includes(id))
}
