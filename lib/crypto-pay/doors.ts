// lib/crypto-pay/doors.ts — the two things a wallet can pay for, each as one function (2026-12-15).
//
//   buyAnswers  the pack: USDC (or USDT, where that rail is open) in, answers on the paying wallet's balance.
//   paidScan    one Called it scan for the wallet that pays.
// The HTTP routes (app/api/x402/*) and the MCP tools (app/api/x402/[transport]) are thin wrappers: both hand in the
// payment they were given (or null) and send back what these return. Nothing here reads a cookie or a session: the
// wallet is whoever the facilitator verified the payment of.
//
// THE SCAN, IN ORDER. Every step before "settle" is free, so a scan that cannot run costs nothing:
//   1. The handle and the market are checked.
//   2. A record scanned in the last day is handed back as it is. It is public on the site; nobody pays for it.
//   3. No payment: the challenge. A payment: the facilitator verifies it (nothing moves).
//   4. THE LOOK. Everything the scan itself would refuse for and that can be known without reading X: no words to
//      search, scans switched off, an account taken down, missing or protected, too little price history, and the
//      same allowance arithmetic the scan runs (lib/called-it/budget allowanceFor, paid-only) with the answers this
//      payment would add. If the scan would be refused, the refusal goes back and the payment is never taken.
//   5. If the wallet already holds enough answers, they are spent and THE PAYMENT IS NOT TAKEN: the signed
//      authorization proved the wallet, once. It is put on file (accept recordProof), so the same signature cannot
//      prove the wallet again or be settled later. Otherwise the payment settles and its answers are granted.
//   6. The scan runs as a paid scan of that wallet. A scan that reads nothing gives its answers back to the wallet's
//      balance (lib/called-it/scan), where the next call spends them.
// A paid scan costs the house up to its cap of posts (lib/called-it/spec: more than the price for a very active
// account); the paid fuse (PAID_DAILY_USD_CAP) and the per-wallet count are what bound it, here as on the site.
import type { PaymentRequired, SettleResponse } from '@x402/core/types'
import { answersLeft } from '@/lib/billing'
import { scanAllowance, scanAnswerPrice } from '@/lib/called-it/budget'
import { historyFor, marketFor } from '@/lib/called-it/market'
import { readRecord } from '@/lib/called-it/record'
import { MISS_REMEMBER_MS, RUNNING_STALE_MS, SCAN_TIME_BUDGET_MS, missingRemembered, missingWords, runScan } from '@/lib/called-it/scan'
import { scansAvailable } from '@/lib/called-it/source'
import { RESCAN_AFTER_MS, normalizeHandle, recordHref } from '@/lib/called-it/spec'
import { getHandle, latestScan } from '@/lib/called-it/store'
import { takenDown } from '@/lib/called-it/takedown'
import { termsFor } from '@/lib/called-it/terms'
import { recordProof, settlePay, verifyPay, type Resource } from './accept'
import { facilitatorChoice, usdtOffered } from './facilitator'
import { PAY_TOKENS, networkOf, packProduct, scanProductFor, type CryptoProduct } from './spec'
import { receiptHref } from './receipt'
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

// `receipt`: the page that shows this payment (lib/crypto-pay/receipt), named only when money moved.
function paymentWords(product: CryptoProduct, o: { payer: string; txHash: string | null; bought: number; left: number | null; note: string; token?: { symbol: string; network: string }; id?: string | null }) {
  return { wallet: o.payer, charged_usd: o.txHash ? product.usd : 0, ...(o.txHash && o.token ? { paid_in: o.token.symbol, network: o.token.network } : {}), transaction: o.txHash, answers_bought: o.bought, answers_left: o.left, ...(o.txHash && o.id ? { receipt: receiptHref(o.id) } : {}), note: o.note }
}

const ALREADY_TAKEN = 'This payment was already taken and its answers added. Nothing more was charged.'

// ── The pack ─────────────────────────────────────────────────────────────

export async function buyAnswers(i: DoorInput): Promise<DoorAnswer> {
  const product = packProduct()
  const step = await verifyPay({ product, resource: i.resource, payment: i.payment, extensions: i.extensions, transport: i.transport })
  if (step.kind === 'closed') return refusal(503, step.reason, [{ label: 'See pricing', href: '/pricing' }])
  if (step.kind === 'required') return { http: 402, body: step.required as unknown as Record<string, unknown>, required: step.required }
  if (step.kind === 'taken') {
    // The same payment, sent again. Its answers are made sure of, and nothing is charged or granted twice.
    await grantOwed(step.payer)
    return { http: 200, body: { status: 'paid', answers: 0, payment: paymentWords(product, { payer: step.payer, txHash: step.txHash, bought: 0, left: await balanceOf(step.payer), note: ALREADY_TAKEN, token: step.token, id: step.id }) } }
  }
  const { v } = step
  // Anything this wallet paid for earlier and was never granted is granted now, whatever happens to this payment.
  await grantOwed(v.payer)
  const paid = await settlePay(v, { product, internal: i.internal })
  if (!paid.ok) return { ...refusal(paid.http, paid.reason, [{ label: 'See pricing', href: '/pricing' }]), settle: paid.settle }
  const left = await balanceOf(v.payer)
  const note = paid.replay
    ? ALREADY_TAKEN
    : `${paid.answers.toLocaleString('en-US')} answers were added to this wallet. They never expire. Sign in on pantessa.com with the same wallet to use them there.`
  return { http: 200, body: { status: 'paid', answers: paid.answers, payment: paymentWords(product, { payer: v.payer, txHash: paid.txHash, bought: paid.answers, left, note, token: v.token, id: paid.id }) }, settle: paid.settle }
}

// ── One scan ─────────────────────────────────────────────────────────────

/**
 * What the scan itself would refuse for, known WITHOUT asking X and without a payment (lib/called-it/scan runScan
 * says the same things in the same words, after the payment step; said here they cost the caller nothing). A read
 * that fails decides nothing: the scan still has the last word.
 */
async function cannotScan(handle: string, symbol: string, nowMs: number): Promise<DoorAnswer | null> {
  if (!termsFor(symbol).length) return refusal(422, `There are no words to search X for ${symbol}, so it cannot be scanned here. Nothing was charged.`)
  if (!scansAvailable()) return refusal(503, 'Scans are not switched on on this server, so no new posts can be read. Nothing was charged. Records already plotted still open.')
  try {
    const known = await getHandle(handle)
    const down = known?.hiddenAt ? takenDown(handle, { hiddenAt: known.hiddenAt, isProtected: false }) : null
    if (down) return refusal(410, down.reason, down.next)
    if (missingRemembered(known, nowMs)) return refusal(404, `${missingWords(handle)} Nothing was charged.`)
    if (known?.isProtected && known.readAt && nowMs - known.readAt < MISS_REMEMBER_MS) return refusal(403, `@${handle}'s posts are protected, so they cannot be read. Nothing was charged.`)
  } catch {
    // Not known: goes on.
  }
  return null
}

export async function paidScan(i: DoorInput & { handle: unknown; sym: unknown; startedAt: number }): Promise<DoorAnswer> {
  // A call with no payment and no input at all is somebody asking what this costs: Coinbase's validator and its
  // indexer probe a route that way before they know the example (measured 2026-12-15: the validator POSTs an empty
  // body and fails a route that answers anything but 402). The price is the same for every scan, so it is said.
  const blank = (v: unknown) => v == null || v === ''
  if (i.payment == null && blank(i.handle) && blank(i.sym)) {
    const step = await verifyPay({ product: scanProductFor(scanAnswerPrice()), resource: i.resource, payment: null, extensions: i.extensions, transport: i.transport })
    if (step.kind === 'required') return { http: 402, body: step.required as unknown as Record<string, unknown>, required: step.required }
    return refusal(503, step.kind === 'closed' ? step.reason : 'The payment service did not answer just now. Nothing was charged. Try again in a moment.')
  }
  const handle = normalizeHandle(i.handle)
  if (!handle) return refusal(400, 'That is not an X handle. A handle is 1 to 15 letters, numbers or underscores.')
  const market = await marketFor(i.sym)
  if (!market.ok) return refusal(market.http, market.reason, market.next)
  const symbol = market.symbol
  const nowMs = Date.now()
  const href = recordHref(handle, symbol)
  const price = scanAnswerPrice()
  const product = scanProductFor(price)

  // 2. Already scanned today, or being scanned now. A read that fails here decides nothing.
  let last = null
  try {
    last = await latestScan(handle, symbol)
  } catch {
    last = null
  }
  // Nothing to pay for, when it applies: the answer that costs nothing. It is given to a caller who CAME WITH a
  // payment (which is then never verified, settled or kept) and wherever the paid door is closed. A call with no
  // payment always meets the challenge instead: a catalog lists a call only while the call asks to be paid
  // (lib/crypto-pay/discovery), and a pair that happened to be scanned today must not take the listing down.
  let free: (() => Promise<DoorAnswer>) | null = null
  if (last?.status === 'running' && nowMs - last.startedAt < RUNNING_STALE_MS) {
    const running = last
    free = async () => ({ http: 202, body: { status: 'scanning', handle, symbol, scanId: running.id, progress: running.note ?? `Reading @${handle}'s posts`, poll: `/api/x/scan?id=${running.id}`, payment: { charged_usd: 0, note: 'A scan of this handle and market is already running. Nothing was charged. Ask again in a minute for the record.' } } })
  } else if (last?.status === 'done' && last.finishedAt && nowMs - last.finishedAt < RESCAN_AFTER_MS) {
    free = async () => {
      const { http, body } = await readRecord({ handle, symbol, side: undefined, requester: 'ip:x402' })
      return { http, body: { ...body, page: href, payment: { charged_usd: 0, note: 'This record was scanned in the last day, so it is free to read. Nothing was charged and the payment was not submitted.' } } }
    }
  }
  if (free && i.payment != null) return free()

  // A scan that cannot run is refused before anyone is asked to pay for it.
  const never = await cannotScan(handle, symbol, nowMs)
  if (never) return never

  // 3. The challenge, or the facilitator's check of the payment.
  const open = [{ label: `Open @${handle} on ${symbol}`, href }]
  const step = await verifyPay({ product, resource: i.resource, payment: i.payment, extensions: i.extensions, transport: i.transport })
  if (step.kind === 'closed') return free ? free() : refusal(503, step.reason, open)
  if (step.kind === 'required') return { http: 402, body: step.required as unknown as Record<string, unknown>, required: step.required }
  // One payment, one scan. A payment already taken ran its scan (or left its answers on the wallet): the answers
  // are made sure of, and a new call signs a new authorization, which is not charged while the wallet holds enough.
  const SPENT = 'This payment was already taken. Its answers are on the wallet that paid. Ask again for the price and sign a new authorization: while the wallet holds enough answers it only proves the wallet and is not charged.'
  if (step.kind === 'taken') {
    await grantOwed(step.payer)
    return refusal(409, SPENT, open)
  }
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
  try {
    const hist = await historyFor(symbol)
    if (!hist.ok) return refusal(hist.http, `${hist.reason} Nothing was charged.`, hist.next)
  } catch {
    // Likewise.
  }

  // 5. Spend what the wallet holds, or take the payment.
  let txHash: string | null = null
  let paymentId: string | null = null
  let bought = 0
  let settle: SettleResponse | undefined
  if (covered) {
    const proof = await recordProof(v, { product, internal: i.internal })
    if (!proof.ok) return refusal(proof.http, proof.reason, open)
  } else {
    const paid = await settlePay(v, { product, internal: i.internal })
    if (!paid.ok) return { ...refusal(paid.http, paid.reason, open), settle: paid.settle }
    if (paid.replay) return refusal(409, SPENT, open)
    txHash = paid.txHash
    paymentId = paid.id
    bought = paid.answers
    settle = paid.settle
  }
  // What the payer is told is read off the ledger, before and after, never assumed: a scan that found a fresh record,
  // or read nothing and gave its answers back, took none.
  const held = await balanceOf(payer)
  const how = covered
    ? `This wallet already held ${banked.toLocaleString('en-US')} answers, so no ${v.token.symbol} moved: your payment authorization only proved the wallet, was not submitted, and cannot be used again.`
    : `${bought} answers were bought for $${product.usd.toFixed(2)} in ${v.token.symbol}.`
  const done = async (lead: string) => {
    const left = await balanceOf(payer)
    const spent = held !== null && left !== null ? Math.max(0, held - left) : null
    const took = spent === null ? '' : spent > 0 ? ` ${spent} answers paid for this scan.` : covered ? ' No answers were spent.' : ` None were spent: they are on this wallet's balance, and the next call from it spends them and takes no payment.`
    return paymentWords(product, { payer, txHash, bought, left, note: `${lead}${how}${took}`, token: v.token, id: paymentId })
  }

  // 6. The scan, as a paid scan of this wallet.
  let outcome
  try {
    outcome = await runScan({ handle, symbol, requester, internal: i.internal, deadlineMs: i.startedAt + SCAN_TIME_BUDGET_MS, owner: payer, pay: true, paidOnly: true, ipHash: null })
  } catch {
    return { http: 503, body: { status: 'refused', reason: 'The scan did not start. Try again in a moment.', next: open, payment: await done('The scan did not start. ') }, settle }
  }
  if (outcome.kind === 'refused') {
    // A 402 here would read as an x402 challenge with no challenge in it. It is a refusal after the payment step: 409.
    const http = outcome.http === 402 ? 409 : outcome.http
    return { http, body: { ...outcome.body, payment: await done('The scan did not run. ') }, settle }
  }
  if (outcome.kind === 'joined') {
    return { http: 202, body: { status: 'scanning', handle, symbol, scanId: outcome.scan.id, progress: outcome.scan.note ?? `Reading @${handle}'s posts`, poll: `/api/x/scan?id=${outcome.scan.id}`, payment: await done('Another scan of this pair was already running. ') }, settle }
  }
  try {
    const { http, body } = await readRecord({ handle, symbol, side: undefined, requester })
    return { http, body: { ...body, page: href, payment: await done('') }, settle }
  } catch {
    return { http: 503, body: { status: 'refused', reason: `The scan of @${handle} on ${symbol} is kept, but its record did not load just now. Ask again in a moment: it is free to read for a day.`, next: open, payment: await done('') }, settle }
  }
}

/** What this server takes payment in right now: the token, its chain and its contract. Empty where the door is closed. Pure. */
export function payOptions(env: Record<string, string | undefined> = process.env): { token: string; network: string; chain: string; asset: string }[] {
  if (facilitatorChoice(env).kind === 'none') return []
  const usdc = PAY_TOKENS.find((t) => t.symbol === 'USDC' && t.network === networkOf(env))
  const usdt = usdtOffered(env)?.token
  return [usdc, usdt].filter((t): t is NonNullable<typeof t> => !!t).map((t) => ({ token: t.symbol, network: t.network, chain: t.chainName, asset: t.address }))
}

/** The price list, for a GET and for the MCP server's own description. Words and numbers from the code's constants. */
export function priceList(): { answers: { answers: number; usd: number }; scan: { answers: number; usd: number } } {
  const pack = packProduct()
  const scan = scanProductFor(scanAnswerPrice())
  return { answers: { answers: pack.answers, usd: pack.usd }, scan: { answers: scan.answers, usd: scan.usd } }
}
