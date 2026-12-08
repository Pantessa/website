import { NextRequest, NextResponse } from 'next/server'
import { consentCountryFrom, isConsentCountry } from '@/lib/consent-rules'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/region — is this visitor somewhere we ask before anything
 * optional runs (the EEA, the UK, Switzerland; lib/consent-rules)?
 *
 * Answers `{ ask: boolean }` and nothing else: not the country, not the IP.
 * The country comes from the edge's own header, so pages stay static and the
 * browser asks once per tab (lib/consent.ts keeps the answer for the tab).
 * Where the edge could not tell, the answer is `ask: false`. Off Vercel (a
 * laptop) there is no header at all, and `CONSENT_TEST_COUNTRY` stands in
 * for it so the prompt can be drawn locally. The name carries no "consent" or "cookie" on
 * purpose: blocker lists drop requests that do, and a dropped request falls
 * back to a guess.
 */
export function GET(req: NextRequest) {
  const country = consentCountryFrom(req.headers) ?? (process.env.CONSENT_TEST_COUNTRY || null)
  return NextResponse.json({ ask: isConsentCountry(country) }, { headers: { 'cache-control': 'private, no-store' } })
}
