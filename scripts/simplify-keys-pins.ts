// Squad simplify, lane keys (2026-12-18): one secret API key per account.
//   npx tsx scripts/simplify-keys-pins.ts                              source + pure pins, and the store against the TEST database
//   BASE=http://localhost:<port> npx tsx scripts/simplify-keys-pins.ts the served walk too (create, 409, roll, old key dead, older key alive)
// Every row this file makes is deleted before it ends. Nothing here moves money.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
const addr = () => `0x${randomBytes(20).toString('hex')}`

export async function simplifyKeysPins(check: Check): Promise<void> {
  // ── Pure rules ──
  const R = await import('../lib/api-keys-rules')
  check(
    'one key: no key creates, a key without rotate is refused, a key with rotate rolls',
    R.decideKeyPost(0, false) === 'create' && R.decideKeyPost(0, true) === 'create' && R.decideKeyPost(1, false) === 'exists' && R.decideKeyPost(3, true) === 'rotate',
  )
  const split = R.splitKeys([
    { id: 'a', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'c', createdAt: '2026-03-01T00:00:00Z' },
    { id: 'b', createdAt: '2026-02-01T00:00:00Z' },
  ])
  check('one key: the newest is the key, the rest are older keys, newest first', split.current?.id === 'c' && split.older.map((k) => k.id).join() === 'b,a')
  check('one key: no rows means no key and no older keys', R.splitKeys([]).current === null && R.splitKeys([]).older.length === 0)
  check('one key: the 409 words say how to roll and how to revoke', /rotate/.test(R.KEY_EXISTS_ERROR) && /revoke/i.test(R.KEY_EXISTS_ERROR) && !/—/.test(R.KEY_EXISTS_ERROR))

  // ── Sources ──
  const route = src('app/api/keys/route.ts')
  check(
    'POST /api/keys: one key per account (409 with words, rotate replaces), no per-owner key limit left',
    /status: 409/.test(route) && /KEY_EXISTS_ERROR/.test(route) && /rotate: body\.rotate === true/.test(route) && !/MAX_KEYS_PER_OWNER/.test(route) && /getSessionAddress\(\)/.test(route),
  )
  const idRoute = src('app/api/keys/[id]/route.ts')
  check('PATCH /api/keys/[id] still accepts perDayUsd and paused (the wire stays)', /'perDayUsd' in body/.test(idRoute) && /'paused' in body/.test(idRoute) && /export async function DELETE/.test(idRoute))
  const store = src('lib/api-keys-one.ts')
  check(
    'roll: one transaction, serialised per account, writes the new secret over the newest row (no row deleted)',
    /\$transaction/.test(store) && /pg_advisory_xact_lock/.test(store) && /orderBy: \{ createdAt: 'desc' \}/.test(store) && /tx\.apiKey\.update\(/.test(store) && !/\.delete\(/.test(store),
  )
  const bearer = src('lib/api-key.ts')
  check('Bearer auth still resolves any stored key by its hash (older keys keep working)', /findUnique\(\{ where: \{ hash: presented \} \}\)/.test(bearer))

  const panel = src('components/ApiKeysPanel.tsx')
  check(
    'keys card: Create secret key, Roll key behind a plain confirm, Older keys with Revoke only',
    /Create secret key/.test(panel) && /Roll key/.test(panel) && /Rolling makes a new key and stops this one now/.test(panel) && /Older keys/.test(panel) && /Revoke/.test(panel),
  )
  const uses = ['Make Checkout orders and pay links.', 'Read your account.', 'Let your agents record what they spend.']
  const at = uses.map((u) => panel.indexOf(u))
  check('keys card: says what the key does, in order (Checkout, read, agents)', at.every((i) => i > 0) && at[0] < at[1] && at[1] < at[2])
  check(
    'keys card: no per-key budget or pause controls, no label field, no "Mint"',
    !/method: 'PATCH'/.test(panel) && !/Daily budget \(USD\)|setBudget|togglePause/.test(panel) && !/placeholder="Label/.test(panel) && !/Mint key/.test(panel),
  )
  check('keys card: the new secret wears the accent, not the market green', /tint-border-accent-40/.test(panel) && !/emerald/.test(panel))

  const page = src('app/dashboard/keys/page.tsx')
  check(
    'keys page: titled "API key", one card, embed keys gone from it, #embed-keys sent to /dashboard/embeds',
    /dash__h1">API key</.test(page) && /<ApiKeysPanel orgId=\{activeOrgId\} \/>/.test(page) && !/EmbedsPanel|ConnectAgentCard/.test(page) && /'#embed-keys'/.test(page) && /'\/dashboard\/embeds#embed-keys'/.test(page),
  )
  const embeds = src('app/dashboard/embeds/page.tsx')
  check('embeds page holds the embed keys under the #embed-keys anchor (wallet scope only)', /id="embed-keys"/.test(embeds) && /<EmbedsPanel \/>/.test(embeds) && /!activeOrgId/.test(embeds) && !/\/dashboard\/keys#embed-keys/.test(embeds))
  check('/dashboard/agents redirects to /dashboard', /redirect\('\/dashboard'\)/.test(src('app/dashboard/agents/page.tsx')) && !/AgentsPanel/.test(src('app/dashboard/agents/page.tsx')))

  check('ConnectAgentCard and AgentsPanel are deleted', !existsSync('components/ConnectAgentCard.tsx') && !existsSync('components/AgentsPanel.tsx'))
  const { execSync } = await import('node:child_process')
  let users = ''
  try {
    users = execSync("grep -rlE \"ConnectAgentCard|components/AgentsPanel|agentSnippet\" app components lib --include=*.ts --include=*.tsx || true", { encoding: 'utf8' }).trim()
  } catch {
    users = 'grep failed'
  }
  check('nothing in app, components or lib uses ConnectAgentCard or AgentsPanel', users === '', users)

  // ── The store, against the database in .env.local (the TEST database) ──
  if (process.env.DATABASE_URL) await simplifyKeysDbPins(check)
  // ── The served walk, when a built server is named ──
  const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
  if (BASE && process.env.DATABASE_URL) await simplifyKeysServedPins(check, BASE)
}

/** mintOrRotateKey against the database: create, refuse, roll, and two creates at once make one key. */
export async function simplifyKeysDbPins(check: Check): Promise<void> {
  const prisma = (await import('../lib/db')).default
  const { mintOrRotateKey } = await import('../lib/api-keys-one')
  const { hashKey } = await import('../lib/api-key')
  const owner = addr()
  const racer = addr()
  try {
    const first = await mintOrRotateKey({ ownerAddress: owner, orgId: null, label: 'pin', rotate: false })
    const second = await mintOrRotateKey({ ownerAddress: owner, orgId: null, label: 'pin', rotate: false })
    check('store: the first create makes the key, the second is refused', first?.action === 'create' && /^yf_[0-9a-f]{64}$/.test(first.secret) && second === null)
    // A per-key budget and pause from an older page, then roll.
    await prisma.apiKey.update({ where: { id: first!.key.id }, data: { perDayUsd: 1, paused: true } })
    const rolled = await mintOrRotateKey({ ownerAddress: owner, orgId: null, label: 'pin', rotate: true })
    const row = await prisma.apiKey.findUnique({ where: { id: first!.key.id } })
    const oldGone = (await prisma.apiKey.findUnique({ where: { hash: hashKey(first!.secret) } })) === null
    check(
      'store: roll keeps the row (same id), writes a new secret, the old secret no longer resolves, budget and pause cleared',
      rolled?.action === 'rotate' && rolled.key.id === first!.key.id && rolled.secret !== first!.secret && row?.hash === hashKey(rolled.secret) && oldGone && row?.paused === false && row?.perDayUsd === null,
    )
    check('store: still one row for the account after a roll', (await prisma.apiKey.count({ where: { ownerAddress: owner } })) === 1)
    const both = await Promise.all([0, 1, 2].map(() => mintOrRotateKey({ ownerAddress: racer, orgId: null, label: 'race', rotate: false })))
    check('store: three creates at once make exactly one key', both.filter(Boolean).length === 1 && (await prisma.apiKey.count({ where: { ownerAddress: racer } })) === 1)
  } catch (e) {
    check('store: ran', false, e instanceof Error ? e.message : String(e))
  } finally {
    await prisma.apiKey.deleteMany({ where: { ownerAddress: { in: [owner, racer] } } }).catch(() => {})
  }
}

/** The served walk: a session minted with the server's SESSION_SECRET for a throwaway wallet. */
export async function simplifyKeysServedPins(check: Check, BASE: string): Promise<void> {
  let sessionSecret = process.env.SESSION_SECRET ?? ''
  if (!sessionSecret && existsSync('.env.local')) sessionSecret = (/^SESSION_SECRET=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  if (!sessionSecret) return check('keys (served): ran', false, 'no SESSION_SECRET to mint a session with')
  const { SignJWT } = await import('jose')
  const prisma = (await import('../lib/db')).default
  const { generateKey } = await import('../lib/api-key')
  const owner = addr()
  const token = await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(sessionSecret))
  const S = { cookie: `yf_session=${token}`, 'x-yf-internal-run': '1' }
  const post = async (body: unknown) => {
    const res = await fetch(`${BASE}/api/keys`, { method: 'POST', headers: { 'content-type': 'application/json', ...S }, body: JSON.stringify(body) })
    return { status: res.status, data: (await res.json().catch(() => ({}))) as { id?: string; secret?: string; error?: string; code?: string; rotated?: boolean } }
  }
  const bearerStatus = async (secret: string) => (await fetch(`${BASE}/api/grants`, { headers: { authorization: `Bearer ${secret}`, 'x-yf-internal-run': '1' } })).status
  try {
    const anon = await fetch(`${BASE}/api/keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    check('keys (served): no session, no key (401)', anon.status === 401, String(anon.status))
    const created = await post({ label: 'simplify pin' })
    check('keys (served): create answers 201 with the secret once', created.status === 201 && /^yf_[0-9a-f]{64}$/.test(created.data.secret ?? ''), `${created.status}`)
    const again = await post({ label: 'second' })
    check('keys (served): a second create is 409 with words', again.status === 409 && again.data.code === 'KEY_EXISTS' && /rotate/.test(again.data.error ?? ''), `${again.status} ${again.data.error}`)
    // An account from before one-key: an older extra key, made a day earlier.
    const extra = generateKey()
    await prisma.apiKey.create({ data: { ownerAddress: owner, orgId: null, label: 'older', hash: extra.hash, prefix: extra.prefix, createdAt: new Date(Date.now() - 86_400_000) } })
    const list = (await (await fetch(`${BASE}/api/keys`, { headers: S })).json()) as { id: string; prefix: string }[]
    check('keys (served): the list is newest first (the key, then the older key)', list.length === 2 && list[0].id === created.data.id && list[1].prefix === extra.prefix)
    const rolled = await post({ rotate: true })
    check('keys (served): rotate replaces the newest key (200, same id, new secret)', rolled.status === 200 && rolled.data.rotated === true && rolled.data.id === created.data.id && !!rolled.data.secret && rolled.data.secret !== created.data.secret, `${rolled.status}`)
    const [oldS, newS, extraS] = await Promise.all([bearerStatus(created.data.secret ?? ''), bearerStatus(rolled.data.secret ?? ''), bearerStatus(extra.secret)])
    check('keys (served): the rolled-away key no longer authenticates (401), the new one does', oldS === 401 && newS === 200, `old ${oldS} new ${newS}`)
    check('keys (served): an older extra key still authenticates until revoked', extraS === 200, String(extraS))
    // The page is prerendered under the dashboard's client shell, so (like /dashboard/users) Next serves the
    // redirect inside the payload and the browser's router follows it; a header redirect counts too.
    const agents = await fetch(`${BASE}/dashboard/agents`, { redirect: 'manual' })
    const agentsBody = agents.status === 200 ? await agents.text() : ''
    check(
      'keys (served): /dashboard/agents redirects to /dashboard',
      ([307, 308].includes(agents.status) && new URL(agents.headers.get('location') ?? '', BASE).pathname === '/dashboard') || /NEXT_REDIRECT;replace;\/dashboard;30[78];/.test(agentsBody),
      `${agents.status} ${agents.headers.get('location')}`,
    )
  } catch (e) {
    check('keys (served): ran', false, e instanceof Error ? e.message : String(e))
  } finally {
    await prisma.apiKey.deleteMany({ where: { ownerAddress: owner } }).catch(() => {})
    const left = await prisma.apiKey.count({ where: { ownerAddress: owner } }).catch(() => -1)
    check('keys (served): every row this walk made is gone', left === 0, String(left))
  }
}

// ── On its own ──
if (process.argv[1]?.endsWith('simplify-keys-pins.ts')) {
  if (!process.env.DATABASE_URL && existsSync('.env.local')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))
    if (m) process.env.DATABASE_URL = m[1].trim().replace(/^"|"$/g, '')
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra) => {
    if (ok) pass++
    else {
      fail++
      console.log(`  FAIL  ${name}${extra ? `  (${extra})` : ''}`)
    }
  }
  ;(async () => {
    await simplifyKeysPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    console.log(`\nsimplify keys pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served routes not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
