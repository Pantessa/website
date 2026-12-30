// The TEST-database side of scripts/checkout-merchant-drive.mjs (the store owner's first run, 2026-12-21). Never run
// against production: it refuses any host but the TEST database's.
//   --owner              a fresh throwaway owner (an address nobody holds a key to) and a session cookie for it; prints
//                        one JSON line. The owner has NO store: the drive opens one through the dashboard.
//   --rows <owner>       what the dashboard made for that owner: the store, its links, its key rows, its deliveries
//   --order <owner> <description>   an unpaid order of that owner's store with those words; prints its id
//   --share-paid <owner>            a PAID test order of that owner's store whose `received` is two share holdings
//                        (built by lib/checkout/stock-direct receivedOf); prints its id and its made-up transaction hash
//   --mail <owner> <orderId>        how often the paid email was tried, and when it may be tried again
//   --mail-due <owner> <orderId>    makes that next try due now (only when one is written down)
//   --clean <owner>      removes every store of that owner with its orders, links, delivery records and rate buckets,
//                        and the owner's API keys. Prints the counts.
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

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

const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v)

async function main() {
  const { default: prisma } = await import('../lib/db')
  const [cmd, a, b] = process.argv.slice(2)
  if (cmd === '--owner') {
    const { SignJWT } = await import('jose')
    const owner = `0x${randomBytes(20).toString('hex')}`
    const cookie = await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(process.env.SESSION_SECRET!))
    console.log(JSON.stringify({ owner, cookie }))
  } else if (cmd === '--rows' || cmd === '--clean') {
    const owner = String(a ?? '').toLowerCase()
    if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new Error('an owner address is needed')
    const stores = await prisma.checkoutMerchant.findMany({ where: { owner } })
    const ids = stores.map((m) => m.id)
    if (cmd === '--rows') {
      const links = await prisma.checkoutPayLink.findMany({ where: { merchantId: { in: ids } } })
      const keys = await prisma.apiKey.findMany({ where: { ownerAddress: owner }, select: { id: true, prefix: true } })
      const deliveries = ids.length ? await prisma.$queryRawUnsafe(`SELECT * FROM checkout_webhook_deliveries WHERE merchant_id = ANY($1::text[]) ORDER BY id`, ids) : []
      console.log(JSON.stringify({ stores: stores.map((m) => ({ id: m.id, name: m.name, payoutAddress: m.payoutAddress, webhookUrl: m.webhookUrl, webhookSecret: m.webhookSecret })), links, keys, deliveries }, big))
    } else {
      let deliveries = 0
      let buckets = 0
      for (const id of ids) {
        deliveries += await prisma.$executeRawUnsafe(`DELETE FROM checkout_webhook_deliveries WHERE merchant_id = $1`, id).catch(() => 0)
        buckets += await prisma.$executeRawUnsafe(`DELETE FROM unsigned_turn_windows WHERE key IN ($1, $2)`, `cwt:${id}`, `cwr:${id}`).catch(() => 0)
      }
      const orders = await prisma.checkoutOrder.deleteMany({ where: { merchantId: { in: ids } } })
      const links = await prisma.checkoutPayLink.deleteMany({ where: { merchantId: { in: ids } } })
      const merchants = await prisma.checkoutMerchant.deleteMany({ where: { owner } })
      const keys = await prisma.apiKey.deleteMany({ where: { ownerAddress: owner } })
      console.log(JSON.stringify({ cleaned: owner, merchants: merchants.count, orders: orders.count, links: links.count, keys: keys.count, deliveries, buckets }))
    }
  } else if (cmd === '--share-paid') {
    // An order paid in shares, as the stock route leaves one: `received` is built by the real builder from a quote of
    // two holdings. Nothing was sent anywhere: the transaction hash is random and the token contracts are placeholders.
    const store = await prisma.checkoutMerchant.findFirst({ where: { owner: String(a ?? '').toLowerCase() } })
    if (!store) throw new Error('an owner with a store is needed')
    const { receivedOf } = await import('../lib/checkout/stock-direct')
    const txHash = `0x${randomBytes(32).toString('hex')}`
    const leg = (symbol: string, n: number, atoms: string, priceUsd: number, usd: number) => ({ symbol, token: `0x${String(n).repeat(40)}`, decimals: 18, atoms, priceUsd, priceAsOf: Date.now() - 60_000, feed: 'the drive', usd })
    const received = receivedOf({ legs: [leg('AAPL', 1, '123400000000000000', 178.61, 22.04), leg('SPY', 2, '31250000000000000', 670.72, 20.96)] }, txHash)
    const o = await prisma.checkoutOrder.create({ data: { id: `co_${randomBytes(12).toString('hex')}`, merchantId: store.id, payoutAddress: store.payoutAddress, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '43000000', displayCurrency: 'USD', displayAmount: '43.00', description: 'Two nights in May (QA drive)', successUrl: 'https://shop.example/done', expiresAt: new Date(Date.now() + 900_000), status: 'paid', paidAt: new Date(), payer: `0x${'0'.repeat(39)}1`, txHash, received: JSON.parse(JSON.stringify(received)), isInternal: true } })
    console.log(JSON.stringify({ id: o.id, txHash }))
  } else if (cmd === '--order' || cmd === '--mail' || cmd === '--mail-due') {
    const store = await prisma.checkoutMerchant.findFirst({ where: { owner: String(a ?? '').toLowerCase() } })
    if (!store || !b) throw new Error('an owner with a store, and a second word, are needed')
    if (cmd === '--order') {
      const o = await prisma.checkoutOrder.create({ data: { id: `co_${randomBytes(12).toString('hex')}`, merchantId: store.id, payoutAddress: store.payoutAddress, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '7000000', displayCurrency: 'USD', displayAmount: '7.00', description: b, successUrl: 'https://shop.example/done', expiresAt: new Date(Date.now() + 900_000), isInternal: true } })
      console.log(JSON.stringify({ id: o.id }))
    } else {
      const where = { id: b, merchantId: store.id }
      if (cmd === '--mail-due') await prisma.checkoutOrder.updateMany({ where: { ...where, paidMailRetryAt: { not: null } }, data: { paidMailRetryAt: new Date(Date.now() - 1000) } })
      const o = await prisma.checkoutOrder.findFirstOrThrow({ where, select: { paidMailTries: true, paidMailRetryAt: true } })
      console.log(JSON.stringify({ tries: o.paidMailTries, retryAt: o.paidMailRetryAt }))
    }
  } else {
    console.error('usage: --owner | --rows <owner> | --order <owner> <description> | --share-paid <owner> | --mail[-due] <owner> <orderId> | --clean <owner>')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(String(e).slice(0, 400))
  process.exit(1)
})
