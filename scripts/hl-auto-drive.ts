// A local drive of Hyperliquid auto trades (squad hyper, lane `auto`): arm
// real rules through the real HTTP API for a THROWAWAY wallet, so the panel
// and the cron sweep can be looked at with rows that went through the real
// arm path. Practice mode only; it refuses a server that says `live`.
//
//   BASE=http://localhost:4843 npx tsx scripts/hl-auto-drive.ts up   <dir>
//   BASE=http://localhost:4843 npx tsx scripts/hl-auto-drive.ts brakes <dir>
//   BASE=http://localhost:4843 npx tsx scripts/hl-auto-drive.ts down <dir>
//
// `brakes` (after `up`) presses the owner's brakes over HTTP: a pause sent
// with another site's Origin is refused, "Pause all" pauses every watching
// rule in one call, and one rule is resumed by hand.
//
// `up` makes a fresh key, writes it to <dir>/.env.local as PRIVATE_KEY (run
// scripts/apps-page-shot.mjs from <dir> and it signs in as this wallet
// instead of the repo's burner), signs in with SIWE, writes one delegation
// row that names an agent nobody approved (TEST database only: the venue has
// never heard of this wallet, and the stored key does not decrypt), and arms
// three rules by signing each rule's own text with the throwaway key.
// `down` removes every row that wallet has. Nothing is signed for the venue
// and nothing is sent to it. Every request carries x-yf-internal-run.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'
import { hlAutoConsentText, hlAutoDefaultExpiry, type HlAutoMode, type HlAutoNetwork, type HlAutoTerms } from '../lib/hl-auto'

const BASE = process.env.BASE ?? 'http://localhost:4843'
const HDR = { 'x-yf-internal-run': '1' }
const [, , cmd, dir] = process.argv

function testDb() {
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  const url = env.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^"|"$/g, '') ?? ''
  let host = ''
  try {
    host = new URL(url).host
  } catch {
    /* refused below */
  }
  if (!/^ep-tiny-butterfly/.test(host)) throw new Error('hl-auto drive: DATABASE_URL is not the TEST database. Refusing to run.')
  process.env.DATABASE_URL = url
}

function cookie(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = c.match(new RegExp(`^${name}=([^;]+)`))
    if (m) return m[1]
  }
  return null
}

async function signIn(account: ReturnType<typeof privateKeyToAccount>): Promise<string> {
  const n = await fetch(`${BASE}/api/auth/nonce`, { headers: HDR })
  const nonceCookie = cookie(n, 'yf_siwe_nonce')
  const { nonce } = (await n.json()) as { nonce: string }
  const message = createSiweMessage({ address: account.address, chainId: 8453, domain: new URL(BASE).host, nonce, uri: BASE, version: '1' })
  const signature = await account.signMessage({ message })
  const v = await fetch(`${BASE}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...HDR, ...(nonceCookie ? { cookie: `yf_siwe_nonce=${nonceCookie}` } : {}) },
    body: JSON.stringify({ message, signature }),
  })
  const session = cookie(v, 'yf_session')
  if (!session) throw new Error(`SIWE sign-in failed (${v.status})`)
  return session
}

async function main() {
  if ((cmd !== 'up' && cmd !== 'down' && cmd !== 'brakes') || !dir) throw new Error('usage: tsx scripts/hl-auto-drive.ts up|brakes|down <dir>')
  testDb()
  const { default: prisma } = await import('../lib/db')
  const envFile = join(dir, '.env.local')

  if (cmd === 'down') {
    const pk = readFileSync(envFile, 'utf8').match(/^PRIVATE_KEY=(.*)$/m)?.[1]?.trim() as `0x${string}`
    const w = privateKeyToAccount(pk).address.toLowerCase()
    const out = {
      runs: (await prisma.hlAutoRun.deleteMany({ where: { wallet: w } })).count,
      rules: (await prisma.hlAutoRule.deleteMany({ where: { wallet: w } })).count,
      bell: (await prisma.alertNotification.deleteMany({ where: { owner: w } })).count,
      delegations: (await prisma.hlGuardianDelegation.deleteMany({ where: { wallet: w } })).count,
      arrivals: (await prisma.walletArrival.deleteMany({ where: { address: w } })).count,
      chats: (await prisma.chat.deleteMany({ where: { ownerAddress: w } })).count, // messages cascade
      // What the app itself logs for any wallet a page is opened as.
      workingSets: (await prisma.walletWorkingSet.deleteMany({ where: { ownerAddress: w } })).count,
      askFailures: (await prisma.askFailure.deleteMany({ where: { wallet: w } })).count,
      visitorEvents: (await prisma.visitorEvent.deleteMany({ where: { wallet: w } })).count,
      // The owner's own rate window (pause, delete, pause all).
      windows: await prisma.$executeRaw`DELETE FROM unsigned_turn_windows WHERE key = ${`ha:w:${w}`}`,
    }
    console.log(`removed for ${w.slice(0, 8)}...: ${JSON.stringify(out)}`)
    await prisma.$disconnect()
    return
  }

  if (cmd === 'brakes') {
    const pk = readFileSync(envFile, 'utf8').match(/^PRIVATE_KEY=(.*)$/m)?.[1]?.trim() as `0x${string}`
    const owner = privateKeyToAccount(pk)
    const auth = { 'content-type': 'application/json', cookie: `yf_session=${await signIn(owner)}`, ...HDR }
    const list = async () => ((await (await fetch(`${BASE}/api/hl/auto`, { headers: auth })).json()) as { rules: { id: string; status: string }[] }).rules
    const rules = await list()
    const watching = rules.filter((r) => r.status === 'armed')
    if (!watching.length) throw new Error('hl-auto drive: no watching rule. Run `up` first.')
    const foreign = await fetch(`${BASE}/api/hl/auto/${watching[0].id}`, { method: 'PATCH', headers: { ...auth, origin: 'https://example.com' }, body: JSON.stringify({ paused: true }) })
    console.log(`pause sent with another site's Origin -> ${foreign.status}`)
    const foreignAll = await fetch(`${BASE}/api/hl/auto/pause-all`, { method: 'POST', headers: { ...auth, 'sec-fetch-site': 'cross-site' }, body: '{}' })
    console.log(`pause all sent cross-site -> ${foreignAll.status}`)
    const noSession = await fetch(`${BASE}/api/hl/auto/pause-all`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: '{}' })
    console.log(`pause all with no session -> ${noSession.status}`)
    const all = await fetch(`${BASE}/api/hl/auto/pause-all`, { method: 'POST', headers: auth, body: '{}' })
    console.log(`pause all -> ${all.status} ${JSON.stringify(await all.json())}; states now: ${(await list()).map((r) => r.status).join(', ')}`)
    const resume = await fetch(`${BASE}/api/hl/auto/${watching[0].id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ paused: false }) })
    console.log(`resume one by hand -> ${resume.status}; states now: ${(await list()).map((r) => r.status).join(', ')}`)
    await prisma.$disconnect()
    return
  }

  const key = generatePrivateKey()
  const account = privateKeyToAccount(key)
  const w = account.address.toLowerCase()
  mkdirSync(dir, { recursive: true })
  writeFileSync(envFile, `PRIVATE_KEY=${key}\n`)
  const session = await signIn(account)
  const auth = { 'content-type': 'application/json', cookie: `yf_session=${session}`, ...HDR }

  const facts = (await (await fetch(`${BASE}/api/hl/auto`, { headers: auth })).json()) as { mode: HlAutoMode; network: HlAutoNetwork; rules: unknown[] }
  if (facts.mode !== 'practice') throw new Error('hl-auto drive: the server is not in practice mode. Refusing.')
  console.log(`signed in as throwaway ${w.slice(0, 8)}..., mode ${facts.mode}, ${facts.rules.length} rules`)

  const arm = async (terms: HlAutoTerms) => {
    const checked = (await (await fetch(`${BASE}/api/hl/auto/check`, { method: 'POST', headers: auth, body: JSON.stringify({ terms }) })).json()) as { ok: boolean; terms?: HlAutoTerms; error?: string; markPx?: number }
    type Body = { rule?: { id: string; sentence: string }; error?: string; code?: string }
    if (!checked.ok || !checked.terms) return { status: 0, body: { error: `check: ${checked.error}` } as Body, markPx: checked.markPx }
    const issuedAt = Date.now()
    const expiresAt = hlAutoDefaultExpiry(checked.terms, issuedAt)
    const nonce = generatePrivateKey().slice(2, 34)
    const signature = await account.signMessage({ message: hlAutoConsentText({ wallet: w, network: facts.network, mode: facts.mode, terms: checked.terms, issuedAt, expiresAt, nonce }) })
    const res = await fetch(`${BASE}/api/hl/auto`, { method: 'POST', headers: auth, body: JSON.stringify({ terms: checked.terms, mode: facts.mode, issuedAt, expiresAt, nonce, signature }) })
    return { status: res.status, body: (await res.json()) as Body, markPx: checked.markPx }
  }

  const eth: HlAutoTerms = { kind: 'price', coin: 'ETH', side: 'long', usd: 50, leverage: null, direction: 'falls', triggerPx: 1300, period: null, times: 1, stopPct: null }
  const before = await arm(eth)
  console.log(`arm with no approved agent → ${before.status} ${before.body.code ?? before.body.error ?? ''}`)

  await prisma.hlGuardianDelegation.create({
    data: {
      wallet: w,
      agentAddress: privateKeyToAccount(generatePrivateKey()).address.toLowerCase(),
      agentKeyEnc: 'v1:drive:never:approved', // does not decrypt: this agent can sign nothing
      hlChain: facts.network,
      status: 'active',
      nonce: BigInt(Date.now()),
      sigChainId: 1,
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  })

  const mark = before.markPx ?? 0
  const rules: HlAutoTerms[] = [
    { ...eth, triggerPx: mark ? Math.round(mark * 0.9) : 1300 },
    { kind: 'schedule', coin: 'HYPE', side: 'long', usd: 20, leverage: null, direction: null, triggerPx: null, period: 'day', times: 7, stopPct: null },
    { kind: 'price', coin: 'BTC', side: 'short', usd: 100, leverage: 3, direction: 'rises', triggerPx: 0, period: null, times: 1, stopPct: 10 },
  ]
  for (const t of rules) {
    if (t.coin === 'BTC') {
      const c = (await (await fetch(`${BASE}/api/hl/auto/check`, { method: 'POST', headers: auth, body: JSON.stringify({ terms: { ...t, triggerPx: 10_000_000 } }) })).json()) as { markPx?: number }
      t.triggerPx = Math.round((c.markPx ?? 50_000) * 1.1)
    }
    const r = await arm(t)
    console.log(`arm → ${r.status} ${r.body.rule?.sentence ?? r.body.error}`)
    if (t.coin === 'BTC' && r.body.rule) {
      const p = await fetch(`${BASE}/api/hl/auto/${r.body.rule.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ paused: true }) })
      console.log(`pause → ${p.status}`)
    }
  }
  const stranger = await fetch(`${BASE}/api/hl/auto`, { headers: HDR })
  console.log(`list with no session → ${stranger.status}`)
  await prisma.$disconnect()
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
