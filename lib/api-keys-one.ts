// One secret API key per account (squad simplify, 2026-12-18).
//
// An account (a wallet, or an org in org scope) holds ONE secret `yf_` key.
// POST /api/keys creates it; a second create answers 409 unless the body says
// `{ "rotate": true }`, which rolls the newest key: a new secret is written
// over the old one's row in one statement, so the old secret stops working at
// the same instant the new one starts, and the row keeps its id (receipts and
// ledger entries attributed to the key stay attributed).
//
// Accounts that already hold several keys keep them all: the newest is "the
// key", the rest are "older keys" that still authenticate until revoked.
// Nothing here deletes a row.

import prisma from '@/lib/db'
import { generateKey } from '@/lib/api-key'
import { decideKeyPost } from '@/lib/api-keys-rules'

export { KEY_EXISTS_ERROR, decideKeyPost, splitKeys } from '@/lib/api-keys-rules'

export interface MintResult {
  action: 'create' | 'rotate'
  key: { id: string; label: string; prefix: string; orgId: string | null; createdAt: Date }
  secret: string
}

/**
 * Create the scope's key, or roll its newest one. Serialised per scope with an
 * advisory lock so two creates at once cannot both find "no key yet".
 * Returns null when the scope already has a key and `rotate` was not asked for.
 */
export async function mintOrRotateKey(opts: {
  ownerAddress: string
  orgId: string | null
  label: string
  rotate: boolean
}): Promise<MintResult | null> {
  const { ownerAddress, orgId, label, rotate } = opts
  const scope = orgId ? `api-key:org:${orgId}` : `api-key:wallet:${ownerAddress}`
  const select = { id: true, label: true, prefix: true, orgId: true, createdAt: true } as const

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scope}::text))`
    const newest = await tx.apiKey.findFirst({
      where: orgId ? { orgId } : { ownerAddress, orgId: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    const action = decideKeyPost(newest ? 1 : 0, rotate)
    if (action === 'exists') return null

    const { secret, hash, prefix } = generateKey()
    if (action === 'rotate' && newest) {
      // A rolled key is a fresh key: the per-key budget and pause (no longer
      // shown anywhere) are cleared, so the new secret works. The account-wide
      // Freeze on the overview is the one switch.
      const key = await tx.apiKey.update({
        where: { id: newest.id },
        data: { hash, prefix, createdAt: new Date(), lastUsedAt: null, paused: false, perDayUsd: null },
        select,
      })
      return { action: 'rotate' as const, key, secret }
    }
    const key = await tx.apiKey.create({ data: { ownerAddress, orgId, label, hash, prefix }, select })
    return { action: 'create' as const, key, secret }
  })
}
