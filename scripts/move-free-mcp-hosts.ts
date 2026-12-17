// Move the free MCPs' directory rows from *.yeetful.com to *.pantessa.com
// (lib/free-mcp-hosts). Rewrites only the host of mcp_servers.endpoint and
// mcp_endpoints.url; ids, slugs, tools and every other column stay.
//
//   DATABASE_URL=… npx tsx scripts/move-free-mcp-hosts.ts            # dry run: prints what would change
//   DATABASE_URL=… npx tsx scripts/move-free-mcp-hosts.ts --apply    # changes it, in one transaction
//   … --back                                                         # the reverse move (with or without --apply)
//
// Idempotent: a second run finds nothing to change. Prints the database host
// (never the URL) so the target is seen before anything is applied.
import { PrismaClient } from '@prisma/client'
import { FREE_MCP_HOST_WAS, movedFreeMcpUrl } from '../lib/free-mcp-hosts'

const apply = process.argv.includes('--apply')
const back = process.argv.includes('--back')

function moved(url: string): string {
  if (!back) return movedFreeMcpUrl(url)
  try {
    const u = new URL(url)
    const was = FREE_MCP_HOST_WAS[u.host.toLowerCase()]
    return was && u.protocol === 'https:' ? `https://${was}${url.slice(u.origin.length)}` : url
  } catch {
    return url
  }
}

async function main() {
  const dbHost = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? '').host
    } catch {
      return '(unreadable DATABASE_URL)'
    }
  })()
  console.log(`database host: ${dbHost}   mode: ${apply ? 'APPLY' : 'dry run'}${back ? ' (back to yeetful.com)' : ''}`)
  const prisma = new PrismaClient()
  try {
    const servers = (await prisma.mcpServer.findMany({ select: { id: true, slug: true, endpoint: true } }))
      .filter((s) => s.endpoint && moved(s.endpoint) !== s.endpoint)
      .map((s) => ({ id: s.id, slug: s.slug, from: s.endpoint!, to: moved(s.endpoint!) }))
    const endpoints = (await prisma.mcpEndpoint.findMany({ select: { id: true, url: true, serverId: true } }))
      .filter((e) => moved(e.url) !== e.url)
      .map((e) => ({ id: e.id, serverId: e.serverId, from: e.url, to: moved(e.url) }))

    for (const s of servers) console.log(`server   ${s.slug}: ${s.from} -> ${s.to}`)
    const perHost = new Map<string, number>()
    for (const e of endpoints) perHost.set(new URL(e.to).host, (perHost.get(new URL(e.to).host) ?? 0) + 1)
    for (const [host, n] of [...perHost].sort()) console.log(`endpoint ${n} url${n === 1 ? '' : 's'} -> ${host}`)
    console.log(`${servers.length} server row(s), ${endpoints.length} endpoint row(s) ${apply ? 'to change' : 'would change'}`)
    if (!apply || servers.length + endpoints.length === 0) return

    await prisma.$transaction([
      ...servers.map((s) => prisma.mcpServer.update({ where: { id: s.id }, data: { endpoint: s.to } })),
      ...endpoints.map((e) => prisma.mcpEndpoint.update({ where: { id: e.id }, data: { url: e.to } })),
    ])
    console.log('applied')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
