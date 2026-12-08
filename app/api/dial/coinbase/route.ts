import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { isAdminAddress } from '@/lib/admin'
import { readCoinbaseAccount } from '@/lib/coinbase-account-server'
import { basketRefusal, parseBasket } from '@/lib/dial'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// THE DIAL · the owner's Coinbase account, read only.
//
// GET ?coins=NEAR,UNI,ETH → what the server's Coinbase key may do and what
// the account holds of that basket.
//
// The key in the environment is the site owner's, for the owner's own
// account (Coinbase's rule for API keys), so only an owner wallet's signed-in
// session gets an answer. A browser session only, never a Bearer token: an
// account balance is not something an agent key should be able to read.
// Everyone else learns nothing, not even whether a key is set.

const NO_STORE = { 'cache-control': 'no-store' }

export async function GET(req: NextRequest) {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401, headers: NO_STORE })
  if (!isAdminAddress(addr)) return NextResponse.json({ error: 'Not open yet.' }, { status: 403, headers: NO_STORE })
  const coins = parseBasket(req.nextUrl.searchParams.get('coins') ?? '')
  const refusal = basketRefusal(coins)
  if (refusal) return NextResponse.json({ error: refusal }, { status: 400, headers: NO_STORE })
  return NextResponse.json(await readCoinbaseAccount(coins), { headers: NO_STORE })
}
