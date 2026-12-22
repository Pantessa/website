// The TEST-database side of scripts/checkout-merchant-drive.mjs (the store owner's first run, 2026-12-21). Never run
// against production: it refuses any host but the TEST database's.
//   --owner              a fresh throwaway owner (an address nobody holds a key to) and a session cookie for it; prints
//                        one JSON line. The owner has NO store: the drive opens one through the dashboard.
//   --rows <owner>       what the dashboard made for that owner: the store, its links, its key rows, its deliveries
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
  const [cmd, a] = process.argv.slice(2)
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
  } else {
    console.error('usage: --owner | --rows <owner> | --clean <owner>')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(String(e).slice(0, 400))
  process.exit(1)
})
