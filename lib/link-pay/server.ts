// lib/link-pay/server.ts — the server's side of a link landing's "ways to pay" list (2026-12-18).
//
// The page says WHICH wallet and WHICH holdings are picked. Everything else is read here: what the link buys (its
// stored row: lib/link-pay/buy), what the wallet holds and what each holding is worth (the same read and the same
// rules Checkout's list uses: lib/checkout/fund-server), whether the wallet has gas on Base. The plan and its
// sentences are composed from those reads by Checkout's own planner (lib/checkout/funding planWays), ending in the
// link's buy instead of an order's payment. No number, price, token or sentence is taken from the request.
//
// Nothing here moves anything, holds anything or writes a row: `start` only hands back the sentence, which the link's
// own runtime then runs as one job the wallet signs step by step. Every leg delivers to the wallet that signs.
import prisma from '@/lib/db'
import { COUNTED_TURN_WHERE } from '@/lib/value-origin'
import { INTENT_SLUG_RE, linkLifecycle } from '@/lib/intent-links'
import { FUND_PAD, fundTargetFor } from '@/lib/crypto-pay/fund-ask'
import { GAS_LEG_COST, canCarryGas, neededUsd, planWays, selectionOf, sourcesOf, wayCost, STOCK_NOTICE, type PaySource } from '@/lib/checkout/funding'
import { publicPlan, readHoldings, rulesFor, type FundAnswer } from '@/lib/checkout/fund-server'
import { LINK_GAS_LEG_USD, LINK_HOME_GAS_USD, linkBuyEnd, linkBuyOf, sameAsset, type LinkBuy } from './buy'

type Env = Record<string, string | undefined>

export interface LinkPayRow {
  id: string
  ask: string
  variants: string[]
  outboundThirdParty: boolean
  allowWallets: string[]
  revoked: boolean
  expiresAt: Date | null
  maxSigns: number | null
}

/** The longest sentence a plan may come to: a gas leg, four conversions and the buy fit well inside it. */
export const LINK_PLAN_MAX_TEXT = 600

/** The link's row if it is live (the page's own rule: lib/intent-links linkLifecycle), else null. */
export async function findLiveLink(slug: string): Promise<LinkPayRow | null> {
  if (!INTENT_SLUG_RE.test(slug)) return null
  const row = await prisma.intentLink.findUnique({ where: { id: slug }, select: { id: true, ask: true, variants: true, outboundThirdParty: true, allowWallets: true, revoked: true, expiresAt: true, maxSigns: true } })
  if (!row) return null
  const signs = row.maxSigns !== null ? await prisma.embedTurn.count({ where: { intentLinkSlug: slug, outcome: 'signed', ...COUNTED_TURN_WHERE } }) : 0
  return linkLifecycle(row, signs) === 'live' ? row : null
}

const off = (reason: string): FundAnswer => ({ http: 200, body: { available: false, reason } })

/** What a holding's row says to the page: Checkout's shape, costed for this buy. */
function publicWay(s: PaySource, buy: LinkBuy, needed: number, heldCovers: boolean, gasUsd: number) {
  const end = linkBuyEnd(buy)
  const cost = wayCost(s, end)
  const carries = gasUsd > 0 && canCarryGas(s, gasUsd)
  const extra = carries ? GAS_LEG_COST(s) : { signatures: 0, minutes: 0 }
  const alone = s.kind === 'direct' ? heldCovers : !s.unavailable && (gasUsd > 0 ? carries && s.spendableUsd >= needed + gasUsd : s.spendableUsd >= needed)
  return { signatures: cost.signatures + extra.signatures, minutes: cost.minutes + extra.minutes, alone, id: s.id, chain: s.chainName, symbol: s.symbol, kind: s.kind, balance: s.balance, valueUsd: s.valueUsd, spendableUsd: s.spendableUsd, ...(s.unavailable ? { unavailable: s.unavailable } : {}) }
}

/**
 * Plan (and, with `start`, hand back the sentence for) one link's buy for one wallet.
 * `raw` is the request's body: only `payer`, `select`, `start` and `stockNoticeSeen` are read from it.
 */
export async function planLinkWays(link: LinkPayRow, raw: Record<string, unknown>, env: Env = process.env): Promise<FundAnswer> {
  const payer = typeof raw.payer === 'string' && /^0x[0-9a-fA-F]{40}$/.test(raw.payer) ? (raw.payer.toLowerCase() as `0x${string}`) : null
  if (!payer) return { http: 400, body: { available: false, reason: 'Connect a wallet first.' } }
  // A link that sends value to somebody else, or is anything but the one kind this list serves, gets no plan.
  const buy = linkBuyOf(link)
  if (!buy) return off('This link is not a dollar buy on Base, so it runs the usual way.')
  if (link.allowWallets.length > 0 && !link.allowWallets.includes(payer)) return off('This link is reserved for other wallets.')
  const target = fundTargetFor('USDC', buy.chainName)
  if (!target) return off('Converting other holdings is not offered here.')

  // A fresh read to open the list and to start; a pick in between re-plans from the read just made.
  const chains = await readHoldings(payer, raw.start === true || !Array.isArray(raw.select), env)
  if (!chains) return { http: 503, body: { available: false, unread: true, reason: 'This wallet could not be read just now. Nothing was sold.' } }

  const base = rulesFor(env)
  const sources = sourcesOf(chains, target, { ...base, skip: (_chain, symbol) => sameAsset(symbol, buy.token) })
  const heldUsd = sources.filter((s) => s.kind === 'direct').reduce((n, s) => n + s.balance, 0)
  const heldCovers = heldUsd >= buy.usd
  // The buy is a transaction this wallet sends on Base: it needs gas there. A wallet with none gets it as the plan's
  // first leg, from a holding on another chain.
  const homeGas = chains.find((c) => c.key === target.chainKey)?.nativeUsd ?? 0
  const gasUsd = homeGas >= LINK_HOME_GAS_USD ? 0 : LINK_GAS_LEG_USD
  // USDC on Base that covers the buy but cannot be sent for want of gas: the chat's own funding plan has the rescue
  // for exactly this (lib/funding-plan planStrandedRescue, planGasTopup). Left to it.
  if (heldCovers && gasUsd > 0) return off('This wallet holds the USDC but no ETH on Base for gas. The usual flow handles that.')

  const end = linkBuyEnd(buy, gasUsd)
  const select = selectionOf(raw.select)
  const plan = planWays(buy.usd, sources, target, end, select)
  const best = select ? planWays(buy.usd, sources, target, end, null) : plan
  const needed = neededUsd(buy.usd, heldUsd)
  const usesStock = plan.kind === 'legs' && plan.legs.some((l) => l.kind === 'stock')
  const body: Record<string, unknown> = {
    available: true,
    final: buy.segment,
    buy: { usd: buy.usd, token: buy.token, chain: buy.chainName },
    amountUsdc: buy.usd.toFixed(2),
    buffer: { pct: FUND_PAD.pct, minUsd: FUND_PAD.minUsd },
    sources: sources.map((s) => publicWay(s, buy, needed, heldCovers, gasUsd)),
    neededUsd: cents(needed + gasUsd),
    selected: plan.kind === 'legs' ? [...new Set(plan.legs.map((l) => l.sourceId))] : (select ?? []),
    plan: publicPlan(plan),
    coverable: best.kind !== 'short',
    ...(best.kind === 'short' ? { mostUsd: best.coveredUsd, neededUsd: best.targetUsd } : {}),
    ...(gasUsd > 0 ? { gas: { usd: gasUsd, chain: buy.chainName } } : {}),
    stocks: base.stocks,
    ...(usesStock ? { notice: STOCK_NOTICE } : {}),
  }
  if (raw.start !== true) return { http: 200, body }
  if (plan.kind !== 'legs' || !plan.ask) return { http: 409, body: { ...body, reason: plan.kind === 'direct' ? 'This wallet already holds the USDC on Base.' : 'What is picked does not cover this buy. Nothing was sold.' } }
  if (plan.ask.length > LINK_PLAN_MAX_TEXT) return { http: 409, body: { ...body, reason: 'That is too many conversions for one go. Pick fewer holdings. Nothing was sold.' } }
  // A plan that sells shares starts only with the notice acknowledged in this same request.
  if (usesStock && raw.stockNoticeSeen !== true) return { http: 409, body: { ...body, reason: STOCK_NOTICE } }
  return { http: 200, body: { ...body, ask: plan.ask } }
}

const cents = (x: number) => Math.round(x * 100) / 100
