// THE DIAL · the Coinbase account — pins (2026-12-08). The rules that decide
// whether a Coinbase key is used at all are pure (lib/coinbase-account), so
// they are checked here with a throwaway key made on the spot: no server, no
// DB, no network, and no real key anywhere.
//
//   the key      half a key, a wrong name or an Ed25519 key is named as such
//   the verdict  a key that can transfer is refused; a missing answer is
//                never read as safe
//   the token    what Coinbase asks for: ES256, the key name as kid and sub,
//                two minutes, METHOD host path with no query
//   the holdings the list is the basket asked for, in order, zero where the
//                account holds none; dollars and dollar coins are the cash
//   the fence    the reader sends GETs only and has no order path (orders
//                are lib/coinbase-orders-server, pinned in coinbase-orders-pins)
//
//   npx tsx scripts/coinbase-account-pins.ts
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { decodeProtectedHeader, jwtVerify } from 'jose'
import { CB_JWT_SECONDS, cbHoldings, cbJwtParts, cbKeyState, cbKeyTail, cbNormalizePem, cbVerdict } from '../lib/coinbase-account'
import { cbSignRequest } from '../lib/coinbase-account-server'

export async function runCoinbaseAccountPins(): Promise<{ pass: number; fail: number; failures: string[] }> {
  let pass = 0
  let fail = 0
  const failures: string[] = []
  const pin = (name: string, ok: boolean, detail = '') => {
    if (ok) pass++
    else {
      fail++
      failures.push(detail ? `${name} (${detail})` : name)
    }
  }

  // A throwaway P-256 key in the SEC1 form Coinbase hands out. Never a real one.
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pem = pair.privateKey.export({ type: 'sec1', format: 'pem' }).toString()
  const name = 'organizations/11111111-2222-3333-4444-555555555555/apiKeys/aaaaaaaa-bbbb-cccc-dddd-eeeeeeee9f3c'

  // ── the key ──────────────────────────────────────────────────────────────
  pin('no key at all is off, not an error', cbKeyState('', '').state === 'off' && cbKeyState(undefined, null).state === 'off')
  pin('a name with no private key is named as half a key', cbKeyState(name, '').state === 'malformed' && /Half a key/.test(cbKeyState(name, '').why ?? ''))
  pin('a private key with no name is named as half a key', cbKeyState('', pem).state === 'malformed')
  pin('a bare id is not a key name', cbKeyState('aaaaaaaa-bbbb-cccc-dddd-eeeeeeee9f3c', pem).state === 'malformed')
  pin('an Ed25519 secret is not taken for a PEM', cbKeyState(name, 'c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0').state === 'malformed' && /Ed25519/.test(cbKeyState(name, 'abc').why ?? ''))
  pin('a whole key is ready', cbKeyState(name, pem).state === 'ready')
  const flat = pem.trim().replace(/\n/g, '\\n')
  pin('a key pasted on one line, breaks as \\n, is the same key', cbNormalizePem(flat) === pem.trim() && cbKeyState(name, flat).state === 'ready')
  pin('the tail is four characters of the id and nothing of the secret', cbKeyTail(name) === '9f3c' && !pem.includes(cbKeyTail(name) + '\n-----END'))

  // ── the verdict ──────────────────────────────────────────────────────────
  const tradeOnly = cbVerdict({ can_view: true, can_trade: true, can_transfer: false })
  pin('view and trade, no transfer: used, and it can trade', tradeOnly.ok && tradeOnly.canTrade && tradeOnly.refusal === null)
  const viewOnly = cbVerdict({ can_view: true, can_trade: false, can_transfer: false })
  pin('view only: used, and it cannot trade', viewOnly.ok && !viewOnly.canTrade)
  const mover = cbVerdict({ can_view: true, can_trade: true, can_transfer: true })
  pin('a key that can transfer is refused, by name', !mover.ok && /move money out/.test(mover.refusal ?? ''))
  pin('a missing transfer answer is never read as safe', !cbVerdict({ can_view: true, can_trade: true }).ok)
  pin('a transfer answer that is not a boolean is never read as safe', !cbVerdict({ can_view: true, can_trade: true, can_transfer: 'false' as unknown as boolean }).ok)
  pin('no answer at all is refused', !cbVerdict(null).ok && !cbVerdict(undefined).ok)
  pin('a key that cannot view is refused', !cbVerdict({ can_view: false, can_trade: true, can_transfer: false }).ok)
  pin('a refused key never reports that it can trade', !mover.canTrade && !cbVerdict(null).canTrade)

  // ── the token ────────────────────────────────────────────────────────────
  const parts = cbJwtParts(name, 'get', '/api/v3/brokerage/accounts?limit=250&cursor=x', 1_800_000_000, 'n0nce')
  pin('the uri is METHOD host path, no scheme and no query', parts.payload.uri === 'GET api.coinbase.com/api/v3/brokerage/accounts')
  pin('the token lives two minutes', parts.payload.exp - parts.payload.nbf === CB_JWT_SECONDS && CB_JWT_SECONDS === 120)
  pin('the key name is both kid and sub, the issuer is cdp', parts.header.kid === name && parts.payload.sub === name && parts.payload.iss === 'cdp' && parts.header.alg === 'ES256')
  const jwt = await cbSignRequest(name, pem, 'GET', '/api/v3/brokerage/key_permissions', 1_800_000_000_000)
  const head = decodeProtectedHeader(jwt)
  pin('a signed token carries a fresh nonce', typeof head.nonce === 'string' && (head.nonce as string).length >= 16 && head.kid === name && head.alg === 'ES256')
  const other = await cbSignRequest(name, pem, 'GET', '/api/v3/brokerage/key_permissions', 1_800_000_000_000)
  pin('two requests never share a token', jwt !== other && decodeProtectedHeader(other).nonce !== head.nonce)
  try {
    const { payload } = await jwtVerify(jwt, pair.publicKey, { currentDate: new Date(1_800_000_030_000) })
    pin('the token verifies against the key that signed it', payload.uri === 'GET api.coinbase.com/api/v3/brokerage/key_permissions' && payload.sub === name)
  } catch (e) {
    pin('the token verifies against the key that signed it', false, (e as Error).message)
  }
  const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  let forged = false
  try {
    await jwtVerify(jwt, stranger.publicKey, { currentDate: new Date(1_800_000_030_000) })
    forged = true
  } catch {
    /* expected */
  }
  pin('and against no other key', !forged)
  pin('the token carries nothing of the private key', !jwt.includes(pem.split('\n')[1].slice(0, 24)))

  // ── the holdings ─────────────────────────────────────────────────────────
  const accounts = [
    { currency: 'NEAR', available_balance: { value: '1200.5' }, hold: { value: '100' }, active: true },
    { currency: 'ETH', available_balance: { value: '2' }, hold: { value: '0' } },
    { currency: 'eth', available_balance: { value: '0.5' } },
    { currency: 'USD', available_balance: { value: '40000' } },
    { currency: 'USDC', available_balance: { value: '250.25' }, hold: { value: '50' } },
    { currency: 'DOGE', available_balance: { value: '999' } },
    { currency: 'UNI', available_balance: { value: '77' }, active: false },
    { currency: 'SOL', available_balance: { value: 'not a number' }, hold: { value: '-4' } },
  ]
  const held = cbHoldings(accounts, ['near', 'UNI', 'ETH', 'SOL'])
  pin('the list is the basket asked for, in order', held.coins.map((h) => h.coin).join() === 'NEAR,UNI,ETH,SOL')
  pin('available and on-order are kept apart', held.coins[0].available === 1200.5 && held.coins[0].onHold === 100)
  pin('two accounts in one coin add up', held.coins[2].available === 2.5)
  pin('a closed account counts for nothing', held.coins[1].available === 0)
  pin('a bad or negative number counts as zero', held.coins[3].available === 0 && held.coins[3].onHold === 0)
  pin('a coin outside the basket is not shown', !held.coins.some((h) => h.coin === 'DOGE') && !held.cash.some((h) => h.coin === 'DOGE'))
  pin('dollars and dollar coins are the cash', held.cash.map((h) => h.coin).join() === 'USD,USDC' && held.cash[0].available === 40000 && held.cash[1].available === 250.25 && held.cash[1].onHold === 50)
  const empty = cbHoldings([], ['BTC', 'ETH'])
  pin('an empty account lists the basket at zero', empty.coins.length === 2 && empty.coins.every((h) => h.available === 0) && empty.cash.every((h) => h.available === 0))

  // ── the fence ────────────────────────────────────────────────────────────
  const server = readFileSync('lib/coinbase-account-server.ts', 'utf8')
  const code = server.replace(/^\s*\/\/.*$/gm, '')
  const route = readFileSync('app/api/dial/coinbase/route.ts', 'utf8')
  const block = readFileSync('components/dial/DialCoinbase.tsx', 'utf8')
  pin('the reader sends GETs only', !/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(code) && /method:\s*'GET'/.test(code))
  pin('the reader has no order, cancel, convert or transfer path', !/\/orders|batch_cancel|\/convert|\/transfers|withdraw|\/v2\/accounts\/.+\/transactions/i.test(code))
  pin('the reader reads exactly two Coinbase paths', (code.match(/'\/api\/v3\/brokerage\/[a-z_]+'/g) ?? []).sort().join() === "'/api/v3/brokerage/accounts','/api/v3/brokerage/key_permissions'")
  pin('the permissions are checked before any balance is read', code.indexOf('key_permissions') < code.indexOf("'/api/v3/brokerage/accounts'") && code.indexOf('cbVerdict(') < code.indexOf("'/api/v3/brokerage/accounts'"))
  pin('the key is read from the environment and nowhere else', !/prisma|@\/lib\/db|NextRequest|\breq\b|searchParams|cookies\(/.test(code) && (code.match(/process\.env\.COINBASE_API_[A-Z_]+/g) ?? []).length === 2)
  pin('no error message is passed through from the signer or the network', !/\(e as Error\)\.message|e\.message|String\(e\)/.test(code))
  pin('the route answers a signed-in owner session only', /getSessionAddress\(\)/.test(route) && /isAdminAddress\(addr\)/.test(route) && !/getAuthAddress|Bearer /.test(route.replace(/^\s*\/\/.*$/gm, '')) && !/export async function (POST|PUT|PATCH|DELETE)/.test(route))
  pin('the route says nothing about the key before the owner check', route.indexOf('isAdminAddress(addr)') < route.indexOf('readCoinbaseAccount(coins)'))
  pin('the block asks only for an owner and offers no key field', /if \(!owner\) return null/.test(block) && !/<textarea|type="password"|PRIVATE KEY-----/.test(block) && (block.match(/<input/g) ?? []).length === 1 && /aria-label="Floor in dollars"/.test(block))

  return { pass, fail, failures }
}

if (process.argv[1]?.endsWith('coinbase-account-pins.ts')) {
  runCoinbaseAccountPins().then((r) => {
    for (const f of r.failures) console.log(`❌ ${f}`)
    console.log(`coinbase account pins: ${r.pass} passed, ${r.fail} failed`)
    process.exit(r.fail === 0 ? 0 : 1)
  })
}
