// GET /api/billing/answers  →  how many answers the signed-in wallet can spend right now.
//
// One small number for the account menu (components/NavAccount): this month's plan answers still left, plus the bank
// (bought and earned answers, which never expire). The full breakdown is GET /api/billing/plan. Session or Bearer
// key only: a wallet's balance is not read out to whoever names its address.
import { NextRequest, NextResponse } from 'next/server'
import { getAuthAddress } from '@/lib/api-key'
import { answersLeftStrict } from '@/lib/billing'
import { grantOwed } from '@/lib/crypto-pay/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const addr = await getAuthAddress(req)
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  // A crypto payment that settled and was never granted is granted on the wallet's next call: this is one.
  await grantOwed(addr)
  try {
    const a = await answersLeftStrict(addr)
    return NextResponse.json({ answers: a.planLeft + a.bank, plan: a.planLeft, bank: a.bank }, { headers: { 'cache-control': 'no-store' } })
  } catch {
    // Not known is said as not known: the menu draws no number, never a zero nobody measured.
    return NextResponse.json({ error: 'The balance could not be read just now.' }, { status: 503 })
  }
}
