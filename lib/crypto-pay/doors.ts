// lib/crypto-pay/doors.ts — the two things a wallet can pay for, each as one function (2026-12-15).
//
//   buyAnswers  the pack: USDC in, answers on the paying wallet's balance.
//   paidScan    one Called it scan for the wallet that pays.
// The HTTP routes (app/api/x402/*) and the MCP tools (app/api/x402/[transport]) are thin wrappers: both hand in the
// payment they were given (or null) and send back what these return. Nothing here reads a cookie or a session: the
// wallet is whoever the facilitator verified the payment of.
//
// THE SCAN, IN ORDER. Every step before "settle" is free, so a scan that cannot run costs nothing:
//   1. The handle and the market are checked.
//   2. A record scanned in the last day is handed back as it is. It is public on the site; nobody pays for it.
//   3. No payment: the challenge. A payment: the facilitator verifies it (nothing moves).
//   4. THE LOOK. The same allowance arithmetic the scan itself runs (lib/called-it/budget allowanceFor, paid-only),
//      with the answers this payment would add. If the scan would be refused, the refusal goes back and the payment
//      is never taken.
//   5. If the wallet already holds enough answers, they are spent and THE PAYMENT IS NOT TAKEN: the signed
//      authorization proved the wallet, and it is dropped unsubmitted. Otherwise the payment settles and its answers
//      are granted.
//   6. The scan runs as a paid scan of that wallet. A scan that reads nothing gives its answers back to the wallet's
//      balance (lib/called-it/scan), where the next call spends them.
// A paid scan costs the house up to its cap of posts (lib/called-it/spec: more than the price for a very active
// account); the paid fuse (PAID_DAILY_USD_CAP) and the per-wallet count are what bound it, here as on the site.
import type { PaymentRequired, SettleResponse } from '@x402/core/types'
import { answersLeft } from '@/lib/billing'
import { scanAllowance, scanAnswerPrice } from '@/lib/called-it/budget'
import { marketFor } from '@/lib/called-it/market'
import { readRecord } from '@/lib/called-it/record'
import { RUNNING_STALE_MS, SCAN_TIME_BUDGET_MS, runScan } from '@/lib/called-it/scan'
import { RESCAN_AFTER_MS, normalizeHandle, recordHref } from '@/lib/called-it/spec'
import { latestScan } from '@/lib/called-it/store'
import { settlePay, verifyPay, type Resource } from './accept'
import { packProduct, scanProductFor, type CryptoProduct } from './spec'
import { grantOwed } from './store'

/** What a door answers: an HTTP status and a JSON body, the challenge when it is a 402, and the settlement when money moved. */
export interface DoorAnswer {
  http: number
  body: Record<string, unknown>
  required?: PaymentRequired
  settle?: SettleResponse
}

export interface DoorInput {
  /** The decoded x402 payment, or null when the call carries none. */
  payment: unknown | null
  resource: Resource
  internal: boolean
  extensions?: Record<string, unknown>
  transport?: unknown
}

const refusal = (http: number, reason: string, next: { label: string; href: string }[] = []): DoorAnswer => ({ http, body: { status: 'refused', reason, next } })

/** The payer's spendable answers now. An unreadable ledger reads as null (said as "not known"), never as zero. */
async function balanceOf(payer: string): Promise<number | null> {
  try {
    const a = await answersLeft(payer)
    return a.planLeft + a.bank
  } catch {
    return null
  }
}

function paymentWords(product: CryptoProduct, o: { payer: string; txHash: string | null; bought: number; left: number | null; note: string }) {
  return { wallet: o.payer, charged_usd: o.txHash ? product.usd : 0, transaction: o.txHash, answers_bought: o.bought, answers_left: o.left, note: o.note }
}

// ── The pack ─────────────────────────────────────────────────────────────

export async function buyAnswers(i: DoorInput): Promise<DoorAnswer> {
  const product = packProduct()
  const step = await verifyPay({ product, resource: i.resource, payment: i.payment, extensions: i.extensions, transport: i.transport })
  if (step.kind === 'closed') return refusal(503, step.reason, [{ label: 'See pricing', href: '/pricing' }])
  if (step.kind === 'required') return { http: 402, body: step.required as unknown as Record<string, unknown>, required: step.required }
  const { v } = step
  const paid = await settlePay(v, { product, internal: i.internal })
  if (!paid.ok) return { ...refusal(paid.http, paid.reason, [{ label: 'See pricing', href: '/pricing' }]), settle: paid.settle }
  const left = await balanceOf(v.payer)
  const note = paid.replay
    ? 'This payment was already taken and its answers added. Nothing more was charged.'
    : `${paid.answers.toLocaleString('en-US')} answers were added to this wallet. They never expire. Sign in on pantessa.com with the same wallet to use them there.`
  return { http: 200, body: { status: 'paid', answers: paid.answers, payment: paymentWords(product, { payer: v.payer, txHash: paid.txHash, bought: paid.answers, left, note }) }, settle: paid.settle }
}

// ── One scan ─────────────────────────────────────────────────────────────

export async function paidScan(i: DoorInput & { handle: unknown; sym: unknown; startedAt: number }): Promise<DoorAnswer> {
  const handle = normalizeHandle(i.handle)
  if (!handle) return refusal(400, 'That is not an X handle. A handle is 1 to 15 letters, numbers or underscores.')
  const market = await marketFor(i.sym)
  if (!market.ok) return refusal(market.http, market.reason, market.next)
  const symbol = market.symbol
  const nowMs = Date.now()
  const href = recordHref(handle, symbol)
  const price = scanAnswerPrice()
  const product = scanProductFor(price)

  // 2. Already scanned today, or being scanned now: free, and said so. A read that fails here decides nothing.
  let last = null
  try {
    last = await latestScan(handle, symbol)
  } catch {
    last = null
  }
  if (last?.status === 'running' && nowMs - last.startedAt < RUNNING_STALE_MS) {
    return { http: 202, body: { status: 'scanning', handle, symbol, scanId: last.id, progress: last.note ?? `Reading @${handle}'s posts`, poll: `/api/x/scan?id=${last.id}`, payment: { charged_usd: 0, note: 'A scan of this handle and market is already running. Nothing was charged. Ask again in a minute for the record.' } } }
  }
  if (last?.status === 'done' && last.finishedAt && nowMs - last.finishedAt < RESCAN_AFTER_MS) {
    const { http, body } = await readRecord({ handle, symbol, side: undefined, requester: 'ip:x402' })
    return { http, body: { ...body, page: href, payment: { charged_usd: 0, note: 'This record was scanned in the last day, so it is free to read. Nothing was charged.' } } }
  }

  // 3. The challenge, or the facilitator's check of the payment.
  const step = await verifyPay({ product, resource: i.resource, payment: i.payment, extensions: i.extensions, transport: i.transport })
  if (step.kind === 'closed') return refusal(503, step.reason, [{ label: `Open @${handle} on ${symbol}`, href }])
  if (step.kind === 'required') return { http: 402, body: step.required as unknown as Record<string, unknown>, required: step.required }
  const { v } = step
  const payer = v.payer
  const requester = `w:${payer}`

  // Anything this wallet paid for earlier and was never granted is granted first, so it counts below.
  await grantOwed(payer)
  const banked = (await balanceOf(payer)) ?? 0
  const covered = banked >= price

  // 4. The look: would the scan run? Decided before any money moves.
  try {
    const look = await scanAllowance(requester, nowMs, { handle, symbol, owner: payer, paidOnly: true, plusAnswers: covered ? 0 : product.answers })
    if (!look.ok && !look.pay) return refusal(429, `${look.reason} Nothing was charged.`, look.next)
  } catch {
    // A look that throws decides nothing: the scan's own locked decision still has the last word.
  }

  // 5. Spend what the wallet holds, or take the payment.
  let txHash: string | null = null
  let bought = 0
  let settle: SettleResponse | undefined
  if (!covered) {
    const paid = await settlePay(v, { product, internal: i.internal })
    if (!paid.ok) return { ...refusal(paid.http, paid.reason, [{ label: `Open @${handle} on ${symbol}`, href }]), settle: paid.settle }
    txHash = paid.txHash
    bought = paid.answers
    settle = paid.settle
  }
  const paidNote = covered
    ? `This wallet already held ${banked.toLocaleString('en-US')} answers, so ${price} of them paid for the scan. Your payment authorization was not used and no USDC moved.`
    : `${product.answers} answers were bought for $${product.usd.toFixed(2)} in USDC and spent on this scan.`
  const kept = `The ${price} answers are still on this wallet's balance: the next call from it spends them and takes no payment.`
  const done = async (note: string) => paymentWords(product, { payer, txHash, bought, left: await balanceOf(payer), note })

  // 6. The scan, as a paid scan of this wallet.
  let outcome
  try {
    outcome = await runScan({ handle, symbol, requester, internal: i.internal, deadlineMs: i.startedAt + SCAN_TIME_BUDGET_MS, owner: payer, pay: true, paidOnly: true, ipHash: null })
  } catch {
    return { http: 503, body: { status: 'refused', reason: 'The scan did not start. Try again in a moment.', next: [{ label: `Open @${handle} on ${symbol}`, href }], payment: await done(covered ? 'No answers were spent and no USDC moved.' : `${product.answers} answers were bought. ${kept}`) }, settle }
  }
  if (outcome.kind === 'refused') {
    // A 402 here would read as an x402 challenge with no challenge in it. It is a refusal after the payment step: 409.
    const http = outcome.http === 402 ? 409 : outcome.http
    return { http, body: { ...outcome.body, payment: await done(covered ? 'The scan did not run. No USDC moved; any answers it took were returned.' : `The scan did not run. ${product.answers} answers were bought. ${kept}`) }, settle }
  }
  if (outcome.kind === 'joined') {
    return { http: 202, body: { status: 'scanning', handle, symbol, scanId: outcome.scan.id, progress: outcome.scan.note ?? `Reading @${handle}'s posts`, poll: `/api/x/scan?id=${outcome.scan.id}`, payment: await done(covered ? 'Another scan of this pair was already running, so nothing was spent.' : `Another scan of this pair was already running. ${product.answers} answers were bought. ${kept}`) }, settle }
  }
  try {
    const { http, body } = await readRecord({ handle, symbol, side: undefined, requester })
    return { http, body: { ...body, page: href, payment: await done(paidNote) }, settle }
  } catch {
    return { http: 503, body: { status: 'refused', reason: `The scan of @${handle} on ${symbol} is kept, but its record did not load just now. Ask again in a moment: it is free to read for a day.`, next: [{ label: `Open @${handle} on ${symbol}`, href }], payment: await done(paidNote) }, settle }
  }
}

/** The price list, for a GET and for the MCP server's own description. Words and numbers from the code's constants. */
export function priceList(): { answers: { answers: number; usd: number }; scan: { answers: number; usd: number } } {
  const pack = packProduct()
  const scan = scanProductFor(scanAnswerPrice())
  return { answers: { answers: pack.answers, usd: pack.usd }, scan: { answers: scan.answers, usd: scan.usd } }
}
