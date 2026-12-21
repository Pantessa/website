// The TEST-database side of scripts/link-pay-drive.mjs (the ways to pay on a link landing, 2026-12-18). Never run
// against production: it refuses any host but the TEST database's.
//   --seed            makes the drive's links (house links, stamped internal); prints {"buy":[...],"outbound":"..."}
//   --clean a,b,c     removes those links and their funnel events
// A store's PAY LINK (/pay/l/<id>, lib/checkout/links), for the same drive's second part:
//   --seed-pay [quoteUrl]            two throwaway stores (one paused) and their links, all stamped internal;
//                                    prints {"store","paused","webhookSecret","links":{fixed,euro,quote,quoteMany,closed,low,high,paused}}
//   --accept-stocks <storeId> on|off the store's opt-in to receive shares as they are
//   --pause <storeId> on|off
//   --paid <orderId>                 marks an order of one of these stores paid, as a settled payment would
//   --orders <storeId>               how many orders the store has
//   --clean-pay a,b                  removes those stores, their links and their orders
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

async function main() {
  const { default: prisma } = await import('../lib/db')
  const { outboundToThirdParty } = await import('../lib/content-origin')
  const [cmd, a] = process.argv.slice(2)
  if (cmd === '--seed') {
    const mk = async (ask: string) => {
      const id = `lwd${randomBytes(5).toString('hex')}`
      await prisma.intentLink.create({ data: { id, ask, isInternal: true, outboundThirdParty: outboundToThirdParty(ask).outbound } })
      return id
    }
    const buy: string[] = []
    for (let i = 0; i < 7; i++) buy.push(await mk('Buy $50 of ETH on Base'))
    const outbound = await mk('Buy $50 of ETH on Base and send it to 0x000000000000000000000000000000000000dEaD')
    console.log(JSON.stringify({ buy, outbound }))
  } else if (cmd === '--clean') {
    const ids = (a ?? '').split(',').filter((s) => /^lwd[0-9a-f]{10}$/.test(s))
    const events = ids.length ? await prisma.intentLinkEvent.deleteMany({ where: { slug: { in: ids } } }) : { count: 0 }
    const links = ids.length ? await prisma.intentLink.deleteMany({ where: { id: { in: ids } } }) : { count: 0 }
    console.log(JSON.stringify({ links: links.count, events: events.count }))
  } else if (cmd === '--seed-pay') {
    const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts')
    const { mintWebhookSecret } = await import('../lib/checkout/webhook')
    const wallet = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const webhookSecret = mintWebhookSecret()
    const stamp = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`
    const store = `cm_lpd${stamp}a`
    const paused = `cm_lpd${stamp}b`
    await prisma.checkoutMerchant.create({ data: { id: store, owner: wallet(), name: 'Casa do Link', payoutAddress: wallet(), quoteUrl: a || null, webhookSecret } })
    await prisma.checkoutMerchant.create({ data: { id: paused, owner: wallet(), name: 'Loja Parada', payoutAddress: wallet(), webhookSecret: mintWebhookSecret(), paused: true } })
    const done = 'https://shop.example/done'
    const mk = async (merchantId: string, over: Record<string, unknown>) => {
      const id = `pl_${randomBytes(8).toString('hex')}`
      await prisma.checkoutPayLink.create({ data: { id, merchantId, title: 'Stay 12 to 15 March, 2 guests', successUrl: done, isInternal: true, ...over } })
      return id
    }
    const links = {
      fixed: await mk(store, { amount: '400.00', currency: 'USD', params: { email: 'link-secret@example.com', checkIn: '2027-03-12' } }),
      euro: await mk(store, { title: 'Deposit for the long stay', amount: '250.00', currency: 'EUR', once: false }),
      quote: await mk(store, { params: { checkIn: '2027-03-12', guests: 2 } }),
      quoteMany: await mk(store, { title: 'A night, priced on the day', once: false }),
      closed: await mk(store, { title: 'Surf lesson, Saturday', amount: '35.00', currency: 'USD', active: false }),
      low: await mk(store, { title: 'A postcard', amount: '0.50', currency: 'USD' }),
      high: await mk(store, { title: 'The whole house for a year', amount: '60000.00', currency: 'USD' }),
      paused: await mk(paused, { title: 'Dinner for two', amount: '20.00', currency: 'USD' }),
    }
    console.log(JSON.stringify({ store, paused, webhookSecret, links }))
  } else if (cmd === '--accept-stocks' || cmd === '--pause') {
    if (!/^cm_lpd[a-z0-9]+$/.test(a ?? '')) throw new Error('not one of this drive\'s stores')
    const on = process.argv[4] === 'on'
    await prisma.checkoutMerchant.update({ where: { id: a }, data: cmd === '--pause' ? { paused: on } : { acceptStocks: on } })
    console.log(JSON.stringify({ store: a, [cmd === '--pause' ? 'paused' : 'acceptStocks']: on }))
  } else if (cmd === '--paid') {
    const order = await prisma.checkoutOrder.findUnique({ where: { id: a ?? '' } })
    if (!order || !/^cm_lpd[a-z0-9]+$/.test(order.merchantId) || !order.isInternal) throw new Error('not an order of this drive\'s stores')
    await prisma.checkoutOrder.update({ where: { id: order.id }, data: { status: 'paid', paidAt: new Date(), payer: `0x${'0'.repeat(39)}1`, txHash: `0x${randomBytes(32).toString('hex')}`, webhookDeliveredAt: new Date() } })
    console.log(JSON.stringify({ paid: order.id }))
  } else if (cmd === '--orders') {
    if (!/^cm_lpd[a-z0-9]+$/.test(a ?? '')) throw new Error('not one of this drive\'s stores')
    console.log(JSON.stringify({ orders: await prisma.checkoutOrder.count({ where: { merchantId: a } }) }))
  } else if (cmd === '--clean-pay') {
    const ids = (a ?? '').split(',').filter((s) => /^cm_lpd[a-z0-9]+$/.test(s))
    const orders = ids.length ? await prisma.checkoutOrder.deleteMany({ where: { merchantId: { in: ids } } }) : { count: 0 }
    const links = ids.length ? await prisma.checkoutPayLink.deleteMany({ where: { merchantId: { in: ids } } }) : { count: 0 }
    const stores = ids.length ? await prisma.checkoutMerchant.deleteMany({ where: { id: { in: ids } } }) : { count: 0 }
    console.log(JSON.stringify({ stores: stores.count, links: links.count, orders: orders.count }))
  } else {
    console.error('usage: --seed | --clean a,b,c | --seed-pay [quoteUrl] | --accept-stocks <store> on|off | --pause <store> on|off | --paid <order> | --clean-pay a,b')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
