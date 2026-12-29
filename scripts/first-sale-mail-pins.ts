// Pantessa Checkout, the owner's "order paid" email (lib/checkout/paid-mail, 2026-12-22): the pins.
//   npx tsx scripts/first-sale-mail-pins.ts                              pure and source pins, and with DATABASE_URL
//                                                                        readable from .env.local (the TEST database)
//                                                                        real rows, paid with the payment double
//   BASE=http://localhost:<port> npx tsx scripts/first-sale-mail-pins.ts the served settings routes too
// No money and no mail: the address lookup and the mail service are doubles throughout. Every row is removed.
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { OrderRow } from '../lib/checkout/spec'
import { signedPayment } from './checkout-harness-pins'

if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
  }
}
const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
const FILE = path.join(os.tmpdir(), `paid-mail-pins-${randomBytes(6).toString('hex')}.json`)
process.env.CREDITS_X402_FAKE = '1'
process.env.CHECKOUT_LOCAL_URLS = '1'
process.env.CHECKOUT_MAIL_FAKE_FILE = FILE
delete process.env.CREDITS_PAY_TO
delete process.env.CREDITS_PAY_TO_ARBITRUM

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? '✅' : '❌'} ${name}${!ok && extra ? ` (${extra})` : ''}`)
}
const code = (p: string) => fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
const outbox = (): { to: string; subject: string; text: string; html: string }[] => (fs.existsSync(`${FILE}.sent`) ? fs.readFileSync(`${FILE}.sent`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const about = (id: string) => outbox().filter((m) => m.text.includes(id))

async function pure() {
  const { paidNotice, ownerEmailOnFile } = await import('../lib/checkout/paid-mail')
  const PAYEE = addr()
  const BUYER = addr()
  const TX = `0x${'ab'.repeat(32)}`
  const row = (more: object = {}) => ({ id: 'co_abcdefghijklmnopqrstuvwx', merchantId: 'cm_pin', payoutAddress: PAYEE, network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '43000000', displayCurrency: 'USD', displayAmount: '43.00', status: 'paid', payer: BUYER, payKey: `${BUYER}:0x1`, txHash: TX, paidAt: new Date('2026-12-22T09:05:00Z'), reference: 'REF-PIN', metadata: { note: 'META-PIN' }, successUrl: 'https://shop.example/done?token=SUCCESS-PIN', isInternal: false, description: 'Two nights <b>in</b> May', ...more }) as unknown as OrderRow
  const m = paidNotice('Casa <i>Pin</i>', row(), 'https://www.pantessa.com')
  const all = m.subject + m.text + m.html
  check('email: it names the store, the amount, what arrived, what it was for, the order and when', ['Store: Casa <i>Pin</i>', 'Amount: 43.00 USDC', 'Arrived: 43.00 USDC on Base', 'For: Two nights <b>in</b> May', 'Order: co_abcdefghijklmnopqrstuvwx', 'Paid: 22 Dec 2026, 09:05 UTC'].every((l) => m.text.includes(l)), m.text)
  check('email: the payout address is its first six and last four; the buyer, the transaction, the reference, the metadata and the return page are not in it', m.text.includes(`Paid to: ${PAYEE.slice(0, 6)}…${PAYEE.slice(-4)}`) && ![PAYEE, BUYER, BUYER.slice(0, 8), TX, 'REF-PIN', 'META-PIN', 'SUCCESS-PIN'].some((x) => all.toLowerCase().includes(x.toLowerCase())))
  const links = all.match(/https?:\/\/[^\s"<]+/g) ?? []
  check('email: its only link is the dashboard\'s order list, with no query, no token and nothing that signs in', links.length === 2 && links.every((l) => l === 'https://www.pantessa.com/dashboard/checkout#cko-orders') && !/token|secret|whsec|yf_|signin|sign in/i.test(all), links.join())
  check('email: the order list\'s anchor is on the dashboard', /id="cko-orders"/.test(code('app/dashboard/checkout/page.tsx')))
  check('email: shop words are text in the HTML, never markup', m.html.includes('Casa &lt;i&gt;Pin&lt;/i&gt;') && m.html.includes('Two nights &lt;b&gt;in&lt;/b&gt; May') && !/<i>|<b>/.test(m.html))
  const eur = paidNotice('Casa', row({ displayCurrency: 'EUR', displayAmount: '36.50', description: null }), 'https://www.pantessa.com')
  check('email: a euro order shows both amounts, and an order with no description has no "For" line', eur.text.includes('Amount: 43.00 USDC (EUR 36.50)') && !/^For:/m.test(eur.text))
  const shares = paidNotice('Casa', row({ received: [{ symbol: 'AAPL', amount: '0.1234', chain: 'Robinhood Chain', valueUsd: 41.77, priceUsd: 338.5 }, { symbol: 'TSLA', amount: '0.01', chain: 'Robinhood Chain', valueUsd: 1.23 }] }), 'https://www.pantessa.com')
  // Re-pinned 2026-12-29 (squad stocks): the email now says what each holding was worth at the price read for this payment, as the order holds it
  // (a bookkeeper records that figure). It still never calls anything USDC received, quotes no price per share, and
  // puts no dollar figure in the subject.
  check('email (paid in shares): it says what arrived in the order row\'s words, calls the USDC figure the order\'s price, says what the shares were worth at the price read for this payment and that no USDC was sent, and quotes no price per share', shares.text.includes('Arrived: 0.1234 AAPL on Robinhood Chain + 0.01 TSLA on Robinhood Chain') && shares.text.includes('Order price: 43.00 USDC') && shares.text.includes('Worth at the price read for this payment: AAPL 41.77 USD + TSLA 1.23 USD') && /No USDC was sent for this order/.test(shares.text) && /Their worth moves with the market after they arrive/.test(shares.text) && !/^Amount:/m.test(shares.text) && !/USDC|41\.77|1\.23\b/.test(shares.subject) && !/338\.5|\$/.test(shares.subject + shares.text + shares.html), shares.text)
  const bare = paidNotice('Casa', row({ received: [{ symbol: 'AAPL', amount: '0.1234', chain: 'Robinhood Chain' }] }), 'https://www.pantessa.com')
  check('email (paid in shares, an order that holds no worth): it has no "Worth at the price read for this payment" line and invents none', !/Worth at the price read for this payment/.test(bare.text) && bare.text.includes('Arrived: 0.1234 AAPL on Robinhood Chain') && /No USDC was sent/.test(bare.text))
  check('email (paid in USDC): no word about shares or their worth', !/shares|Worth at the price read for this payment|Robinhood/.test(m.text + m.subject))
  const test = paidNotice('Casa', row({ isInternal: true }), 'https://www.pantessa.com')
  check('email (a test order): it says so in the subject and the body', /^Test order paid/.test(test.subject) && /This was a test order, not a sale/.test(test.text))
  check('email: no fee, no price of Checkout, nothing instant', !/\bfees?\b|instant|subscri|yeetful/i.test(all + shares.text))

  // Whether an address is on file.
  const env = { NEXT_PUBLIC_PRIVY_APP_ID: 'app', PRIVY_APP_SECRET: 'sec' }
  let calls = 0
  const privy = (status: number, body: unknown) => (async () => (calls++, new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch
  const down = (async () => { throw new TypeError('down') }) as unknown as typeof fetch
  const w = addr()
  const yes = await ownerEmailOnFile(w, env, privy(200, { linked_accounts: [{ type: 'wallet', address: w }, { type: 'email', address: 'a@shop.example' }] }))
  const again = await ownerEmailOnFile(w, env, privy(500, {}))
  check('address on file: a boolean, never the address, and kept in memory so a second look asks nobody', yes === true && again === true && calls === 1)
  const r = await Promise.all([ownerEmailOnFile(addr(), env, privy(404, {})), ownerEmailOnFile(addr(), env, down), ownerEmailOnFile(addr(), env, privy(500, {})), ownerEmailOnFile(addr(), {}, privy(200, {}))])
  check('address on file: no account is "none"; Privy down, failing, or no key here is "could not read", never "none"', r[0] === false && r[1] === null && r[2] === null && r[3] === null, JSON.stringify(r))

  // Source.
  const pay = code('lib/checkout/pay.ts')
  const upkeep = pay.slice(pay.indexOf('export async function upkeep'))
  check('source: pay.ts calls the email once, in upkeep, after the webhook', (pay.match(/mailPaid\(/g) ?? []).length === 1 && upkeep.indexOf('await fireWebhook(id)') > 0 && upkeep.indexOf('await fireWebhook(id)') < upkeep.indexOf('await mailPaid(id)'))
  const mail = code('lib/checkout/paid-mail.ts')
  // Re-pinned 2026-12-29: a failed email is tried again, so the claim also counts tries (scripts/spread-books-pins.ts).
  const writes = mail.match(/prisma\.\w+\.(update|updateMany|create|delete|upsert)\w*\(\{[\s\S]*?data: \{[^}]*\}/g) ?? []
  const wrote = writes.flatMap((w) => [...w.slice(w.lastIndexOf('data: {')).matchAll(/(\w+): /g)].map((m) => m[1]).filter((k) => k !== 'data'))
  check('source: the email code writes its own paid_mail columns and nothing else, and takes a try only on an order that is paid and is not taken up, or is due again', writes.length === 2 && (mail.match(/\.(update|updateMany|create|createMany|delete|deleteMany|upsert)\(\{?/g) ?? []).filter((w) => !/^\.update\($/.test(w)).length === 2 && wrote.every((k) => /^paidMail(At|Tries|RetryAt)$/.test(k)) && /status: 'paid'/.test(writes[0]) && /paidMailRetryAt: \{ lte: now \} \} : \{ paidMailAt: null \}/.test(writes[0]) && !/\$executeRaw|\$queryRaw/.test(mail), `${writes.length} ${wrote.join()}`)
  check('source: what is logged is a class or an outcome, never an address or an email', (mail.match(/console\.\w+\([^\n]*/g) ?? []).every((l) => !/\bto\b(?!r)|owner\)|merchant\.|order\.|\.message|mail\b(?!:)/.test(l.replace(/'[^']*'|`[^`$]*/g, ''))))
  check('source: the double answers only while the payment double is on (never on Vercel)', /if \(!file \|\| !fakePayOn\(env\)\) return null/.test(mail))
  check('source: a test event and "Send again" never reach the email', !/mailPaid|paid-mail/.test(code('lib/checkout/deliveries.ts') + code('lib/checkout/webhook.ts') + code('app/api/checkout/merchant/webhook-test/route.ts')))
  const route = code('app/api/checkout/merchant/route.ts')
  const patch = route.slice(route.indexOf('export async function PATCH'))
  check('source: the setting is saved after the session and origin checks, only from a boolean, and the route knows no API key', patch.indexOf('getSessionAddress()') < patch.indexOf('body.paidEmail') && patch.indexOf('sameOrigin(req)') < patch.indexOf('body.paidEmail') && /if \(typeof body\.paidEmail === 'boolean'\) data\.paidEmail = body\.paidEmail/.test(patch) && !/getBearer|getAuthAddress/.test(route))
}

async function money() {
  if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) return check('money: DATABASE_URL is the TEST database', false)
  const { default: prisma } = await import('../lib/db')
  const pay = await import('../lib/checkout/pay')
  const { mailPaid } = await import('../lib/checkout/paid-mail')
  const owner = addr()
  const stranger = addr()
  fs.writeFileSync(FILE, JSON.stringify({ [owner]: ['a@shop.example', 'b@shop.example'] }))
  let hooks = 0
  const shop = http.createServer((req, res) => { req.resume(); hooks++; res.writeHead(200).end('{}') })
  await new Promise<void>((r) => shop.listen(0, '127.0.0.1', r))
  const hookUrl = `http://localhost:${(shop.address() as AddressInfo).port}/hook`
  const ids: string[] = []
  const store = async (who: string, webhookUrl: string | null = null) => {
    const id = `cm_pins${randomBytes(6).toString('hex')}`
    ids.push(id)
    return (await prisma.checkoutMerchant.create({ data: { id, owner: who, name: 'Casa Pins', payoutAddress: addr(), webhookUrl, webhookSecret: `whsec_${randomBytes(12).toString('hex')}` } })) as unknown as import('../lib/checkout/pay').MerchantRow
  }
  const order = async (m: import('../lib/checkout/pay').MerchantRow) => {
    const made = await pay.createOrder(m, { amount: '12.34', currency: 'USD', description: 'A pin', successUrl: 'https://shop.example/done' }, true)
    if (!made.ok) throw new Error(made.error)
    return made.order.id
  }
  const payIt = async (id: string) => {
    const ask = await pay.payOrder(id, null)
    const done = await pay.payOrder(id, await signedPayment(privateKeyToAccount(generatePrivateKey()), ask.required as never))
    return done.body.status === 'paid' && done.followUp === true
  }
  const rowOf = (id: string) => prisma.checkoutOrder.findUniqueOrThrow({ where: { id } })
  try {
    const m = await store(owner)
    check('setting: a new store has the email on', (await prisma.checkoutMerchant.findUniqueOrThrow({ where: { id: m.id } })).paidEmail === true)

    // Not paid: nothing.
    const o = await order(m)
    await pay.upkeep(o)
    for (const status of ['settling', 'failed', 'expired']) {
      const x = await order(m)
      await prisma.checkoutOrder.update({ where: { id: x }, data: { status } })
      await pay.upkeep(x)
    }
    check('unpaid: an open, settling, failed or expired order sends nothing and is not taken up', outbox().length === 0 && (await prisma.checkoutOrder.count({ where: { merchantId: m.id, paidMailAt: { not: null } } })) === 0)

    // Paid: once, whoever comes.
    const paid = await payIt(o)
    await Promise.all([1, 2, 3, 4, 5].map(() => pay.upkeep(o)))
    await pay.upkeep(o)
    check('paid: one email to each address on the sign-in, and only once with five follow-ups at the same moment and one later', paid && about(o).length === 2 && about(o).map((x) => x.to).sort().join() === 'a@shop.example,b@shop.example' && !!(await rowOf(o)).paidMailAt, String(about(o).length))
    check('paid: the email is about this order, with its description and amount', about(o)[0]?.text.includes('For: A pin') && about(o)[0]?.text.includes('Amount: 12.34 USDC'))

    // Off.
    await prisma.checkoutMerchant.update({ where: { id: m.id }, data: { paidEmail: false } })
    const off = await order(m)
    await payIt(off)
    await pay.upkeep(off)
    await prisma.checkoutMerchant.update({ where: { id: m.id }, data: { paidEmail: true } })
    await pay.upkeep(off)
    check('setting off: an order paid meanwhile sends nothing, and turning it on again does not send it late', about(off).length === 0 && (await rowOf(off)).status === 'paid')

    // Old news.
    const old = await order(m)
    await payIt(old)
    await prisma.checkoutOrder.update({ where: { id: old }, data: { paidAt: new Date(Date.now() - 7 * 3600_000) } })
    await pay.upkeep(old)
    check('old: an order paid hours before this existed is not written about', about(old).length === 0)

    // Nobody to write to.
    const plain = await store(stranger)
    const p = await order(plain)
    await payIt(p)
    check('no address on the sign-in: nothing is sent and the order is paid', (await mailPaid(p)) === 'no-address' && about(p).length === 0 && (await rowOf(p)).status === 'paid')

    // Mail breaks: the payment and the webhook do not notice.
    const shopOwner = addr()
    const hooked = await store(shopOwner, hookUrl)
    const b = await order(hooked)
    await payIt(b)
    fs.renameSync(FILE, `${FILE}.away`)
    await pay.upkeep(b)
    fs.renameSync(`${FILE}.away`, FILE)
    const br = await rowOf(b)
    check('a mail failure: the order stays paid and its webhook is delivered once, in one round', br.status === 'paid' && !!br.webhookDeliveredAt && br.webhookAttempts === 1 && hooks === 1 && !!br.paidMailAt, `${br.status} ${br.webhookAttempts} ${hooks}`)
    const outcomes: string[] = []
    const deps = { emailsOf: async () => ['a@shop.example'], send: async () => true, origin: 'https://www.pantessa.com', timeoutMs: 1500 }
    const before = outbox().length
    let waited = 0
    for (const bad of [{ send: async () => false }, { send: async () => Promise.reject(new Error('x')) }, { emailsOf: async () => Promise.reject(new Error('x')) }, { send: () => new Promise<boolean>(() => {}) }]) {
      const id = await order(hooked)
      await payIt(id)
      const t = Date.now()
      outcomes.push(await mailPaid(id, { ...deps, ...bad }))
      waited = Date.now() - t
      const r = await rowOf(id)
      if (r.status !== 'paid' || r.webhookAttempts !== 0 || r.webhookDeliveredAt) outcomes.push('ROW CHANGED')
    }
    check('a mail service that refuses, throws or never answers: mailPaid returns, on its own clock, with the order\'s status and webhook marks as they were', outcomes.join() === 'not-sent,not-sent,error,timeout' && waited < 3000 && outbox().length === before, `${outcomes.join()} ${waited}ms`)
  } finally {
    shop.close()
    await prisma.checkoutOrder.deleteMany({ where: { merchantId: { in: ids } } })
    await prisma.checkoutMerchant.deleteMany({ where: { id: { in: ids } } })
    await prisma.$executeRaw`DELETE FROM checkout_webhook_deliveries WHERE merchant_id = ANY(${ids}::text[])`.catch(() => 0)
  }
}

async function served() {
  const { default: prisma } = await import('../lib/db')
  const { SignJWT } = await import('jose')
  const { generateKey } = await import('../lib/api-key')
  const owner = addr()
  const id = `cm_pins${randomBytes(6).toString('hex')}`
  await prisma.checkoutMerchant.create({ data: { id, owner, name: 'Casa Served', payoutAddress: addr(), webhookSecret: 'whsec_pins_served' } })
  const key = generateKey()
  const keyRow = await prisma.apiKey.create({ data: { ownerAddress: owner, label: 'paid mail pins', hash: key.hash, prefix: key.prefix } })
  try {
    const jwt = await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(process.env.SESSION_SECRET!))
    const cookieName = /'([a-z_]+)'/i.exec((/COOKIE[A-Z_]* = '[^']+'/.exec(fs.readFileSync('lib/auth.ts', 'utf8')) ?? [''])[0])?.[1] ?? ''
    const cookie = `${cookieName}=${jwt}`
    const url = `${BASE}/api/checkout/merchant`
    const patch = (body: unknown, headers: Record<string, string>) => fetch(url, { method: 'PATCH', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const stored = async () => (await prisma.checkoutMerchant.findUniqueOrThrow({ where: { id } })).paidEmail
    const byKey = await patch({ paidEmail: false }, { authorization: `Bearer ${key.secret}` })
    const afterKey = await stored()
    const foreign = await patch({ paidEmail: false }, { cookie, origin: 'https://evil.example' })
    const afterForeign = await stored()
    check('served: the owner\'s own API key cannot change the setting (401), nor can another site with the cookie (403)', byKey.status === 401 && afterKey === true && foreign.status === 403 && afterForeign === true, `${byKey.status} ${foreign.status}`)
    const read = async () => (await (await fetch(url, { headers: { cookie } })).json()) as { merchant: { paidEmail: boolean } }
    const first = (await read()).merchant?.paidEmail
    const off = await patch({ paidEmail: false }, { cookie, origin: BASE })
    const second = (await read()).merchant?.paidEmail
    const junk = await patch({ paidEmail: 'yes' }, { cookie, origin: BASE })
    const third = await stored()
    check('served: a signed-in owner reads it on, turns it off and reads it off; a value that is not true or false changes nothing', first === true && off.status === 200 && second === false && junk.status === 200 && third === false, `${first} ${off.status} ${second} ${third}`)
    const ask = await fetch(`${url}?ask=email`, { headers: { cookie } })
    const body = (await ask.json()) as Record<string, unknown>
    const anon = await fetch(`${url}?ask=email`)
    check('served: "is an address on file" answers one field, true, false or null, to a session only', ask.status === 200 && Object.keys(body).join() === 'emailOnFile' && [true, false, null].includes(body.emailOnFile as boolean) && anon.status === 401, JSON.stringify(body))
  } finally {
    await prisma.checkoutMerchant.deleteMany({ where: { id } })
    await prisma.apiKey.deleteMany({ where: { id: keyRow.id } })
  }
}

async function main() {
  try {
    await pure()
    await money()
    if (BASE) await served()
  } finally {
    for (const f of [FILE, `${FILE}.sent`]) fs.rmSync(f, { force: true })
  }
  console.log(`\nfirst sale mail pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served routes not walked: no BASE)'}\n`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
