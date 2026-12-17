// lib/crypto-pay/store.ts — the crypto_payments table (2026-12-15).
//
// A row is opened BEFORE the money moves and walked forward: verified → settled → granted, or → failed. The unique
// pay_key is what makes one payment one row, whoever sends it and however many times. A row left at `settled` is money
// taken and answers owed: grantOwed finds those and grants them (the ledger's own unique grant key makes that safe to
// repeat).
//
// `proof` is a row of its own kind: an authorization that only PROVED its wallet (the scan door, when the wallet
// already held the answers). It is never settled and never granted. It is on file so the same signature cannot prove
// the wallet twice, and cannot be settled later through this door.
//
// kind 'x402-fake' is the local double (lib/crypto-pay/facilitator): no money moved. A count of real payments reads
// kind 'x402-usdc' on Base mainnet and kind 'x402-usdt' on Arbitrum mainnet, and nothing else.
import prisma from '@/lib/db'
import { grantAnswers } from '@/lib/billing'
import { mintSlug } from '@/lib/intent-links'
import { payGrantKey } from './spec'

export interface PaymentRow {
  id: string
  kind: 'x402-usdc' | 'x402-usdt' | 'x402-fake'
  product: string
  payer: string
  network: string
  asset: string
  amountAtomic: string
  answers: number
  status: 'verified' | 'settled' | 'granted' | 'failed' | 'proof'
  payKey: string
  txHash: string | null
}

export type OpenPayment = Omit<PaymentRow, 'id' | 'status' | 'txHash'> & { isInternal: boolean; status?: PaymentRow['status']; txHash?: string | null }

/** Open the payment's row. `duplicate`: this payment already has one (a replay, or two requests at once); nothing new is written. */
export async function openPayment(row: OpenPayment): Promise<{ kind: 'opened'; id: string } | { kind: 'duplicate'; row: PaymentRow }> {
  const id = mintSlug(14)
  // skipDuplicates: a payment already on file is an ordinary answer here (a replay, two requests at once), not an error.
  const made = await prisma.cryptoPayment.createMany({
    data: [{ id, kind: row.kind, product: row.product, payer: row.payer.toLowerCase(), network: row.network, asset: row.asset.toLowerCase(), amountAtomic: row.amountAtomic, answers: row.answers, status: row.status ?? 'verified', payKey: row.payKey, txHash: row.txHash ?? null, isInternal: row.isInternal }],
    skipDuplicates: true,
  })
  if (made.count === 1) return { kind: 'opened', id }
  const existing = await prisma.cryptoPayment.findUnique({ where: { payKey: row.payKey } })
  if (!existing) throw new Error('payment row neither written nor found')
  return { kind: 'duplicate', row: existing as unknown as PaymentRow }
}

/** The row of a payment, by its one-time key. Null when this door never saw it. */
export async function findPayment(payKey: string): Promise<PaymentRow | null> {
  return (await prisma.cryptoPayment.findUnique({ where: { payKey } })) as unknown as PaymentRow | null
}

export async function markSettled(id: string, txHash: string): Promise<void> {
  await prisma.cryptoPayment.update({ where: { id }, data: { status: 'settled', txHash: txHash.toLowerCase(), settledAt: new Date() } })
}

export async function markGranted(id: string): Promise<void> {
  await prisma.cryptoPayment.update({ where: { id }, data: { status: 'granted', grantedAt: new Date() } })
}

/** A payment that did not settle. The note is the facilitator's own word for why, cut short. Never throws: the answer to the payer matters more than the note. */
export async function markFailed(id: string, note: string): Promise<void> {
  await prisma.cryptoPayment.update({ where: { id }, data: { status: 'failed', note: note.slice(0, 300) } }).catch(() => undefined)
}

/**
 * The pack payments of one wallet that were opened at or after `since` and whose money moved, oldest first. This is
 * what a job's pay step is finished by (lib/jobs-runner settlePackStep): the payment's own row, never the browser's
 * word. `settled` counts beside `granted`: the money is taken, and the answers it owes are granted by grantOwed on
 * the wallet's next call. `since` is a job's created_at and is compared with the payment's created_at: both are
 * written by the database's own clock, so a pack bought a moment BEFORE a job was made is never that job's.
 */
export async function packPaymentsSince(payer: string, since: Date): Promise<{ id: string; network: string; txHash: string | null; answers: number }[]> {
  return prisma.cryptoPayment.findMany({
    where: { payer: payer.toLowerCase(), product: 'pack', status: { in: ['settled', 'granted'] }, createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' },
    take: 10,
    select: { id: true, network: true, txHash: true, answers: true },
  })
}

/** The ledger reason of a crypto grant, by product and by the token it was paid in (read off the payment's own key). */
export function grantReason(product: string, payKey: string): string {
  const token = payKey.toLowerCase().startsWith('usdt:') ? 'usdt' : 'usdc'
  return `${product === 'pack' ? 'answer-pack' : 'scan'}-${token}`
}

/**
 * GRANT WHAT IS OWED. Every x402 row of this payer that settled and was never marked granted is granted now, through
 * the ledger's unique grant key (a second grant of the same transaction writes nothing). Returns the answers newly
 * granted. Never throws: it runs at the top of a request that has its own job to do.
 */
export async function grantOwed(payer: string): Promise<number> {
  let granted = 0
  try {
    const owed = await prisma.cryptoPayment.findMany({ where: { payer: payer.toLowerCase(), kind: { in: ['x402-usdc', 'x402-usdt', 'x402-fake'] }, status: 'settled', txHash: { not: null } }, take: 20 })
    for (const row of owed) {
      try {
        granted += await grantAnswers(row.payer, row.answers, grantReason(row.product, row.payKey), payGrantKey(row.payKey), { strict: true })
        await markGranted(row.id)
      } catch {
        // Still owed. The next request tries again.
      }
    }
  } catch {
    // The store did not answer: nothing is decided here.
  }
  return granted
}
