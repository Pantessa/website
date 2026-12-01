import { NextRequest, NextResponse, after } from 'next/server'
import { bumpAndCheckSwapMeter, swapMeterWho } from '@/lib/swap-meter'
import { appSwapRecordOf, buildAppSwap, parseAppSwapBody } from '@/lib/app-swap'
import { observeChainHeads, recordBuiltExpectations } from '@/lib/link-receipt-verify'

// Wire C (squad app-transact): one spot swap on Base through Uniswap v3, as
// unsigned steps for the caller's own wallet to check and sign. Nothing is
// signed or sent here. No auth, like the chat fast path: the steps pay `from`
// and only `from` can sign them. See lib/app-swap for the shape.
// Metered in this route's own `sb` windows (lib/swap-meter): 150 per IP and
// 60 per wallet-on-that-IP an hour; a phone's own device token 60 per device;
// a SIWE session 300 per address. Loopback is exempt.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const NO_STORE = { 'cache-control': 'no-store' }

export async function POST(req: NextRequest) {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    raw = undefined
  }
  // Meter first (before any validation), so a script cannot probe for free.
  const meterFrom =
    raw && typeof raw === 'object' && typeof (raw as { from?: unknown }).from === 'string' && /^0x[0-9a-fA-F]{40}$/.test((raw as { from: string }).from)
      ? (raw as { from: string }).from
      : null
  const who = await swapMeterWho(req, meterFrom)
  if (await bumpAndCheckSwapMeter(req, 'sb', meterFrom, who)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: NO_STORE })
  }
  const parsed = parseAppSwapBody(raw)
  if (!parsed.ok) return NextResponse.json({ error: 'bad_request', detail: parsed.detail }, { status: 400, headers: NO_STORE })
  // A policy refusal is written to the wallet's ledger only for a caller
  // that proved the wallet: its own session, or its own device token.
  const provenWallet = who.kind === 'device' || (who.kind === 'session' && who.address.toLowerCase() === parsed.input.from.toLowerCase())
  const out = await buildAppSwap(parsed.input, { provenWallet })
  // RECEIPT BINDING (lib/link-receipt-verify): a signature verifies only
  // against the exact calldata this server produced. The build moment and the
  // chain head are captured BEFORE the response goes out (an honest signature
  // is later than both); the write itself waits. Fail-soft.
  const record = appSwapRecordOf(out.body)
  if (record) {
    const recordedAt = new Date()
    const heads = await observeChainHeads(record.txs.map((t) => t.chainId))
    after(() => recordBuiltExpectations({ ...record, wallet: parsed.input.from.toLowerCase(), recordedAt, heads }))
  }
  return NextResponse.json(out.body, { status: out.status, headers: NO_STORE })
}
