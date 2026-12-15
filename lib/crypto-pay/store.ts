// lib/crypto-pay/store.ts — the crypto_payments table (2026-12-15).
//
// A row is opened BEFORE the money moves and walked forward: verified → settled → granted, or → failed. The unique
// pay_key is what makes one payment one row, whoever sends it and however many times. A row left at `settled` is money
// taken and answers owed: grantOwed finds those and grants them (the ledger's own unique grant key makes that safe to
// repeat).
import prisma from '@/lib/db'
import { grantAnswers } from '@/lib/billing'
import { mintSlug } from '@/lib/intent-links'
import { usdcGrantKey } from './spec'

export interface PaymentRow {
  id: string
  kind: 'x402-usdc' | 'tessa-burn'
  product: string
  payer: string
  network: string
  asset: string
  amountAtomic: string
  answers: number
  status: 'verified' | 'settled' | 'granted' | 'failed'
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

/** The ledger reason of a crypto grant, by product. */
export function grantReason(product: string): string {
  return product === 'pack' ? 'answer-pack-usdc' : product === 'burn' ? 'tessa-burn' : 'scan-usdc'
}

/**
 * GRANT WHAT IS OWED. Every x402 row of this payer that settled and was never marked granted is granted now, through
 * the ledger's unique grant key (a second grant of the same transaction writes nothing). Returns the answers newly
 * granted. Never throws: it runs at the top of a request that has its own job to do.
 */
export async function grantOwed(payer: string): Promise<number> {
  let granted = 0
  try {
    const owed = await prisma.cryptoPayment.findMany({ where: { payer: payer.toLowerCase(), kind: 'x402-usdc', status: 'settled', txHash: { not: null } }, take: 20 })
    for (const row of owed) {
      try {
        granted += await grantAnswers(row.payer, row.answers, grantReason(row.product), usdcGrantKey(row.txHash!), { strict: true })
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
