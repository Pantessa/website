#!/usr/bin/env tsx
// Seed the FREE (non-gated) first-party Basenames MCP — `basenames-free` (repo
// Pantessa/free-mcps, service `basenames`, live at basenames-mcp.pantessa.com
// since 2026-12-16) — as a directory row with one mcp_endpoints child per
// TOOL, mirroring seed-lido-free.ts. priceUsd '0' = explicitly free.
//
// Tool names + param names below MIRROR the shipped zod schemas in
// free-mcps/services/basenames/lib/tools.ts — the planner sends tools/call
// arguments by these exact names. `user` / `address` is an 0x… address
// ($USER_ADDRESS); `name` is "nate" or "nate.base.eth".
//
// This service was born on pantessa.com: it has no yeetful.com host, so there
// is no old/new host pair for a grant or planGate to reconcile.
//
// source:'yeetful' keeps db:ingest/db:audit from pruning or diffing it.
// Idempotent: upserts by slug, replaces endpoints. Run AFTER the service is
// live:
//   DATABASE_URL=... npx tsx scripts/seed-basenames-free.ts
// Local-dev overlay without touching Neon:
//   FREE_BASENAMES_MCP_BASE=http://localhost:3280/mcp npx tsx scripts/seed-basenames-free.ts --print-extra-env
import { Prisma } from '@prisma/client'

type Param = {
  group: 'body'
  name: string
  type: string
  description: string
  required: boolean
}

const p = (name: string, type: string, description: string, required = false): Param => ({
  group: 'body',
  name,
  type,
  description,
  required,
})

const BASENAMES_BASE = process.env.FREE_BASENAMES_MCP_BASE ?? 'https://basenames-mcp.pantessa.com/mcp'

const nameP = p('name', 'string', 'The Base name, with or without the ending: "nate" or "nate.base.eth".', true)
const yearsP = p('years', 'number', 'Whole years to register for (default 1, at most 10).')

const SERVICE = {
  slug: 'basenames-free',
  name: 'Basenames (Free)',
  description:
    'Basenames on Base, free and non-gated: check whether name.base.eth is free and what it costs (live price in ETH, free names close to a taken one), resolve a name to its address, holder and expiry, read an address’s primary Base name (checked forwards), and a construction-only build_register that returns the ONE unsigned transaction the user signs to register a name for their own wallet and make it the wallet’s name. Never holds keys, never signs, never submits. Rate-limited. By Pantessa.',
  category: 'Identity',
  kind: 'data',
  priceUsd: '0',
  networks: ['Base'],
  websiteUrl: 'https://github.com/Pantessa/free-mcps',
  // callable:false like the sibling free rows — planner-driven via the
  // mcp_endpoints children below.
  callable: false,
  protocol: 'mcp',
  endpoint: BASENAMES_BASE,
  tags: ['identity', 'names', 'basenames', 'base', 'ens'],
  exampleQueries: ['is you.base.eth available?', 'register a base name for my wallet', "what's my base name?"],
  source: 'yeetful',
}

const TOOLS: Array<{ name: string; description: string; params: Param[]; featured?: boolean }> = [
  {
    name: 'check',
    featured: true,
    description:
      "Is name.base.eth free, and what does it cost? Reads Base live: whether the name is valid here (a to z, 0 to 9, single hyphens, 3 to 20 characters), whether it is available, and the price in ETH for the years asked. For a taken name: who holds it, when it expires, and a few free names close to it. Answers 'is nate.base.eth available?' / 'how much is a base name?'.",
    params: [nameP, yearsP],
  },
  {
    name: 'lookup',
    description: "Resolve name.base.eth on Base: the address it points at, the wallet that holds it, and its expiry. Answers 'who is nate.base.eth?' / 'when does my base name expire?'.",
    params: [nameP],
  },
  {
    name: 'primary_name',
    featured: true,
    description:
      "The Base name an address shows as its own, read from Base and checked forwards: a name is returned only when it points back at the same address. Answers 'what is my base name?' / 'does this wallet have a base name?'.",
    params: [p('address', 'string', 'EVM address (0x…). For the CONNECTED USER, pass "$USER_ADDRESS".', true)],
  },
  {
    name: 'build_register',
    description:
      "Prepare the ONE UNSIGNED transaction that registers name.base.eth on Base for the user's wallet: no commit step, no approval. It points the name at the wallet and, unless primary:false, makes it the wallet's own name. Availability, the live price and the wallet's ETH on Base are checked before building, and the transaction is dry-run on Base. It carries exactly the price in ETH. The user signs with their own wallet; this service never signs. The name always goes to the wallet that sends the transaction.",
    params: [
      p('user', 'string', 'The wallet that pays, sends the transaction and owns the name — pass "$USER_ADDRESS" for the connected user.', true),
      nameP,
      yearsP,
      p('primary', 'boolean', "Make it the wallet's primary name (default true)."),
    ],
  },
]

/** Print the local-dev env overlays derived from the SAME tool table (no DB). */
function printExtraEnv() {
  const rows = [{ ...SERVICE, gated: false }]
  const endpoints = TOOLS.map((t) => ({
    serverSlug: SERVICE.slug,
    serverName: SERVICE.name,
    method: 'POST',
    url: `${BASENAMES_BASE}/${t.name}`,
    description: t.description,
    priceUsd: '0',
    parameters: t.params,
    category: SERVICE.category,
    tags: SERVICE.tags,
    exampleQueries: SERVICE.exampleQueries,
  }))
  console.log(`EXTRA_MCP_ROWS='${JSON.stringify(rows)}'`)
  console.log(`EXTRA_MCP_ENDPOINTS='${JSON.stringify(endpoints)}'`)
}

async function main() {
  const { default: prisma } = await import('../lib/db')
  const server = await prisma.mcpServer.upsert({
    where: { slug: SERVICE.slug },
    create: { ...SERVICE, gated: false },
    update: { ...SERVICE, gated: false },
  })

  await prisma.mcpEndpoint.deleteMany({ where: { serverId: server.id } })
  await prisma.mcpEndpoint.createMany({
    data: TOOLS.map((t, i) => ({
      serverId: server.id,
      method: 'POST',
      url: `${BASENAMES_BASE}/${t.name}`,
      description: t.description,
      priceUsd: '0',
      scheme: 'exact',
      network: 'base',
      provider: 'Pantessa (free)',
      position: i,
      featured: t.featured === true,
      parameters: t.params.length ? (t.params as unknown as object) : Prisma.DbNull,
    })),
  })
  console.log(`✓ ${SERVICE.slug}: ${TOOLS.length} tool endpoints @ ${BASENAMES_BASE} (featured: check, primary_name)`)
  await prisma.$disconnect()
}

if (process.argv.includes('--print-extra-env')) {
  printExtraEnv()
} else {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
