import { NextRequest, NextResponse } from 'next/server'
import { bumpAndCheckBrokerCall, clientIpFrom } from '@/lib/turn-limits'
import { checkHlAutoTerms, cleanHlAutoTerms, hlAutoMode, hlAutoNetwork, readHlAutoMarketsCached } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The form's check BEFORE the wallet is asked to sign: would these terms make
// a rule right now? Reads only (the market list, kept 20 seconds); arms
// nothing, needs no session, names no wallet. It answers with the terms in
// the venue's own casing, the mark, and the mode and network the consent
// text must carry, so the browser signs exactly what the arm route will
// re-derive. The arm route runs every check again on a fresh read.
//
// POST { terms } → { ok: true, terms, markPx, maxLeverage, mode, network }
//                | { ok: false, error }

export async function POST(req: NextRequest) {
  if (await bumpAndCheckBrokerCall(clientIpFrom(req.headers))) {
    return NextResponse.json({ ok: false, error: 'Too many requests from this network. Try again within the hour.' }, { status: 429 })
  }
  const body = (await req.json().catch(() => ({}))) as { terms?: unknown }
  const terms = cleanHlAutoTerms(body.terms)
  if (!terms) return NextResponse.json({ ok: false, error: 'terms are required.' }, { status: 400 })
  const markets = await readHlAutoMarketsCached().catch(() => undefined)
  const checked = await checkHlAutoTerms(terms, markets)
  if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error, mode: hlAutoMode(), network: hlAutoNetwork() })
  return NextResponse.json({ ok: true, terms: checked.terms, markPx: checked.market.markPx, maxLeverage: checked.market.maxLeverage, mode: hlAutoMode(), network: hlAutoNetwork() }, { headers: { 'cache-control': 'no-store' } })
}
