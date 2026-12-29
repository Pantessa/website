// A store's books (2026-12-29): orders as a CSV file (lib/checkout/export) and the paid-order email tried again
// (lib/checkout/paid-mail).
//   npm run pins:spread-books                               pure and source pins, and the retry on the TEST database
//   BASE=http://localhost:<port> npm run pins:spread-books  the served export too
// No money and no mail: the address lookup and the mail service are doubles, and where the real sender is used the
// network is a stub. Every row is removed.
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { EXPORT_HEADER, EXPORT_ROWS_MAX, csvCell, exportFilename, ordersCsv, type ExportRow } from '../lib/checkout/export'

if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '')
  }
}
const BASE = (process.env.BASE ?? '').replace(/\/+$/, '')
const FILE = path.join(os.tmpdir(), `spread-books-pins-${randomBytes(6).toString('hex')}.json`)
process.env.CREDITS_X402_FAKE = '1'
process.env.CHECKOUT_LOCAL_URLS = '1'
process.env.CHECKOUT_MAIL_FAKE_FILE = FILE
process.env.RESEND_API_KEY = 're_pin_not_a_key'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? '✅' : '❌'} ${name}${!ok && extra ? ` (${extra})` : ''}`)
}
const code = (p: string) => fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
const orderId = () => `co_${randomBytes(12).toString('hex')}`

/** A strict RFC 4180 reader: what a spreadsheet with a comma separator sees. */
function readCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = '' } else if (c === '\n' || (c === '\r' && text[i + 1] === '\n')) {
      if (c === '\r') i++
      rows[rows.length - 1].push(cell); cell = ''; rows.push([])
    } else cell += c
  }
  rows.pop()
  return rows
}
const runs = (cell: string) => /^[\s]*[=+\-@]/.test(cell)

const HOSTILE = ['=HYPERLINK("https://evil.example","Pay")', '+1', '-1', '@SUM(A1)', '\t=1+1', '\r=1+1', ' =1+1', '\uFF1D1+1', 'a;=1+1', 'a\n=1+1', 'a\t@x', 'say "hi"', 'one, two', 'line\nbreak', '"=1+1"', "'=1", '=1;"=2",\n=3']

function pure() {
  const table: [string, string][] = [
    ['=HYPERLINK("https://evil.example","Pay")', `"'=HYPERLINK(""https://evil.example"",""Pay"")"`],
    ['+1', "'+1"], ['-1', "'-1"], ['@SUM', "'@SUM"], ['\tx', `"'\tx"`], ['\rx', `"'\rx"`],
    ['say "hi"', '"say ""hi"""'], ['one, two', '"one, two"'], ['line\nbreak', '"line\nbreak"'],
    ['Casa São João 🏖️', 'Casa São João 🏖️'], ['', ''], ['2026-12-29T10:00:00.000Z', '2026-12-29T10:00:00.000Z'], ['43.00', '43.00'], ['Stay 12-15 March', 'Stay 12-15 March'],
  ]
  for (const [raw, want] of table) check(`cell: ${JSON.stringify(raw).slice(0, 40)}`, csvCell(raw) === want, JSON.stringify(csvCell(raw)))
  check('cell: null and undefined are an empty cell', csvCell(null) === '' && csvCell(undefined) === '')
  check('cell: every hostile text is one cell again, and none starts a formula', HOSTILE.every((h) => { const r = readCsv(`${csvCell(h)},z\r\n`); return r.length === 1 && r[0].length === 2 && r[0][1] === 'z' && !runs(r[0][0]) }))
  check('cell: nor does any piece of it where the separator is a semicolon or a tab', HOSTILE.every((h) => [';', '\t'].every((sep) => `x,${csvCell(h)}`.split(new RegExp(`[${sep}\\r\\n]`)).every((p) => !runs(p)))))

  const row = (more: object = {}) => ({ id: 'co_abcdefghijklmnopqrstuvwx', merchantId: 'cm_SECRETID', payoutAddress: '0x1111111111111111111111111111111111111111', network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '43000000', displayCurrency: 'EUR', displayAmount: '36.50', fxRate: 1.17, status: 'paid', payer: '0x2222222222222222222222222222222222222222', payKey: 'PAYKEY', txHash: `0x${'ab'.repeat(32)}`, paidAt: new Date('2026-12-22T09:05:00Z'), createdAt: new Date('2026-12-22T09:00:00Z'), expiresAt: new Date('2026-12-22T09:15:00Z'), reference: '=REF', metadata: { email: 'guest@home.example' }, successUrl: 'https://shop.example/done?token=RETURNTOKEN', cancelUrl: null, note: 'INTERNALNOTE', isInternal: false, description: 'Two nights', payLinkId: 'cl_x', linkTitle: 'Link title', ...more }) as unknown as ExportRow
  const read = (...rows: ExportRow[]) => readCsv(ordersCsv(rows, Date.parse('2026-12-29T00:00:00Z')).slice(1)).map((r) => r)
  const at = (r: string[], name: string) => r[EXPORT_HEADER.indexOf(name)]
  const [head, one] = read(row())
  check('file: it starts with a byte order mark and its lines end in CRLF', ordersCsv([]).startsWith('\uFEFFOrder ID,') && ordersCsv([]).endsWith('\r\n'))
  check('file: no orders is the header row and nothing else', read().length === 1 && read()[0].join() === EXPORT_HEADER.join())
  check('file: a paid euro order: amount as asked, USDC received, both times in UTC, the hash and the payer', head.length === one.length && at(one, 'Amount') === '36.50' && at(one, 'Currency') === 'EUR' && at(one, 'USDC received') === '43.00' && at(one, 'Paid at (UTC)') === '2026-12-22T09:05:00.000Z' && at(one, 'Made at (UTC)') === '2026-12-22T09:00:00.000Z' && at(one, 'Status') === 'paid' && at(one, 'Transaction') === `0x${'ab'.repeat(32)}` && at(one, 'Paid from') === '0x2222222222222222222222222222222222222222' && at(one, 'Chain') === 'Base' && at(one, 'Reference') === "'=REF" && at(one, 'Mode') === 'live', one.join('|'))
  check('file: the metadata, the return page, the note, the payout address and the store\'s id are not in it', !/guest@|RETURNTOKEN|INTERNALNOTE|PAYKEY|SECRETID|0x1111/.test(ordersCsv([row()])))
  const open = read(row({ status: 'open', paidAt: null, isInternal: true, description: null }))[1]
  check('file: an order past its time reads expired, with nothing received, no hash and no payer; a link\'s title stands in for a missing description; test says test', at(open, 'Status') === 'expired' && ['Paid at (UTC)', 'USDC received', 'Transaction', 'Paid from', 'Chain'].every((c) => at(open, c) === '') && at(open, 'Description') === 'Link title' && at(open, 'Mode') === 'test', open.join('|'))
  const other = read(row({ received: [{ symbol: 'AAPL', amount: '0.1234', chain: 'Robinhood Chain', txHash: '0xfeed' }, { symbol: 'TSLA', amount: '0.01', chain: 'Robinhood Chain', txHash: '0xfeed' }] }))[1]
  check('file: an order paid in other tokens never claims USDC was received', at(other, 'USDC received') === '' && at(other, 'Other tokens received') === '0.1234 AAPL + 0.01 TSLA' && at(other, 'Transaction') === '0xfeed' && at(other, 'Chain') === 'Robinhood Chain', other.join('|'))
  check('file: its name has the date, and says so when older orders were left out', exportFilename(new Date('2026-12-29T23:00:00Z'), false) === 'pantessa-orders-2026-12-29.csv' && exportFilename(new Date('2026-12-29T23:00:00Z'), true) === `pantessa-orders-2026-12-29-newest-${EXPORT_ROWS_MAX}.csv`)

  const route = code('app/api/checkout/merchant/export/route.ts')
  check('source: the export takes a session, refuses an API key, and reads orders and links by the session\'s own store only', route.indexOf("req.headers.get('authorization')") > 0 && route.indexOf('getSessionAddress()') < route.indexOf('merchantOf(owner)') && !/getBearer|getAuthAddress|merchantCaller|linkCaller|searchParams|nextUrl/.test(route) && (route.match(/findMany\(\{ where: \{ merchantId: merchant\.id \}/g) ?? []).length === 2 && (route.match(/prisma\./g) ?? []).length === 2 && /take: EXPORT_ROWS_MAX \+ 1/.test(route) && !/export async function (POST|PATCH|PUT|DELETE)/.test(route))
  const panel = code('components/dashboard/checkout/OrdersPanel.tsx')
  check('source: the panel offers the file only beside a list of orders', (panel.match(/merchant\/export/g) ?? []).length === 1 && panel.indexOf('data-checkout-orders-empty') < panel.indexOf('merchant/export') && panel.indexOf('merchant/export') < panel.indexOf('<ul '))
  const mail = code('lib/checkout/paid-mail.ts')
  check('source: the email\'s link starts at this deployment\'s own address (SITE_URL), the constant the change emails use', /origin: SITE_URL,/.test(mail) && /origin: SITE_URL \}/.test(code('lib/checkout/changes.ts')) && /process\.env\.NEXT_PUBLIC_SITE_URL \?\? 'https:\/\/www\.pantessa\.com'/.test(code('lib/site-url.ts')))
  check('source: the cron asks for the emails that are due again', /await sweepPaidMail\(\)/.test(code('app/api/cron/checkout/route.ts')))
}

const paidRow = (merchantId: string, more: object = {}) => ({ id: orderId(), merchantId, payoutAddress: addr(), network: 'eip155:8453', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountAtomic: '12340000', displayCurrency: 'USD', displayAmount: '12.34', successUrl: 'https://shop.example/done', status: 'paid', expiresAt: new Date(Date.now() + 900_000), paidAt: new Date(), payer: addr(), txHash: `0x${randomBytes(32).toString('hex')}`, webhookDeliveredAt: new Date(), isInternal: true, ...more })
const storeRow = (owner: string, name: string) => ({ id: `cm_pins${randomBytes(6).toString('hex')}`, owner, name, payoutAddress: addr(), webhookSecret: `whsec_${randomBytes(12).toString('hex')}` })

async function retry() {
  const { default: prisma } = await import('../lib/db')
  const M = await import('../lib/checkout/paid-mail')
  const outbox = (id: string) => (fs.existsSync(`${FILE}.sent`) ? fs.readFileSync(`${FILE}.sent`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { to: string; text: string }) : []).filter((m) => m.text.includes(id))
  const owner = addr()
  const m = storeRow(owner, 'Casa Retry')
  fs.writeFileSync(FILE, JSON.stringify({ [owner]: ['a@shop.example'] }))
  await prisma.checkoutMerchant.create({ data: m })
  const make = async (more: object = {}) => (await prisma.checkoutOrder.create({ data: paidRow(m.id, more) })).id
  const row = (id: string) => prisma.checkoutOrder.findUniqueOrThrow({ where: { id } })
  const due = (id: string) => prisma.checkoutOrder.update({ where: { id }, data: { paidMailRetryAt: new Date(Date.now() - 1000) } })
  const refuse = (on: boolean) => (on ? fs.writeFileSync(`${FILE}.fail`, '') : fs.rmSync(`${FILE}.fail`, { force: true }))
  try {
    // Fail, then succeed.
    refuse(true)
    const a = await make()
    const first = await M.mailPaid(a)
    const r1 = await row(a)
    const early = await M.mailPaid(a)
    refuse(false)
    const stillEarly = await M.mailPaid(a)
    check('retry: a refused email leaves a next try a few minutes on, and nothing goes before then', first === 'not-sent' && early === 'not-due' && stillEarly === 'not-due' && outbox(a).length === 0 && r1.paidMailTries === 1 && Math.abs((r1.paidMailRetryAt?.getTime() ?? 0) - Date.now() - 4 * 60_000) < 30_000, `${first} ${early} ${stillEarly}`)
    await due(a)
    const together = await Promise.all([1, 2, 3, 4, 5].map(() => M.mailPaid(a)))
    await M.mailPaid(a)
    const r2 = await row(a)
    check('retry: fail then succeed is exactly one email, with five passes at the same moment and one later', together.filter((o) => o === 'sent').length === 1 && outbox(a).length === 1 && r2.paidMailTries === 2 && r2.paidMailRetryAt === null, `${together.join()} ${outbox(a).length}`)
    check('retry: the order and its webhook marks are as they were', r2.status === 'paid' && r2.webhookAttempts === 0 && r2.paidMailAt?.getTime() === r1.paidMailAt?.getTime())

    // The cap.
    refuse(true)
    const b = await make()
    const outs: string[] = []
    for (let i = 0; i < M.PAID_MAIL_TRIES_MAX; i++) {
      outs.push(await M.mailPaid(b))
      if (i < M.PAID_MAIL_TRIES_MAX - 1) await due(b)
    }
    const last = await row(b)
    refuse(false)
    const after = await M.mailPaid(b)
    await due(b)
    const forced = await M.mailPaid(b)
    check(`retry: after ${M.PAID_MAIL_TRIES_MAX} refused tries nothing more is owed and nothing goes, even if a date were set`, outs.every((o) => o === 'not-sent') && last.paidMailRetryAt === null && after === 'not-due' && forced === 'not-due' && outbox(b).length === 0, `${outs.join()} ${after} ${forced}`)
    check('retry: the tries together fit well inside the window', M.PAID_MAIL_RETRY_GAPS_MIN.reduce((x, y) => x + y, 0) * 60_000 < M.PAID_MAIL_WINDOW_MS / 2 && M.PAID_MAIL_WINDOW_MS < 24 * 3600_000 && M.PAID_MAIL_RETRY_GAPS_MIN.every((g) => g * 60_000 > 10 * M.PAID_MAIL_TIMEOUT_MS))

    // The window, the setting, rows from before.
    refuse(true)
    const old = await make()
    await M.mailPaid(old)
    refuse(false)
    await prisma.checkoutOrder.update({ where: { id: old }, data: { paidAt: new Date(Date.now() - 7 * 3600_000), paidMailRetryAt: new Date(0) } })
    check('retry: past six hours a failed email is not tried again', (await M.mailPaid(old)) === 'not-due' && outbox(old).length === 0)
    refuse(true)
    const off = await make()
    await M.mailPaid(off)
    refuse(false)
    await prisma.checkoutMerchant.update({ where: { id: m.id }, data: { paidEmail: false } })
    const never = await make()
    const offFirst = await M.mailPaid(never)
    await due(off)
    const offRetry = await M.mailPaid(off)
    await prisma.checkoutMerchant.update({ where: { id: m.id }, data: { paidEmail: true } })
    const back = [await M.mailPaid(off), await M.mailPaid(never)]
    check('retry: with the setting off nothing goes, first try or later one, and turning it on again sends nothing late', offFirst === 'off' && offRetry === 'off' && back.join() === 'not-due,not-due' && outbox(off).length + outbox(never).length === 0, `${offFirst} ${offRetry} ${back.join()}`)
    const before = await make({ paidMailAt: new Date(Date.now() - 60_000) })
    check('retry: an order whose email was taken up before this existed is never written about again', (await M.mailPaid(before)) === 'not-due' && outbox(before).length === 0)

    // The mail service took it and the answer never came. A service that keeps keys, as the real one does.
    const kept = new Map<string, string>()
    let delivered = 0
    const service = (answer: boolean): import('../lib/checkout/paid-mail').PaidMailDeps => ({
      emailsOf: async () => ['a@shop.example'],
      send: async (mail) => {
        const body = JSON.stringify([mail.to, mail.subject, mail.text, mail.html])
        const had = kept.get(mail.idempotencyKey)
        if (had === undefined) { kept.set(mail.idempotencyKey, body); delivered++ }
        if (!answer) return new Promise<boolean>(() => {})
        return had === undefined || had === body
      },
      origin: 'https://www.pantessa.com',
      timeoutMs: 1500,
    })
    const c = await make()
    const lost = await M.mailPaid(c, service(false))
    const owed = await row(c)
    await due(c)
    const again = await M.mailPaid(c, service(true))
    const settled = await row(c)
    check('timeout after the service took it: the next try carries the same key and the same words, so one email is delivered and the order is settled', lost === 'timeout' && !!owed.paidMailRetryAt && again === 'sent' && delivered === 1 && kept.size === 1 && settled.paidMailRetryAt === null, `${lost} ${again} ${delivered}`)
    const d = await make()
    await M.mailPaid(d, service(false))
    await prisma.checkoutMerchant.update({ where: { id: m.id }, data: { name: 'Casa Renamed' } })
    await due(d)
    check('timeout, then the store is renamed: the service refuses the changed repeat, which is still one email', (await M.mailPaid(d, service(true))) === 'not-sent' && delivered === 2 && kept.size === 2)
    check('key: one per order and address, whatever the letter case, and it does not hold the address', M.paidMailKey(c, 'A@shop.example') === M.paidMailKey(c, 'a@shop.example ') && M.paidMailKey(c, 'a@shop.example') !== M.paidMailKey(d, 'a@shop.example') && M.paidMailKey(c, 'a@shop.example') !== M.paidMailKey(c, 'b@shop.example') && !M.paidMailKey(c, 'a@shop.example').includes('@') && M.paidMailKey(c, 'a').length < 256)
    const e = await make()
    check('an address list that could not be read is a failure to try again; an empty one is final', (await M.mailPaid(e, { ...service(true), emailsOf: async () => null })) === 'not-sent' && !!(await row(e)).paidMailRetryAt && (await due(e), await M.mailPaid(e, { ...service(true), emailsOf: async () => [] })) === 'no-address' && (await row(e)).paidMailRetryAt === null)

    // The cron's own pass, for a store whose webhook got through.
    refuse(true)
    const s = await make()
    await M.mailPaid(s)
    refuse(false)
    // Due since the epoch, so a pass of one takes this order and leaves the shared database's others alone.
    await prisma.checkoutOrder.update({ where: { id: s }, data: { paidMailRetryAt: new Date(0) } })
    await M.sweepPaidMail(1)
    await M.mailPaid(s)
    check('cron: an order with nothing else left to do gets its email on a later pass, once', outbox(s).length === 1)

    // The real sender, with the network stubbed.
    const { sendEmail } = await import('../lib/email')
    const real = globalThis.fetch
    const asked: { url: string; headers: Record<string, string> }[] = []
    globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => (asked.push({ url: String(url), headers: init.headers }), new Response('{}', { status: 200 }))) as unknown as typeof fetch
    try {
      await sendEmail({ to: 'pin@pin-shop.dev', subject: 's', html: 'h', idempotencyKey: 'k1' })
      await sendEmail({ to: 'pin@pin-shop.dev', subject: 's', html: 'h' })
    } finally {
      globalThis.fetch = real
    }
    check('sender: the key goes to the mail service as its Idempotency-Key header, and every other email is sent as before', asked.length === 2 && asked[0].url === 'https://api.resend.com/emails' && asked[0].headers['idempotency-key'] === 'k1' && !('idempotency-key' in asked[1].headers))
  } finally {
    await prisma.checkoutOrder.deleteMany({ where: { merchantId: m.id } })
    await prisma.checkoutMerchant.deleteMany({ where: { id: m.id } })
  }
}

async function served() {
  const { default: prisma } = await import('../lib/db')
  const { SignJWT } = await import('jose')
  const { generateKey } = await import('../lib/api-key')
  const url = `${BASE}/api/checkout/merchant/export`
  const cookieOf = async (owner: string) => `yf_session=${await new SignJWT({ address: owner }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(process.env.SESSION_SECRET!))}`
  const [A, B, C, NONE] = [addr(), addr(), addr(), addr()]
  const [a, b, c] = [storeRow(A, 'Casa A'), storeRow(B, 'Casa B'), storeRow(C, 'Casa C')]
  const ids = [a.id, b.id, c.id]
  const key = generateKey()
  const keyRow = await prisma.apiKey.create({ data: { ownerAddress: A, label: 'books pins', hash: key.hash, prefix: key.prefix } })
  try {
    await prisma.checkoutMerchant.createMany({ data: [a, b, c] })
    const mine = [paidRow(a.id, { createdAt: new Date(Date.now() - 60_000), description: '=HYPERLINK("https://evil.example","São, João")', metadata: { email: 'guest@home.example' } }), paidRow(a.id, { status: 'open', paidAt: null, txHash: null, payer: null, webhookDeliveredAt: null, reference: '@SUM(A1)' })]
    const theirs = paidRow(b.id, { reference: 'THEIRS' })
    await prisma.checkoutOrder.createMany({ data: [...mine, theirs] })
    const anon = await fetch(url)
    const byKey = await fetch(url, { headers: { authorization: `Bearer ${key.secret}` } })
    const both = await fetch(url, { headers: { authorization: `Bearer ${key.secret}`, cookie: await cookieOf(A) } })
    check('served: signed out is 401, and the owner\'s own API key does not open it', anon.status === 401 && byKey.status === 401 && both.status === 401 && !(await byKey.text()).includes('co_'), `${anon.status} ${byKey.status} ${both.status}`)
    const get = async (owner: string, q = '') => {
      const res = await fetch(url + q, { headers: { cookie: await cookieOf(owner) } })
      const bytes = Buffer.from(await res.arrayBuffer())
      return { res, bytes, text: bytes.toString('utf8').replace(/^\uFEFF/, '') }
    }
    const got = await get(A)
    const rows = readCsv(got.text)
    check('served: a CSV file with a dated name, kept by no cache, starting with the mark spreadsheets need', got.res.status === 200 && got.res.headers.get('content-type') === 'text/csv; charset=utf-8' && /^attachment; filename="pantessa-orders-\d{4}-\d\d-\d\d\.csv"$/.test(got.res.headers.get('content-disposition') ?? '') && /no-store/.test(got.res.headers.get('cache-control') ?? '') && got.bytes.subarray(0, 3).toString('hex') === 'efbbbf', `${got.res.headers.get('content-type')} ${got.res.headers.get('content-disposition')}`)
    check('served: the owner\'s own orders, newest first, and none of another store\'s', rows.length === 3 && rows[1][0] === mine[1].id && rows[2][0] === mine[0].id && !got.text.includes(theirs.id) && !got.text.includes('THEIRS'), rows.map((r) => r[0]).join())
    check('served: asking for another store by name changes nothing', (await get(A, `?merchantId=${b.id}&owner=${B}`)).text === got.text)
    check('served: typed text comes out as text', rows.flat().every((x) => !runs(x)) && rows[2].includes(`'=HYPERLINK("https://evil.example","São, João")`) && rows[1].includes("'@SUM(A1)"))
    check('served: no key, no webhook secret, no email address, no payout address and no store id in the file', !/yf_|whsec_|[\w.]+@[\w-]+\.\w/.test(got.text) && !ids.some((x) => got.text.includes(x)) && !got.text.includes(mine[0].payoutAddress))
    const empty = await get(C)
    const none = await get(NONE)
    check('served: a store with no orders gets the header row; a wallet with no store gets 404', empty.res.status === 200 && readCsv(empty.text).length === 1 && none.res.status === 404, `${empty.res.status} ${none.res.status}`)
  } finally {
    await prisma.checkoutOrder.deleteMany({ where: { merchantId: { in: ids } } })
    await prisma.checkoutMerchant.deleteMany({ where: { id: { in: ids } } })
    await prisma.apiKey.deleteMany({ where: { id: keyRow.id } })
  }
}

async function main() {
  try {
    pure()
    if (!/ep-tiny-butterfly/.test(process.env.DATABASE_URL ?? '')) check('DATABASE_URL is the TEST database', false)
    else {
      await retry()
      if (BASE) await served()
    }
  } finally {
    for (const f of [FILE, `${FILE}.sent`, `${FILE}.fail`]) fs.rmSync(f, { force: true })
  }
  console.log(`\nspread books pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served export not walked: no BASE)'}\n`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
