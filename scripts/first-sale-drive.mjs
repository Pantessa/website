// The first sale, end to end, as one stranger in a real browser (squad first-sale, 2026-12-22).
//
// Signed out on the home: the main button is in the first screen, goes to /start, and /start opens the sign-in. A
// throwaway wallet signs in, lands on the store's first run, takes the LINKS way (name, payout, first link) and is
// never shown a key or a webhook secret. A buyer in a second browser context opens that link, goes on to the pay page
// and pays with the payment double. The owner is emailed ONCE (the mail double), and the store page shows the paid
// order. Then a second fresh owner takes the SITE way: keys shown once, a webhook address, a signed test event.
// The paid receipt, and nothing before it, ends with the line about a store of one's own; a press opens /start in a new
// tab. The owner downloads the orders as a file with a real press and the file is read. At the wide width the first
// email is refused by the mail double, and the cron sends the one email when it is due (squad spread, 2026-12-29).
// All of it at 390 wide and at 1440. On every screen: one h1, no sideways scroll, no banned word, no page error.
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 CHECKOUT_STOCK_SOURCES=1 \
//     CHECKOUT_MAIL_FAKE_FILE=<file> npx next start -p <port>
//   CHECKOUT_MAIL_FAKE_FILE=<the same file> BASE=http://localhost:<port> [CDP_PORT=9660] [SHOP_PORT=4596]
//     [WIDTHS=390,1440] [SHOTS=<dir>] [EXPECT_STOCKS=on|off] node scripts/first-sale-drive.mjs
//
// Build with the same CHECKOUT_STOCK_SOURCES the server is started with. The home is drawn at build time and drawn again
// a minute later, so otherwise its first answers have the other setting, and this script reads the setting from the home.
//
// No money and no email anywhere. Every wallet is a fresh, never-funded key made for the run: the owners sign one
// sign-in message each, the buyer signs only an EIP-3009 authorization on USDC's own Base domain, from itself, to the
// store's payout address, for exactly the order's amount. What the buyer "holds" is told to the page by this script.
// Every press is a real mouse event at the element's centre, after checking it is the element on top there. Every
// request carries `x-yf-internal-run: 1`. What was made is removed at the end and counted.
import { spawn, spawnSync } from 'node:child_process'
import { createHmac, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9660)
const SHOP_PORT = Number(process.env.SHOP_PORT ?? 4596)
const BASE = process.env.BASE ?? 'http://localhost:4860'
const MAIL_FILE = process.env.CHECKOUT_MAIL_FAKE_FILE ?? ''
// Optional: the file the server was started with as CHECKOUT_FUND_FAKE_FILE (what the buyer's wallet holds).
const FUND_FILE = process.env.FUND_FILE ?? ''
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'first-sale-drive')
const PREFIX = process.env.SHOT_PREFIX ?? 'qa'
const PROFILE = path.join(os.tmpdir(), `first-sale-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
const WIDTHS = (process.env.WIDTHS ?? '390,1440').split(',').map(Number)
const OWNER_MAIL = 'owner@shop.example'
const USDC = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE) || !MAIL_FILE) {
  console.error('BASE must be a local server running the doubles, and CHECKOUT_MAIL_FAKE_FILE the file it was started with.')
  process.exit(1)
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(MAIL_FILE, '{}')
fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
fs.rmSync(`${MAIL_FILE}.fail`, { force: true })
const DOWNLOADS = fs.mkdtempSync(path.join(os.tmpdir(), 'first-sale-drive-files-'))
const mails = () => (fs.existsSync(`${MAIL_FILE}.sent`) ? fs.readFileSync(`${MAIL_FILE}.sent`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} first sale: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/checkout-merchant-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// ── the site store's own server: it receives the webhook ──
const hooks = []
const shop = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    if (req.method === 'POST') hooks.push({ raw, signature: String(req.headers['x-pantessa-signature'] ?? ''), event: req.headers['x-pantessa-event'] })
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}')
  })
})
await new Promise((r) => shop.listen(SHOP_PORT, '127.0.0.1', r))
const signedBy = (hook, secret) => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(hook?.signature ?? '')
  if (!m || !secret) return false
  return timingSafeEqual(createHmac('sha256', secret).update(`${m[1]}.${hook.raw}`).digest(), Buffer.from(m[2], 'hex'))
}

/** An injected wallet. `on`: connected from the start (the buyer); otherwise only once it is asked (the owner). */
const injected = (address, on) => `(() => {
  const ADDR = '${address}', listeners = {}, waiting = {}; let n = 0, chain = '0x2105', on = ${on};
  try { on = on || sessionStorage.getItem('fs.wallet') === '1' } catch {}
  window.__fsDone = (id, result, error) => { const p = waiting[id]; delete waiting[id]; if (!p) return; if (error) { const e = new Error(error); e.code = 4001; p.rej(e) } else p.res(result) };
  const provider = {
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'wallet_requestPermissions') { on = true; try { sessionStorage.setItem('fs.wallet', '1') } catch {} }
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return on ? [ADDR] : [];
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return on ? [{ parentCapability: 'eth_accounts' }] : [];
      if (method === 'eth_chainId') return chain;
      if (method === 'net_version') return String(parseInt(chain, 16));
      if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; setTimeout(() => (listeners.chainChanged || []).forEach((f) => f(chain)), 0); return null }
      if (method === 'wallet_addEthereumChain') return null;
      return new Promise((res, rej) => { waiting[++n] = { res, rej }; window.__fsSign(JSON.stringify({ id: n, method, params: params || [] })) });
    },
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn) },
    removeListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn) },
  };
  const detail = Object.freeze({ info: { uuid: 'mock-0001-0000-0000-000000000060', name: 'Mock Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'dev.mock.wallet' }, provider });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce); announce();
})()`

/** An owner's wallet: it signs the sign-in message, and nothing else. */
function ownerWallet() {
  const account = privateKeyToAccount(generatePrivateKey())
  const w = { account, address: account.address.toLowerCase(), asked: [] }
  w.request = async (method, params) => {
    w.asked.push(method)
    if (method === 'personal_sign') return account.signMessage({ message: { raw: params[0] } })
    throw new Error('User rejected the request.')
  }
  return w
}
/** The buyer's wallet: one authorization, to the store's payout address, for the order's exact amount. */
function buyerWallet(to, atomic) {
  const account = privateKeyToAccount(generatePrivateKey())
  const w = { account, address: account.address.toLowerCase(), asked: [], signed: 0 }
  w.request = async (method, params) => {
    w.asked.push(method)
    if (method !== 'eth_signTypedData_v4') throw new Error('User rejected the request.')
    const td = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1]
    const d = td.domain ?? {}
    const m = td.message ?? {}
    if (d.name !== USDC.name || Number(d.chainId) !== USDC.chainId || String(d.verifyingContract).toLowerCase() !== USDC.verifyingContract) throw new Error('not the USDC domain on Base')
    if (td.primaryType !== 'TransferWithAuthorization' || String(m.from).toLowerCase() !== w.address || String(m.to).toLowerCase() !== to || String(m.value) !== atomic) throw new Error('not this order')
    const { EIP712Domain: _drop, ...types } = td.types
    w.signed++
    return account.signTypedData({ domain: d, types, primaryType: td.primaryType, message: m })
  }
  return w
}
const balancesBody = (url, address) => ({ address, at: new Date().toISOString(), ethUsd: 1437.4, chains: (new URL(url).searchParams.get('chains') ?? 'base').split(',').map((key) => ({ key, id: { base: 8453, ethereum: 1, arbitrum: 42161, optimism: 10 }[key] ?? 0, name: key, ok: true, nativeEth: 0, stable: key === 'base' ? { symbol: 'USDC', balance: 500 } : null })) })

// ── Chrome over CDP ──
fs.rmSync(PROFILE, { recursive: true, force: true })
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })
let v = null
for (let i = 0; i < 50 && !v; i++) v = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json(), () => sleep(200))
if (!v) throw new Error('chrome did not start')
const ws = new WebSocket(v.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let seq = 0
const pending = new Map()
const tabs = new Map()
const send = (method, params = {}, sessionId) =>
  new Promise((res) => {
    pending.set(++seq, res)
    ws.send(JSON.stringify({ id: seq, method, params, sessionId }))
  })
ws.onmessage = (msg) => {
  const d = JSON.parse(msg.data)
  if (d.id) {
    pending.get(d.id)?.(d)
    pending.delete(d.id)
    return
  }
  const tab = tabs.get(d.sessionId)
  if (!tab) return
  if (d.method === 'Runtime.bindingCalled' && d.params.name === '__fsSign') {
    const { id, method, params } = JSON.parse(d.params.payload)
    const answer = (result, error) => send('Runtime.evaluate', { expression: `window.__fsDone(${id}, ${JSON.stringify(result ?? null)}, ${JSON.stringify(error ?? null)})` }, d.sessionId)
    void tab.wallet.request(method, params).then((r) => answer(r), (e) => answer(null, String(e.message)))
  } else if (d.method === 'Fetch.requestPaused') {
    void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(balancesBody(d.params.request.url, tab.wallet.address))).toString('base64') }, d.sessionId)
  } else if (d.method === 'Network.requestWillBeSent' && d.params.request.method !== 'GET' && d.params.request.url.startsWith(BASE)) {
    tab.writes.push(`${d.params.request.method} ${new URL(d.params.request.url).pathname}`)
  } else if (d.method === 'Runtime.exceptionThrown') {
    tab.errors.push(String(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 200))
  }
}

const Q = (sel) => `document.querySelector(${JSON.stringify(sel)})`
const BANNED = /stripe|paypal|yeetful|\binstant(ly)?\b|subscri|recurring|\bfees?\b|\bpricing\b|\bmerchants?\b|tax[\s-]?free|guarantee|\d[\d,]* (stores|merchants|customers)\b/gi
const STOCKS = /\bstocks?\b|\bshares\b|Robinhood/i
let stocksOn = null

/** A tab in a browser context of its own: nothing is shared between the owner and the buyer. */
async function openTab(width, wallet, buyer = false) {
  const height = width < 600 ? 844 : 900
  const { browserContextId } = (await send('Target.createBrowserContext')).result
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId })).result
  const { sessionId: sid } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
  const t = { wallet, errors: [], writes: [] }
  tabs.set(sid, t)
  for (const [m, p] of [
    ['Page.enable', {}],
    ['Runtime.enable', {}],
    ['Network.enable', {}],
    ['Network.setExtraHTTPHeaders', { headers: HDR }],
    ['Runtime.addBinding', { name: '__fsSign' }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: injected(wallet.account.address, buyer) }],
    ...(buyer ? [['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }] }], ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }]] : []),
    ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
    ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
    ['Emulation.setFocusEmulationEnabled', { enabled: true }],
  ]) await send(m, p, sid)
  await send('Browser.grantPermissions', { origin: BASE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], browserContextId })
  t.ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sid)).result?.result?.value
  t.until = async (expression, ms = 20000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) {
      const val = await t.ev(expression).catch(() => null)
      if (val) return val
    }
    return null
  }
  t.goto = async (p) => {
    await send('Page.navigate', { url: p.startsWith('http') ? p : BASE + p }, sid)
    await sleep(300)
    await t.until(`document.readyState === 'complete' ? 1 : null`)
  }
  t.box = (sel, scroll = false) => t.ev(`(() => { const e = ${Q(sel)}; if (!e) return null; ${scroll ? "e.scrollIntoView({ block: 'center' });" : ''} const b = e.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const top = document.elementFromPoint(x, y); return { x, y, top: b.top, bottom: b.bottom, href: e.getAttribute('href'), hit: !!top && (top === e || e.contains(top)), over: top ? top.tagName + '.' + String(top.className).slice(0, 60) : null, disabled: !!e.disabled } })()`)
  t.press = async (sel, scroll = true) => {
    const at = await t.box(sel, scroll)
    if (!at?.hit || at.disabled) {
      console.log(`   no press on ${sel}: ${JSON.stringify(at)}`)
      return false
    }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }, sid)
    return true
  }
  t.type = async (sel, text) => {
    if (!(await t.press(sel))) return false
    await t.ev(`${Q(sel)}.select()`)
    await send('Input.insertText', { text }, sid)
    await sleep(150)
    return (await t.ev(`${Q(sel)}.value`)) === text
  }
  t.shot = async (name) => {
    await sleep(350)
    const r = await send('Page.captureScreenshot', { format: 'png' }, sid)
    fs.writeFileSync(path.join(SHOTS, `${PREFIX}-${width}-${name}.png`), Buffer.from(r.result.data, 'base64'))
  }
  /** What every screen on the path must be. `scope` is the part of the page this path is about. */
  t.screen = async (name, scope = 'body') => {
    const s = await t.ev(`(() => { const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; return { h1: [...document.querySelectorAll('h1')].filter(seen).length, ...(() => { let f = document.querySelector('h1'); while (f && !(/auto|scroll/.test(getComputedStyle(f).overflowY) && f.scrollHeight > f.clientHeight)) f = f.parentElement; const d = document.documentElement; return f && f.scrollWidth - f.clientWidth > d.scrollWidth - innerWidth ? { sw: f.scrollWidth, iw: f.clientWidth } : { sw: d.scrollWidth, iw: innerWidth } })(), text: ${Q(scope)}?.innerText ?? '' } })()`)
    check(`${width} ${name}: one h1`, s.h1 === 1, s.h1 === 1 ? '' : String(s.h1))
    check(`${width} ${name}: no sideways scroll`, s.sw <= s.iw, s.sw <= s.iw ? '' : `${s.sw} > ${s.iw}`)
    const bad = s.text.match(BANNED) ?? []
    check(`${width} ${name}: no price, fee, count of stores or banned word`, s.text.length > 40 && bad.length === 0, bad.join(', '))
    if (stocksOn === false) check(`${width} ${name}: no stock word while the switch is off`, !STOCKS.test(s.text), (s.text.match(/.{0,30}(stocks?|shares|Robinhood).{0,30}/i) ?? [])[0] ?? '')
    check(`${width} ${name}: no page error`, t.errors.length === 0, t.errors.slice(0, 2).join(' | '))
    t.errors.length = 0
  }
  t.targetId = targetId
  /** The other tabs of this browser context: what a link with target="_blank" opened. */
  t.others = async () => ((await send('Target.getTargets')).result?.targetInfos ?? []).filter((x) => x.type === 'page' && x.browserContextId === browserContextId && x.targetId !== targetId)
  t.saveTo = (dir) => send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, browserContextId })
  t.close = async () => {
    tabs.delete(sid)
    await send('Target.disposeBrowserContext', { browserContextId })
  }
  return t
}

const PAGE = `${Q('[data-cko-page]')}?.getAttribute('data-cko-page')`
const FACTS = `[...document.querySelectorAll('[data-fact]')].map((f) => f.getAttribute('data-fact') + ':' + (f.hasAttribute('data-done') ? 'done' : 'todo')).join(' ')`
const OWN = `(${Q('[data-cko-own-store]')} !== null || /Take payments yourself|Open your own store/.test(document.body.innerText))`
/** A file as a spreadsheet with a comma separator reads it. */
function readCsv(text) {
  const rows = [[]]
  let cell = ''
  let quoted = false
  const end = () => { rows[rows.length - 1].push(cell); cell = '' }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"' && (quoted || cell === '')) quoted = !quoted
    else if (quoted) cell += c
    else if (c === ',') end()
    else if (c === '\n') { end(); rows.push([]) } else if (c !== '\r') cell += c
  }
  rows.pop()
  return rows
}
const owners = []

/** From /start, on screen, to the store's first run: the main button, the wallet, one signature. */
async function signIn(t, W) {
  owners.push(t.wallet.address)
  await sleep(1200)
  check(`${W}: /start's main button takes a real press`, await t.press('[data-start-open]', false))
  // A build with the email lane opens the store door, whose second way is the wallet list; one without opens the list.
  const opened = await t.until(`${Q('.ca__form')} ? 'door' : ${Q('[data-rk] [role="dialog"]')} ? 'wallets' : null`, 15000)
  await sleep(700)
  if (opened === 'door') check(`${W}: the store door's "I already have a wallet" takes a real press`, await t.press('.ca__wallet'))
  const WALLET = '[data-testid="rk-wallet-option-dev.mock.wallet"]'
  await t.until(`${Q(WALLET)} ? 1 : null`, 10000)
  await sleep(500)
  check(`${W}: the throwaway wallet takes a real press`, await t.press(WALLET), `opened: ${opened}`)
  const landed = await t.until(`location.pathname === '/dashboard/checkout' && ${PAGE} === 'setup' && ${Q('#cko-name')} ? 1 : null`, 40000)
  check(`${W}: signing in from /start lands on /dashboard/checkout, on the first run`, landed === 1 && t.wallet.asked.filter((m) => m === 'personal_sign').length === 1, `${await t.ev('location.pathname')} asked ${t.wallet.asked.join(',')}`)
}

async function toPayout(t, W, way, name) {
  check(`${W}: typed the store's name`, await t.type('#cko-name', name))
  check(`${W}: "Next" takes a real press`, await t.press('[data-cko-next]'))
  await t.until(`${Q('[data-cko-setup="way"]')} ? 1 : null`)
  await t.screen(`${way} way, the question`)
  await t.shot(`${way}-02-question`)
  check(`${W}: "${way === 'links' ? 'Send pay links' : 'Add it to my site'}" takes a real press`, new RegExp(way === 'links' ? 'Send pay links' : 'Add it to my site').test(await t.ev(`${Q(`[data-cko-way="${way}"]`)}?.innerText ?? ''`)) && (await t.press(`[data-cko-way="${way}"]`)))
  const payout = await t.until(`${Q('#cko-payout')}?.value || null`)
  check(`${W}: the payout step holds the wallet signed in with`, String(payout).toLowerCase() === t.wallet.address, String(payout))
  await t.screen(`${way} way, the payout`)
  await t.shot(`${way}-03-payout`)
  check(`${W}: "Open my store" takes a real press`, await t.press('[data-cko-create]'))
  // Where the server offers tokenized stocks, one screen comes first: what the store has, and one choice, left off.
  const at = await t.until(`['choice', 'keys', 'link'].includes(${PAGE}) ? ${PAGE} : null`, 20000)
  check(`${W}: the first run's screen about tokenized stocks is there only while the switch is on`, (at === 'choice') === (stocksOn === true), `${at} ${stocksOn}`)
  if (at === 'choice') {
    await t.screen(`${way} way, the stocks choice`)
    await t.shot(`${way}-03b-stocks-choice`)
    check(`${W}: "Leave it off and go on" takes a real press`, (await t.ev(`${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks')`)) === 'off' && (await t.press('[data-cko-stocks-skip="skip"]')))
  }
}

async function linksWay(width) {
  const W = `${width} links`
  const t = await openTab(width, ownerWallet())
  const height = width < 600 ? 844 : 900
  console.log(`── ${width} wide · links way · owner ${t.wallet.address} (fresh)`)

  // ── Home, signed out ──
  await t.goto('/')
  await t.until(`${Q('.hfh__go')} ? 1 : null`)
  await sleep(1500)
  stocksOn = (await t.ev(`${Q('[data-front-seat="front-hero"]')}?.getAttribute('data-stocks')`)) === 'on'
  if (process.env.EXPECT_STOCKS) check(`${W}: the stocks switch is the one this run expects`, stocksOn === (process.env.EXPECT_STOCKS === 'on'), String(stocksOn))
  const go = await t.box('.hfh__go')
  check(`${W}: the home's main button is in the first screen, with nothing over it, and links to /start`, !!go?.hit && go.top >= 0 && go.bottom <= height && go.href === '/start', JSON.stringify(go))
  await t.screen('home', '.mkt-frame__front')
  await t.shot('01-home')
  await t.ev(`${Q('[data-front-seat="front-start"]')}?.scrollIntoView({ block: 'start' })`)
  await t.shot('02-home-steps')
  // The drawn first run, step by step, to be looked at beside the real screens this drive also shoots.
  for (const [i, k] of ['signin', 'name', 'payout', 'link'].entries()) {
    check(`${W}: the home's drawn step ${i + 1} takes a real press`, await t.press(`[data-step="${k}"] .hfs-step__tab`))
    await t.ev(`${Q(`#hfs-shot-${k}`)}?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
    await t.shot(`02-home-step-${i + 1}`)
  }
  // On a phone the page scrolls inside its own frame, so the way back up is the button's, not the window's.
  await t.ev(`${Q('.hfh__go')}?.scrollIntoView({ block: 'center', behavior: 'instant' })`)
  await sleep(500)
  check(`${W}: it takes a real press`, await t.press('.hfh__go', false))
  await t.until(`location.pathname === '/start' && ${Q('[data-start-open]')} ? 1 : null`)
  await sleep(2000)
  check(`${W}: it opens /start and stays there, no bounce to /`, (await t.ev('location.pathname')) === '/start', await t.ev('location.pathname'))
  const open = await t.box('[data-start-open]')
  check(`${W}: /start's main button is in the first screen`, !!open?.hit && open.top >= 0 && open.bottom <= height, JSON.stringify(open))
  await t.screen('/start', '.osp')
  await t.shot('03-start')

  // ── Straight to the dashboard, signed out ──
  await t.goto('/dashboard/checkout')
  await t.until(`location.pathname !== '/dashboard/checkout' ? 1 : null`)
  await sleep(1500)
  check(`${W}: signed out straight to /dashboard/checkout ends on /start`, (await t.ev('location.pathname')) === '/start', await t.ev('location.pathname'))

  // ── Signing in, and the first run ──
  fs.writeFileSync(MAIL_FILE, JSON.stringify({ [t.wallet.address]: [OWNER_MAIL] }))
  await signIn(t, W)
  await t.screen('links way, the name')
  await t.shot('links-01-name')
  /** No secret of any kind has been drawn: read from the whole document, not only what is in view. */
  const clean = async (where) => {
    const html = String(await t.ev('document.documentElement.outerHTML'))
    check(`${W}: no API key and no webhook secret ${where}`, !/whsec_|yf_[0-9a-f]{6}/.test(html) && !/\byf_/.test(String(await t.ev('document.body.innerText'))))
  }
  await clean('on the first screen')
  const store = `Casa da QA ${width}`
  await toPayout(t, W, 'links', store)
  await t.until(`${Q('#cko-link-title')} ? 1 : null`)
  await clean('on the link step')
  await t.screen('links way, the link form')
  const WHAT = 'Invoice 104, two chairs'
  check(`${W}: typed what it is for and the amount`, (await t.type('#cko-link-title', WHAT)) && (await t.type('#cko-link-amount', '40')))
  await t.shot('links-04-form')
  check(`${W}: "Make link" takes a real press`, await t.press('[data-checkout-link-make]'))
  const url = String(await t.until(`${Q('[data-checkout-link-url]')}?.textContent || null`))
  const made = await t.ev(`({ copy: !!${Q('[data-checkout-link-copy]')}, open: ${Q('[data-checkout-link-open]')}?.href, qr: Math.round(${Q('[data-checkout-link-qr] svg')}?.getBoundingClientRect().width ?? 0) })`)
  check(`${W}: the first link is made, with Copy, Open and a QR code`, url.startsWith(`${BASE}/pay/l/`) && made?.copy && made.open === url && made.qr >= 96, JSON.stringify({ url, ...made }))
  check(`${W}: it says an email follows, because an address is on file`, !!(await t.until(`/We also email you/.test(document.body.innerText) ? 1 : null`, 10000)))
  check(`${W}: Copy takes a real press and the clipboard holds the link`, (await t.press('[data-checkout-link-copy]')) && (await sleep(300), (await t.ev('navigator.clipboard.readText()')) === url))
  await clean('beside the new link')
  await t.screen('links way, the link made')
  await t.shot('links-05-made')
  check(`${W}: "Go to my store" takes a real press`, await t.press('[data-cko-link-done]'))
  await t.until(`${Q('[data-cko-facts]')} ? 1 : null`)
  await sleep(500)
  check(`${W}: the store page: open, link made, no paid order yet`, (await t.ev(FACTS)) === 'store:done link:done paid:todo key:todo', await t.ev(FACTS))
  await clean('on the store page')
  await t.screen('links way, the store page')
  check(`${W}: nothing on this way asked the server for a key`, !t.writes.some((w) => /\/api\/keys|key/i.test(w)), t.writes.join(', '))

  // ── The buyer, in a browser of their own ──
  const b = await openTab(width, buyerWallet(t.wallet.address, '40000000'), true)
  // The holdings the SERVER reads for this wallet, so the pay page is drawn for a buyer who can pay.
  if (FUND_FILE) fs.writeFileSync(FUND_FILE, JSON.stringify({ [b.wallet.address]: [{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [{ symbol: 'USDC', address: USDC.verifyingContract, balance: '500', priceUsd: 1, valueUsd: 500 }] }] }))
  await b.goto(url)
  await b.until(`${Q('[data-cko-link-open]')} ? 1 : null`)
  await sleep(1200)
  const link = String(await b.ev('document.body.innerText'))
  check(`${W}: the buyer's link page says who, what for and how much`, link.includes(store) && link.includes(WHAT) && link.includes('$40'), link.replace(/\n+/g, ' | ').slice(0, 200))
  await b.screen('the pay link', '.cko')
  check(`${W}: the link page has no line about a store of the buyer's own`, (await b.ev(OWN)) === false)
  await b.shot('buyer-01-link')
  check(`${W}: the buyer's button takes a real press`, await b.press('[data-cko-link-open]'))
  const orderId = await b.until(`(location.pathname.match(/^\\/pay\\/(co_[a-z0-9]{24})$/) || [])[1] && ${Q('[data-cko-pay]')} ? location.pathname.slice(5) : null`, 30000)
  await b.until(`${Q('[data-cko-pay]')} && !${Q('[data-cko-pay]')}.disabled && ${Q('[data-cko-wallet="connected"]')} ? 1 : null`, 40000)
  check(`${W}: it opens the pay page of one order`, /^co_[a-z0-9]{24}$/.test(String(orderId)), String(orderId))
  await b.screen('the pay page', '.cko')
  await b.shot('buyer-02-pay')
  check(`${W}: nor has the pay page before the payment`, (await b.ev(OWN)) === false)
  // At the wide width the mail service refuses the first try; the cron sends it later.
  const refused = width >= 600
  if (refused) fs.writeFileSync(`${MAIL_FILE}.fail`, '')
  check(`${W}: no email was sent for an order nobody has paid`, mails().length === 0, String(mails().length))
  check(`${W}: Pay takes a real press`, await b.press('[data-cko-pay]'))
  const receipt = String(await b.until(`${Q('[data-cko-receipt]')}?.innerText || null`, 30000))
  check(`${W}: one signature, and the buyer reaches the receipt with the store, the amount and the order`, b.wallet.signed === 1 && receipt.includes(store) && receipt.includes('40') && receipt.includes(orderId), `signed ${b.wallet.signed} · ${receipt.replace(/\n+/g, ' | ').slice(0, 200)}`)
  await b.shot('buyer-03-receipt')
  await b.screen('the receipt', '.cko')

  // ── The line at the end of the receipt ──
  const last = await b.ev(`(() => { const o = ${Q('[data-cko-own-store]')}, r = ${Q('[data-cko-receipt]')}; if (!o || !r) return null; return { text: o.innerText, below: o.getBoundingClientRect().top >= r.getBoundingClientRect().bottom, inside: r.contains(o) } })()`)
  check(`${W}: the paid receipt ends with it, below the receipt and outside it`, last?.text === 'Take payments yourself? Open your own store' && last.below && !last.inside, JSON.stringify(last))
  const before = await b.ev('location.href')
  check(`${W}: its link takes a real press`, await b.press('[data-cko-own-store] a'))
  await b.shot('buyer-04-own-store')
  let opened = []
  for (let i = 0; i < 40 && !opened.some((x) => x.url === `${BASE}/start`); i++) { await sleep(250); opened = await b.others() }
  check(`${W}: one new tab opens on /start and the buyer's page stays on its receipt`, opened.length === 1 && opened[0].url === `${BASE}/start` && (await b.ev('location.href')) === before && String(await b.ev(`${Q('[data-cko-receipt]')}?.innerText`)).includes(orderId), opened.map((x) => x.url).join())

  // ── The one email ──
  for (let i = 0; i < 40 && !refused && mails().length === 0; i++) await sleep(250)
  // Everything that can run the follow-up again: reads of the order, and the cron.
  const cron = /^CRON_SECRET=(.*)$/m.exec(fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : '')?.[1]?.trim().replace(/^"|"$/g, '')
  for (let i = 0; i < 3; i++) await fetch(`${BASE}/api/checkout/orders/${orderId}/public`, { headers: HDR })
  if (cron) await fetch(`${BASE}/api/cron/checkout`, { headers: { ...HDR, authorization: `Bearer ${cron}` } })
  await sleep(1500)
  if (refused) {
    const row = () => seedRun('--mail', t.wallet.address, orderId)
    const runCron = async () => { await fetch(`${BASE}/api/cron/checkout`, { headers: { ...HDR, authorization: `Bearer ${cron}` } }); await sleep(800) }
    const first = row()
    check(`${W}: the mail service refused the first try: no email, one try counted, a next one written down`, mails().length === 0 && first.tries === 1 && first.retryAt !== null, JSON.stringify(first))
    fs.rmSync(`${MAIL_FILE}.fail`, { force: true })
    await runCron()
    check(`${W}: the cron sends nothing before that time`, mails().length === 0 && row().tries === 1)
    seedRun('--mail-due', t.wallet.address, orderId)
    await runCron()
    const second = row()
    check(`${W}: once it is due the cron sends it, on the second try, and no try is left`, mails().length === 1 && second.tries === 2 && second.retryAt === null, `${mails().length} ${JSON.stringify(second)}`)
    await runCron()
    await fetch(`${BASE}/api/checkout/orders/${orderId}/public`, { headers: HDR })
    await sleep(500)
  }
  const sent = mails()
  const mail = sent[0] ?? { to: '', subject: '', text: '', html: '' }
  const body = `${mail.subject}\n${mail.text}\n${mail.html}`
  check(`${W}: exactly one email for the order, to the owner's address, after three more reads${cron ? ' and the cron' : ''}`, sent.length === 1 && mail.to === OWNER_MAIL, `${sent.length} to ${mail.to}`)
  check(`${W}: it has the store, the amount, what it was for, the order id and a link to the dashboard`, [store, '40.00 USDC', WHAT, orderId].every((s) => mail.text.includes(s)) && /https?:\/\/\S+\/dashboard\/checkout#cko-orders/.test(mail.text), mail.text.replace(/\n+/g, ' | '))
  check(`${W}: it has no full address, no key, no secret, and nothing of the buyer's`, !!mail.text && !/0x[0-9a-fA-F]{40}/.test(body) && !/yf_|whsec_/.test(body) && !body.toLowerCase().includes(b.wallet.address.slice(2, 12)))
  await b.close()

  // ── The owner again, with a second order whose words would run in a spreadsheet ──
  const FORMULA = '=HYPERLINK("https://evil.example","Pay")'
  const hostile = seedRun('--order', t.wallet.address, FORMULA).id
  await t.goto('/dashboard/checkout')
  const paid = await t.until(`${Q('[data-fact="paid"]')}?.hasAttribute('data-done') && ${Q('[data-checkout-order="paid"]')} ? 1 : null`, 30000)
  check(`${W}: the checklist's first paid order is done`, paid === 1 && /paid:done/.test(await t.ev(FACTS)), await t.ev(FACTS))
  await t.shot('links-06-store-paid')
  const panel = String(await t.ev(`${Q('[data-checkout-orders-panel]')}?.innerText ?? ''`))
  check(`${W}: the orders list shows it as paid`, /Paid/.test(panel) && panel.includes(orderId) && panel.includes('40.00 USDC'), panel.replace(/\n+/g, ' | ').slice(0, 240))
  check(`${W}: and says nothing about a webhook, for a store that has none`, !/webhook/i.test(panel) && !(await t.ev(`!!${Q('[data-checkout-order-hook]')}`)))
  await clean('on the store page after a sale')
  await t.ev(`${Q('[data-checkout-orders-panel]')}?.scrollIntoView({ block: 'center' })`)
  await t.shot('links-07-orders')
  await t.screen('links way, the store page after a sale')

  // ── The books ──
  const dir = path.join(DOWNLOADS, String(width))
  fs.mkdirSync(dir)
  await t.saveTo(dir)
  check(`${W}: "Download orders (CSV)" is there and takes a real press`, (await t.ev(`${Q('[data-checkout-orders-export]')}?.innerText`)) === 'Download orders (CSV)' && (await t.press('[data-checkout-orders-export]')))
  const files = () => fs.readdirSync(dir).filter((f) => f.endsWith('.csv'))
  for (let i = 0; i < 40 && !files().length; i++) await sleep(250)
  const csv = files().length ? fs.readFileSync(path.join(dir, files()[0]), 'utf8') : ''
  const [head = [], ...lines] = readCsv(csv.replace(/^\uFEFF/, ''))
  const cellOf = (id, name) => lines.find((l) => l[0] === id)?.[head.indexOf(name)]
  check(`${W}: one file is saved, with a header row and the store's two orders`, files().length === 1 && /^pantessa-orders-\d{4}-\d\d-\d\d\.csv$/.test(files()[0]) && head[0] === 'Order ID' && head.length === 15 && lines.length === 2 && lines.every((l) => l.length === 15), `${files().join()} ${head.length} ${lines.length}`)
  check(`${W}: the paid order's line has its status, amount, USDC received, what it was for and who paid`, cellOf(orderId, 'Status') === 'paid' && Number(cellOf(orderId, 'Amount')) === 40 && Number(cellOf(orderId, 'USDC received')) === 40 && cellOf(orderId, 'Description') === WHAT && cellOf(orderId, 'Paid from')?.toLowerCase() === b.wallet.address && cellOf(orderId, 'Mode') === 'test', (lines.find((l) => l[0] === orderId) ?? []).join(' | '))
  check(`${W}: a description that starts like a formula arrives as text, with ' in front`, cellOf(hostile, 'Description') === `'${FORMULA}`, String(cellOf(hostile, 'Description')))
  check(`${W}: no key, no webhook secret and no email address in the file`, csv.length > 100 && !/yf_|whsec_|[\w.+-]+@[\w-]+\.\w/.test(csv))
  check(`${W}: the dashboard stays on screen`, (await t.ev('location.pathname')) === '/dashboard/checkout' && (await t.others()).length === 0)
  await t.close()
}

async function siteWay(width) {
  const W = `${width} site`
  const t = await openTab(width, ownerWallet())
  hooks.length = 0
  console.log(`── ${width} wide · site way · owner ${t.wallet.address} (fresh)`)
  await t.goto('/start')
  await t.until(`${Q('[data-start-open]')} ? 1 : null`)
  await signIn(t, W)
  await toPayout(t, W, 'site', `Loja da QA ${width}`)
  const secret = String(await t.until(`${PAGE} === 'keys' ? (${Q('[data-cko-hook-secret]')}?.textContent ?? null) : null`))
  check(`${W}: the webhook secret is on screen`, /^whsec_/.test(secret), secret.slice(0, 6))
  check(`${W}: "Make my secret key" takes a real press`, await t.press('[data-cko-make-key]'))
  const key = String(await t.until(`${Q('[data-cko-key-secret]')}?.textContent || null`))
  check(`${W}: the key is on screen`, /^yf_[0-9a-f]{20,}$/.test(key), key.slice(0, 3))
  await t.screen('site way, the keys')
  check(`${W}: "I have saved them" takes a real press`, await t.press('[data-cko-saved]'))
  await t.until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`)
  const gone = async () => {
    const html = String(await t.ev('document.documentElement.outerHTML'))
    return !html.includes(key) && !html.includes(secret)
  }
  check(`${W}: neither secret is on the store page`, await gone())
  await t.goto('/dashboard/checkout')
  await t.until(`${Q('[data-cko-facts]')} ? 1 : null`)
  check(`${W}: nor after a reload: each was shown once`, await gone())
  check(`${W}: typed and saved the webhook address`, (await t.type('#cko-hook', `http://localhost:${SHOP_PORT}/hook`)) && (await t.press('[data-cko-hook-save]')))
  await t.until(`(${Q('code[data-checkout-webhook-url]')}?.textContent ?? '').includes(':${SHOP_PORT}/') ? 1 : null`)
  check(`${W}: "Send a test event" takes a real press`, await t.press('[data-checkout-test-send]'))
  await t.until(`${Q('[data-checkout-test-result]')} ? 1 : null`)
  const done = await t.until(`${Q('[data-fact="test"]')}?.hasAttribute('data-done') ? 1 : null`, 10000)
  check(`${W}: one checkout.test arrives, signed with the secret shown once, and the checklist's line is done`, hooks.length === 1 && hooks[0].event === 'checkout.test' && signedBy(hooks[0], secret) && done === 1, `${hooks.map((h) => h.event).join()} · ${await t.ev(FACTS)}`)
  await t.screen('site way, the store page')
  await t.shot('site-04-store')
  check(`${W}: a test event emails nobody`, mails().length === mailsBefore, `${mails().length}`)
  await t.close()
}

let mailsBefore = 0
try {
  for (const w of WIDTHS) {
    fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
    await linksWay(w)
    mailsBefore = mails().length
    await siteWay(w)
  }
} catch (e) {
  check('the drive ran to the end', false, String(e?.stack ?? e).slice(0, 400))
} finally {
  const total = { merchants: 0, orders: 0, links: 0, keys: 0, deliveries: 0 }
  for (const o of owners) {
    try {
      const c = seedRun('--clean', o)
      for (const k of Object.keys(total)) total[k] += c[k] ?? 0
      const left = seedRun('--rows', o)
      check(`cleaned up after ${o.slice(0, 8)}`, left.stores.length + left.links.length + left.keys.length === 0)
    } catch (e) {
      check(`cleaned up after ${o.slice(0, 8)}`, false, String(e).slice(0, 200))
    }
  }
  console.log(`   removed ${JSON.stringify(total)}`)
  fs.writeFileSync(MAIL_FILE, '{}')
  if (FUND_FILE) fs.writeFileSync(FUND_FILE, '{}')
  fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
  fs.rmSync(`${MAIL_FILE}.fail`, { force: true })
  fs.rmSync(DOWNLOADS, { recursive: true, force: true })
  ws.close()
  chrome.kill()
  shop.close()
}
console.log(`\nfirst-sale drive: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
