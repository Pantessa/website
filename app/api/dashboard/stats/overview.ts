// The overview's two sides, read from the database (squad simplify, 2026-12-18).
//
// /api/dashboard/stats answers with these blocks beside its older fields
// (additive only: callers of the old shape keep working). Every number the
// overview draws comes from here; a block that could not be read is `null`,
// and the page draws a dash for it, never a zero it did not read.
//
//   earn   what came IN: your MCP servers (claimed, and what their receipts
//          collected), your Checkout merchant (paid orders that are not test
//          runs, and their USDC total), your links (the creator's earnings).
//          Wallet-scoped: in org scope it is null (earnings belong to a wallet).
//   keys   the account's secret key(s): how many, when the newest was made and
//          when any was last used. A wallet's keys, or an org's in org scope.
//   answers the wallet's answers balance and plan (personal scope only).

import { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { FEE_BEARING_BUILD_PATHS, creatorEarningsUsd, netFeeBpsForTurn } from '@/lib/fees'
import { COUNTED_TURN_WHERE } from '@/lib/link-receipt-verify'
import { answersLeftStrict, getEffectivePlan } from '@/lib/billing'

const DAY = 86_400_000

export interface EarnBlock {
  servers: {
    claimed: number
    /** Servers whose x402 payTo is this wallet that nobody has claimed yet. */
    toClaim: number
    firstToClaim: string | null
    earnedUsd: number
    earned30dUsd: number
    calls: number
  } | null
  checkout: {
    merchant: boolean
    name: string | null
    /** Paid orders that are not test runs (is_internal = false). */
    paidOrders: number
    paidUsd: number
    paid30dUsd: number
  } | null
  links: {
    count: number
    earnedUsd: number
  } | null
}

export interface KeysBlock {
  count: number
  newestAt: string | null
  lastUsedAt: string | null
}

export interface AnswersBlock {
  planName: string
  allowance: number
  planLeft: number
  bank: number
}

async function settle<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch {
    return null
  }
}

async function serversOf(addr: string): Promise<EarnBlock['servers']> {
  const since30 = new Date(Date.now() - 30 * DAY)
  const [claims, owned, allTime, last30] = await Promise.all([
    prisma.mcpOwner.findMany({ where: { ownerAddress: addr }, select: { mcpSlug: true } }),
    prisma.mcpServer.findMany({ where: { receiver: addr }, select: { slug: true } }),
    prisma.mcpReceipt.aggregate({ where: { ownerAddress: addr }, _sum: { amountUsd: true }, _count: true }),
    prisma.mcpReceipt.aggregate({ where: { ownerAddress: addr, createdAt: { gte: since30 } }, _sum: { amountUsd: true } }),
  ])
  // An owned server counts as "to claim" only when nobody has claimed it (a
  // claim by another wallet takes it off this list, as /api/mcp/mine does).
  const ownedSlugs = owned.map((s) => s.slug)
  const claimedOwned = ownedSlugs.length
    ? await prisma.mcpOwner.findMany({ where: { mcpSlug: { in: ownedSlugs } }, select: { mcpSlug: true } })
    : []
  const taken = new Set(claimedOwned.map((c) => c.mcpSlug))
  const toClaim = ownedSlugs.filter((s) => !taken.has(s))
  return {
    claimed: claims.length,
    toClaim: toClaim.length,
    firstToClaim: toClaim[0] ?? null,
    earnedUsd: allTime._sum.amountUsd ?? 0,
    earned30dUsd: last30._sum.amountUsd ?? 0,
    calls: allTime._count,
  }
}

async function checkoutOf(addr: string): Promise<EarnBlock['checkout']> {
  const merchant = await prisma.checkoutMerchant.findUnique({ where: { owner: addr }, select: { id: true, name: true } })
  if (!merchant) return { merchant: false, name: null, paidOrders: 0, paidUsd: 0, paid30dUsd: 0 }
  const since30 = new Date(Date.now() - 30 * DAY)
  // amount_atomic is USDC in 6-decimal units, stored as text. Test runs
  // (is_internal) never count as takings.
  const [row] = await prisma.$queryRaw<{ n: bigint; atomic: string | null; atomic30: string | null }[]>`
    SELECT COUNT(*) AS n,
           COALESCE(SUM(amount_atomic::numeric), 0)::text AS atomic,
           COALESCE(SUM(amount_atomic::numeric) FILTER (WHERE paid_at >= ${since30}), 0)::text AS atomic30
    FROM checkout_orders
    WHERE merchant_id = ${merchant.id} AND status = 'paid' AND is_internal = false`
  const usd = (atomic: string | null) => Number(atomic ?? '0') / 1_000_000
  return {
    merchant: true,
    name: merchant.name,
    paidOrders: Number(row?.n ?? 0),
    paidUsd: usd(row?.atomic ?? null),
    paid30dUsd: usd(row?.atomic30 ?? null),
  }
}

// The creator's earnings: the SAME rule as /api/intent-links and its claims
// route (fee-bearing signed turns on the creator's links, plus the lifetime
// referral leg; internal runs and unverified receipts never count). Read-only:
// the studio's lazy re-check of pending receipts is not run from here.
async function linksOf(creator: string): Promise<EarnBlock['links']> {
  const links = await prisma.intentLink.findMany({ where: { creator }, select: { id: true, revoked: true } })
  const live = links.filter((l) => !l.revoked).length
  if (links.length === 0) return { count: 0, earnedUsd: 0 }
  const base: Prisma.EmbedTurnWhereInput = { outcome: 'signed', valueUsd: { gt: 0 }, isInternal: false, ...COUNTED_TURN_WHERE }
  const [direct, referred] = await Promise.all([
    prisma.embedTurn.groupBy({
      by: ['buildPath', 'feeBps'],
      where: { ...base, intentLinkSlug: { in: links.map((l) => l.id) } },
      _sum: { valueUsd: true },
    }),
    prisma.referredWallet.findMany({ where: { creator }, select: { wallet: true } }),
  ])
  const referredTurns = referred.length
    ? await prisma.embedTurn.groupBy({
        by: ['buildPath', 'feeBps'],
        where: { ...base, walletAddress: { in: referred.map((r) => r.wallet) }, intentLinkSlug: null },
        _sum: { valueUsd: true },
      })
    : []
  const earnedUsd = [...direct, ...referredTurns].reduce(
    (s, t) =>
      s + (t.buildPath && FEE_BEARING_BUILD_PATHS.has(t.buildPath) ? creatorEarningsUsd(t._sum.valueUsd ?? 0, netFeeBpsForTurn(t.buildPath, t.feeBps)) : 0),
    0,
  )
  return { count: live, earnedUsd }
}

export async function earnBlock(addr: string): Promise<EarnBlock> {
  const who = addr.toLowerCase()
  const [servers, checkout, links] = await Promise.all([settle(serversOf(who)), settle(checkoutOf(who)), settle(linksOf(who))])
  return { servers, checkout, links }
}

export async function keysBlock(scope: { orgId: string } | { owner: string }): Promise<KeysBlock | null> {
  return settle(
    (async () => {
      const keys = await prisma.apiKey.findMany({
        where: 'orgId' in scope ? { orgId: scope.orgId } : { ownerAddress: scope.owner.toLowerCase(), orgId: null },
        select: { createdAt: true, lastUsedAt: true },
        orderBy: { createdAt: 'desc' },
      })
      const used = keys.map((k) => k.lastUsedAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0]
      return {
        count: keys.length,
        newestAt: keys[0]?.createdAt.toISOString() ?? null,
        lastUsedAt: used?.toISOString() ?? null,
      }
    })(),
  )
}

export async function answersBlock(addr: string): Promise<AnswersBlock | null> {
  return settle(
    (async () => {
      const [{ plan }, left] = await Promise.all([getEffectivePlan(addr), answersLeftStrict(addr)])
      return { planName: plan.name, allowance: left.allowance, planLeft: left.planLeft, bank: left.bank }
    })(),
  )
}
