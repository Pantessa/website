// The TEST-database side of scripts/checkout-drive.mjs (Pantessa Checkout, 2026-12-18). Never run against production:
// it refuses any host but the TEST database's.
//   --seed <webhookUrl> [quoteUrl]   (quoteUrl: where a pay link's price is asked)
//   --seed <webhookUrl>      makes a throwaway owner with a secret API key and a merchant; prints them as one JSON line
//   --expire <orderId>       moves an order's expiry into the past
//   --job <wallet> <orderId> makes a job whose only step is that order's pay step, already OFFERED to that wallet (the
//                            conversions "landed"); prints {"jobId","jobToken"}. An unfunded wallet cannot run a swap.
//   --accept-stocks <merchantId> on|off   the merchant's opt-in to receive shares as they are
//   --pause <merchantId> on|off           the store stops, or starts again, taking payments
//   --state <orderId> settling|failed     puts a drive order in a state the payment double never leaves it in, to look
//                                         at its screen (no payer and no pay key: upkeep leaves such a row alone)
//   --clean <merchantId> <keyId> [jobId,jobId]   removes the merchant, its orders, the key and those jobs
import { existsSync, readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

// The server's own settings, so a job made here is one the served build advances and its token is one it takes.
if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
  }
}
if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
  console.error('This seeds the TEST database only (ep-tiny-butterfly). DATABASE_URL points somewhere else.')
  process.exit(1)
}

async function main() {
  const { default: prisma } = await import('../lib/db')
  const { generateKey } = await import('../lib/api-key')
  const { mintWebhookSecret } = await import('../lib/checkout/webhook')
  const [cmd, a, b, c] = process.argv.slice(2)
  if (cmd === '--seed') {
    const owner = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const payout = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const key = generateKey()
    const row = await prisma.apiKey.create({ data: { ownerAddress: owner, label: 'checkout drive', hash: key.hash, prefix: key.prefix } })
    const webhookSecret = mintWebhookSecret()
    const merchantId = `cm_drive${Date.now().toString(36)}`
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner, name: 'Casa do Drive', payoutAddress: payout, webhookUrl: a || null, quoteUrl: b || null, webhookSecret } })
    console.log(JSON.stringify({ merchantId, keyId: row.id, apiKey: key.secret, webhookSecret, payout, owner }))
  } else if (cmd === '--expire') {
    await prisma.checkoutOrder.update({ where: { id: a }, data: { expiresAt: new Date(Date.now() - 1000) } })
    console.log(JSON.stringify({ expired: a }))
  } else if (cmd === '--job') {
    process.env.CREDITS_X402_FAKE = '1'
    const { createJob, advanceJob, getJobWithSteps } = await import('../lib/jobs-runner')
    const { ORDER_STEP_BUILDER, orderStepTitle } = await import('../lib/checkout/order-step')
    const { signJobToken } = await import('../lib/job-token')
    const title = orderStepTitle(b)
    const job = await createJob(a, { title, steps: [{ kind: 'sign' as const, builder: ORDER_STEP_BUILDER, title, params: { orderId: b } }] }, 'chat', { internal: true })
    // What the wallet "holds" is said here: the runner's affordability gate reads this instead of a chain.
    await advanceJob(job, { balanceReader: { native: async () => BigInt(0), erc20: async () => ({ balance: BigInt(1_000_000_000), decimals: 6, symbol: 'USDC' }) } })
    const now = await getJobWithSteps(job.id)
    if (now?.steps[0].status !== 'offered') throw new Error(`the seeded step is ${now?.steps[0].status}, not offered`)
    console.log(JSON.stringify({ jobId: job.id, jobToken: signJobToken(job.id, a) }))
  } else if (cmd === '--accept-stocks') {
    // The merchant's opt-in to receive shares as they are (lib/checkout/stock-direct), as its dashboard would set it.
    await prisma.checkoutMerchant.update({ where: { id: a }, data: { acceptStocks: b === 'on' } })
    console.log(JSON.stringify({ merchant: a, acceptStocks: b === 'on' }))
  } else if (cmd === '--pause') {
    // As the store's dashboard would: paused, an open order's pay page says so before a press.
    await prisma.checkoutMerchant.update({ where: { id: a }, data: { paused: b === 'on' } })
    console.log(JSON.stringify({ merchant: a, paused: b === 'on' }))
  } else if (cmd === '--state') {
    if (b !== 'settling' && b !== 'failed') throw new Error('state is settling or failed')
    const row = await prisma.checkoutOrder.findUnique({ where: { id: a } })
    if (!row?.isInternal || !row.merchantId.startsWith('cm_drive')) throw new Error('only a drive order can be moved')
    await prisma.checkoutOrder.update({ where: { id: a }, data: { status: b } })
    console.log(JSON.stringify({ order: a, status: b }))
  } else if (cmd === '--clean') {
    const jobs = (c ?? '').split(',').filter(Boolean)
    if (jobs.length) {
      await prisma.jobStep.deleteMany({ where: { jobId: { in: jobs } } })
      await prisma.job.deleteMany({ where: { id: { in: jobs } } })
    }
    const orders = await prisma.checkoutOrder.deleteMany({ where: { merchantId: a } })
    await prisma.checkoutPayLink.deleteMany({ where: { merchantId: a } })
    await prisma.checkoutMerchant.deleteMany({ where: { id: a } })
    if (b) await prisma.apiKey.deleteMany({ where: { id: b } })
    console.log(JSON.stringify({ cleaned: a, orders: orders.count }))
  } else {
    console.error('usage: --seed <webhookUrl> | --expire <orderId> | --job <wallet> <orderId> | --clean <merchantId> <keyId> [jobIds]')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
