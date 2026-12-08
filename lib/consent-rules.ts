// lib/consent-rules.ts — who is asked before anything optional runs, and how
// an answer is kept. Pure: no window, no headers object of its own, so the
// region route, the browser store (lib/consent.ts) and the pins all read the
// same rules.
//
// What "optional" covers (the whole list, 2026-12-08):
//   · Vercel Web Analytics (components/SiteAnalytics)
//   · the journey log (lib/journey.ts → /api/journey)
//   · the 30-day referral cookie `yf_via` (components/ViaTracker)
// Everything else the site keeps on a device is there because the visitor
// asked for it: the signed-in session, Verify with X, the theme, a watchlist,
// a chart's drawings, and the answer to this question itself.
//
// The rule: a visitor in the EEA, the UK or Switzerland gets none of the
// three until they press Agree. Everyone else is not asked and nothing
// changes for them. A stored answer always wins over the region, so a "no"
// given in Paris still holds in New York.

export type ConsentChoice = 'yes' | 'no'

/** `unknown`: the region has not answered yet (hold, send nothing).
 *  `ask`: the visitor is in the asked region and has not answered.
 *  `granted` / `denied`: settled, by an answer or by the region. */
export type ConsentState = 'unknown' | 'ask' | 'granted' | 'denied'

/** Where the answer is kept on the device (strictly necessary: it is the
 *  record of the choice). */
export const CONSENT_KEY = 'pantessa.consent'
/** The region's answer for this tab, so a page load does not ask twice. */
export const CONSENT_REGION_KEY = 'pantessa.consent.region'
/** An answer is asked for again after a year. */
export const CONSENT_TTL_MS = 365 * 24 * 60 * 60 * 1000

/** ISO 3166-1 alpha-2. The 27 EU members; the EEA's other three (IS LI NO);
 *  the UK and its Crown Dependencies and Gibraltar (UK GDPR or its local
 *  twin); Switzerland; and the EU territories an edge reports under their own
 *  code (Åland, and the French overseas departments and Saint-Martin). */
export const CONSENT_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'GB', 'GG', 'JE', 'IM', 'GI',
  'CH',
  'AX', 'GF', 'GP', 'MQ', 'RE', 'YT', 'MF',
])

export function isConsentCountry(code: string | null | undefined): boolean {
  return !!code && CONSENT_COUNTRIES.has(code.trim().toUpperCase())
}

/** The country the edge resolved, or null when it could not tell. Read only
 *  from headers the platform writes (the same two lib/onramp reads). */
export function consentCountryFrom(headers: Headers): string | null {
  for (const h of ['x-vercel-ip-country', 'cf-ipcountry']) {
    const raw = headers.get(h)?.trim().toUpperCase()
    if (raw && /^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') return raw
  }
  return null
}

/** Time zones outside `Europe/` that sit in the asked region. */
const CONSENT_ZONES_ELSEWHERE: ReadonlySet<string> = new Set([
  'Atlantic/Reykjavik', 'Atlantic/Canary', 'Atlantic/Madeira', 'Atlantic/Azores', 'Atlantic/Faroe',
  'Arctic/Longyearbyen', 'Indian/Reunion', 'Indian/Mayotte', 'America/Cayenne', 'America/Guadeloupe',
  'America/Martinique', 'America/Marigot', 'Asia/Nicosia', 'Asia/Famagusta',
])

/** The fallback when the region route cannot be reached (a blocker, a network
 *  drop): the browser's own time zone. It asks too many (Europe/Istanbul) and
 *  never too few, which is the safe direction for a guess. */
export function isConsentTimeZone(zone: string | null | undefined): boolean {
  if (!zone) return false
  return zone.startsWith('Europe/') || CONSENT_ZONES_ELSEWHERE.has(zone)
}

export function serializeConsent(choice: ConsentChoice, now: number): string {
  return JSON.stringify({ v: 1, c: choice, at: now })
}

/** The stored answer, or null when there is none, it is malformed, or it is
 *  older than a year (then the question is asked again). */
export function parseStoredConsent(raw: string | null | undefined, now: number): ConsentChoice | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as { v?: unknown; c?: unknown; at?: unknown }
    if (o.v !== 1 || (o.c !== 'yes' && o.c !== 'no') || typeof o.at !== 'number') return null
    if (o.at > now + 60_000 || now - o.at > CONSENT_TTL_MS) return null
    return o.c
  } catch {
    return null
  }
}

/** The one decision. `asked`: is the visitor in the asked region (null =
 *  not known yet). `signal`: the browser sent Global Privacy Control or Do
 *  Not Track, which in the asked region is taken as a "no" without asking. */
export function consentStateFor(choice: ConsentChoice | null, asked: boolean | null, signal = false): ConsentState {
  if (choice === 'yes') return 'granted'
  if (choice === 'no') return 'denied'
  if (asked === null) return 'unknown'
  if (!asked) return 'granted'
  return signal ? 'denied' : 'ask'
}
