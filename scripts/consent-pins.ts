// Pins for the privacy choice (lib/consent-rules, lib/consent,
// components/PrivacyAsk): who is asked, what waits for the answer, and that a
// "no" really is a no. Pure plus source reads: no server, no DB. Called from
// scripts/test-api.ts, and runnable alone:
//   npx tsx scripts/consent-pins.ts
import { readFileSync } from 'node:fs'
import {
  CONSENT_TTL_MS,
  consentCountryFrom,
  consentStateFor,
  isConsentCountry,
  isConsentTimeZone,
  parseStoredConsent,
  serializeConsent,
} from '../lib/consent-rules'

type Check = (name: string, ok: boolean, extra?: string) => void

const read = (p: string) => readFileSync(p, 'utf8')
/** A source file without its comments' lines, so a pin reads code. */
const code = (p: string) => read(p).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')

export function consentPins(check: Check): void {
  // ── who is asked ───────────────────────────────────────────────────────
  check('consent region: the EU, the EEA, the UK and Switzerland are asked; the US, Canada, Japan, Turkey and an unknown country are not',
    ['DE', 'FR', 'IE', 'PL', 'NO', 'IS', 'LI', 'GB', 'CH', 'RE', 'de'].every((c) => isConsentCountry(c)) &&
      ['US', 'CA', 'JP', 'TR', 'BR', '', null, undefined].every((c) => !isConsentCountry(c)))
  const h = (o: Record<string, string>) => new Headers(o)
  check('consent region: the country is read from the edge\'s own header, and its "could not tell" values are no country',
    consentCountryFrom(h({ 'x-vercel-ip-country': 'de' })) === 'DE' && consentCountryFrom(h({ 'cf-ipcountry': 'FR' })) === 'FR' &&
      consentCountryFrom(h({ 'x-vercel-ip-country': 'XX' })) === null && consentCountryFrom(h({ 'cf-ipcountry': 'T1' })) === null && consentCountryFrom(h({})) === null)
  check('consent region: with the route unreachable the time zone guesses on the asking side',
    isConsentTimeZone('Europe/Berlin') && isConsentTimeZone('Europe/London') && isConsentTimeZone('Atlantic/Reykjavik') && isConsentTimeZone('Atlantic/Canary') &&
      !isConsentTimeZone('America/New_York') && !isConsentTimeZone('Asia/Tokyo') && !isConsentTimeZone('') && !isConsentTimeZone(null))

  // ── the one decision ───────────────────────────────────────────────────
  check('consent state: in the asked region nothing is granted until Agree (no answer = ask, region unknown = hold), and elsewhere nobody is asked',
    consentStateFor(null, true) === 'ask' && consentStateFor(null, null) === 'unknown' && consentStateFor(null, false) === 'granted' &&
      consentStateFor('yes', true) === 'granted' && consentStateFor('no', true) === 'denied')
  check('consent state: a stored answer wins over the region, both ways, and a do-not-track signal in the asked region is a "no" without asking',
    consentStateFor('no', false) === 'denied' && consentStateFor('no', null) === 'denied' && consentStateFor('yes', null) === 'granted' &&
      consentStateFor(null, true, true) === 'denied' && consentStateFor(null, false, true) === 'granted' && consentStateFor('yes', true, true) === 'granted')

  // ── the stored answer ──────────────────────────────────────────────────
  const NOW = Date.UTC(2026, 11, 8)
  check('consent store: an answer round-trips, lasts a year, and anything malformed or from the future is no answer',
    parseStoredConsent(serializeConsent('yes', NOW), NOW) === 'yes' && parseStoredConsent(serializeConsent('no', NOW), NOW + CONSENT_TTL_MS - 1) === 'no' &&
      parseStoredConsent(serializeConsent('no', NOW), NOW + CONSENT_TTL_MS + 1) === null && parseStoredConsent(serializeConsent('yes', NOW + 3_600_000), NOW) === null &&
      parseStoredConsent('yes', NOW) === null && parseStoredConsent('{"v":1,"c":"maybe","at":1}', NOW) === null && parseStoredConsent(null, NOW) === null)

  // ── what waits for it (read from source) ───────────────────────────────
  const sa = code('components/SiteAnalytics.tsx')
  check('consent wiring: Web Analytics is not loaded until the choice is granted, and beforeSend drops every event the moment it is not',
    /if \(state === 'granted'\) setLoaded\(true\)/.test(sa) && /if \(!loaded\) return null/.test(sa) && /if \(!consentAllows\(\)\) return null/.test(sa))
  const journey = code('lib/journey.ts')
  check('consent wiring: the journey log drops an event on a "no", holds it in memory with no answer, and sends only when granted',
    /if \(consent === 'denied'\) return/.test(journey) && /if \(consent !== 'granted'\) \{[\s\S]{0,200}?return\s*\}/.test(journey) &&
      /if \(queue\.length === 0 \|\| off\(\) \|\| consent === 'denied'\) \{\s*queue = \[\]/.test(journey) && /if \(consent !== 'granted'\) return\n/.test(journey) &&
      /subscribeConsent\(/.test(journey))
  const via = code('components/ViaTracker.tsx')
  check('consent wiring: the referral cookie is written only when granted, and a "no" removes it',
    /if \(consent !== 'granted'\) return\s*\n\s*if \(!via/.test(via) && /if \(consent === 'denied'\) \{[\s\S]{0,300}Max-Age=0/.test(via) && /\[via, pathname, consent\]/.test(via))
  const store = code('lib/consent.ts')
  check('consent wiring: the store keeps one answer key and one per-tab region key, asks the region once, and never asks on /embed',
    (store.match(/localStorage\.(get|set)Item\(([^,)]+)/g) ?? []).every((m) => m.endsWith('(CONSENT_KEY')) &&
      (store.match(/sessionStorage\.(get|set)Item\(([^,)]+)/g) ?? []).every((m) => m.endsWith('(CONSENT_REGION_KEY')) && !/document\.cookie/.test(store) &&
      /if \(onEmbed\(\)\) return/.test(store) && /regionRequest \|\| asked !== null/.test(store))
  const route = code('app/api/region/route.ts')
  check('consent wiring: the region route answers ask and nothing else (never the country), uncached',
    /NextResponse\.json\(\{ ask: isConsentCountry\(country\) \}/.test(route) && /no-store/.test(route) && !/json\(\{[^}]*country:/.test(route))

  // ── the question itself ────────────────────────────────────────────────
  const ask = code('components/PrivacyAsk.tsx')
  const css = read('components/privacy-ask.css')
  check('consent prompt: Decline and Agree are the same control at the same size, each one press, and the prompt is mounted once in the layout',
    /className="pask__btn"[^>]*onClick=\{\(\) => setConsent\('no'\)\}/.test(ask) && /className="pask__btn pask__btn--yes"[^>]*onClick=\{\(\) => setConsent\('yes'\)\}/.test(ask) &&
      !/\.pask__btn--yes\s*\{[^}]*(height|min-width|padding|font-size)/.test(css) && (read('app/layout.tsx').match(/<PrivacyAsk \/>/g) ?? []).length === 1)
  check('consent prompt: the choice can be changed from the footer and from the privacy page, which says what is optional',
    /<PrivacyChoiceItem \/>/.test(read('components/Footer.tsx')) && /<PrivacyChoiceControl \/>/.test(read('app/docs/privacy/page.tsx')) &&
      /id="cookies"/.test(read('app/docs/privacy/page.tsx')) && /none of them runs unless you agree/.test(read('app/docs/privacy/page.tsx')))
  check('consent prompt: on a phone it sits clear of the tab bar and of a symbol page\'s trade dock, and on a page that is its own composer it sits at the top',
    /body:has\(\.sym__exec \.sym__act-chips\) \.pask:not\(\[data-seat='top'\]\) \{ bottom: calc\(var\(--tabbar-h, 0px\) \+ 61px \+ 12px\)/.test(css) &&
      /data-seat=\{askDoorHidden\(pathname\) \? 'top' : undefined\}/.test(ask) && /--symx-dock-h: 61px/.test(read('components/markets/shell/symbol-sleek.css')))
}

if (process.argv[1]?.endsWith('consent-pins.ts')) {
  let failed = 0
  consentPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  })
  console.log(failed ? `\n${failed} failed` : '\nall consent pins green')
  process.exit(failed ? 1 : 0)
}
