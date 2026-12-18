// Squad simplify, lane dash (2026-12-18): the settings rail and the two-sided overview.
//   npx tsx scripts/simplify-dash-pins.ts                         source + pure pins, and the stats blocks against the TEST database
//   BASE=http://localhost:<port> npx tsx scripts/simplify-dash-pins.ts   the served stats route and the redirects too
// Nothing here moves money. The fixture rows it writes (a merchant and three orders on a throwaway wallet) are removed.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
const wallet = () => `0x${randomBytes(20).toString('hex')}`
const ADMIN = '0x5EaaBd731d2Bc0490C2D47e41858e9b0629455a0'

export async function simplifyDashPins(check: Check): Promise<void> {
  // ── The rail ──
  const SB = await import('../components/DashboardSidebar')
  const labels = (xs: readonly { label: string }[]) => xs.map((s) => s.label).join(' · ')
  check(
    'dash rail: the order is Overview · Checkout · API key · Usage · Activity · iPhone app · Docs',
    labels(SB.DASH_SECTIONS) === 'Overview · Checkout · API key · Usage · Activity · iPhone app · Docs',
    labels(SB.DASH_SECTIONS),
  )
  check(
    'dash rail: "More" holds Embeds · Guardian · Customize page · Organization · Pricing, and nothing else',
    labels(SB.MORE_SECTIONS) === 'Embeds · Guardian · Customize page · Organization · Pricing',
    labels(SB.MORE_SECTIONS),
  )
  check(
    'dash rail: Agents and Chat are not rail rows; Chat is the phone drawer\'s row only (the mobile nav passes withChat, the desktop rail does not)',
    !SB.sectionsFor(null).some((s) => s.href === '/dashboard/agents' || s.href === '/chat') &&
      SB.CHAT_SECTION.href === '/chat' &&
      src('components/DashboardMobileNav.tsx').includes('onNavigate={() => setOpen(false)} withChat />') &&
      !/withChat/.test(src('app/dashboard/dashboard-shell.tsx')),
  )
  check(
    'dash rail: the labels the bar shows follow the rows (API key singular; a More page names itself; an admin child still lights alone)',
    SB.currentSectionLabel('/dashboard/keys') === 'API key' &&
      SB.currentSectionLabel('/dashboard/guardian') === 'Guardian' &&
      SB.currentSectionLabel('/dashboard/checkout') === 'Checkout' &&
      SB.activeSectionHref('/dashboard/admin/desk', ADMIN) === '/dashboard/admin/desk' &&
      SB.activeSectionHref('/dashboard', null) === '/dashboard',
  )
  check(
    'dash rail: More opens only when the page is inside it',
    !SB.isInMore('/dashboard', null) && !SB.isInMore('/dashboard/keys', null) && SB.isInMore('/dashboard/embeds', null) && SB.isInMore('/dashboard/org', null) && SB.isInMore('/pricing', null),
  )
  const render = (pathname: string, address: string | null, withChat = false) =>
    renderToStaticMarkup(createElement(SB.default, { pathname, address, withChat }))
  const closed = render('/dashboard', null)
  const open = render('/dashboard/guardian', null)
  const tag = (html: string, href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>`).exec(html)?.[0] ?? ''
  check(
    'dash rail (render): on the overview More is a closed button and its rows are not drawn; on Guardian it is open with Guardian lit',
    /aria-expanded="false"[^>]*data-dash-more/.test(closed) && !closed.includes('href="/dashboard/embeds"') &&
      /aria-expanded="true"[^>]*data-dash-more/.test(open) && tag(open, '/dashboard/guardian').includes('is-on') && !tag(open, '/dashboard').includes('is-on'),
    closed.slice(0, 200),
  )
  const chat = render('/dashboard', null, true)
  const admin = render('/dashboard', ADMIN)
  check(
    'dash rail (render): the Chat row shows only with withChat; the admin rows (Growth, Desk log, Treasury, Failures, MCP requests, Incidents) still show for an admin and never for anyone else',
    chat.includes('href="/chat"') && !closed.includes('href="/chat"') &&
      ['/dashboard/admin"', '/dashboard/admin/desk"', '/dashboard/treasury"', '/dashboard/failures"', '/dashboard/mcp-requests"', '/incidents"'].every((h) => admin.includes(`href="${h}`)) &&
      !closed.includes('href="/dashboard/treasury"'),
  )

  // ── The overview's decisions (pure) ──
  const M = await import('../components/dashboard/overview-model')
  const base = { kpis: { spentTotalUsd: 0, spentTodayUsd: 0, calls: 0, deniedCalls: 0, successRate: null, topAgent: null }, grant: null, daily: [], recent: [] }
  const unread = M.earnRows({ earn: null })
  check(
    'overview (earn): an earn block the route could not read draws dashes, never zeros',
    unread.length === 3 && unread.every((r) => r.value === M.DASH),
    unread.map((r) => r.value).join(),
  )
  const fresh = { earn: { checkout: { merchant: false, name: null, paidOrders: 0, paidUsd: 0, paid30dUsd: 0 }, servers: { claimed: 0, toClaim: 0, firstToClaim: null, earnedUsd: 0, earned30dUsd: 0, calls: 0 }, links: { count: 0, earnedUsd: 0 } } }
  const freshRows = M.earnRows(fresh)
  check(
    'overview (earn): a new account sees Checkout first with "Take your first payment" to /dashboard/checkout, and one start line (earnIsEmpty)',
    freshRows.map((r) => r.id).join() === 'checkout,servers,links' && freshRows[0].door.href === '/dashboard/checkout' && freshRows[0].door.label === 'Take your first payment' && M.earnIsEmpty(fresh),
  )
  const paid = { earn: { ...fresh.earn, checkout: { merchant: true, name: 'Shop', paidOrders: 2, paidUsd: 12.5, paid30dUsd: 12.5 } } }
  check(
    'overview (earn): paid orders show their total and count, with the door to Checkout',
    M.earnRows(paid)[0].value === '$12.50' && /2 paid orders/.test(M.earnRows(paid)[0].sub) && M.earnRows(paid)[0].door.label === 'Open Checkout' && !M.earnIsEmpty(paid),
  )
  const toClaim = { earn: { ...fresh.earn, servers: { claimed: 0, toClaim: 1, firstToClaim: 'my-mcp', earnedUsd: 0, earned30dUsd: 0, calls: 0 } } }
  check(
    'overview (earn): a server paid to this wallet and not claimed sends you to its page to claim it',
    M.earnRows(toClaim)[1].door.href === '/servers/my-mcp' && M.earnRows(toClaim)[1].door.label === 'Claim it',
  )
  const noKey = M.spendRows({ ...base, keys: { count: 0, newestAt: null, lastUsedAt: null }, answers: null }, true)
  check(
    'overview (spend): with no key the Agents row opens /dashboard/keys to create the secret key; an unread answers balance is a dash; Spend is empty → one start line',
    noKey[0].door.href === '/dashboard/keys' && /Create secret key/.test(noKey[0].door.label) && noKey[1].id === 'answers' && noKey[1].value === M.DASH &&
      M.spendIsEmpty({ keys: { count: 0, newestAt: null, lastUsedAt: null }, kpis: base.kpis }),
  )
  const withKey = M.spendRows(
    { ...base, grant: { id: 'g', label: 'x', expiresAt: '', paused: false, spentTodayUsd: 0.05, spentTotalUsd: 1 }, daily: [{ day: 'a', spent: 0.5, calls: 1 }, { day: 'b', spent: 0.25, calls: 1 }], keys: { count: 1, newestAt: null, lastUsedAt: null }, answers: { planName: 'Plus', allowance: 1200, planLeft: 1000, bank: 50 } },
    false,
  )
  check(
    'overview (spend): the Agents number is the 30-day sum of the ledger series with today beside it; org scope drops the answers row (a wallet\'s balance)',
    withKey.length === 1 && withKey[0].value === '$0.75' && /\$0\.05 today/.test(withKey[0].sub) && withKey[0].door.href === '/dashboard/activity',
  )

  // ── The page ──
  const page = src('app/dashboard/page.tsx')
  check(
    'overview (page): the old wall is gone (checklist, welcome strip, links / standing / embeds cards, fund card, earn panel, payTo card, the charts)',
    !/OnboardingChecklist|WelcomeNudge|LinksSummaryCard|StandingSummaryCard|EmbedsSummaryCard|FundAccountCard|EarnPanel|PayToAgentsCard|LazyCharts|Connected agents/.test(page),
  )
  check(
    'overview (page): two sides, Earn and Spend, both drawn from the stats route keyed on the active org',
    /id="earn"/.test(page) && /id="spend"/.test(page) && /\/api\/dashboard\/stats\$\{activeOrgId \? `\?org=\$\{activeOrgId\}` : ''\}/.test(page),
  )
  check(
    'overview (page): the Freeze switch keeps its behaviour (PATCH /api/grants/<id> with { paused }, reload, Freeze / Resume account)',
    /fetch\(`\/api\/grants\/\$\{grantId\}`, \{\s*method: 'PATCH'/.test(page) && /JSON\.stringify\(\{ paused \}\)/.test(page) && /await load\(\)/.test(page) &&
      page.includes("'Resume account' : 'Freeze account'") && /toggleFreeze\(g\.id, !g\.paused\)/.test(page),
  )
  check(
    'overview (page): sign-in methods stay (the iPhone app links to /dashboard#sign-in-methods); receipts print service names through cleanServerName',
    /\{!activeOrgId && embeddedEnabled && <SignInMethods \/>\}/.test(page) && /cleanServerName\(r\.serviceName \?\? r\.host\)/.test(page),
  )
  for (const f of ['components/EarnPanel.tsx', 'components/PayToAgentsCard.tsx', 'components/OnboardingChecklist.tsx', 'components/MyServersPanel.tsx']) check(`overview: ${f} is deleted (nothing mounts it)`, !existsSync(f))

  // ── The stats route ──
  const route = src('app/api/dashboard/stats/route.ts')
  const ov = src('app/api/dashboard/stats/overview.ts')
  check(
    'stats: both answers (no grant yet, and the full one) carry the earn / keys / answers blocks beside the old fields; earn and answers are null in org scope',
    (route.match(/\.\.\.sides,/g) ?? []).length === 2 && /orgId \? Promise\.resolve\(null\) : earnBlock\(addr\)/.test(route) && /orgId \? Promise\.resolve\(null\) : answersBlock\(addr\)/.test(route) &&
      /agents,\s*org,/.test(route),
  )
  check(
    'stats: Checkout takings count only paid orders that are not test runs',
    /status = 'paid' AND is_internal = false/.test(ov),
  )
  check(
    'stats: link earnings use the same rule as the studio and the claims route (fee-bearing paths, not internal, counted receipts, the referral leg)',
    /FEE_BEARING_BUILD_PATHS\.has/.test(ov) && /isInternal: false, \.\.\.COUNTED_TURN_WHERE/.test(ov) && /referredWallet\.findMany/.test(ov) && /intentLinkSlug: null/.test(ov) &&
      !/reverifyPendingTurns/.test(ov),
  )

  // ── Pages with no place left ──
  check('redirects: /dashboard/routing → /dashboard/activity', /redirect\('\/dashboard\/activity'\)/.test(src('app/dashboard/routing/page.tsx')))
  check('redirects: /dashboard/servers → /servers (the directory, where Claim lives)', /redirect\('\/servers'\)/.test(src('app/dashboard/servers/page.tsx')))
  check('redirects: /dashboard/users still → /dashboard/admin', /redirect\('\/dashboard\/admin'\)/.test(src('app/dashboard/users/page.tsx')))

  // ── House style on the new files ──
  const { countFile } = await import('./consistency-audit')
  const fenced = ['components/dashboard/OverviewSide.tsx', 'components/dashboard/overview-model.ts', 'app/dashboard/page.tsx', 'components/DashboardSidebar.tsx']
    .map((f) => [f, countFile(f)] as const)
    .filter(([, c]) => c.color + c['tw-color'] + c['font-px'] + c['radius-px'] > 0)
  check('style: the overview and the rail paint with tokens only (no literal color, palette class, px font or px radius)', fenced.length === 0, fenced.map(([f, c]) => `${f} ${JSON.stringify(c)}`).join('; '))
  const copy = [src('components/dashboard/overview-model.ts'), src('components/dashboard/OverviewSide.tsx'), page].join('\n')
  const strings = copy.match(/'[^'\n]*'|`[^`\n]*`|>[^<>{}\n]+</g) ?? []
  check('style: no em dash and no "Yeetful" in the overview\'s copy', !strings.some((s) => s.includes('—') || /yeetful/i.test(s)), strings.filter((s) => s.includes('—')).join(' | '))
}

// ── Against the TEST database: the stats blocks ──
export async function simplifyDashDbPins(check: Check): Promise<{ owner: string; cleanup: () => Promise<void> } | null> {
  if (!process.env.DATABASE_URL) {
    check('stats (db): needs DATABASE_URL (the TEST database)', false)
    return null
  }
  const { default: prisma } = await import('../lib/db')
  const O = await import('../app/api/dashboard/stats/overview')
  const owner = wallet()
  const merchantId = `cm_pin_${randomBytes(6).toString('hex')}`
  const ids = [0, 1, 2].map(() => `co_pin_${randomBytes(6).toString('hex')}`)
  const cleanup = async () => {
    await prisma.checkoutOrder.deleteMany({ where: { merchantId } }).catch(() => {})
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => {})
  }
  const before = await O.earnBlock(owner)
  check(
    'stats (db): a wallet with nothing has a Checkout block with no merchant, zero servers and zero links (read, not missing)',
    before.checkout?.merchant === false && before.servers?.claimed === 0 && before.servers?.toClaim === 0 && before.links?.count === 0 && before.links?.earnedUsd === 0,
    JSON.stringify(before),
  )
  const order = (id: string, status: string, isInternal: boolean, atomic: string) => ({
    id, merchantId, payoutAddress: owner, network: 'eip155:8453', asset: 'usdc', amountAtomic: atomic, displayCurrency: 'USD', displayAmount: atomic,
    successUrl: 'https://shop.example/done', status, isInternal, expiresAt: new Date(Date.now() + 3_600_000), paidAt: status === 'paid' ? new Date() : null,
  })
  try {
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner, name: 'Pin Shop', payoutAddress: owner, webhookSecret: 'whsec_pin' } })
    await prisma.checkoutOrder.createMany({
      data: [order(ids[0], 'paid', false, '12500000'), order(ids[1], 'paid', true, '99000000'), order(ids[2], 'open', false, '5000000')],
    })
    const after = await O.earnBlock(owner)
    check(
      'stats (db): Checkout counts the paid order and not the test run or the open one ($12.50 from one order)',
      after.checkout?.merchant === true && after.checkout.paidOrders === 1 && Math.abs(after.checkout.paidUsd - 12.5) < 1e-9 && Math.abs(after.checkout.paid30dUsd - 12.5) < 1e-9,
      JSON.stringify(after.checkout),
    )
    const keys = await O.keysBlock({ owner })
    check('stats (db): a wallet with no key reads count 0 (the overview offers "Create secret key")', keys?.count === 0 && keys.newestAt === null, JSON.stringify(keys))
  } catch (e) {
    check('stats (db): the fixture could be written', false, String(e).slice(0, 200))
  }
  return { owner, cleanup }
}

// ── Served: the route and the redirects ──
export async function simplifyDashServedPins(check: Check, BASE: string, owner: string | null): Promise<void> {
  let sessionSecret = process.env.SESSION_SECRET ?? ''
  if (!sessionSecret && existsSync('.env.local')) sessionSecret = (/^SESSION_SECRET=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  // The dashboard's shell is a client layout, so Next streams the page and the redirect rides in its payload
  // (the browser's router follows it), the same as /dashboard/users has always done. Not an HTTP 307.
  const routing = await (await fetch(`${BASE}/dashboard/routing`)).text()
  const servers = await (await fetch(`${BASE}/dashboard/servers`)).text()
  check(
    'served: /dashboard/routing and /dashboard/servers carry a redirect to their job\'s page (/dashboard/activity, /servers)',
    routing.includes('NEXT_REDIRECT;replace;/dashboard/activity;307') && servers.includes('NEXT_REDIRECT;replace;/servers;307'),
  )
  check('served: the stats route still refuses without a session', (await fetch(`${BASE}/api/dashboard/stats`)).status === 401)
  if (!sessionSecret || !owner) return check('served: stats with a session (needs SESSION_SECRET and the db fixture)', false)
  const { SignJWT } = await import('jose')
  const token = await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(sessionSecret))
  const res = await fetch(`${BASE}/api/dashboard/stats`, { headers: { cookie: `yf_session=${token}`, 'x-yf-internal-run': '1' } })
  const s = (await res.json().catch(() => ({}))) as Record<string, any>
  check(
    'served: a signed-in wallet\'s stats carry the old fields and the new blocks; the fixture merchant shows one paid order',
    res.status === 200 && 'kpis' in s && 'agents' in s && 'grant' in s && s.earn?.checkout?.paidOrders === 1 && s.keys?.count === 0 && s.answers && typeof s.answers.planName === 'string',
    `${res.status} ${JSON.stringify({ earn: s.earn, keys: s.keys, answers: s.answers }).slice(0, 300)}`,
  )
  // A drive can borrow the session (a throwaway wallet's, ten minutes): written to a file only when asked.
  if (process.env.DASH_COOKIE_OUT) (await import('node:fs')).writeFileSync(process.env.DASH_COOKIE_OUT, token)
}

// ── On its own ──
if (process.argv[1]?.endsWith('simplify-dash-pins.ts')) {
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
    await simplifyDashPins(check)
    const db = await simplifyDashDbPins(check)
    const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
    try {
      if (BASE) await simplifyDashServedPins(check, BASE, db?.owner ?? null)
    } finally {
      if (!process.env.KEEP_FIXTURE) await db?.cleanup()
    }
    console.log(`\nsimplify dash pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served routes not walked: no BASE)'}\n`)
    process.exit(fail ? 1 : 0)
  })().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
