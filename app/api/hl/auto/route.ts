import { NextRequest, NextResponse } from 'next/server'
import { getSessionAddress } from '@/lib/auth'
import { CROSS_SITE_REFUSAL, sameOrigin } from '@/lib/community/origin'
import { isInternalRun } from '@/lib/internal-run'
import { bumpAndCheckBrokerCall, clientIpFrom } from '@/lib/turn-limits'
import {
  HL_AUTO_DAILY_CAP_USD,
  HL_AUTO_MAX_DAYS,
  HL_AUTO_MAX_LEVERAGE,
  HL_AUTO_MAX_RULES,
  HL_AUTO_MAX_TIMES,
  HL_AUTO_MAX_USD,
  HL_AUTO_MIN_USD,
} from '@/lib/hl-auto'
import { armHlAutoRule, cleanHlAutoTerms, hlAutoMode, hlAutoNetwork, hlAutoWalletFrozen, listHlAutoRules } from '@/lib/hl-auto-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Hyperliquid auto trades (squad hyper, lane `auto`). An ACCOUNT surface: a
// rule trades later with no further signature, so everything here needs the
// session that owns the wallet (rule 6: sign in to keep). Arming needs the
// wallet's signature over the rule's own text as well.
//
// GET   → { mode, network, limits, rules, frozen }    the session wallet's rules.
//         Signed out: 401 with the mode and limits (true for anyone), no rules.
// POST  { terms, mode, issuedAt, expiresAt, nonce, signature } → { rule }
//         lib/hl-auto-store armHlAutoRule: the text is re-derived from these
//         fields for the SESSION's wallet and the signer recovered. The body
//         names no wallet on purpose: a caller's claim about whose rule this
//         is would be evidence about the caller and nobody else.

const facts = () => ({
  mode: hlAutoMode(),
  network: hlAutoNetwork(),
  limits: {
    minUsd: HL_AUTO_MIN_USD,
    maxUsd: HL_AUTO_MAX_USD,
    maxLeverage: HL_AUTO_MAX_LEVERAGE,
    maxDays: HL_AUTO_MAX_DAYS,
    maxTimes: HL_AUTO_MAX_TIMES,
    maxRules: HL_AUTO_MAX_RULES,
    dailyCapUsd: HL_AUTO_DAILY_CAP_USD,
  },
})

export async function GET() {
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.', ...facts() }, { status: 401, headers: { 'cache-control': 'no-store' } })
  // `frozen`: the wallet's kill switch is on (any grant row, expired or not),
  // so no rule will trade. The panel says so and offers to lift it.
  const [rules, frozen] = await Promise.all([listHlAutoRules(addr), hlAutoWalletFrozen(addr)])
  return NextResponse.json({ ...facts(), wallet: addr, rules, frozen }, { headers: { 'cache-control': 'no-store' } })
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return NextResponse.json(CROSS_SITE_REFUSAL, { status: 403 })
  const addr = await getSessionAddress()
  if (!addr) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  // The delegation route's hourly per-IP fence. Loopback exempt.
  if (await bumpAndCheckBrokerCall(clientIpFrom(req.headers))) {
    return NextResponse.json({ error: 'Too many requests from this network. Try again within the hour.' }, { status: 429 })
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const terms = cleanHlAutoTerms(body.terms)
  const issuedAt = Number(body.issuedAt)
  const expiresAt = Number(body.expiresAt)
  const mode = body.mode === 'live' ? 'live' : body.mode === 'practice' ? 'practice' : null
  if (!terms || !mode || !Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt) || typeof body.nonce !== 'string' || typeof body.signature !== 'string') {
    return NextResponse.json({ error: 'terms, mode, issuedAt, expiresAt, nonce and signature are required.' }, { status: 400 })
  }
  try {
    const result = await armHlAutoRule(addr, { terms, mode, issuedAt, expiresAt, nonce: body.nonce, signature: body.signature }, { internal: isInternalRun(req.headers, body) })
    if (!result.ok) return NextResponse.json({ error: result.error, ...(result.code ? { code: result.code } : {}), mode: hlAutoMode() }, { status: result.status })
    return NextResponse.json({ rule: result.rule })
  } catch (e) {
    // The caller gets plain words; the cause stays in the server log.
    console.error('[hl-auto] arm failed:', (e as Error).message)
    return NextResponse.json({ error: 'The rule could not be armed just now. Nothing was armed. Try again.' }, { status: 500 })
  }
}
