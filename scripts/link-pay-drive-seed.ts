// The TEST-database side of scripts/link-pay-drive.mjs (the ways to pay on a link landing, 2026-12-18). Never run
// against production: it refuses any host but the TEST database's.
//   --seed            makes the drive's links (house links, stamped internal); prints {"buy":[...],"outbound":"..."}
//   --clean a,b,c     removes those links and their funnel events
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
  } else {
    console.error('usage: --seed | --clean a,b,c')
    process.exit(1)
  }
  await prisma.$disconnect()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
