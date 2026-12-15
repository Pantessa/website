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
import { toHex } from 'viem'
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
async function sign(account: PrivateKeyAccount, required: PaymentRequired, over: { value?: string; to?: string; validBefore?: string } = {}): Promise<PaymentPayload> {
  const accepted = required.accepts[0]
  const now = Math.floor(Date.now() / 1000)
  const authorization = {
    from: account.address,
    to: (over.to ?? accepted.payTo) as `0x${string}`,
    value: over.value ?? accepted.amount,
    validAfter: String(now - 600),
    validBefore: over.validBefore ?? String(now + 600),
    nonce: toHex(randomBytes(32)),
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
  const { allowanceFor, maxScanCostUsd } = await import('../lib/called-it/budget')

  // ── The price arithmetic ──
  const pack = spec.packProduct()
  check('the pack is Stripe\'s pack: same answers, same dollars', pack.answers === ANSWER_PACK.answers && pack.usd === ANSWER_PACK.priceUsd)
  check('a 100-answer scan is exactly $1', spec.scanProductFor(100).usd === 1 && spec.scanProductFor(100).answers === 100)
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
  check('one TESSA is one answer; a fraction is nothing', spec.answersForBurn(spec.TESSA_UNIT * BigInt(250)) === 250 && spec.answersForBurn(spec.TESSA_UNIT - BigInt(1)) === 0 && spec.answersForBurn(BigInt(0)) === 0)
  check('the burn door is closed until a contract address is set', spec.tessaConfig({}) === null && spec.tessaConfig({ TESSA_TOKEN_ADDRESS: '0x9Cc0B7A0DdB091E17647d689206e730131E9892A', TESSA_CHAIN_ID: '1' }) === null && spec.tessaConfig({ TESSA_TOKEN_ADDRESS: '0x9Cc0B7A0DdB091E17647d689206e730131E9892A' })?.chainId === 8453)
  check('grant keys are lower-cased and distinct per payment', spec.usdcGrantKey('0xAB:0xCD') === 'usdc-pay:0xab:0xcd' && spec.burnGrantKey(8453, '0xAB', 3) === 'tessa-burn:8453:0xab:3')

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
      for (const w of [who, other.address.toLowerCase()]) {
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
      check('the payment row walked to granted, marked internal', row?.status === 'granted' && row.isInternal === true && row.answers === 1000 && row.amountAtomic === '10000000' && !!row.txHash && !!row.grantedAt)

      // The same payment sent again reaches the door's own row before any facilitator is asked.
      const sentAgain = await verifyPay({ product: pack, resource, payment: good, door })
      check('a payment already taken is answered from its row, to the holder of its signature', sentAgain.kind === 'taken' && sentAgain.payer === who && sentAgain.txHash === row?.txHash, sentAgain.kind)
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
