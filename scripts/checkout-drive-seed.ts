// The TEST-database side of scripts/checkout-drive.mjs (Pantessa Checkout, 2026-12-18). Never run against production:
// it refuses any host but the TEST database's.
//   --seed <webhookUrl>      makes a throwaway owner with a secret API key and a merchant; prints them as one JSON line
//   --expire <orderId>       moves an order's expiry into the past
//   --clean <merchantId> <keyId>   removes the merchant, its orders and the key
import { existsSync, readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

if (!process.env.DATABASE_URL && existsSync('.env.local')) {
  const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
  if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
}
if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
  console.error('This seeds the TEST database only (ep-tiny-butterfly). DATABASE_URL points somewhere else.')
  process.exit(1)
}

async function main() {
  const { default: prisma } = await import('../lib/db')
  const { generateKey } = await import('../lib/api-key')
  const { mintWebhookSecret } = await import('../lib/checkout/webhook')
  const [cmd, a, b] = process.argv.slice(2)
  if (cmd === '--seed') {
    const owner = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const payout = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const key = generateKey()
    const row = await prisma.apiKey.create({ data: { ownerAddress: owner, label: 'checkout drive', hash: key.hash, prefix: key.prefix } })
    const webhookSecret = mintWebhookSecret()
    const merchantId = `cm_drive${Date.now().toString(36)}`
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner, name: 'Casa do Drive', payoutAddress: payout, webhookUrl: a || null, webhookSecret } })
    console.log(JSON.stringify({ merchantId, keyId: row.id, apiKey: key.secret, webhookSecret, payout, owner }))
  } else if (cmd === '--expire') {
    await prisma.checkoutOrder.update({ where: { id: a }, data: { expiresAt: new Date(Date.now() - 1000) } })
    console.log(JSON.stringify({ expired: a }))
  } else if (cmd === '--clean') {
    const orders = await prisma.checkoutOrder.deleteMany({ where: { merchantId: a } })
    await prisma.checkoutMerchant.deleteMany({ where: { id: a } })
    if (b) await prisma.apiKey.deleteMany({ where: { id: b } })
    console.log(JSON.stringify({ cleaned: a, orders: orders.count }))
  } else {
    console.error('usage: --seed <webhookUrl> | --expire <orderId> | --clean <merchantId> <keyId>')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
