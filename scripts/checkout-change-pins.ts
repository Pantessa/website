// Pantessa Checkout, the second step on a store's payout, webhook and quote address: the pins (2026-12-21).
//   npm run pins:checkout-change                                  the pure and source pins, and with DATABASE_URL readable
//                                                                 from .env.local (the TEST database) the hold itself,
//                                                                 against the payment double (no money, no network)
//   BASE=http://localhost:<port> npm run pins:checkout-change     the served routes too: a throwaway owner with a key
//                                                                 signs real payout changes; everything is removed
// What they hold:
//   · a payout change on a store that has a paid order WAITS, and an order made meanwhile still pays the old address
//   · the cancel link's secret is single-use and stops working when the change takes effect; it can only cancel
//   · a store with no paid order changes at once, as before
//   · the secret is in no log, no stored row and no URL a server sees; the record keeps a URL without its query
//   · every change is emailed to every address on the owner's sign-in, and to nobody when there is none
//   · the signature check, the snapshot line and the pay path are as they were
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { signedPayment } from './checkout-harness-pins'

type Check = (name: string, ok: boolean, extra?: string) => void
const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a pin reads what runs, not what a comment says. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as `0x${string}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

const DDL = 'prisma/ddl/2026-12-21-checkout-store-changes.sql'
const ROUTE = 'app/api/checkout/merchant/route.ts'
const CANCEL_ROUTE = 'app/api/checkout/merchant/change-cancel/route.ts'
const CHANGES = 'lib/checkout/changes.ts'
const SPEC = 'lib/checkout/change-spec.ts'
const VIEW = 'app/checkout/change/ChangeView.tsx'

// ── Pure and source ─────────────────────────────────────────────────────
export async function checkoutChangePins(check: Check): Promise<void> {
  const S = await import('../lib/checkout/change-spec')
  const M = await import('../lib/checkout/owner-mail')
  const OLD = '0x52e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9c40'
  const NEW = '0xabcdbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1234'
  const TOKEN = `cc_${'A'.repeat(43)}`

  // The delay is one named constant.
  const everywhere = [CHANGES, ROUTE, CANCEL_ROUTE, 'lib/checkout/pay.ts', 'components/dashboard/checkout/StoreSettings.tsx', 'components/dashboard/checkout/PayoutPending.tsx', 'components/dashboard/checkout/SetupWords.ts', VIEW].map(code).join('\n')
  check(
    'hold: the delay is ONE named constant (PAYOUT_HOLD_SECONDS, 24 hours), written into the record from that name, and no other file spells a number of hours or seconds for it',
    S.PAYOUT_HOLD_SECONDS === 24 * 60 * 60 && /export const PAYOUT_HOLD_SECONDS = 24 \* 60 \* 60\n/.test(src(SPEC)) && /now\(\) \+ \(\$\{PAYOUT_HOLD_SECONDS\}::int \* interval '1 second'\)/.test(code(CHANGES)) && !/86400|86_400|24 \* 60|24 \* 3600|\b24 hours?\b|interval '(?!1 second)/.test(everywhere),
  )
  check('hold: a payout change waits exactly when the store has a paid order', S.payoutHeld(0) === false && S.payoutHeld(1) === true && S.payoutHeld(40) === true)

  // The link: the secret rides in the fragment and nowhere else.
  const link = S.cancelLink('https://www.pantessa.com/', TOKEN)
  const u = new URL(link)
  check('cancel link: the secret is in the fragment only, so it is in no request line, path or query', link === `https://www.pantessa.com/checkout/change#${TOKEN}` && u.pathname === S.CANCEL_PATH && u.search === '' && u.hash === `#${TOKEN}` && !`${u.origin}${u.pathname}${u.search}`.includes(TOKEN), link.slice(0, 60))
  check('cancel link: only a 32-byte secret has the shape; anything else is refused before the database is asked', S.CANCEL_TOKEN_RE.test(`cc_${randomBytes(32).toString('base64url')}`) && !S.CANCEL_TOKEN_RE.test('cc_short') && !S.CANCEL_TOKEN_RE.test(`${TOKEN}x`) && !S.CANCEL_TOKEN_RE.test(`cc_${'A'.repeat(42)}'`) && /if \(typeof token !== 'string' \|\| !CANCEL_TOKEN_RE\.test\(token\)\) return null/.test(code(CHANGES)))

  // The email.
  const at = new Date('2026-12-21T15:42:00Z')
  const held = S.changeNotice({ store: 'Casa <b>Pins</b>', field: 'payoutAddress', oldValue: OLD, newValue: NEW, at, held: { effectiveAt: new Date(at.getTime() + S.PAYOUT_HOLD_SECONDS * 1000), cancelUrl: link }, dashboardUrl: 'https://www.pantessa.com/dashboard/checkout' })
  check(
    'email (held payout change): it says what changed, the old and the new address shortened, when it was asked and when it takes effect, that orders still pay the old address until then, and how to cancel with no sign-in',
    /payout address/.test(held.subject) && /waiting/.test(held.subject) && held.text.includes('Was: 0x52e1…9c40') && held.text.includes('New: 0xabcd…1234') && !held.text.includes(OLD) && !held.text.includes(NEW) && held.text.includes('Asked: 21 Dec 2026, 15:42 UTC') && held.text.includes('Takes effect: 22 Dec 2026, 15:42 UTC') && /still paid to the old address/.test(held.text) && /needs no sign-in, works once/.test(held.text) && held.text.includes(link) && held.html.includes(`href="${link}"`),
    held.text.slice(0, 200),
  )
  check('email: a store name is written as text, never as markup', held.html.includes('Casa &lt;b&gt;Pins&lt;/b&gt;') && !held.html.includes('<b>Pins</b>'))
  const hook = S.changeNotice({ store: 'Casa', field: 'webhookUrl', oldValue: S.recordedValue('webhookUrl', null), newValue: S.recordedValue('webhookUrl', 'https://shop.example/hook?secret=hunter2'), at, dashboardUrl: 'https://www.pantessa.com/dashboard/checkout' })
  check(
    'email (a change in effect at once): it says so, names old and new, carries no cancel link, says how to undo it, and never the query of a URL',
    /webhook address was changed/.test(hook.subject) && hook.text.includes('Was: none') && hook.text.includes('New: https://shop.example/hook (its query is not shown)') && !/hunter2|secret=/.test(hook.text + hook.html) && /in effect now/.test(hook.text) && !/checkout\/change|cc_/.test(hook.text + hook.html) && /put the old value back and pause the store/.test(hook.text) && hook.text.includes('When: 21 Dec 2026, 15:42 UTC'),
    hook.text.slice(0, 200),
  )
  const now = S.changeNotice({ store: 'Casa', field: 'payoutAddress', oldValue: OLD, newValue: NEW, at, dashboardUrl: 'https://www.pantessa.com/dashboard/checkout' })
  check('email (a payout change on a store never paid): in effect now, and it says why it did not wait', /in effect now/.test(now.text) && /no paid order yet, so the change did not wait/.test(now.text) && !/cc_/.test(now.text))

  // Who is written to.
  const user = { id: 'did:privy:x', linked_accounts: [{ type: 'wallet', address: OLD.toUpperCase().replace('0X', '0x'), wallet_client_type: 'privy' }, { type: 'google_oauth', email: 'Owner@Gmail.com' }, { type: 'email', address: 'second@shop.example' }, { type: 'apple_oauth', email: 'owner@gmail.com' }, { type: 'twitter_oauth', username: 'x' }] }
  check(
    'email (to whom): every email address on the owner\'s sign-in is written to (the email it signed in with, and its Google and Apple addresses), once each; an account that does not hold the owner\'s wallet gives none; a wallet with no account gives none',
    M.emailsOfPrivyUser(user, OLD).join() === 'owner@gmail.com,second@shop.example' && M.emailsOfPrivyUser(user, NEW).length === 0 && M.emailsOfPrivyUser({ linked_accounts: [{ type: 'wallet', address: OLD }] }, OLD).length === 0 && M.emailsOfPrivyUser(null, OLD).length === 0 && M.emailsOfPrivyUser({ linked_accounts: [{ type: 'wallet', address: OLD }, { type: 'email', address: 'not an email' }] }, OLD).length === 0,
  )
  const asked: { url: string; auth: string; body: string }[] = []
  const fake = (status: number, body: unknown) => (async (url: string, init: { headers: Record<string, string>; body: string }) => (asked.push({ url: String(url), auth: init.headers.authorization, body: init.body }), new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch
  const got = await M.ownerEmails(OLD, { NEXT_PUBLIC_PRIVY_APP_ID: 'app', PRIVY_APP_SECRET: 'sec' }, fake(200, user))
  const none = await M.ownerEmails(OLD, { NEXT_PUBLIC_PRIVY_APP_ID: 'app' }, fake(200, user))
  const down = await M.ownerEmails(OLD, { NEXT_PUBLIC_PRIVY_APP_ID: 'app', PRIVY_APP_SECRET: 'sec' }, fake(404, { error: 'no user' }))
  check(
    'email (to whom): the owner\'s wallet is looked up at Privy with the app secret; with no secret set nothing is asked and nobody is written to; an account Privy does not know gives nobody',
    got.join() === 'owner@gmail.com,second@shop.example' && asked.length === 2 && asked[0].url === 'https://api.privy.io/v1/users/wallet/address' && asked[0].auth === `Basic ${Buffer.from('app:sec').toString('base64')}` && JSON.parse(asked[0].body).address.toLowerCase() === OLD && none.length === 0 && down.length === 0,
    JSON.stringify({ got, asked: asked.length }),
  )

  // Telling the owner: the secret goes into the email and nowhere else.
  const C = await import('../lib/checkout/changes')
  const sent: { to: string; subject: string; text: string; html: string }[] = []
  const deps = (emails: string[]) => ({ emailsOf: async () => emails, send: async (m: { to: string; subject: string; text: string; html: string }) => (sent.push(m), true), origin: 'https://www.pantessa.com' })
  const store = { id: 'cm_pins_never_written', name: 'Casa', owner: OLD }
  const change = { id: null, field: 'payoutAddress' as const, oldValue: OLD, newValue: NEW, held: { token: TOKEN, effectiveAt: new Date(at.getTime() + 1000) } }
  const told = await C.tellOwner(store, [change], deps(['a@shop.example', 'b@shop.example']))
  const untold = await C.tellOwner(store, [change], deps([]))
  check(
    'email (sending): one message per change to every address, with the cancel link built on this deployment\'s own origin; with no address on the sign-in nothing is sent and the answer says so',
    told === true && untold === false && sent.length === 2 && sent.map((m) => m.to).join() === 'a@shop.example,b@shop.example' && sent.every((m) => m.text.includes(`https://www.pantessa.com/checkout/change#${TOKEN}`)),
    JSON.stringify({ told, untold, n: sent.length }),
  )
  const tell = code(CHANGES)
  check('email (sending): the link\'s origin is the site constant, never a request header', /const REAL: TellDeps = \{[^}]*origin: SITE_URL \}/.test(tell) && !/headers|req\./.test(tell))

  // ── The secret is stored nowhere and logged nowhere ──
  const ddl = src(DDL).replace(/--.*$/gm, '')
  const table = /CREATE TABLE IF NOT EXISTS checkout_merchant_changes \(([\s\S]*?)\n\);/.exec(ddl)?.[1] ?? ''
  const cols = table.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean)
  check('record (DDL): its columns are the agreed ones; the only trace of the cancel secret is cancel_hash; nothing destructive', cols.join(',') === 'id,merchant_id,field,old_value,new_value,status,effective_at,cancel_hash,cancel_used_at,cancelled_via,notified,created_at,settled_at' && !cols.some((c) => /token|secret|link|url|email/i.test(c)) && !/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i.test(ddl) && /CREATE UNIQUE INDEX IF NOT EXISTS checkout_merchant_changes_pending_key ON checkout_merchant_changes \(merchant_id, field\) WHERE status = 'pending'/.test(ddl), cols.join(','))
  const holdInsert = /INSERT INTO checkout_merchant_changes \(id, merchant_id, field, old_value, new_value, status, effective_at, cancel_hash\)\s*VALUES \(([^\n]*)\)/.exec(tell)?.[1] ?? ''
  check('record (write): a held change stores the SHA-256 of the secret and never the secret; every lookup by secret hashes it first', /\$\{cancelHashOf\(token\)\}\s*$/.test(holdInsert) && !/\$\{token\}/.test(tell) && (tell.match(/cancel_hash = \$\{cancelHashOf\(token\)\}/g) ?? []).length === 2 && C.cancelHashOf(TOKEN) === sha(TOKEN) && C.mintCancelToken() !== C.mintCancelToken() && S.CANCEL_TOKEN_RE.test(C.mintCancelToken()), holdInsert.slice(-60))
  const logs = [CHANGES, ROUTE, CANCEL_ROUTE, 'lib/checkout/owner-mail.ts', VIEW, 'app/checkout/change/page.tsx'].flatMap((f) => (code(f).match(/console\.\w+\([^\n]*/g) ?? []).map((l) => `${f}: ${l}`))
  check('logs: the only lines logged name a failure\'s class, never a secret, an address, an email or a body', logs.every((l) => /\(e as Error\)\.name\)$/.test(l.trim()) && !/token|email|address|body|\bto\b/.test(l.split(':').slice(2).join(':').replace(/'[^']*'/g, ''))) && !/console\./.test(code(CANCEL_ROUTE)), logs.join(' || ').slice(0, 300))
  const route = code(ROUTE)
  const answers = (route.match(/return json\([^\n]*/g) ?? []).join('\n')
  check('store route: no answer carries the cancel secret; it leaves holdPayout only inside what tellOwner is handed', !/token/i.test(answers) && (route.match(/\.token\b/g) ?? []).length === 1 && /held: \{ token: change\.held\.token, effectiveAt:/.test(route), String((route.match(/\.token\b/g) ?? []).length))
  const cancelRoute = code(CANCEL_ROUTE)
  check('cancel route: POST only (a fetch of the email\'s link cancels nothing), the secret is read from the body, never from the URL, and the page takes it out of the address bar', /export async function POST\(/.test(cancelRoute) && !/export (async )?function (GET|PUT|PATCH|DELETE)\b/.test(cancelRoute) && !/searchParams|nextUrl|req\.url/.test(cancelRoute) && /window\.location\.hash/.test(code(VIEW)) && /window\.history\.replaceState\(null, '', window\.location\.pathname\)/.test(code(VIEW)) && !/localStorage|sessionStorage|document\.cookie/.test(code(VIEW)))
  check('cancel route: it can only cancel. Neither it nor cancelByToken writes an address, the store\'s row, or anything but the one waiting change', !/checkoutMerchant|payout_address|payoutAddress|holdPayout|applyDue|recordApplied/.test(cancelRoute) && (() => { const fn = /export async function cancelByToken[\s\S]*?\n}\n/.exec(tell)?.[0] ?? ''; return /status = 'pending' AND cancel_used_at IS NULL AND effective_at > now\(\)/.test(fn) && /SET status = 'cancelled', cancelled_via = 'email', cancel_used_at = now\(\)/.test(fn) && !/checkout_merchants|payout_address/.test(fn) })())

  // ── What was there before is as it was ──
  const pay = code('lib/checkout/pay.ts')
  const make = /export async function createOrder[\s\S]*?\n}\n/.exec(pay)?.[0] ?? ''
  check('snapshot: an order still reads its payee from the store\'s row on the one line it always did, after a held change whose time has come was applied to that row', /merchant = await applyDuePayout\(merchant\)/.test(make) && make.indexOf('applyDuePayout(merchant)') < make.indexOf('payoutAddress: merchant.payoutAddress.toLowerCase()') && (pay.match(/payoutAddress: (?!string)/g) ?? []).length === 1 && (make.match(/payoutAddress/g) ?? []).length === 2 && !/pendingPayout|new_value|change-spec/.test(pay))
  const apply = /export async function applyDuePayout[\s\S]*?\n}\n/.exec(tell)?.[0] ?? ''
  check('snapshot: a held change reaches the store\'s row only when its time has come, in one statement, and a failure leaves the row (the old address) as it is', /c\.status = 'pending' AND c\.effective_at <= now\(\)/.test(apply) && /UPDATE checkout_merchants m\s+SET payout_address = due\.new_value/.test(apply) && /catch \(e\) \{[\s\S]*return merchant\n/.test(apply) && (tell.match(/UPDATE checkout_merchants/g) ?? []).length === 2 && !/prisma\.checkoutMerchant\.(update|create|upsert)/.test(tell))
  const patch = /export async function PATCH[\s\S]*?\n}\n/.exec(route)?.[0] ?? ''
  const sig = patch.indexOf('publicClient.verifyMessage({ address: owner as `0x${string}`, message: payoutChangeMessage(merchant.id, payout.address, issuedAt), signature })')
  check(
    'signature: a payout change still needs the owner wallet\'s fresh signature over the same message before anything else is decided, and the row gets a new address only from payoutChangeFor\'s `now`',
    sig > 0 && sig < patch.indexOf('payoutTo = payout.address') && patch.indexOf('payoutTo = payout.address') < patch.indexOf('payoutChangeFor(merchant, payoutTo)') && /if \(change\.kind === 'now'\) data\.payoutAddress = payoutTo/.test(patch) && (patch.match(/data\.payoutAddress = /g) ?? []).length === 1 && /PAYOUT_CHANGE_WINDOW_SECONDS\) return json\(\{ error: 'Changing the payout address needs a fresh signature/.test(patch) && patch.indexOf('if (!sameOrigin(req))') < patch.indexOf('merchantOf(owner)'),
  )
  check('signature: the quote address still needs its own, and a guarded change is metered per store before anything is written (the meter fails closed)', /quoteUrlChangeMessage\(merchant\.id, quote\.url, issuedAt\)/.test(patch) && patch.indexOf('overChangeRate(merchant.id)') < patch.indexOf('payoutChangeFor(') && patch.indexOf('overChangeRate(merchant.id)') < patch.indexOf('prisma.checkoutMerchant.update(') && /export async function overChangeRate[\s\S]*?catch \{\s*return true\s*\}/.test(tell))
  check('cancel press (dashboard): it is the signed-in owner\'s own store, from this site, and it writes no address', patch.indexOf('if (!sameOrigin(req))') < patch.indexOf('cancelPayoutChange') && /if \(body\.cancelPayoutChange === true\) \{\s*const cancelled = await cancelPendingPayout\(merchant\.id\)\s*return json/.test(patch))
}

// ── The hold, in this process, against the TEST database and the payment double ──
export async function checkoutChangeDbPins(check: Check): Promise<void> {
  if (!process.env.DATABASE_URL) {
    check('hold (database): the harness process has DATABASE_URL (the TEST database)', false, 'DATABASE_URL is not set for the harness process')
    return
  }
  const before = { fake: process.env.CREDITS_X402_FAKE, payTo: process.env.CREDITS_PAY_TO, payToArb: process.env.CREDITS_PAY_TO_ARBITRUM, net: process.env.CHECKOUT_X402_NETWORK }
  process.env.CREDITS_X402_FAKE = '1'
  delete process.env.CREDITS_PAY_TO
  delete process.env.CREDITS_PAY_TO_ARBITRUM
  delete process.env.CHECKOUT_X402_NETWORK
  const { default: prisma } = await import('../lib/db')
  const pay = await import('../lib/checkout/pay')
  const C = await import('../lib/checkout/changes')
  const S = await import('../lib/checkout/change-spec')
  const [P1, P2, P3, P4] = [addr(), addr(), addr(), addr()]
  const merchantId = `cm_harness${randomBytes(6).toString('hex')}`
  const tokens: string[] = []
  type Row = { id: string; status: string; old_value: string | null; new_value: string | null; cancel_hash: string | null; cancelled_via: string | null; cancel_used_at: Date | null; effective_at: Date | null; created_at: Date }
  const rows = () => prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM checkout_merchant_changes WHERE merchant_id = $1 ORDER BY created_at`, merchantId)
  const store = async () => (await pay.findMerchant(merchantId))!
  try {
    await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: addr(), name: 'Harness Hold', payoutAddress: P1, webhookUrl: null, webhookSecret: 'whsec_harness' } })
    const make = async () => {
      const made = await pay.createOrder(await store(), { amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/done' }, true)
      if (!made.ok) throw new Error(`order not made: ${made.error}`)
      return made.order
    }
    const payTo = async (id: string) => ((await pay.payOrder(id, null)).required as unknown as { accepts: { payTo: string }[] } | undefined)?.accepts[0].payTo.toLowerCase()

    // ── A store with no paid order changes at once ──
    const first = await C.payoutChangeFor(await store(), P2)
    check('no paid order: a signed payout change takes effect at once (the caller writes the row), and nothing is left waiting', first.kind === 'now' && (await C.pendingPayout(merchantId)) === null && (await rows()).length === 0, first.kind)

    // ── One paid order (paid through the pay path, against the double) ──
    const a = await make()
    const challenge = (await pay.payOrder(a.id, null)).required as unknown as Parameters<typeof signedPayment>[1]
    const paid = await pay.payOrder(a.id, await signedPayment(privateKeyToAccount(generatePrivateKey()), challenge))
    if (paid.body.status !== 'paid') throw new Error(`the order was not paid: ${JSON.stringify(paid.body).slice(0, 120)}`)

    // ── Now a change waits, and new orders still pay the old address ──
    const t0 = Date.now()
    const second = await C.payoutChangeFor(await store(), P2)
    if (second.kind !== 'held') throw new Error(`expected a held change, got ${second.kind}`)
    tokens.push(second.held.token)
    const wait = second.held.pending.effectiveAt.getTime() - t0
    const b = await make()
    check(
      'paid store: a signed payout change WAITS. The store\'s row keeps the old address, the change is on the record for the full delay, and an order made meanwhile snapshots and is challenged for the OLD address',
      (await store()).payoutAddress === P1 && second.held.pending.from === P1 && second.held.pending.address === P2 && Math.abs(wait - S.PAYOUT_HOLD_SECONDS * 1000) < 120_000 && b.payoutAddress === P1 && (await payTo(b.id)) === P1 && (await C.pendingPayout(merchantId))?.address === P2,
      JSON.stringify({ row: (await store()).payoutAddress === P1, waitH: wait / 3_600_000, order: b.payoutAddress === P1 }),
    )
    const again = await C.payoutChangeFor(await store(), P2.toUpperCase().replace('0X', '0x'))
    check('paid store: asking again for the address already waiting starts nothing new (same change, same time, no second link)', again.kind === 'waiting' && again.pending.id === second.held.id && (await rows()).length === 1)

    // ── The secret: wrong, right, used ──
    const wrong = await C.cancelByToken(C.mintCancelToken())
    const junk = await Promise.all([C.cancelByToken(''), C.cancelByToken(null), C.cancelByToken(`${second.held.token}x`), C.cancelByToken({ $ne: '' })])
    const looked = await C.lookByToken(second.held.token)
    const stillWaiting = (await C.pendingPayout(merchantId))?.address === P2
    const done = await C.cancelByToken(second.held.token)
    const twice = await C.cancelByToken(second.held.token)
    const lookedAfter = await C.lookByToken(second.held.token)
    const r1 = (await rows())[0]
    check(
      'cancel link: another secret and a malformed one cancel nothing; looking changes nothing; the right one cancels the change and leaves the store paying the old address; the SAME link a second time is refused (single-use)',
      wrong === null && junk.every((j) => j === null) && looked?.store === 'Harness Hold' && looked.from === P1 && looked.address === P2 && stillWaiting && done?.keeps === P1 && twice === null && lookedAfter === null && r1.status === 'cancelled' && r1.cancelled_via === 'email' && !!r1.cancel_used_at && (await store()).payoutAddress === P1 && (await C.pendingPayout(merchantId)) === null,
      JSON.stringify({ wrong, done, twice, status: r1.status }),
    )
    const c = await make()
    check('cancel link: after the cancel an order still pays the old address, and nothing ever applies the cancelled one', c.payoutAddress === P1 && (await C.applyDuePayouts()) >= 0 && (await store()).payoutAddress === P1)

    // ── A newer request replaces the one waiting; the dashboard's press cancels ──
    const third = await C.payoutChangeFor(await store(), P2)
    const fourth = await C.payoutChangeFor(await store(), P3)
    if (third.kind !== 'held' || fourth.kind !== 'held') throw new Error('expected two held changes')
    tokens.push(third.held.token, fourth.held.token)
    const deadLink = await C.cancelByToken(third.held.token)
    check('replace: a newer request takes the waiting one\'s place with a fresh wait, exactly one change waits, and the replaced one\'s link is dead', deadLink === null && (await C.pendingPayout(merchantId))?.address === P3 && (await rows()).filter((r) => r.status === 'pending').length === 1 && (await rows()).find((r) => r.id === third.held.id)?.status === 'replaced' && (await store()).payoutAddress === P1)
    const pressed = await C.cancelPendingPayout(merchantId)
    const pressedAgain = await C.cancelPendingPayout(merchantId)
    const afterPress = await C.cancelByToken(fourth.held.token)
    check('dashboard cancel: one press cancels the waiting change (a second finds nothing), its email link is dead too, and the store pays the old address', pressed && !pressedAgain && afterPress === null && (await C.pendingPayout(merchantId)) === null && (await store()).payoutAddress === P1 && (await rows()).find((r) => r.id === fourth.held.id)?.cancelled_via === 'dashboard')

    // ── The delay ends: the link stops working, and orders pay the new address from then on ──
    const fifth = await C.payoutChangeFor(await store(), P4)
    if (fifth.kind !== 'held') throw new Error('expected a held change')
    tokens.push(fifth.held.token)
    const early = await C.applyDuePayout(await store())
    const d = await make()
    await prisma.$executeRawUnsafe(`UPDATE checkout_merchant_changes SET effective_at = now() - interval '1 second' WHERE id = $1`, fifth.held.id)
    const expiredLook = await C.lookByToken(fifth.held.token)
    const expired = await C.cancelByToken(fifth.held.token)
    const stale = { ...(await store()) }
    const e = await pay.createOrder(stale, { amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/done' }, true)
    const r5 = (await rows()).find((r) => r.id === fifth.held.id)
    check(
      'expiry: before its time nothing applies the change; once the delay has ended the cancel link no longer works, the next order (even from a store read before) snapshots the NEW address, and the store\'s row holds it',
      early.payoutAddress === P1 && d.payoutAddress === P1 && expiredLook === null && expired === null && e.ok && e.order.payoutAddress === P4 && (await payTo(e.order.id)) === P4 && (await store()).payoutAddress === P4 && r5?.status === 'applied' && (await C.pendingPayout(merchantId)) === null,
      JSON.stringify({ early: early.payoutAddress === P1, expired, e: e.ok && e.order.payoutAddress === P4, status: r5?.status }),
    )
    check('expiry: orders made before the change took effect keep the address they were made with', (await payTo(b.id)) === P1 && (await payTo(d.id)) === P1 && (await pay.findOrder(a.id))?.payoutAddress === P1)
    const sixth = await C.payoutChangeFor(await store(), P1)
    if (sixth.kind !== 'held') throw new Error('expected a held change')
    tokens.push(sixth.held.token)
    await prisma.$executeRawUnsafe(`UPDATE checkout_merchant_changes SET effective_at = now() - interval '1 second' WHERE id = $1`, sixth.held.id)
    const swept = await C.applyDuePayouts()
    check('expiry: the cron applies a due change for a store nobody reads', swept >= 1 && (await store()).payoutAddress === P1)

    // ── The secret is nowhere in the record ──
    const all = await rows()
    const dump = JSON.stringify(all)
    check('record: no row holds a cancel secret anywhere; each held change holds its SHA-256 and nothing else of it', tokens.length === 5 && tokens.every((t) => !dump.includes(t) && !dump.includes(t.slice(3))) && tokens.every((t) => all.some((r) => r.cancel_hash === sha(t))), `${tokens.length} secrets, ${all.length} rows`)

    // ── A change in effect at once is written down without a URL's query ──
    const id = await C.recordApplied(merchantId, 'webhookUrl', null, 'https://shop.example/hook?secret=hunter2')
    const hookRow = (await rows()).find((r) => r.id === id)
    check('record: a webhook or quote change is written down as its origin and path, never its query', !!hookRow && hookRow.status === 'applied' && hookRow.old_value === null && hookRow.new_value === 'https://shop.example/hook (its query is not shown)' && !JSON.stringify(hookRow).includes('hunter2'))
  } catch (err) {
    check('hold (database): the walk ran to its end', false, err instanceof Error ? err.message.slice(0, 300) : 'threw')
  } finally {
    await prisma.$executeRawUnsafe(`DELETE FROM checkout_merchant_changes WHERE merchant_id = $1`, merchantId).catch(() => undefined)
    await prisma.checkoutOrder.deleteMany({ where: { merchantId } }).catch(() => undefined)
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => undefined)
    const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v))
    put('CREDITS_X402_FAKE', before.fake)
    put('CREDITS_PAY_TO', before.payTo)
    put('CREDITS_PAY_TO_ARBITRUM', before.payToArb)
    put('CHECKOUT_X402_NETWORK', before.net)
  }
}

// ── Served: the owner's presses and the email's link, against a running server ──
export async function checkoutChangeServedPins(check: Check, base: string): Promise<void> {
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) {
    check('served: the pins write to the TEST database only', false, 'DATABASE_URL is not the TEST database')
    return
  }
  const { default: prisma } = await import('../lib/db')
  const { SignJWT } = await import('jose')
  const spec = await import('../lib/checkout/spec')
  const C = await import('../lib/checkout/changes')
  const HDR = { 'x-yf-internal-run': '1' }
  const account = privateKeyToAccount(generatePrivateKey())
  const owner = account.address.toLowerCase()
  let sessionSecret = process.env.SESSION_SECRET ?? ''
  if (!sessionSecret && existsSync('.env.local')) sessionSecret = (/^SESSION_SECRET=(.*)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  if (!sessionSecret) return check('served: a session can be minted for the throwaway owner', false, 'no SESSION_SECRET')
  const session = await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(sessionSecret))
  const cookie = { cookie: `yf_session=${session}` }
  const own = { ...cookie, origin: base }
  const hit = async (path: string, method: string, headers: Record<string, string> = {}, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { ...HDR, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    const text = await res.text()
    let data: Record<string, any> = {}
    try {
      data = JSON.parse(text)
    } catch {}
    return { status: res.status, text, data }
  }
  const [P1, P2, P3, P4] = [addr(), addr(), addr(), addr()]
  let merchantId = ''
  const signed = async (to: string) => {
    const issuedAt = Math.floor(Date.now() / 1000)
    return { payoutAddress: to, issuedAt, signature: await account.signMessage({ message: spec.payoutChangeMessage(merchantId, to, issuedAt) }) }
  }
  const read = async () => (await hit('/api/checkout/merchant', 'GET', cookie)).data
  /** A cancel secret for the change that is waiting: the server never hands one out, so the pin plants its own hash. */
  const plant = async () => {
    const token = C.mintCancelToken()
    await prisma.$executeRawUnsafe(`UPDATE checkout_merchant_changes SET cancel_hash = $1 WHERE merchant_id = $2 AND status = 'pending'`, C.cancelHashOf(token), merchantId)
    return token
  }
  try {
    const made = await hit('/api/checkout/merchant', 'POST', own, { name: 'Casa da Espera', payoutAddress: P1 })
    merchantId = String(made.data.merchant?.id ?? '')
    if (made.status !== 201 || !merchantId) throw new Error(`the store was not opened: ${made.status} ${made.text.slice(0, 120)}`)
    const key = await hit('/api/keys', 'POST', own, { label: 'pins' })
    const keySecret = (/"(yf_[0-9a-f]{40,})"/.exec(key.text) ?? [])[1] ?? ''
    const order = async () => {
      const o = await hit('/api/checkout/orders', 'POST', { authorization: `Bearer ${keySecret}` }, { amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/done' })
      const id = String(o.data.id ?? '')
      const ch = await hit(`/api/checkout/orders/${id}/pay`, 'POST', {}, undefined)
      return { id, status: ch.status, payTo: String(ch.data.accepts?.[0]?.payTo ?? '').toLowerCase() }
    }

    // ── As before: no signature, no change; a store never paid changes at once ──
    const unsigned = await hit('/api/checkout/merchant', 'PATCH', own, { payoutAddress: P2 })
    const stale = await hit('/api/checkout/merchant', 'PATCH', own, { ...(await signed(P2)), issuedAt: Math.floor(Date.now() / 1000) - 3600 })
    const other = privateKeyToAccount(generatePrivateKey())
    const issuedAt = Math.floor(Date.now() / 1000)
    const forged = await hit('/api/checkout/merchant', 'PATCH', own, { payoutAddress: P2, issuedAt, signature: await other.signMessage({ message: spec.payoutChangeMessage(merchantId, P2, issuedAt) }) })
    check('served: a payout change with no signature, a stale one or another wallet\'s is refused (403) and changes nothing, as before', [unsigned, stale, forged].every((r) => r.status === 403 && r.data.needsSignature === true) && (await read()).merchant?.payoutAddress === P1, [unsigned, stale, forged].map((r) => r.status).join(','))
    const at0 = await read()
    const now = await hit('/api/checkout/merchant', 'PATCH', own, await signed(P2))
    const at1 = await read()
    check('served: a store with no paid order changes its payout address at once with a signature, and nothing is left waiting', at0.payoutHold?.applies === false && now.status === 200 && now.data.merchant?.payoutAddress === P2 && now.data.pendingPayout === undefined && at1.merchant?.payoutAddress === P2 && at1.pendingPayout === null, `${now.status} ${now.text.slice(0, 120)}`)
    const recorded = await prisma.$queryRawUnsafe<{ field: string; status: string; old_value: string; new_value: string }[]>(`SELECT field, status, old_value, new_value FROM checkout_merchant_changes WHERE merchant_id = $1`, merchantId)
    check('served: that change is on the record (old and new address, applied)', recorded.length === 1 && recorded[0].field === 'payoutAddress' && recorded[0].status === 'applied' && recorded[0].old_value === P1 && recorded[0].new_value === P2, JSON.stringify(recorded))

    // ── A paid order: from here a change waits ──
    const first = await order()
    await prisma.checkoutOrder.update({ where: { id: first.id }, data: { status: 'paid', paidAt: new Date(), payer: addr(), txHash: `0x${'cd'.repeat(32)}` } })
    const t0 = Date.now()
    const held = await hit('/api/checkout/merchant', 'PATCH', own, await signed(P3))
    const at2 = await read()
    const wait = new Date(String(held.data.pendingPayout?.effectiveAt ?? 0)).getTime() - t0
    check(
      'served: on a store with a paid order the same signed change WAITS: the answer and the store\'s read both show the old address as what it pays, the new one as waiting, and a time 24 hours out',
      held.status === 200 && held.data.merchant?.payoutAddress === P2 && held.data.pendingPayout?.address === P3 && Math.abs(wait - 24 * 3600 * 1000) < 120_000 && at2.payoutHold?.applies === true && at2.payoutHold?.seconds === 24 * 3600 && at2.merchant?.payoutAddress === P2 && at2.pendingPayout?.address === P3,
      `${held.status} ${held.text.slice(0, 160)}`,
    )
    const heldHash = (await prisma.$queryRawUnsafe<{ cancel_hash: string }[]>(`SELECT cancel_hash FROM checkout_merchant_changes WHERE merchant_id = $1 AND status = 'pending'`, merchantId))[0]?.cancel_hash ?? ''
    const shown = held.text + JSON.stringify(at2)
    const tokenWords = (shown.match(/"[^"]*(?:cancel|secret|hash)[^"]*":/gi) ?? []).filter((w) => w !== '"cancelUrl":' && w !== '"txHash":') // an order's own way back and its transaction
    check('served: neither the answer to the change nor the store\'s read carries a cancel secret, its hash, or a field for either', /^[0-9a-f]{64}$/.test(heldHash) && !shown.includes(heldHash) && !/cc_[A-Za-z0-9_-]{20}/.test(shown) && tokenWords.length === 0 && Object.keys(held.data.pendingPayout ?? {}).sort().join() === 'address,effectiveAt,notified,requestedAt', tokenWords.join(' ') || shown.match(/.{30}token.{30}/i)?.[0])
    const meanwhile = await order()
    check('served: an order made while the change waits is challenged for the OLD address', meanwhile.status === 402 && meanwhile.payTo === P2, `${meanwhile.status} ${meanwhile.payTo}`)

    // ── The email's link ──
    const token = await plant()
    const page = await fetch(`${base}/checkout/change`, { headers: HDR })
    const html = await page.text()
    check('served: the cancel page answers with no sign-in, is noindex, and the server never needs the secret to draw it', page.status === 200 && /noindex/.test(html) && !html.includes(token))
    const viaGet = await fetch(`${base}/api/checkout/merchant/change-cancel?token=${token}`, { headers: HDR })
    const look = await hit('/api/checkout/merchant/change-cancel', 'POST', {}, { token, look: true })
    const stillThere = (await read()).pendingPayout?.address === P3
    const wrong = await hit('/api/checkout/merchant/change-cancel', 'POST', {}, { token: C.mintCancelToken() })
    const cancel = await hit('/api/checkout/merchant/change-cancel', 'POST', {}, { token })
    const twice = await hit('/api/checkout/merchant/change-cancel', 'POST', {}, { token })
    const at3 = await read()
    check(
      'served: the cancel link works with NO session and no wallet. A GET cancels nothing; looking shows the store and both addresses and changes nothing; another secret is a 404; the right one cancels; the same one again is a 404',
      viaGet.status === 405 && look.status === 200 && look.data.store === 'Casa da Espera' && look.data.from === P2 && look.data.to === P3 && stillThere && wrong.status === 404 && cancel.status === 200 && cancel.data.cancelled === true && cancel.data.keeps === P2 && twice.status === 404 && at3.pendingPayout === null && at3.merchant?.payoutAddress === P2,
      JSON.stringify([viaGet.status, look.status, wrong.status, cancel.status, twice.status]),
    )
    const afterCancel = await order()
    check('served: after the cancel a new order still pays the old address', afterCancel.payTo === P2, afterCancel.payTo)

    // ── The dashboard's press ──
    await hit('/api/checkout/merchant', 'PATCH', own, await signed(P3))
    const foreign = await hit('/api/checkout/merchant', 'PATCH', { ...cookie, origin: 'https://evil.example' }, { cancelPayoutChange: true })
    const anon = await hit('/api/checkout/merchant', 'PATCH', { origin: base }, { cancelPayoutChange: true })
    const waitingStill = (await read()).pendingPayout?.address === P3
    const press = await hit('/api/checkout/merchant', 'PATCH', own, { cancelPayoutChange: true })
    check('served: the dashboard\'s cancel is the signed-in owner\'s, from this site only (401 signed out, 403 from elsewhere), and one press cancels the waiting change', foreign.status === 403 && anon.status === 401 && waitingStill && press.status === 200 && press.data.cancelled === true && press.data.pendingPayout === null && (await read()).pendingPayout === null, [foreign.status, anon.status, press.status].join(','))

    // ── The delay ends ──
    await hit('/api/checkout/merchant', 'PATCH', own, await signed(P4))
    const late = await plant()
    await prisma.$executeRawUnsafe(`UPDATE checkout_merchant_changes SET effective_at = now() - interval '1 second' WHERE merchant_id = $1 AND status = 'pending'`, merchantId)
    const expired = await hit('/api/checkout/merchant/change-cancel', 'POST', {}, { token: late })
    const after = await order()
    const at4 = await read()
    check('served: once the delay has ended the cancel link is a 404, the next order is challenged for the NEW address, and the store\'s read shows it with nothing waiting', expired.status === 404 && after.status === 402 && after.payTo === P4 && at4.merchant?.payoutAddress === P4 && at4.pendingPayout === null, `${expired.status} ${after.payTo === P4}`)
    const old = await hit(`/api/checkout/orders/${meanwhile.id}/pay`, 'POST', {}, undefined)
    check('served: the order made while the change waited still pays the address it was made with', String(old.data.accepts?.[0]?.payTo ?? '').toLowerCase() === P2)

    // ── The other two guarded settings ──
    const hook = await hit('/api/checkout/merchant', 'PATCH', own, { webhookUrl: 'https://shop.example/hook?secret=hunter2' })
    const hookRows = await prisma.$queryRawUnsafe<{ status: string; old_value: string | null; new_value: string | null }[]>(`SELECT status, old_value, new_value FROM checkout_merchant_changes WHERE merchant_id = $1 AND field = 'webhookUrl'`, merchantId)
    check('served: a webhook address change takes effect at once, says whether an email went out, and is on the record without its query', hook.status === 200 && hook.data.merchant?.webhookUrl === 'https://shop.example/hook?secret=hunter2' && typeof hook.data.notified === 'boolean' && hookRows.length === 1 && hookRows[0].status === 'applied' && hookRows[0].new_value === 'https://shop.example/hook (its query is not shown)' && !JSON.stringify(hookRows).includes('hunter2'), `${hook.status} ${JSON.stringify(hookRows)}`)
    const same = await hit('/api/checkout/merchant', 'PATCH', own, { webhookUrl: 'https://shop.example/hook?secret=hunter2', name: 'Casa da Espera Dois' })
    check('served: saving the same webhook address again, or the name, is not a guarded change: no record, no email', same.status === 200 && same.data.notified === undefined && (await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM checkout_merchant_changes WHERE merchant_id = $1 AND field = 'webhookUrl'`, merchantId))[0].n === BigInt(1))
    const quoteUnsigned = await hit('/api/checkout/merchant', 'PATCH', own, { quoteUrl: 'https://shop.example/quote' })
    check('served: a quote address change still needs its own signature (403), as before', quoteUnsigned.status === 403 && quoteUnsigned.data.needsSignature === true)
  } catch (err) {
    check('served: the walk ran to its end', false, err instanceof Error ? err.message.slice(0, 300) : 'threw')
  } finally {
    if (merchantId) {
      await prisma.$executeRawUnsafe(`DELETE FROM checkout_merchant_changes WHERE merchant_id = $1`, merchantId).catch(() => undefined)
      await prisma.$executeRawUnsafe(`DELETE FROM unsigned_turn_windows WHERE key = $1`, `cmc:${merchantId}`).catch(() => undefined)
      await prisma.checkoutOrder.deleteMany({ where: { merchantId } }).catch(() => undefined)
    }
    await prisma.checkoutMerchant.deleteMany({ where: { owner } }).catch(() => undefined)
    await prisma.apiKey.deleteMany({ where: { ownerAddress: owner } }).catch(() => undefined)
    const left = await prisma.checkoutMerchant.count({ where: { owner } })
    check('served: the throwaway owner\'s store, key, orders and change record were removed', left === 0)
  }
}

async function main() {
  if (existsSync('.env.local')) {
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
    }
  }
  let pass = 0
  let fail = 0
  const check: Check = (name, ok, extra = '') => {
    console.log(`${ok ? '✅' : '❌'} ${name}${extra && !ok ? ` — ${extra}` : ''}`)
    ok ? pass++ : fail++
  }
  await checkoutChangePins(check)
  await checkoutChangeDbPins(check)
  if (process.env.BASE) await checkoutChangeServedPins(check, process.env.BASE.replace(/\/+$/, ''))
  console.log(`\ncheckout change pins: ${pass} passed, ${fail} failed${process.env.BASE ? '' : ' (served routes not walked: no BASE)'}`)
  process.exit(fail ? 1 : 0)
}
if (process.argv[1]?.endsWith('checkout-change-pins.ts')) void main()
