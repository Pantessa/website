// The server's side of scripts/stocks-drive.mjs (squad stocks, 2026-12-29). Never run against production: the two
// commands that touch a database refuse any host but the TEST database's.
//   --samples                    the server's own samples (lib/checkout/samples.ts), as one JSON line: both paid events,
//                                the sample store, the fixed signed delivery with its secret and its time, and the
//                                share-paid event signed again at this minute. No database is read.
//   --event <owner> <orderId>    the `checkout.order.paid` request of one PAID order of that owner's store, built by the
//                                builders the server sends with (lib/checkout/spec paidEvent, lib/checkout/webhook
//                                buildDelivery) from the order's own row, signed with the store's webhook secret at this
//                                minute. Prints the body and the headers. The secret itself is not printed.
//   --usdc-paid <owner>          a PAID test order of that owner's store, paid in USDC after a sale was started (the
//                                receipt of "sold for USDC in the buyer's own wallet"). Nothing was sent anywhere: the
//                                transaction hash is random, and the row is marked as already emailed and delivered, so
//                                reading it tells nobody. Prints its id.
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
  }
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2)
  if (cmd === '--samples') {
    const s = await import('../lib/checkout/samples')
    const fixed = s.sampleDelivery()
    const fixedAt = Number(/^t=(\d+),/.exec(fixed.headers['x-pantessa-signature'] ?? '')?.[1] ?? 0)
    console.log(JSON.stringify({ secret: s.SAMPLE_WEBHOOK_SECRET, usdcEvent: s.sampleUsdcPaidEvent(), sharesEvent: s.sampleSharesPaidEvent(), store: s.sampleStore(), fixed, fixedAt, fresh: s.sampleDelivery(s.sampleSharesPaidEvent(), s.SAMPLE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)) }))
    return
  }
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
    console.error('This reads and seeds the TEST database only (ep-tiny-butterfly). DATABASE_URL points somewhere else.')
    process.exit(1)
  }
  const { default: prisma } = await import('../lib/db')
  const store = await prisma.checkoutMerchant.findFirst({ where: { owner: String(a ?? '').toLowerCase() } })
  if (!store) throw new Error('an owner with a store is needed')
  if (cmd === '--event') {
    const { paidEvent } = await import('../lib/checkout/spec')
    const { buildDelivery } = await import('../lib/checkout/webhook')
    const { findOrder } = await import('../lib/checkout/pay')
    const o = await findOrder(String(b ?? ''))
    if (!o || o.merchantId !== store.id || o.status !== 'paid') throw new Error('a paid order of that store is needed')
    console.log(JSON.stringify(buildDelivery(store.webhookSecret, paidEvent(o), Math.floor(Date.now() / 1000))))
  } else if (cmd === '--usdc-paid') {
    const o = await prisma.checkoutOrder.create({ data: { id: `co_${randomBytes(12).toString('hex')}`, merchantId: store.id, payoutAddress: store.payoutAddress, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '49000000', displayCurrency: 'USD', displayAmount: '49.00', description: 'Two tickets (QA drive)', successUrl: 'https://shop.example/done', expiresAt: new Date(Date.now() + 900_000), status: 'paid', paidAt: new Date(), fundingAt: new Date(), paidMailAt: new Date(), payer: `0x${'0'.repeat(39)}1`, txHash: `0x${randomBytes(32).toString('hex')}`, webhookDeliveredAt: new Date(), isInternal: true } })
    console.log(JSON.stringify({ id: o.id }))
  } else {
    console.error('usage: --samples | --event <owner> <orderId> | --usdc-paid <owner>')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(String(e).slice(0, 400))
  process.exit(1)
})
