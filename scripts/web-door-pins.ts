// Pins for squad app-transact, lane WEB-DOOR (2026-11-30): the iPhone app's
// sign-in door on /app/connect (wire A, `start=`) and the sign-in methods
// block (wire D). Pure and source-reading only: no server, no sign-in.
//   npx tsx scripts/web-door-pins.ts
import { readFileSync } from 'node:fs'
import { hrefWithoutStart, readConnectAsk, readDoorStart } from '../components/app-connect/wire'
import { LINK_WARNING, linkConfirmWords, linkFailureOf, linkFailureWords, methodRows, methodsOf, signedInAsLine } from '../components/sign-in-methods/words'

type Check = (name: string, ok: boolean, extra?: string) => void

const CH = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'
const q = (s: string) => new URLSearchParams(s)

export function webDoorPins(check: Check) {
  // ── wire A: start= ──
  check(
    'web-door: start= takes exactly apple, google or email; anything else is ignored',
    readDoorStart(q('start=apple'), true) === 'apple' &&
      readDoorStart(q('start=google'), true) === 'google' &&
      readDoorStart(q('start=email'), true) === 'email' &&
      readDoorStart(q(''), true) === null &&
      readDoorStart(q('start=Apple'), true) === null &&
      readDoorStart(q('start=wallet'), true) === null &&
      readDoorStart(q('start=apple%20'), true) === null &&
      readDoorStart(q('start='), true) === null &&
      readDoorStart(q('start=apple&start=google'), true) === null,
  )
  check('web-door: start=apple is ignored while the Apple lane is switched off', readDoorStart(q('start=apple'), false) === null && readDoorStart(q('start=google'), false) === 'google')
  const appUrl = `/app/connect?challenge=${CH}&state=state12345&name=Nate%27s%20iPhone&start=apple`
  const back = hrefWithoutStart(appUrl)
  check(
    'web-door: the address a sign-in returns to keeps challenge, state and name and drops start (no loop)',
    back === `/app/connect?challenge=${CH}&state=state12345&name=Nate%27s%20iPhone` &&
      readDoorStart(new URL(back, 'https://x.test').searchParams, true) === null &&
      JSON.stringify(readConnectAsk(new URL(back, 'https://x.test').searchParams)) === JSON.stringify({ challenge: CH, state: 'state12345', name: "Nate's iPhone" }),
    back,
  )
  check(
    'web-door: dropping start keeps every other part in order, a hash, and a start in the middle',
    hrefWithoutStart('/app/connect?start=email&challenge=a&state=b') === '/app/connect?challenge=a&state=b' &&
      hrefWithoutStart('/app/connect?a=1&start=google&b=2#x') === '/app/connect?a=1&b=2#x' &&
      hrefWithoutStart('/app/connect?start=apple') === '/app/connect' &&
      hrefWithoutStart('/app/connect') === '/app/connect' &&
      hrefWithoutStart('/app/connect?restart=1&startx=2') === '/app/connect?restart=1&startx=2' &&
      hrefWithoutStart('/app/connect?%E0%A4%A=1&start=apple') === '/app/connect?%E0%A4%A=1',
  )

  // ── wire D: sign-in methods words ──
  check(
    'web-door: the methods block lists Apple and X only while their switches are on',
    methodRows(true).join() === 'email,google,apple' && methodRows(false).join() === 'email,google' && methodRows(true, true).join() === 'email,google,apple,x' && methodRows(false, true).join() === 'email,google,x',
  )
  const xHas = methodsOf({ email: null, google: null, apple: null, x: { handle: 'askPantessa' } })
  check(
    'web-door: an X sign-in shows its handle with one @, counts as on with no handle, and is named on the connect card and in the confirm step',
    xHas.x.on && xHas.x.detail === '@askPantessa' && !xHas.google.on &&
      methodsOf({ x: { handle: '@a' } }).x.detail === '@a' && methodsOf({ x: {} }).x.on && methodsOf({ x: {} }).x.detail === null && !methodsOf(null).x.on &&
      signedInAsLine(true, { x: { handle: 'askPantessa' } }) === 'Signed in with X · @askPantessa' &&
      linkConfirmWords('x').startsWith('Add an X account to this wallet?') && linkFailureWords('cancelled', 'x') === 'X was not added. Nothing changed.',
  )
  const m = methodsOf({ email: { email: 'a@b.co' }, apple: { email: '' } })
  check('web-door: methodsOf reads which methods are on and the address each shows', m.email.on && m.email.detail === 'a@b.co' && !m.google.on && m.apple.on && m.apple.detail === null && !methodsOf(null).email.on)
  check(
    'web-door: METHOD_ALREADY_LINKED and ACCOUNT_EXISTS are read from any field, in any case',
    linkFailureOf({ errorType: 'METHOD_ALREADY_LINKED' }) === 'already_linked' &&
      linkFailureOf({ code: 'method_already_linked' }) === 'already_linked' &&
      linkFailureOf({ error: 'ACCOUNT_EXISTS', errorDescription: 'x' }) === 'account_exists' &&
      linkFailureOf(new Error('Request failed: account_exists')) === 'account_exists' &&
      linkFailureOf({ error: 'access_denied' }) === 'cancelled' &&
      linkFailureOf({ privyErrorCode: 'linked_to_another_user' }) === 'account_exists' &&
      linkFailureOf({ privyErrorCode: 'cannot_link_more_of_type' }) === 'already_linked' &&
      linkFailureOf(new Error('User already has an email account linked.')) === 'already_linked' &&
      linkFailureOf({ privyErrorCode: 'oauth_user_denied' }) === 'cancelled' &&
      linkFailureOf(new Error('Network down')) === 'failed' &&
      linkFailureOf(null) === 'failed',
  )
  check(
    'web-door: the failure words are the contract\'s plain sentences',
    linkFailureWords('account_exists', 'apple') === 'That Apple account already has its own Pantessa wallet. Sign in with it to use that one.' &&
      linkFailureWords('already_linked', 'google') === 'Google sign-in is already on for this account.' &&
      linkFailureWords('failed', 'email') === 'Could not add Email. Try again.' &&
      !/yeetful/i.test(['account_exists', 'already_linked', 'cancelled', 'failed'].map((f) => linkFailureWords(f as never, 'apple')).join(' ')),
  )

  // ── sources ──
  const door = readFileSync('components/CreateAccountButton.tsx', 'utf8')
  const frame = readFileSync('components/app-connect/AppcFrame.tsx', 'utf8')
  const page = readFileSync('components/app-connect/AppConnect.tsx', 'utf8')
  const css = readFileSync('components/app-connect/app-connect.css', 'utf8').replace(/\s+/g, '')
  check(
    'web-door (sources): a door started on Apple or Google runs startOAuth once, after the SDK is ready, through the same in-app refusal',
    /if \(!mounted \|\| startedRef\.current \|\| !start \|\| start === 'email'\) return/.test(door) &&
      /if \(!isInitialized\) return\s*startedRef\.current = true\s*startOAuth\(start\)/.test(door) &&
      /function startOAuth\(provider: OAuthProviderId\) \{[\s\S]{0,600}?const browser = inAppBrowserOf\(navigator\.userAgent\)\s*if \(!oauthAllowedIn\(browser\)\) \{/.test(door),
  )
  check(
    'web-door (sources): the app layout is for /app/connect only and never overrides the walled door',
    /const app = layout === 'app' && !walled/.test(door) &&
      (readFileSync('components/app-connect/AppcFrame.tsx', 'utf8').match(/layout="app"/g) ?? []).length === 1 &&
      !/layout="app"/.test(readFileSync('components/app-connect/AppPair.tsx', 'utf8')),
  )
  check(
    'web-door (sources): in the app door Apple, Google and email come before the wallet lane, and the wallet lane is not the filled lead',
    /\.ca__form--app>\.ca__providers\{order:4/.test(css) && /\.ca__form--app>\.ca__emailrow\{order:5/.test(css) && /\.ca__form--app>\.ca__wallet\{order:9/.test(css) &&
      /className=\{app \? 'ca__wallet ca__wallet--app' : 'ca__wallet ca__wallet--lead'\}/.test(door),
  )
  check(
    'web-door (sources): /app/connect signed out shows Apple, Google and email as its own buttons, the wallet line after them',
    frame.indexOf('data-appc-lane="apple"') > 0 &&
      frame.indexOf('data-appc-lane="apple"') < frame.indexOf('data-appc-lane="google"') &&
      frame.indexOf('data-appc-lane="google"') < frame.indexOf('data-appc-lane="email"') &&
      frame.indexOf('data-appc-lane="email"') < frame.indexOf('data-appc-lane="wallet"') &&
      /appleSignInEnabled && \(/.test(frame) && /<AppcSignIn[\s\S]*?lanes[\s\S]*?autoStart=\{start\}/.test(page),
  )
  check(
    'web-door (sources): the page takes start off its address at once, and honours it only when the first answer is signed out',
    /window\.history\.replaceState\(window\.history\.state, '', hrefWithoutStart\(here\)\)/.test(page) &&
      /setStartDecided\(account\.phase === 'out' \? askedStart : null\)/.test(page) &&
      /if \(account\.phase === 'in' && startDecided\) setStartDecided\(null\)/.test(page),
  )
  check(
    'web-door (sources): the door still lands where it always did (the pinned landing and intent lines are unchanged)',
    /const landing = \(\) => redirectTo \?\? signInLandingHere\(\)/.test(door) &&
      /const intent: OAuthIntent = \{ redirectTo: landing\(\), signIn: !walletConnectOnly \}/.test(door) &&
      /const target = intent\?\.redirectTo \|\| signInLandingHere\(\)/.test(readFileSync('components/EmbeddedOAuthReturn.tsx', 'utf8')),
  )
  check(
    'web-door (sources): the Apple glyph is one path in currentColor',
    /function AppleGlyph\(\)[\s\S]*?fill="currentColor"[\s\S]*?<\/svg>/.test(door) && (door.match(/function AppleGlyph\(\)[\s\S]*?<\/svg>/)?.[0].match(/<path/g) ?? []).length === 1,
  )
  const methods = readFileSync('components/sign-in-methods/SignInMethods.tsx', 'utf8') + readFileSync('components/sign-in-methods/MethodsPanel.tsx', 'utf8')
  check(
    'web-door (sources): the methods block links through the one embedded sign-in (Privy) and shows only for the embedded wallet',
    /useEmbeddedAuth\(\)/.test(methods) && /await auth\.startOAuth\(method\)/.test(methods) && /await auth\.sendLinkEmailCode\(addr\)/.test(methods) && /await auth\.linkEmailWithCode\(otp\.trim\(\)\)/.test(methods) &&
      /if \(connector\?\.id !== EMBEDDED_CONNECTOR_ID\)/.test(methods) &&
      /You sign in with your own wallet\. Email, Google, Apple and X sign-in are for accounts made here\./.test(methods) &&
      /\{!activeOrgId && embeddedEnabled && <SignInMethods \/>\}/.test(readFileSync('app/dashboard/page.tsx', 'utf8')),
  )

  // ── fix-web (finding 7): the connect card says whose account it is ──
  check(
    'fix-web: the connect card line names how the account signs in and the identifier, or "Your own wallet"',
    signedInAsLine(true, { apple: { email: 'a@icloud.com' } }) === 'Signed in with Apple · a@icloud.com' &&
      signedInAsLine(true, { google: { email: 'n@gmail.com' } }) === 'Signed in with Google · n@gmail.com' &&
      signedInAsLine(true, { email: { email: 'n@example.com' } }) === 'Signed in with Email · n@example.com' &&
      signedInAsLine(true, { apple: { email: '' }, email: { email: 'n@example.com' } }) === 'Signed in with Apple, or Email · n@example.com' &&
      signedInAsLine(true, null) === null &&
      signedInAsLine(false, null) === 'Your own wallet',
  )
  const connect = readFileSync('components/app-connect/AppConnect.tsx', 'utf8')
  check(
    'fix-web (sources): the signed-in card shows the line above the short address and keeps "Not your account? Sign out"',
    /<AppcWho address=\{account\.address\} \/>\s*<span className="sk-num">\{shortAddress\(account\.address\)\}<\/span>/.test(connect) && /Not your account\? Sign out/.test(connect) && /signedInAsLine\(mine, mine \? auth\.methods : null\)/.test(connect) && !/console\.|searchParams\.set|router\.(push|replace)\([^)]*email/.test(connect.slice(connect.indexOf('function AppcWho'))),
  )
  // ── fix-web (finding 8): linking is deliberate and explained ──
  check('fix-web: the warning sentence is exactly the one above the Add buttons', LINK_WARNING === 'Anyone who can sign in with a method you add can open this wallet. Add only your own.' && /data-signin-methods-warning[\s\S]*\{LINK_WARNING\}[\s\S]*<ul/.test(methods))
  check('fix-web: the confirm step names the method', /^Add an Apple account/.test(linkConfirmWords('apple')) && /^Add a Google account/.test(linkConfirmWords('google')) && /email address/.test(linkConfirmWords('email')))
  check(
    'fix-web (sources): the first Add press only asks (setConfirm); the link starts on the second press (onConfirm)',
    /onAdd: \(id\) => \{\s*setNote\(null\)\s*setEmailStep\('closed'\)\s*setConfirm\(id\)\s*\}/.test(methods) && /onConfirm: \(id\) => \{\s*setConfirm\(null\)\s*if \(id === 'email'\)[\s\S]*?else void addOAuth\(id\)/.test(methods) && /Yes, add \{METHOD_LABEL\[view\.confirm\]\}/.test(methods),
  )
  const cfg = readFileSync('next.config.ts', 'utf8')
  check(
    "fix-web (sources): /dashboard/:path* sends frame-ancestors 'none' and X-Frame-Options DENY; /embed still frame-ancestors *",
    /source: '\/dashboard\/:path\*',\s*headers: \[\s*\{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" \},\s*\{ key: 'X-Frame-Options', value: 'DENY' \}/.test(cfg) && /source: '\/embed',\s*headers: \[\{ key: 'Content-Security-Policy', value: 'frame-ancestors \*' \}\]/.test(cfg),
  )
}

if (process.argv[1]?.endsWith('web-door-pins.ts')) {
  let failed = 0
  let n = 0
  const check: Check = (name, ok, extra) => {
    n++
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
    if (!ok) failed++
  }
  webDoorPins(check)
  console.log(failed ? `\n${failed} of ${n} web-door pins failed` : `\nall ${n} web-door pins green`)
  process.exit(failed ? 1 : 0)
}
