// The TEST-database side of scripts/checkout-change-drive.mjs (a held payout change, 2026-12-21). Never run against
// production: it refuses any host but the TEST database's.
//   --make             a fresh throwaway owner (an address nobody holds a key to), a session cookie for it, a store
//                      with one paid order, and a payout change WAITING on it. Prints one JSON line, with the cancel
//                      link's secret (a throwaway, for a change on a throwaway store).
//   --hold <owner>     another waiting change on that owner's store (the earlier one must be settled)
//   --rows <owner>     the store's payout address and its change record
//   --clean <owner>    removes the owner's store with its orders, change record and rate bucket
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
// Orders here are made in this process against the payment double, like the pins.
process.env.CREDITS_X402_FAKE = '1'
delete process.env.CREDITS_PAY_TO
delete process.env.CREDITS_PAY_TO_ARBITRUM

const hex = () => `0x${randomBytes(20).toString('hex')}`

async function main() {
  const { default: prisma } = await import('../lib/db')
  const C = await import('../lib/checkout/changes')
  const pay = await import('../lib/checkout/pay')
  const [cmd, a] = process.argv.slice(2)
  const owner = String(a ?? '').toLowerCase()
  const storeOf = async () => {
    if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new Error('an owner address is needed')
    const m = await pay.merchantOf(owner)
    if (!m) throw new Error('that owner has no store')
    return m
  }
  if (cmd === '--make') {
    const { SignJWT } = await import('jose')
    const fresh = hex()
    const cookie = await new SignJWT({ address: fresh }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(process.env.SESSION_SECRET!))
    const m = (await prisma.checkoutMerchant.create({ data: { id: `cm_drive${randomBytes(6).toString('hex')}`, owner: fresh, name: 'Casa da Espera', payoutAddress: hex(), webhookUrl: null, webhookSecret: `whsec_${randomBytes(12).toString('hex')}` } })) as unknown as import('../lib/checkout/pay').MerchantRow
    const made = await pay.createOrder(m, { amount: '40', currency: 'USD', successUrl: 'https://shop.example/done' }, true)
    if (!made.ok) throw new Error(made.error)
    await prisma.checkoutOrder.update({ where: { id: made.order.id }, data: { status: 'paid', paidAt: new Date(), payer: hex(), txHash: `0x${randomBytes(32).toString('hex')}` } })
    const change = await C.payoutChangeFor(m, hex())
    if (change.kind !== 'held') throw new Error(`expected a held change, got ${change.kind}`)
    console.log(JSON.stringify({ owner: fresh, cookie, store: m.id, pays: m.payoutAddress, to: change.held.pending.address, effectiveAt: change.held.pending.effectiveAt.toISOString(), token: change.held.token }))
  } else if (cmd === '--hold') {
    const m = await storeOf()
    const change = await C.payoutChangeFor(m, hex())
    if (change.kind !== 'held') throw new Error(`expected a held change, got ${change.kind}`)
    console.log(JSON.stringify({ pays: m.payoutAddress, to: change.held.pending.address, token: change.held.token }))
  } else if (cmd === '--rows') {
    const m = await storeOf()
    const changes = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT field, status, old_value, new_value, cancelled_via FROM checkout_merchant_changes WHERE merchant_id = $1 ORDER BY created_at`, m.id)
    console.log(JSON.stringify({ pays: m.payoutAddress, changes }))
  } else if (cmd === '--clean') {
    if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new Error('an owner address is needed')
    const stores = await prisma.checkoutMerchant.findMany({ where: { owner } })
    let changes = 0
    for (const s of stores) {
      changes += await prisma.$executeRawUnsafe(`DELETE FROM checkout_merchant_changes WHERE merchant_id = $1`, s.id).catch(() => 0)
      await prisma.$executeRawUnsafe(`DELETE FROM unsigned_turn_windows WHERE key = $1`, `cmc:${s.id}`).catch(() => 0)
    }
    const orders = await prisma.checkoutOrder.deleteMany({ where: { merchantId: { in: stores.map((s) => s.id) } } })
    const merchants = await prisma.checkoutMerchant.deleteMany({ where: { owner } })
    console.log(JSON.stringify({ cleaned: owner, merchants: merchants.count, orders: orders.count, changes }))
  } else {
    console.error('usage: --make | --hold <owner> | --rows <owner> | --clean <owner>')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(String(e).slice(0, 400))
  process.exit(1)
})
