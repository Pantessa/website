import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { isAdminAddress } from '@/lib/admin'
import { isCbQuote } from '@/lib/coinbase-orders'
import { cancelCoinbaseDial, placeCoinbase, planCoinbase, type CbDialAsk } from '@/lib/coinbase-orders-server'
import { basketRefusal, clampLimits, isDialPhase, parseBasket } from '@/lib/dial'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// THE DIAL · orders on the owner's own Coinbase account.
//
// GET    ?coins=&phase=&maxCoin=&turnover=&fee=&quote=USD|USDC&floor=
//        → tonight's orders exactly as they would be sent, and the dial's
//          resting orders. Sends nothing.
// POST   { the same fields, hash } → place the plan whose hash was shown. A
//          plan that has changed since comes back unsent.
// DELETE → cancel the dial's own resting orders.
//
// Every verb: a browser session (never a Bearer token) whose wallet is on the
// owner allowlist. The two that change something also refuse a request that
// did not come from this site's own pages. Percents arrive as a person types
// them, like the paper run's route.

const NO_STORE = { 'cache-control': 'no-store' }
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

async function ownerOr(): Promise<NextResponse | null> {
  const addr = await getSessionAddress()
  if (!addr) return json({ error: 'Not signed in.' }, 401)
  if (!isAdminAddress(addr)) return json({ error: 'Not open yet.' }, 403)
  return null
}

/** A write must come from a page on this host. A missing Origin is not a pass. */
function sameSite(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

const pct = (v: unknown): number | undefined => {
  if (v === null || v === undefined || String(v).trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n / 100 : undefined
}

function askFrom(get: (k: string) => unknown): { ask: CbDialAsk } | { refusal: string } {
  const phase = get('phase')
  if (!isDialPhase(phase)) return { refusal: 'Pick a phase first.' }
  const coins = parseBasket(String(get('coins') ?? ''))
  const refusal = basketRefusal(coins)
  if (refusal) return { refusal }
  const quote = get('quote') ?? 'USD'
  if (!isCbQuote(quote)) return { refusal: 'Cash is USD or USDC.' }
  const floor = Number(get('floor') ?? 0)
  if (!Number.isFinite(floor) || floor < 0) return { refusal: 'The floor is a dollar amount.' }
  return { ask: { coins, phase, quote, floor, limits: clampLimits({ maxCoin: pct(get('maxCoin')), maxTurnover: pct(get('turnover')), fee: pct(get('fee')) }) } }
}

export async function GET(req: NextRequest) {
  const no = await ownerOr()
  if (no) return no
  const parsed = askFrom((k) => req.nextUrl.searchParams.get(k))
  if ('refusal' in parsed) return json({ state: 'stopped', why: parsed.refusal })
  return json(await planCoinbase(parsed.ask))
}

export async function POST(req: NextRequest) {
  const no = await ownerOr()
  if (no) return no
  if (!sameSite(req)) return json({ error: 'Orders are placed from the dial page only.' }, 403)
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return json({ error: 'A plan is required.' }, 400)
  const parsed = askFrom((k) => body[k])
  if ('refusal' in parsed) return json({ state: 'stopped', why: parsed.refusal })
  const hash = typeof body.hash === 'string' ? body.hash : ''
  if (!hash) return json({ error: 'The plan you are placing must be named.' }, 400)
  return json(await placeCoinbase(parsed.ask, hash))
}

export async function DELETE(req: NextRequest) {
  const no = await ownerOr()
  if (no) return no
  if (!sameSite(req)) return json({ error: 'Orders are cancelled from the dial page only.' }, 403)
  return json(await cancelCoinbaseDial())
}
