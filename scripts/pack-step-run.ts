// The answer pack as a job's last step, walked against a SERVED build and the test database (2026-12-17).
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 npx next start -p <port>      (the payment double, on Base)
//   BASE=http://localhost:<port> npx tsx scripts/pack-step-run.ts
//
// It makes jobs whose only step is the pay step (lib/crypto-pay/pack-step), advances them with this file's own
// balance reader (the runner's injection seam, lib/jobs-runner AdvanceOptions), and pays through the served pay door
// with a throwaway key. No chain is read for the wallet, no money exists, and every row it writes is marked internal
// and removed at the end.
//
// What it proves:
//   a wallet short of the price is held back, with the shortfall in words, and offered nothing
//   a wallet that holds it is offered the step: what is paid, never to whom
//   nothing a browser posts finishes the step, whatever it claims
//   the payment's own row finishes it, on the card's next poll, with no nudge at all
//   one payment finishes one step; a pack bought before a job was made is not that job's
//   a pack bought elsewhere while the swap was landing finishes the step without it ever being offered
//
//   … --seed <0xwallet>   prints {"jobId","jobToken"} for a job whose pay step is OFFERED to that wallet, and leaves
//                         it in place. scripts/pack-step-drive.mjs uses it to put a real job card in a real browser.
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'

const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
const seedAt = process.argv.indexOf('--seed')
const seedWallet = seedAt > 0 ? process.argv[seedAt + 1] : null
if (!seedWallet && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server (http://localhost:<port>) running the payment double.')
  process.exit(1)
}

// The server's own settings, so a job made here is one the served build will advance and a token signed here is one
// it will take. Nothing is printed from it.
if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
  }
}
process.env.CREDITS_X402_FAKE = '1'
if (!process.env.DATABASE_URL) {
  console.error('No DATABASE_URL (looked in .env.local).')
  process.exit(1)
}

const INTERNAL = { 'x-yf-internal-run': '1' }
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
type Accepted = { scheme: string; network: string; asset: string; amount: string; payTo: string; extra: { name: string; version: string } }
type Required = { x402Version: number; accepts: Accepted[]; resource: { url: string }; extensions?: Record<string, unknown> }

/** Buy the pack through the served door, as any buyer does: ask the price, sign it, send it. */
async function buyPack(account: PrivateKeyAccount): Promise<{ status: number; body: { status?: string; answers?: number } }> {
  const ask = await fetch(`${BASE}/api/x402/answers`, { method: 'POST', headers: INTERNAL })
  const required = (await ask.json()) as Required
  const accepted = required.accepts.find((a) => a.extra.name === 'USD Coin') ?? required.accepts[0]
  const now = Math.floor(Date.now() / 1000)
  const authorization = { from: account.address, to: accepted.payTo as `0x${string}`, value: accepted.amount, validAfter: String(now - 600), validBefore: String(now + 600), nonce: toHex(randomBytes(32)) }
  const signature = await account.signTypedData({
    domain: { name: accepted.extra.name, version: accepted.extra.version, chainId: Number(accepted.network.split(':')[1]), verifyingContract: accepted.asset as `0x${string}` },
    types: TYPES,
    primaryType: 'TransferWithAuthorization',
    message: { from: authorization.from, to: authorization.to, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce },
  })
  const payload = { x402Version: 2, resource: required.resource, accepted, payload: { signature, authorization }, extensions: required.extensions ?? {} }
  const res = await fetch(`${BASE}/api/x402/answers`, { method: 'POST', headers: { ...INTERNAL, 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payload), 'utf8').toString('base64') } })
  return { status: res.status, body: (await res.json().catch(() => ({}))) as { status?: string; answers?: number } }
}

async function main() {
  const { default: prisma } = await import('../lib/db')
  const { createJob, advanceJob, getJobWithSteps, completeSignStep } = await import('../lib/jobs-runner')
  const { PACK_STEP_BUILDER, packStepTitle, answersPackOf } = await import('../lib/crypto-pay/pack-step')
  const { signJobToken } = await import('../lib/job-token')
  const { fakePayOn } = await import('../lib/crypto-pay/spec')
  type Reader = import('../lib/affordability').BalanceReader
  if (!fakePayOn()) {
    console.error('The payment double is not on in this environment (a real pay-to address is set). This script only runs against the double.')
    process.exit(1)
  }

  // What the wallet "holds" is said here: the runner's affordability gate reads this instead of a chain.
  const holding = (usdc: number): Reader => ({
    native: async () => BigInt(0),
    erc20: async () => ({ balance: BigInt(Math.round(usdc * 1_000_000)), decimals: 6, symbol: 'USDC' }),
  })
  const title = packStepTitle('USDC')
  const packOnly = () => ({ title, steps: [{ kind: 'sign' as const, builder: PACK_STEP_BUILDER, title, params: { token: 'USDC' } }] })
  const fresh = async (id: string) => (await getJobWithSteps(id))!

  if (seedWallet) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(seedWallet)) throw new Error('--seed takes a wallet address')
    const job = await createJob(seedWallet, packOnly(), 'chat', { internal: true })
    await advanceJob(job, { balanceReader: holding(10.31) })
    const now = await fresh(job.id)
    if (now.steps[0].status !== 'offered') throw new Error(`the seeded step is ${now.steps[0].status}, not offered`)
    console.log(JSON.stringify({ jobId: job.id, jobToken: signJobToken(job.id, seedWallet) }))
    await prisma.$disconnect()
    return
  }

  let passed = 0
  let failed = 0
  const check = (name: string, ok: boolean, extra = '') => {
    console.log(`${ok ? '✅' : '❌'} pack step: ${name}${!ok && extra ? ` — ${extra}` : ''}`)
    ok ? passed++ : failed++
  }
  const account = privateKeyToAccount(generatePrivateKey())
  const other = privateKeyToAccount(generatePrivateKey())
  const W = account.address
  const made: string[] = []
  const make = async (wallet = W) => {
    const job = await createJob(wallet, packOnly(), 'chat', { internal: true })
    made.push(job.id)
    return job
  }
  const read = async (id: string, token: string) => ((await (await fetch(`${BASE}/api/jobs/${id}?t=${token}`, { headers: INTERNAL, cache: 'no-store' })).json()) as { job: Awaited<ReturnType<typeof fresh>> }).job
  const nudge = (id: string, token: string, result: Record<string, unknown>) => fetch(`${BASE}/api/jobs/${id}/complete?t=${token}`, { method: 'POST', headers: { 'content-type': 'application/json', ...INTERNAL }, body: JSON.stringify({ seq: 0, result }) })

  try {
    console.log(`   wallet ${W} (fresh, unfunded)`)

    // ── short of the price ────────────────────────────────────────────────
    const a = await make()
    await advanceJob(a, { balanceReader: holding(1.99) })
    const a1 = await fresh(a.id)
    const held = (a1.steps[0].result ?? {}) as { withheld?: boolean; error?: string }
    check('a wallet holding $1.99 is not offered the step: it is held back, the job stays live', a1.steps[0].status === 'pending' && held.withheld === true && a1.steps[0].artifact == null && a1.status === 'running', `${a1.steps[0].status} ${a1.status}`)
    check('and it says what is missing, in words', /would spend 10 USDC on Base and the wallet holds 1\.99 USDC there/.test(held.error ?? ''), held.error)

    // ── holds the price ───────────────────────────────────────────────────
    const b = await make()
    const c = await make()
    await advanceJob(b, { balanceReader: holding(10.31) })
    await advanceJob(c, { balanceReader: holding(10.31) })
    const b1 = await fresh(b.id)
    const pack = answersPackOf(b1.steps[0].artifact)
    check('a wallet holding $10.31 is offered the step', b1.steps[0].status === 'offered' && b1.status === 'waiting_signature' && !!pack, `${b1.steps[0].status} ${b1.status}`)
    check('the step says what is paid (USDC on Base, $10 for 1,000 answers) and never to whom', !!pack && pack.token === 'USDC' && pack.chainId === 8453 && pack.atoms === '10000000' && pack.answers === 1000 && !/pay_?to|payee|recipient|0x0{36}dead/i.test(JSON.stringify(b1.steps[0].artifact)), JSON.stringify(b1.steps[0].artifact))
    check('it carries nothing to sign and counts as no trade', !('txRequest' in (b1.steps[0].artifact as object)) && !('orderRequest' in (b1.steps[0].artifact as object)) && b1.steps[0].valueUsd == null)

    // ── what a browser says finishes nothing ──────────────────────────────
    const tokB = signJobToken(b.id, W)
    const tokC = signJobToken(c.id, W)
    const lie = await completeSignStep(b.id, W, 0, { txHash: `0x${'ab'.repeat(32)}`, detail: 'paid, honest' })
    const lieHttp = await nudge(b.id, tokB, { txHash: `0x${'cd'.repeat(32)}` })
    const b2 = await fresh(b.id)
    check('a "paid" posted with a made-up hash is refused, in process and over HTTP', lie.ok === false && lieHttp.status === 400 && b2.steps[0].status === 'offered' && b2.status === 'waiting_signature', `${JSON.stringify(lie)} ${lieHttp.status} ${b2.steps[0].status}`)
    const stranger = await completeSignStep(b.id, other.address, 0, {})
    check('another wallet cannot touch the job', stranger.ok === false)
    const polled = await read(b.id, tokB)
    check('a poll with no payment leaves the step offered', polled.steps[0].status === 'offered' && polled.status === 'waiting_signature')

    // ── the payment's own row finishes it ─────────────────────────────────
    const strangerPay = await buyPack(other)
    const afterStranger = await read(b.id, tokB)
    check('a pack bought by ANOTHER wallet finishes nothing here', strangerPay.status === 200 && afterStranger.steps[0].status === 'offered')
    const paid = await buyPack(account)
    check('the pay door took the payment (the double) and added 1,000 answers', paid.status === 200 && paid.body.status === 'paid' && paid.body.answers === 1000, `${paid.status} ${JSON.stringify(paid.body).slice(0, 160)}`)
    const b3 = await read(b.id, tokB)
    const done = (b3.steps[0].result ?? {}) as { detail?: string; paymentId?: string }
    check('the next poll finishes the step and the job, with no nudge from the browser', b3.steps[0].status === 'done' && b3.status === 'done' && typeof done.paymentId === 'string', `${b3.steps[0].status} ${b3.status}`)
    check('the step says so in words, and the job moved no trade value', done.detail === 'Paid. 1,000 answers were added to this wallet.' && (b3.valueUsd ?? null) === null, `${done.detail} ${b3.valueUsd}`)
    const row = await prisma.cryptoPayment.findUnique({ where: { id: done.paymentId ?? '' } })
    check('the row it counted is this wallet\'s own settled pack', !!row && row.payer === W.toLowerCase() && row.product === 'pack' && row.status === 'granted' && row.isInternal === true)

    // ── one payment, one step ─────────────────────────────────────────────
    const c1 = await read(c.id, tokC)
    const cNudge = await nudge(c.id, tokC, {})
    check('one payment finishes one step: the second job is still waiting to be paid', c1.steps[0].status === 'offered' && cNudge.status === 400 && (await fresh(c.id)).steps[0].status === 'offered')
    const paid2 = await buyPack(account)
    const cNudge2 = await nudge(c.id, tokC, {})
    const c2 = await fresh(c.id)
    const done2 = (c2.steps[0].result ?? {}) as { paymentId?: string }
    check('a second payment finishes it, counted by its own row', paid2.status === 200 && cNudge2.status === 200 && c2.steps[0].status === 'done' && c2.status === 'done' && !!done2.paymentId && done2.paymentId !== done.paymentId)
    const again = await nudge(c.id, tokC, {})
    check('a nudge on a finished step changes nothing', again.status === 200 && (await fresh(c.id)).status === 'done')

    // ── a pack from before the job is not the job's ───────────────────────
    const d = await make()
    await advanceJob(d, { balanceReader: holding(10.31) })
    const d1 = await fresh(d.id)
    check('a job made AFTER those payments is not finished by them', d1.steps[0].status === 'offered' && d1.status === 'waiting_signature', `${d1.steps[0].status} ${d1.status}`)

    // ── bought elsewhere while the swap was landing ───────────────────────
    const e = await make()
    const paid3 = await buyPack(account)
    // d is older and still open, so the oldest unpaid step takes the row first: finish d, then pay once more for e.
    await advanceJob(await fresh(d.id), { balanceReader: holding(0) })
    const d2 = await fresh(d.id)
    check('a pack bought on /pricing after the job was made finishes its step', paid3.status === 200 && d2.steps[0].status === 'done' && d2.status === 'done')
    await buyPack(account)
    await advanceJob(e, { balanceReader: holding(0) })
    const e1 = await fresh(e.id)
    check('a step never offered (the wallet reads as empty) is finished by its payment all the same, and never offered after', e1.steps[0].status === 'done' && e1.status === 'done' && e1.steps[0].artifact == null, `${e1.steps[0].status} ${e1.status}`)
    const ids = [b3, c2, d2, e1].map((j) => ((j.steps[0].result ?? {}) as { paymentId?: string }).paymentId)
    check('four finished steps, four different payments', new Set(ids).size === 4 && ids.every(Boolean), JSON.stringify(ids))
  } finally {
    // This run's own rows, and nothing else.
    for (const id of made) {
      await prisma.jobStep.deleteMany({ where: { jobId: id } })
      await prisma.job.deleteMany({ where: { id } })
    }
    for (const w of [W.toLowerCase(), other.address.toLowerCase()]) {
      await prisma.creditLedgerEntry.deleteMany({ where: { ownerAddress: w } })
      await prisma.cryptoPayment.deleteMany({ where: { payer: w } })
    }
    await prisma.$disconnect()
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
void main()
