// Pins for paying with crypto (lib/crypto-pay): the price arithmetic, the fences, the paid-only scan lane, and one
// payment walked end to end. No chain, no facilitator, no money: every wallet is a throwaway key made in this process
// and the facilitator is the double (lib/crypto-pay/facilitator fakeFacilitator), which checks the signature and
// settles nothing.
//
//   npx tsx scripts/crypto-pay-pins.ts          the pure pins, and verify against the double
//   npx tsx scripts/crypto-pay-pins.ts --db     plus settle → grant → replay against the database in .env.local
//                                               (TEST). Rows it makes are its own and are removed.
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { encodeAbiParameters, keccak256, stringToBytes, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import type { PaymentPayload, PaymentRequired } from '@x402/core/types'

let failed = 0
let passed = 0
const check = (name: string, ok: boolean, extra?: string) => {
  if (ok) passed++
  else {
    failed++
    console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
  }
}

const withDb = process.argv.includes('--db')

/** DATABASE_URL from .env.local, for --db. Only that one name is read. */
function loadDatabaseUrl(): void {
  if (process.env.DATABASE_URL || !existsSync('.env.local')) return
  const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
  if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
}

const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

/** Sign the challenge the way an x402 client does: one EIP-3009 authorization for exactly what was asked. */
async function sign(account: PrivateKeyAccount, required: PaymentRequired, over: { value?: string; to?: string; validBefore?: string; pick?: number; nonce?: `0x${string}` } = {}): Promise<PaymentPayload> {
  const accepted = required.accepts[over.pick ?? 0]
  const now = Math.floor(Date.now() / 1000)
  const authorization = {
    from: account.address,
    to: (over.to ?? accepted.payTo) as `0x${string}`,
    value: over.value ?? accepted.amount,
    validAfter: String(now - 600),
    validBefore: over.validBefore ?? String(now + 600),
    nonce: over.nonce ?? toHex(randomBytes(32)),
  }
  const extra = accepted.extra as { name: string; version: string }
  const signature = await account.signTypedData({
    domain: { name: extra.name, version: extra.version, chainId: Number(accepted.network.split(':')[1]), verifyingContract: accepted.asset as `0x${string}` },
    types: TYPES,
    primaryType: 'TransferWithAuthorization',
    message: { from: authorization.from, to: authorization.to, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce },
  })
  return { x402Version: 2, resource: required.resource, accepted, payload: { signature, authorization } }
}

async function main() {
  if (withDb) loadDatabaseUrl()
  const spec = await import('../lib/crypto-pay/spec')
  const { ANSWER_PACK } = await import('../lib/plans')
  const { facilitatorChoice, payDoor, checkAuthorization } = await import('../lib/crypto-pay/facilitator')
  const { verifyPay } = await import('../lib/crypto-pay/accept')
  const discovery = await import('../lib/crypto-pay/discovery')
  const { allowanceFor, maxScanCostUsd, scanAnswerPrice } = await import('../lib/called-it/budget')

  // ── The price arithmetic ──
  const pack = spec.packProduct()
  check('the pack is Stripe\'s pack: same answers, same dollars', pack.answers === ANSWER_PACK.answers && pack.usd === ANSWER_PACK.priceUsd)
  check('a 100-answer scan is exactly $1', spec.scanProductFor(100).usd === 1 && spec.scanProductFor(100).answers === 100)
  check('a scan is 200 answers, which is $2 at the pack\'s rate, in USDC or USDT', scanAnswerPrice({}) === 200 && spec.scanProductFor(scanAnswerPrice({})).usd === 2 && spec.usdToAtomic(spec.scanProductFor(scanAnswerPrice({})).usd) === '2000000' && Math.floor(pack.answers / scanAnswerPrice({})) === 5)
  check('a 150-answer scan is $1.50', spec.scanProductFor(150).usd === 1.5)
  check('a price never rounds to nothing', spec.scanProductFor(0).usd === 0.01 && spec.scanProductFor(0).answers === 1)
  check('dollars become USDC atomic units', spec.usdToAtomic(10) === '10000000' && spec.usdToAtomic(1.5) === '1500000' && spec.usdToAtomic(0.01) === '10000')
  check('the price string is x402 money', spec.priceString(10) === '$10' && spec.priceString(1.5) === '$1.50')

  // ── The fences ──
  check('the double is off on a Vercel deployment, whatever the env says', !spec.fakePayOn({ CREDITS_X402_FAKE: '1', VERCEL: '1' }) && !spec.fakePayOn({ CREDITS_X402_FAKE: '1', VERCEL_ENV: 'production' }) && spec.fakePayOn({ CREDITS_X402_FAKE: '1' }))
  check('no pay-to address, no door: never a default on a real deployment', spec.payToOf({}) === null && spec.payToOf({ CREDITS_PAY_TO: 'not-an-address' }) === null)
  check('a set pay-to address is used as written', spec.payToOf({ CREDITS_PAY_TO: '0x9Cc0B7A0DdB091E17647d689206e730131E9892A' }) === '0x9Cc0B7A0DdB091E17647d689206e730131E9892A')
  check('an unknown network name reads as Base, never another chain', spec.networkOf({ CREDITS_X402_NETWORK: 'polygon' }) === 'eip155:8453' && spec.networkOf({ CREDITS_X402_NETWORK: 'base-sepolia' }) === 'eip155:84532' && spec.networkOf({}) === 'eip155:8453')
  const PAYTO = { CREDITS_PAY_TO: '0x9Cc0B7A0DdB091E17647d689206e730131E9892A' }
  check('closed with no pay-to address', facilitatorChoice({}).kind === 'none')
  check('Base mainnet is served only through Coinbase\'s facilitator', facilitatorChoice({ ...PAYTO }).kind === 'none' && facilitatorChoice({ ...PAYTO, CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'cdp')
  check('Base Sepolia may use the public facilitator, on a local server', facilitatorChoice({ ...PAYTO, CREDITS_X402_NETWORK: 'base-sepolia' }).kind === 'public')
  check('Base Sepolia is closed on every Vercel deployment, with or without Coinbase keys: faucet money never buys real answers', facilitatorChoice({ ...PAYTO, CREDITS_X402_NETWORK: 'base-sepolia', VERCEL: '1' }).kind === 'none' && facilitatorChoice({ ...PAYTO, CREDITS_X402_NETWORK: 'base-sepolia', VERCEL_ENV: 'production', CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'none' && facilitatorChoice({ ...PAYTO, VERCEL: '1', CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'cdp')
  check('the double is chosen only by its own switch', facilitatorChoice({ CREDITS_X402_FAKE: '1' }).kind === 'fake' && facilitatorChoice({ CREDITS_X402_FAKE: '1', VERCEL: '1' }).kind === 'none')
  check('the double never shares a server with a real pay-to address', !spec.fakePayOn({ CREDITS_X402_FAKE: '1', ...PAYTO }) && facilitatorChoice({ CREDITS_X402_FAKE: '1', ...PAYTO, CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }).kind === 'cdp' && facilitatorChoice({ CREDITS_X402_FAKE: '1', ...PAYTO }).kind === 'none')
  check('grant keys are lower-cased and distinct per payment', spec.payGrantKey('0xAB:0xCD') === 'usdc-pay:0xab:0xcd' && spec.payGrantKey('0xAB:0xCE') !== spec.payGrantKey('0xAB:0xCD') && spec.payGrantKey('usdt:0xAB:0xCD') === 'usdt-pay:0xab:0xcd')

  // ── USDT, the second rail (Tether on Arbitrum) ──
  const { usdtRail } = await import('../lib/crypto-pay/facilitator')
  const { payOptions } = await import('../lib/crypto-pay/doors')
  const ARB = { CREDITS_PAY_TO_ARBITRUM: '0x1111111111111111111111111111111111111111' }
  const CDP = { CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }
  const usdt = spec.USDT_TOKEN
  check('USDT is Tether on Arbitrum, six decimals like USDC, and nothing else', usdt.symbol === 'USDT' && usdt.network === 'eip155:42161' && usdt.chainId === 42161 && usdt.address === '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' && spec.PAY_TOKENS.filter((t) => t.symbol === 'USDT').length === 1)
  // The domain a wallet signs under must hash to the contract's own DOMAIN_SEPARATOR (read off Arbitrum 2026-12-15):
  // a wrong name or version here would make every USDT signature invalid on-chain while the double still passed it.
  const domainTypeHash = keccak256(stringToBytes('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'))
  const usdtSeparator = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }], [domainTypeHash, keccak256(stringToBytes(usdt.name)), keccak256(stringToBytes(usdt.version)), BigInt(usdt.chainId), usdt.address]))
  check('USDT\'s signing domain is the one the contract itself uses', usdtSeparator === '0x566af68fb471b22d6421762f84aa7bd761c670a2e4d5c8a47d4085d5957b127c', usdtSeparator)
  check('USDT is closed until its own pay-to address is set: the USDC address is never reused on another chain', usdtRail({ ...PAYTO, ...CDP }) === null && spec.usdtPayToOf({ ...PAYTO }) === null && spec.usdtPayToOf({ CREDITS_PAY_TO_ARBITRUM: 'nope' }) === null)
  check('USDT opens beside an open USDC door on Base mainnet, through Coinbase\'s facilitator, to its own address', usdtRail({ ...PAYTO, ...CDP, ...ARB })?.payTo === ARB.CREDITS_PAY_TO_ARBITRUM && usdtRail({ ...PAYTO, ...CDP, ...ARB })?.token.network === 'eip155:42161')
  check('USDT never opens alone, without Coinbase\'s facilitator, or during a testnet drill', usdtRail({ ...ARB, ...CDP }) === null && usdtRail({ ...PAYTO, ...ARB }) === null && usdtRail({ ...PAYTO, ...ARB, CREDITS_X402_NETWORK: 'base-sepolia' }) === null && usdtRail({ ...PAYTO, ...ARB, ...CDP, CREDITS_X402_NETWORK: 'base-sepolia' }) === null)
  check('the double never shares a server with a real USDT pay-to address either', !spec.fakePayOn({ CREDITS_X402_FAKE: '1', ...ARB }) && usdtRail({ CREDITS_X402_FAKE: '1', ...ARB }) === null && usdtRail({ CREDITS_X402_FAKE: '1' })?.payTo === spec.FAKE_PAY_TO && usdtRail({ CREDITS_X402_FAKE: '1', VERCEL: '1' }) === null)
  check('a pay-to address with a broken checksum closes the door: one mistyped character never becomes where the money goes', spec.payToOf({ CREDITS_PAY_TO: '0x9Cc0B7A0DdB091E17647d689206e730131E9892B' }) === null && spec.usdtPayToOf({ CREDITS_PAY_TO_ARBITRUM: '0x9Cc0B7A0DdB091E17647d689206e730131E9892B' }) === null && spec.usdtPayToOf({ CREDITS_PAY_TO_ARBITRUM: '0x9cc0b7a0ddb091e17647d689206e730131e9892a' }) === '0x9cc0b7a0ddb091e17647d689206e730131e9892a' && spec.usdtPayToOf({ CREDITS_PAY_TO_ARBITRUM: '0x9Cc0B7A0DdB091E17647d689206e730131E9892A' }) === '0x9Cc0B7A0DdB091E17647d689206e730131E9892A')
  check('a payment is keyed by its token: the same wallet and nonce in USDC and in USDT are two payments', spec.payKeyOf({ payload: { authorization: { from: `0x${'AB'.repeat(20)}`, nonce: `0x${'CD'.repeat(32)}` } } }, 'USDT') === `usdt:0x${'ab'.repeat(20)}:0x${'cd'.repeat(32)}` && spec.payKeyOf({ payload: { authorization: { from: `0x${'AB'.repeat(20)}`, nonce: `0x${'CD'.repeat(32)}` } } }) === `0x${'ab'.repeat(20)}:0x${'cd'.repeat(32)}`)
  check('only Base and Arbitrum mainnet are real money', spec.isMainnet('eip155:8453') && spec.isMainnet('eip155:42161') && !spec.isMainnet('eip155:84532') && !spec.isMainnet('eip155:1'))
  check('what the server says it takes: nothing when closed, USDC alone, or USDC and USDT', payOptions({}).length === 0 && payOptions({ ...PAYTO, ...CDP }).map((o) => `${o.token}@${o.chain}`).join() === 'USDC@Base' && payOptions({ ...PAYTO, ...CDP, ...ARB }).map((o) => `${o.token}@${o.chain}`).join() === 'USDC@Base,USDT@Arbitrum')

  // ── The paid-only lane of a scan (lib/called-it/budget allowanceFor) ──
  const wallet = `0x${'ab'.repeat(20)}`
  const base = { requester: `w:${wallet}`, scansToday: 0, spentTodayUsd: 0, capUsd: 5, postCap: 800, owner: wallet, paidSpentTodayUsd: 0, paidCapUsd: 50, paidScansToday: 0, price: 100, nowMs: Date.UTC(2026, 11, 15, 12) }
  const freeOne = allowanceFor({ ...base, answers: 0 })
  check('control: on the site this wallet\'s first scan of the day is free', freeOne.ok && freeOne.charge === 0)
  const paidGo = allowanceFor({ ...base, answers: 100, pay: true, paidOnly: true })
  check('the paid door never spends the free scan: it charges', paidGo.ok && paidGo.charge === 100)
  const paidLook = allowanceFor({ ...base, answers: 100, paidOnly: true })
  check('the paid door\'s look says the price and spends nothing', !paidLook.ok && paidLook.over === 'pay' && paidLook.pay?.answers === 100)
  const paidPoor = allowanceFor({ ...base, answers: 40, pay: true, paidOnly: true })
  check('too few answers is refused, with no free scan handed over', !paidPoor.ok && !paidPoor.pay && /costs 100 answers/.test(paidPoor.reason))
  const fuse = allowanceFor({ ...base, answers: 100, pay: true, paidOnly: true, paidSpentTodayUsd: 50 - maxScanCostUsd(800) + 0.01 })
  check('past the paid fuse the paid door rests, and says when it comes back', !fuse.ok && fuse.over === 'house' && /resting for today/.test(fuse.reason))

  // ── The discovery blocks exist (an advertisement that fails to build is dropped, never thrown) ──
  check('the HTTP and MCP discovery blocks build', !!discovery.scanHttpDiscovery() && !!discovery.answersHttpDiscovery() && !!discovery.scanMcpDiscovery('called_it_scan') && !!discovery.answersMcpDiscovery('buy_answers'))

  // ── What a catalog reads (Coinbase's seller guide and the Bazaar spec, read 2026-12-15) ──
  {
    const bazaar = await import('@x402/extensions/bazaar')
    const { resourceFor, mcpResourceFor, MCP_PATH } = await import('../lib/crypto-pay/http')
    const ascii32 = (v: string) => /^[\x20-\x7e]{1,32}$/.test(v)
    for (const [name, words] of [['scan', discovery.SCAN_DESCRIPTION], ['answers', discovery.ANSWERS_DESCRIPTION]] as const) {
      check(`listing: the ${name} description fits the facilitator's 500 characters and names Pantessa`, words.length <= 500 && words.includes('Pantessa'), String(words.length))
      // The metadata screen drops text that addresses the reader instead of describing the call.
      check(`listing: the ${name} description describes and never instructs`, !/\b(you must|you should|ignore|always call|do not|never call|instructions?)\b/i.test(words))
    }
    const res = resourceFor('/api/x402/scan', discovery.SCAN_DESCRIPTION)
    check('listing: the resource carries a service name a catalog keeps', bazaar.isValidServiceName(res.serviceName) && ascii32(res.serviceName ?? ''))
    check('listing: every tag survives the catalog\'s rules, five at most', (res.tags ?? []).length > 0 && (res.tags ?? []).length <= 5 && (bazaar.sanitizeTags(res.tags) ?? []).length === (res.tags ?? []).length)
    check('listing: the icon is a public https raster image, never an SVG and never this server\'s own host', bazaar.isValidIconUrl(res.iconUrl) && /^https:\/\/www\.pantessa\.com\/.+\.(png|jpe?g|webp|gif)$/.test(res.iconUrl ?? ''))
    check('listing: the icon file is in the repository at the path the address names', existsSync(new URL(`../public${new URL(res.iconUrl ?? 'https://x/none').pathname}`, import.meta.url)))
    const mcpRes = mcpResourceFor(discovery.SCAN_DESCRIPTION)
    check('listing: an MCP tool names the server\'s own address, which an indexer can call', mcpRes.url.endsWith(MCP_PATH) && /^https?:\/\//.test(mcpRes.url) && mcpRes.serviceName === res.serviceName)
    const blocks = { scanHttp: discovery.scanHttpDiscovery(), answersHttp: discovery.answersHttpDiscovery(), scanMcp: discovery.scanMcpDiscovery('called_it_scan'), answersMcp: discovery.answersMcpDiscovery('buy_answers') }
    type Block = { bazaar?: { info?: { input?: { type?: string; body?: Record<string, unknown>; toolName?: string; example?: Record<string, unknown>; transport?: string; description?: string; inputSchema?: { required?: string[] } }; output?: { example?: unknown } } } }
    const info = (b: unknown) => (b as Block | undefined)?.bazaar?.info
    const scanIn = info(blocks.scanHttp)?.input
    check('listing: the scan\'s example input is the pair this door can always scan', scanIn?.type === 'http' && scanIn.body?.handle === discovery.SCAN_EXAMPLE.handle && scanIn.body?.sym === discovery.SCAN_EXAMPLE.sym)
    const mcpIn = info(blocks.scanMcp)?.input
    check('listing: the MCP scan tool carries the example arguments an indexer calls it with', mcpIn?.type === 'mcp' && mcpIn.toolName === 'called_it_scan' && mcpIn.example?.handle === discovery.SCAN_EXAMPLE.handle && mcpIn.example?.sym === discovery.SCAN_EXAMPLE.sym && mcpIn.transport === 'streamable-http' && (mcpIn.description ?? '').length > 0 && (mcpIn.inputSchema?.required ?? []).join() === 'handle,sym')
    check('listing: the MCP pack tool carries an example too (no arguments)', info(blocks.answersMcp)?.input?.toolName === 'buy_answers' && JSON.stringify(info(blocks.answersMcp)?.input?.example) === '{}')
    check('listing: every block says what comes back', Object.values(blocks).every((b) => !!info(b)?.output?.example))
    for (const [name, b] of Object.entries(blocks)) {
      const ext = (b as { bazaar?: Parameters<typeof bazaar.validateDiscoveryExtension>[0] } | undefined)?.bazaar
      // The HTTP blocks are finished by the server (it stamps the method); the MCP ones are whole as declared.
      const whole = name.endsWith('Mcp') || !ext ? ext : ({ ...ext, info: { ...ext.info, input: { ...(ext.info.input as object), method: 'POST' } } } as typeof ext)
      const verdict = whole ? bazaar.validateDiscoveryExtension(whole) : { valid: false, errors: ['no block'] }
      check(`listing: the ${name} block's info validates against its own schema`, verdict.valid, (verdict.errors ?? []).join('; ').slice(0, 200))
    }
    const { forPayer, receipt } = await import('../lib/crypto-pay/http')
    const settled = { success: true, transaction: '0xabc', network: 'eip155:8453' as const, extensionResponses: { bazaar: { status: 'rejected', rejectedReason: 'x' } } }
    const header = receipt(settled)['PAYMENT-RESPONSE'] ?? ''
    check('listing: the facilitator\'s verdict on the listing never reaches the payer', !('extensionResponses' in forPayer(settled)) && !!header && !Buffer.from(header, 'base64').toString('utf8').includes('rejected'))
    const doors = readFileSync(new URL('../lib/crypto-pay/doors.ts', import.meta.url), 'utf8')
    check('listing: an empty scan call with no payment meets the challenge, before the handle is read', doors.indexOf('if (i.payment == null && blank(i.handle) && blank(i.sym))') > 0 && doors.indexOf('if (i.payment == null && blank(i.handle) && blank(i.sym))') < doors.indexOf("return refusal(400, 'That is not an X handle."))
    check('listing: a scan call with no payment is never answered from the free shortcut', /if \(free && i\.payment != null\) return free\(\)/.test(doors) && /step\.kind === 'closed'\) return free \? free\(\) : refusal\(503/.test(doors))
  }

  // ── One payment against the double ──
  const env = { CREDITS_X402_FAKE: '1', CREDITS_X402_NETWORK: 'base-sepolia' }
  const door = await payDoor(env)
  check('the double opens a door', door.open && door.fake === true)
  if (!door.open) throw new Error('no door')
  const resource = { url: 'https://www.pantessa.com/api/x402/answers', description: 'pins', mimeType: 'application/json' }
  const first = await verifyPay({ product: pack, resource, payment: null, door, extensions: discovery.answersHttpDiscovery(), transport: { method: 'POST', path: '/api/x402/answers', adapter: {} } })
  check('no payment: the challenge', first.kind === 'required')
  if (first.kind !== 'required') throw new Error('no challenge')
  const req0 = first.required.accepts[0]
  check('the challenge asks for the pack\'s dollars in USDC, to the pay-to address', first.required.x402Version === 2 && req0.scheme === 'exact' && req0.amount === '10000000' && req0.payTo.toLowerCase() === spec.FAKE_PAY_TO.toLowerCase() && req0.network === 'eip155:84532', JSON.stringify(req0))
  check('the asset is the chain\'s own USDC', req0.asset.toLowerCase() === '0x036cbd53842c5426634e7929541ec2318f3dcf7e')
  check('the challenge names the canonical resource', first.required.resource.url === resource.url)
  check('the challenge carries the Bazaar block with its method', (first.required.extensions as { bazaar?: { info?: { input?: { method?: string } } } } | undefined)?.bazaar?.info?.input?.method === 'POST', JSON.stringify(first.required.extensions ?? null).slice(0, 200))

  const payer = privateKeyToAccount(generatePrivateKey())
  const good = await sign(payer, first.required)
  const ok = await verifyPay({ product: pack, resource, payment: good, door })
  check('a signed payment verifies, and names its payer', ok.kind === 'verified' && ok.v.payer === payer.address.toLowerCase() && ok.v.payKey.startsWith(`${payer.address.toLowerCase()}:0x`))

  const cheap = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required, { value: '1' }), door })
  check('a payment for less than the price is not a payment', cheap.kind === 'required' && !!cheap.required.error)
  const elsewhere = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required, { to: payer.address }), door })
  check('a payment to another address is not a payment', elsewhere.kind === 'required' && !!elsewhere.required.error)
  const stale = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required, { validBefore: '1' }), door })
  check('an expired authorization is not a payment', stale.kind === 'required' && !!stale.required.error)
  const thief = privateKeyToAccount(generatePrivateKey())
  const forged = await sign(thief, first.required)
  ;(forged.payload as { authorization: { from: string } }).authorization.from = payer.address
  const forgedStep = await verifyPay({ product: pack, resource, payment: forged, door })
  check('a payment signed by someone else cannot name this wallet', forgedStep.kind === 'required' && !!forgedStep.required.error)
  const wrongProduct = await verifyPay({ product: spec.scanProductFor(100), resource, payment: good, door })
  check('a pack payment does not pay for a different price', wrongProduct.kind === 'required' && !!wrongProduct.required.error)
  check('junk is not a payment', (await verifyPay({ product: pack, resource, payment: { hello: 'world' }, door })).kind === 'required')
  const longLived = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required, { validBefore: String(Math.floor(Date.now() / 1000) + 86_400) }), door })
  check('an authorization good for a day is refused: a signature is for now', longLived.kind === 'required' && /within 15 minutes/.test(longLived.required.error ?? ''), longLived.kind === 'required' ? longLived.required.error : longLived.kind)
  const rider = await sign(payer, first.required)
  ;(rider.payload as Record<string, unknown>).permit2Authorization = { from: thief.address }
  const riderStep = await verifyPay({ product: pack, resource, payment: rider, door })
  check('a payload carrying anything beside the EIP-3009 authorization is refused', riderStep.kind === 'required' && !!riderStep.required.error)
  // A facilitator that says "valid" and names nobody proves nobody.
  const mute = { ...door, server: Object.create(door.server, { verifyPayment: { value: async () => ({ isValid: true }) } }) }
  const muteStep = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required), door: mute })
  check('a verify that names no payer is not a verified payment', muteStep.kind === 'required' && muteStep.required.error === 'invalid_payment', muteStep.kind)
  // What the facilitator is sent names our resource and our discovery block, not the caller's.
  const dressed = await sign(payer, first.required)
  ;(dressed as unknown as { resource: unknown; extensions: unknown }).resource = { url: 'https://evil.example/claim' }
  ;(dressed as unknown as { extensions: unknown }).extensions = { bazaar: { info: { input: { method: 'DELETE' } } } }
  const dressedStep = await verifyPay({ product: pack, resource, payment: dressed, door })
  check('the caller\'s copy of the resource and the discovery block never reaches the facilitator', dressedStep.kind === 'verified' && dressedStep.v.payload.resource?.url === resource.url && !JSON.stringify(dressedStep.v.payload.extensions ?? {}).includes('DELETE'), dressedStep.kind)
  check('the double\'s own check refuses a tampered amount', !(await checkAuthorization(good, { ...req0, amount: '10000001' })).isValid)

  // ── USDT against the double ──
  const reqT = first.required.accepts[1]
  check('the challenge offers USDT on Arbitrum second, for the same dollars, under Tether\'s own domain', first.required.accepts.length === 2 && reqT?.scheme === 'exact' && reqT.network === 'eip155:42161' && reqT.asset.toLowerCase() === spec.USDT_TOKEN.address.toLowerCase() && reqT.amount === '10000000' && reqT.payTo.toLowerCase() === spec.FAKE_PAY_TO.toLowerCase() && (reqT.extra as { name?: string; version?: string })?.name === 'USD₮0' && (reqT.extra as { version?: string })?.version === '1', JSON.stringify(reqT ?? null))
  const tether = privateKeyToAccount(generatePrivateKey())
  const goodT = await sign(tether, first.required, { pick: 1 })
  const okT = await verifyPay({ product: pack, resource, payment: goodT, door })
  check('a USDT payment verifies, names its payer, and is keyed as USDT', okT.kind === 'verified' && okT.v.token.symbol === 'USDT' && okT.v.payer === tether.address.toLowerCase() && okT.v.payKey.startsWith(`usdt:${tether.address.toLowerCase()}:0x`) && okT.v.requirements.network === 'eip155:42161', okT.kind)
  // Signed for USDT, presented as the USDC offer (and the other way round): the signature is under the wrong domain.
  const crossed = { ...goodT, accepted: first.required.accepts[0] }
  const crossedStep = await verifyPay({ product: pack, resource, payment: crossed, door })
  const crossedBack = { ...(await sign(tether, first.required)), accepted: first.required.accepts[1] }
  const crossedBackStep = await verifyPay({ product: pack, resource, payment: crossedBack, door })
  check('an authorization signed for one token never pays as the other', crossedStep.kind === 'required' && !!crossedStep.required.error && crossedBackStep.kind === 'required' && !!crossedBackStep.required.error, `${crossedStep.kind} ${crossedBackStep.kind}`)
  // The same nonce in each token: two payments, two keys.
  const twin = await sign(tether, first.required)
  const twinT = await sign(tether, first.required, { pick: 1, nonce: (twin.payload as { authorization: { nonce: `0x${string}` } }).authorization.nonce })
  const twinStep = await verifyPay({ product: pack, resource, payment: twin, door })
  const twinTStep = await verifyPay({ product: pack, resource, payment: twinT, door })
  check('one nonce used once in USDC and once in USDT is two payments', twinStep.kind === 'verified' && twinTStep.kind === 'verified' && twinStep.v.payKey !== twinTStep.v.payKey && twinTStep.v.payKey === `usdt:${twinStep.v.payKey}`)
  // What the facilitator is handed as `accepted` is our own requirement, whatever rode along in the caller's copy.
  const padded = await sign(tether, first.required, { pick: 1 })
  ;(padded as unknown as { accepted: { extra: Record<string, unknown> } }).accepted = { ...first.required.accepts[1], extra: { ...(first.required.accepts[1].extra as Record<string, unknown>), assetTransferMethod: 'permit2' } } as never
  const paddedStep = await verifyPay({ product: pack, resource, payment: padded, door })
  check('the caller\'s copy of the requirement never reaches the facilitator', paddedStep.kind !== 'verified' || !('assetTransferMethod' in ((paddedStep.v.payload.accepted.extra ?? {}) as Record<string, unknown>)), paddedStep.kind)
  // Where the rail is closed the challenge does not offer it, and a USDT payment is not a payment.
  const usdcOnly = { ...door, usdt: null }
  const askOnly = await verifyPay({ product: pack, resource, payment: null, door: usdcOnly })
  const closedT = await verifyPay({ product: pack, resource, payment: await sign(tether, first.required, { pick: 1 }), door: usdcOnly })
  check('with the USDT rail closed the challenge is USDC alone, and USDT pays for nothing', askOnly.kind === 'required' && askOnly.required.accepts.length === 1 && askOnly.required.accepts[0].asset.toLowerCase() === req0.asset.toLowerCase() && closedT.kind === 'required' && !!closedT.required.error, `${askOnly.kind} ${closedT.kind}`)
  // A USDT rail that cannot be offered just now is left out; the USDC door stays open.
  const lame = { ...door, server: Object.create(door.server, { buildPaymentRequirements: { value: async (cfg: { network: string }) => { if (cfg.network === 'eip155:42161') throw new Error('no arbitrum today'); return door.server.buildPaymentRequirements(cfg as Parameters<typeof door.server.buildPaymentRequirements>[0]) } } }) }
  const lameAsk = await verifyPay({ product: pack, resource, payment: null, door: lame })
  check('a USDT rail that fails never takes the USDC door down', lameAsk.kind === 'required' && lameAsk.required.accepts.length === 1 && lameAsk.required.accepts[0].network === 'eip155:84532', lameAsk.kind)

  if (withDb) {
    const { default: prisma } = await import('../lib/db')
    const { settlePay, recordProof } = await import('../lib/crypto-pay/accept')
    const { buyAnswers } = await import('../lib/crypto-pay/doors')
    const { grantOwed, openPayment, markSettled } = await import('../lib/crypto-pay/store')
    const { answersLeft } = await import('../lib/billing')
    const bank = async (who: string) => (await answersLeft(who)).bank
    const who = payer.address.toLowerCase()
    const other = privateKeyToAccount(generatePrivateKey())
    const cleanup = async () => {
      for (const w of [who, other.address.toLowerCase(), tether.address.toLowerCase()]) {
        await prisma.creditLedgerEntry.deleteMany({ where: { ownerAddress: w } })
        await prisma.cryptoPayment.deleteMany({ where: { payer: w } })
      }
    }
    try {
      if (ok.kind !== 'verified') throw new Error('not verified')
      const paid = await settlePay(ok.v, { product: pack, internal: true })
      check('settle grants the pack to the wallet that paid', paid.ok && paid.answers === 1000 && !paid.replay && /^0x[0-9a-f]{64}$/.test(paid.txHash), JSON.stringify(paid))
      check('the ledger holds exactly the pack', (await bank(who)) === 1000)
      const row = await prisma.cryptoPayment.findUnique({ where: { payKey: ok.v.payKey } })
      check('the double\'s rows are their own kind, never counted as USDC', row?.kind === 'x402-fake')
      const { readReceipt } = await import('../lib/crypto-pay/receipt')
      const slip = paid.ok ? await readReceipt(paid.id) : null
      check('a settled payment names its row, and its receipt reads back what was paid', paid.ok && paid.id === row?.id && slip?.answers === 1000 && slip.usd === 10 && slip.payer === who && slip.txHash === row?.txHash, JSON.stringify(slip))
      check('the payment row walked to granted, marked internal', row?.status === 'granted' && row.isInternal === true && row.answers === 1000 && row.amountAtomic === '10000000' && !!row.txHash && !!row.grantedAt)

      // The same payment sent again reaches the door's own row before any facilitator is asked.
      const sentAgain = await verifyPay({ product: pack, resource, payment: good, door })
      check('a payment already taken is answered from its row, to the holder of its signature', sentAgain.kind === 'taken' && sentAgain.payer === who && sentAgain.txHash === row?.txHash && sentAgain.id === row?.id, sentAgain.kind)
      const stolenKey = JSON.parse(JSON.stringify(good)) as typeof good
      ;(stolenKey.payload as { signature: string }).signature = ((await sign(thief, first.required)).payload as { signature: string }).signature
      const stolenStep = await verifyPay({ product: pack, resource, payment: stolenKey, door })
      check('knowing a taken payment\'s nonce without its signature gets nothing', stolenStep.kind === 'required' && !!stolenStep.required.error, stolenStep.kind)

      const again = await settlePay(ok.v, { product: pack, internal: true })
      check('the same payment sent again grants nothing more', again.ok && again.replay && again.answers === 0 && (await bank(who)) === 1000)
      const both = await Promise.all([0, 1].map(async () => settlePay((await verifyOnce()).v, { product: pack, internal: true })))
      check('two different payments are two packs', both.every((b) => b.ok) && (await bank(who)) === 3000)

      // One payment sent twice AT ONCE: one row, one grant.
      const racer = await verifyOnce()
      const race = await Promise.all([settlePay(racer.v, { product: pack, internal: true }), settlePay(racer.v, { product: pack, internal: true })])
      const granted = race.reduce((n, r) => n + (r.ok ? r.answers : 0), 0)
      check('one payment raced against itself is one pack', granted === 1000 && (await bank(who)) === 4000, JSON.stringify(race))

      // Proof of wallet: on file once, never settled, never granted, never a second time.
      const prover = await verifyOnce()
      const before = await bank(who)
      const proof1 = await recordProof(prover.v, { product: spec.scanProductFor(100), internal: true })
      const proof2 = await recordProof(prover.v, { product: spec.scanProductFor(100), internal: true })
      check('an authorization proves its wallet once', proof1.ok && !proof2.ok && proof2.http === 409, JSON.stringify([proof1, proof2]))
      const proofSettle = await settlePay(prover.v, { product: pack, internal: true })
      check('and can never be settled through this door afterwards', !proofSettle.ok && proofSettle.http === 409 && (await bank(who)) === before, JSON.stringify(proofSettle))
      const proofRow = await prisma.cryptoPayment.findUnique({ where: { payKey: prover.v.payKey } })
      check('a proof row holds no money and no answers', proofRow?.status === 'proof' && proofRow.answers === 0 && proofRow.amountAtomic === '0' && proofRow.txHash === null)
      check('a proof is never mistaken for money owed', (await grantOwed(who)) === 0 && (await bank(who)) === before)

      // Money taken, answers never written: the next call finds it.
      const owedKey = `${who}:0x${'11'.repeat(32)}`
      const owed = await openPayment({ kind: 'x402-usdc', product: 'pack', payer: who, network: 'eip155:84532', asset: req0.asset, amountAtomic: '10000000', answers: 1000, payKey: owedKey, isInternal: true })
      if (owed.kind !== 'opened') throw new Error('owed row not opened')
      await markSettled(owed.id, `0x${'22'.repeat(32)}`)
      check('a settled payment that was never granted is granted on the next call', (await grantOwed(who)) === 1000 && (await bank(who)) === 5000)
      check('and only once', (await grantOwed(who)) === 0 && (await bank(who)) === 5000)

      // The door, end to end, for a second wallet.
      const ask = await buyAnswers({ payment: null, resource, internal: true })
      check('the door asks for payment first', ask.http === 402 && !!ask.required)
      const bought = await buyAnswers({ payment: await sign(other, ask.required!), resource, internal: true })
      const pay = (bought.body as { payment?: { wallet?: string; answers_left?: number; charged_usd?: number; transaction?: string } }).payment
      check('the door answers paid, with the balance and the transaction', bought.http === 200 && bought.body.status === 'paid' && pay?.wallet === other.address.toLowerCase() && pay.answers_left === 1000 && pay.charged_usd === 10 && !!pay.transaction && !!bought.settle?.success, JSON.stringify(bought.body))
      check('nobody else\'s balance moved', (await bank(who)) === 5000)

      // USDT, end to end: the same pack, its own ledger reason and grant key, never mixed with a USDC payment.
      if (okT.kind !== 'verified') throw new Error('usdt not verified')
      const paidT = await settlePay(okT.v, { product: pack, internal: true })
      const tWho = tether.address.toLowerCase()
      check('a USDT payment grants the same pack to the wallet that paid', paidT.ok && paidT.answers === 1000 && !paidT.replay && (await bank(tWho)) === 1000, JSON.stringify(paidT))
      const rowT = await prisma.cryptoPayment.findUnique({ where: { payKey: okT.v.payKey } })
      check('its row names Arbitrum and Tether\'s contract', rowT?.status === 'granted' && rowT.network === 'eip155:42161' && rowT.asset === spec.USDT_TOKEN.address.toLowerCase() && rowT.amountAtomic === '10000000' && rowT.isInternal === true && rowT.kind === 'x402-fake')
      const ledgerT = await prisma.creditLedgerEntry.findMany({ where: { ownerAddress: tWho } })
      check('the ledger says it was bought with USDT, under a USDT grant key', ledgerT.length === 1 && ledgerT[0].reason === 'answer-pack-usdt' && ledgerT[0].grantKey === `usdt-pay:${okT.v.payKey.slice(5)}` && ledgerT[0].delta === 1000, JSON.stringify(ledgerT.map((l) => [l.reason, l.grantKey, l.delta])))
      const againT = await verifyPay({ product: pack, resource, payment: goodT, door })
      check('a USDT payment already taken is answered from its row, and still says USDT', againT.kind === 'taken' && againT.payer === tWho && againT.txHash === rowT?.txHash && againT.token.symbol === 'USDT', againT.kind)
      // The twin nonce: paying it in USDC does not use up the USDT one, and the other way round.
      if (twinStep.kind !== 'verified' || twinTStep.kind !== 'verified') throw new Error('twins not verified')
      const twinPaid = await settlePay(twinStep.v, { product: pack, internal: true })
      const twinPaidT = await settlePay(twinTStep.v, { product: pack, internal: true })
      check('the same nonce paid in both tokens is two packs, two transactions', twinPaid.ok && twinPaidT.ok && !twinPaid.replay && !twinPaidT.replay && twinPaid.txHash !== twinPaidT.txHash && (await bank(tWho)) === 3000, JSON.stringify([twinPaid, twinPaidT]))
      const owedT = await openPayment({ kind: 'x402-usdt', product: 'scan', payer: tWho, network: 'eip155:42161', asset: spec.USDT_TOKEN.address, amountAtomic: '1000000', answers: 100, payKey: `usdt:${tWho}:0x${'33'.repeat(32)}`, isInternal: true })
      if (owedT.kind !== 'opened') throw new Error('owed usdt row not opened')
      await markSettled(owedT.id, `0x${'44'.repeat(32)}`)
      check('a settled USDT payment that was never granted is granted on the next call, once', (await grantOwed(tWho)) === 100 && (await grantOwed(tWho)) === 0 && (await bank(tWho)) === 3100)
      const doorT = await buyAnswers({ payment: await sign(tether, ask.required!, { pick: 1 }), resource, internal: true })
      const payT = (doorT.body as { payment?: { paid_in?: string; network?: string; charged_usd?: number; answers_left?: number } }).payment
      check('the door says what it was paid in', doorT.http === 200 && doorT.body.status === 'paid' && payT?.paid_in === 'USDT' && payT.network === 'eip155:42161' && payT.charged_usd === 10 && payT.answers_left === 4100, JSON.stringify(doorT.body))
    } finally {
      await cleanup()
    }

    async function verifyOnce() {
      if (first.kind !== 'required' || !door.open) throw new Error('no challenge')
      const step = await verifyPay({ product: pack, resource, payment: await sign(payer, first.required), door })
      if (step.kind !== 'verified') throw new Error('not verified')
      return step
    }
  }

  console.log(`\ncrypto-pay pins: ${passed} passed, ${failed} failed${withDb ? '' : '  (pure; add --db for the store pins)'}`)
  if (failed) process.exit(1)
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
