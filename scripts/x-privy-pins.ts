// Pins for the Plot gate's one-trip account (2026-12-10): a Privy sign-in with
// X seats the site's X identity (lib/called-it/x-privy, POST /api/x/auth/privy).
// Tokens are signed here with a throwaway ES256 key handed in as the key set;
// nothing reaches Privy.
//   npx tsx scripts/x-privy-pins.ts        (npm run pins:x-privy)
//   BASE=http://localhost:PORT npx tsx scripts/x-privy-pins.ts   (adds the served half)
import { readFileSync } from 'node:fs'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose'
import { linkedAccountsOf, seatXFromPrivy, xIdentityFromLinked, PRIVY_ISSUER } from '../lib/called-it/x-privy'
import { verifyXIdentityToken } from '../lib/called-it/x-auth'

type Check = (name: string, ok: boolean, extra?: string) => void
const APP = 'pin-app-0000000000000000000'
const X = { type: 'twitter_oauth', subject: '1234567890', username: 'Pin_Desk', name: 'Pin Desk', profile_picture_url: 'https://pbs.twimg.com/profile_images/1/a_normal.jpg' }

export function xPrivyPins(check: Check): void {
  const linked = linkedAccountsOf(JSON.stringify([{ type: 'email', address: 'a@b.c' }, X]))
  const id = xIdentityFromLinked(linked, 1_700_000_000_000)
  check('x privy: the X account in linked_accounts becomes the identity (lowercase handle, 400px avatar)', id?.handle === 'pin_desk' && id.xUserId === '1234567890' && id.name === 'Pin Desk' && id.avatarUrl?.endsWith('a_400x400.jpg') === true, JSON.stringify(id))
  check('x privy: no X account, no identity', xIdentityFromLinked(linkedAccountsOf([{ type: 'google_oauth' }]), 1) === null)
  check('x privy: an X subject that is not a number is refused', xIdentityFromLinked([{ ...X, subject: 'did:privy:x' }], 1) === null)
  check('x privy: junk linked_accounts reads as none', linkedAccountsOf('not json').length === 0 && linkedAccountsOf(42).length === 0 && linkedAccountsOf(null).length === 0)
  const door = readFileSync('components/called/HandleDoor.tsx', 'utf8')
  check('x privy: the Plot gate starts Privy\'s X sign-in with a load-the-plot intent, and never falls back to the site\'s own X sign-in (that makes no wallet, and a new scan needs one)', /startOAuth\('x'\)/.test(door) && /load: true/.test(door) && /OAUTH_INTENT_KEY/.test(door) && !/api\/x\/auth\/start/.test(door))
  const ret = readFileSync('components/EmbeddedOAuthReturn.tsx', 'utf8')
  check('x privy: the OAuth return seats X before it signs in or moves', ret.indexOf('await seatX()') > 0 && ret.indexOf('await seatX()') < ret.indexOf('window.location.assign(target)'))
}

export async function xPrivyPinsAsync(check: Check): Promise<void> {
  if (!process.env.SESSION_SECRET) process.env.SESSION_SECRET = 'x-privy-pins-only-secret-0123456789abcdef'
  const prevApp = process.env.NEXT_PUBLIC_PRIVY_APP_ID
  const prevSecret = process.env.PRIVY_APP_SECRET
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = APP
  delete process.env.PRIVY_APP_SECRET
  try {
    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'pin', alg: 'ES256', use: 'sig' }
    const keys = createLocalJWKSet({ keys: [jwk] })
    const other = await generateKeyPair('ES256')
    const tok = (claims: Record<string, unknown>, o: { aud?: string; iss?: string; key?: CryptoKey; exp?: number } = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', kid: 'pin' })
        .setIssuer(o.iss ?? PRIVY_ISSUER)
        .setAudience(o.aud ?? APP)
        .setSubject('did:privy:pin123')
        .setIssuedAt()
        .setExpirationTime(o.exp ?? '1h')
        .sign(o.key ?? privateKey)
    const claims: { handle: string; xUserId: string }[] = []
    const deps = { keys, log: { warn: () => undefined }, claimHandle: async (handle: string, xUserId: string) => void claims.push({ handle, xUserId }) }

    const ok = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }), deps })
    check('x privy: a Privy identity token with X seats it and writes the claim', ok.kind === 'seated' && ok.identity.handle === 'pin_desk' && claims.length === 1 && claims[0].xUserId === '1234567890', JSON.stringify(ok).slice(0, 160))
    check('x privy: the minted cookie reads back as that X account', ok.kind === 'seated' && (await verifyXIdentityToken(ok.identityToken))?.handle === 'pin_desk')

    const forged = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }, { key: other.privateKey }), deps })
    const wrongApp = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }, { aud: 'someone-else' }), deps })
    const wrongIss = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }, { iss: 'evil.example' }), deps })
    const expired = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }, { exp: Math.floor(Date.now() / 1000) - 60 }), deps })
    const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: PRIVY_ISSUER, aud: APP, sub: 'did:privy:x', linked_accounts: JSON.stringify([X]) })).toString('base64url')}.`
    const none = await seatXFromPrivy({ idToken: unsigned, deps })
    check('x privy: a forged, other-app, other-issuer, expired or unsigned token seats nothing', [forged, wrongApp, wrongIss, expired, none].every((r) => r.kind === 'none' && r.reason === 'bad-token') && claims.length === 1)

    const noX = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([{ type: 'google_oauth' }]) }), deps })
    check('x privy: a real account without X seats nothing', noX.kind === 'none' && noX.reason === 'no-x')

    const failing = await seatXFromPrivy({ idToken: await tok({ linked_accounts: JSON.stringify([X]) }), deps: { ...deps, claimHandle: async () => Promise.reject(new Error('db down')) } })
    check('x privy: when the claim cannot be written, no cookie is minted', failing.kind === 'none' && failing.reason === 'store')

    const accessOnly = await seatXFromPrivy({ accessToken: await tok({}), deps })
    check('x privy: an access token alone does nothing without PRIVY_APP_SECRET', accessOnly.kind === 'none' && accessOnly.reason === 'bad-token')
  } finally {
    if (prevApp === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID
    else process.env.NEXT_PUBLIC_PRIVY_APP_ID = prevApp
    if (prevSecret !== undefined) process.env.PRIVY_APP_SECRET = prevSecret
  }
}

export async function xPrivyPinsServed(check: Check, BASE: string): Promise<void> {
  const junk = await fetch(`${BASE}/api/x/auth/privy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: 'junk' }) })
  const jb = (await junk.json().catch(() => null)) as { identity?: unknown } | null
  check('x privy (served): a junk token seats nothing and sets no cookie', jb?.identity === null && !/pt_x=/.test(junk.headers.get('set-cookie') ?? ''), `${junk.status}`)
  const cross = await fetch(`${BASE}/api/x/auth/privy`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' })
  check('x privy (served): another site cannot call it', cross.status === 403)
}

if (process.argv[1]?.endsWith('x-privy-pins.ts')) {
  ;(async () => {
    let failed = 0
    let n = 0
    const check: Check = (name, ok, extra) => {
      n++
      console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
      if (!ok) failed++
    }
    xPrivyPins(check)
    await xPrivyPinsAsync(check)
    if (process.env.BASE) await xPrivyPinsServed(check, process.env.BASE)
    console.log(failed ? `\n${failed} of ${n} x-privy pins failed` : `\nall ${n} x-privy pins green`)
    process.exit(failed ? 1 : 0)
  })()
}
