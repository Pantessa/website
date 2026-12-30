// Paying with tokenized stocks, end to end, across the site and the SDK together (squad stocks, 2026-12-29).
//
// A fresh owner signs in and opens a store the "on my site" way. Where the server offers tokenized stocks the first run
// shows its one screen about them once; "Leave it off and go on" sends nothing, and the store page says the store's
// state. The store's own key then reads the store through the BUILT `pantessa` package (`checkout.store.retrieve()`):
// offered, not receiving shares; after the owner turns on "Accept stock tokens as they are" with a real press,
// receiving shares; paused while it is paused; and never a field beyond the five of the contract. An order made
// through the package opens a pay page whose share rows say which of the two ways they are: sold for USDC before the
// owner's choice, shares as they are after it, and then no row sells a stock for USDC (what the guide and the owner's
// own screen say). Three things the pay page does after a press are walked again: shares that only lack gas, USDC
// switched back on, and one fresh reading after a refused price.
//
// NO SHARE PAYMENT CAN COMPLETE ON THE DOUBLES: nothing here holds a share or reaches Robinhood Chain. So the order
// "paid in shares" is a SEEDED row on the TEST database (scripts/checkout-merchant-drive-seed.ts --share-paid, whose
// `received` is written by the real builder). What is proven about it is how it READS: in the owner's orders list, the
// paid email (the mail double), the orders file, the buyer's receipt, and its webhook. The webhook is checked twice:
// the server's own delivery reaches the package's example store (`examples/checkout-stocks`), which verifies it and
// books shares; and the same request, built by the server's builders (scripts/stocks-drive-seed.ts --event), verifies
// with the package's `verifyWebhook` and reads right through `paidInShares`, `sharesReceived`, `usdcReceived`,
// `sharesValueUsd` and `describeReceived`. The server's samples verify with the package, and the package's sample
// events have exactly the keys of the server's. The example answers 200 to a signed sample and ships nothing for it,
// and 400 to a bad signature.
//
// With EXPECT_STOCKS=off none of it shows: no screen, no line, no section, no share row, the store read answers
// offered false and shares false even for a store that opted in, and the guide is one screen saying "switched off".
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 [CHECKOUT_STOCK_SOURCES=1] \
//     CHECKOUT_FUND_FAKE_FILE=<fund file> CHECKOUT_MAIL_FAKE_FILE=<mail file> npx next start -p <port>
//   BASE=http://localhost:<port> EXPECT_STOCKS=on|off SDK_DIR=<a built checkout of Pantessa/sdk, 1.4.0 or later> \
//     FUND_FILE=<the same fund file> CHECKOUT_MAIL_FAKE_FILE=<the same mail file> \
//     [CDP_PORT=9662] [SHOP_PORT=4599] [WIDTHS=390,1440] [SHOTS=<dir>] [SHOT_PREFIX=qa] node scripts/stocks-drive.mjs
//
// Build with the same CHECKOUT_STOCK_SOURCES the server is started with: the guide's neighbours are drawn at build time.
//
// No money and no email anywhere. Every wallet is a fresh, never-funded key made for the run: the owner signs one
// sign-in message, the buyer's wallet refuses everything. What the buyer "holds" is told to the server by the fund
// double's file. The store's key goes to BASE and nowhere else: BASE must be a local server, and the package and its
// example are both handed BASE as their base address before the first call. Every press is a real mouse event at the
// element's centre, after checking it is the element on top there. What was made is removed at the end and counted.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9662)
const SHOP_PORT = Number(process.env.SHOP_PORT ?? 4599)
const BASE = process.env.BASE ?? ''
const MAIL_FILE = process.env.CHECKOUT_MAIL_FAKE_FILE ?? ''
const FUND_FILE = process.env.FUND_FILE ?? ''
const SDK_DIR = process.env.SDK_DIR ?? ''
const EXPECT = process.env.EXPECT_STOCKS
const ON = EXPECT === 'on'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'stocks-drive')
const PREFIX = `${process.env.SHOT_PREFIX ?? 'qa'}-stocks${ON ? '' : '-off'}`
const PROFILE = path.join(os.tmpdir(), `stocks-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
const WIDTHS = (process.env.WIDTHS ?? '390,1440').split(',').map(Number)
const OWNER_MAIL = 'owner@shop.example'
const EXAMPLE = path.join(SDK_DIR, 'examples', 'checkout-stocks')
const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
const SPY = '0x117cc2133c37b721f49de2a7a74833232b3b4c0c'
const SOLD = 'Sold for USDC in your own wallet. The store receives USDC.'
const SHARES = 'Shares as they are. The store receives the shares.'

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE) || !MAIL_FILE || !FUND_FILE || (EXPECT !== 'on' && EXPECT !== 'off') || !fs.existsSync(path.join(SDK_DIR, 'dist', 'checkout.js')) || !fs.existsSync(path.join(EXAMPLE, 'server.mjs'))) {
  console.error('Needs BASE (a local server running the doubles), EXPECT_STOCKS=on|off, FUND_FILE and CHECKOUT_MAIL_FAKE_FILE (the files the server was started with), and SDK_DIR (a built checkout of the pantessa package, with its examples).')
  process.exit(1)
}
const sdk = await import(pathToFileURL(path.join(SDK_DIR, 'dist', 'checkout.js')).href)
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(MAIL_FILE, '{}')
fs.writeFileSync(FUND_FILE, '{}')
fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
fs.rmSync(`${MAIL_FILE}.fail`, { force: true })
const mails = () => (fs.existsSync(`${MAIL_FILE}.sent`) ? fs.readFileSync(`${MAIL_FILE}.sent`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} stocks: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedWith = (script) => (...args) => {
  const r = spawnSync('npx', ['tsx', `scripts/${script}`, ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`${script} ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}
const ownerSeed = seedWith('checkout-merchant-drive-seed.ts') // --rows, --share-paid, --clean, by owner
const storeSeed = seedWith('checkout-drive-seed.ts') // --seed, --accept-stocks, --pause, by store
const stocksSeed = seedWith('stocks-drive-seed.ts') // --samples, --event, --usdc-paid
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
/** The keys of a thing, all the way down. `metadata` is the store's own to fill, so only its place is compared. */
const keysOf = (x, at = '') => (Array.isArray(x) ? [...new Set(x.flatMap((e) => keysOf(e, `${at}[]`)))] : x && typeof x === 'object' && !at.endsWith('.metadata') ? Object.keys(x).flatMap((k) => [`${at}.${k}`, ...keysOf(x[k], `${at}.${k}`)]) : []).sort()

/** An injected wallet. `on`: connected from the start (the buyer); otherwise only once it is asked (the owner). */
const injected = (address, on) => `(() => {
  const ADDR = '${address}', listeners = {}, waiting = {}; let n = 0, chain = '0x2105', on = ${on};
  try { on = on || sessionStorage.getItem('sd.wallet') === '1' } catch {}
  window.__sdDone = (id, result, error) => { const p = waiting[id]; delete waiting[id]; if (!p) return; if (error) { const e = new Error(error); e.code = 4001; p.rej(e) } else p.res(result) };
  const provider = {
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'wallet_requestPermissions') { on = true; try { sessionStorage.setItem('sd.wallet', '1') } catch {} }
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return on ? [ADDR] : [];
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return on ? [{ parentCapability: 'eth_accounts' }] : [];
      if (method === 'eth_chainId') return chain;
      if (method === 'net_version') return String(parseInt(chain, 16));
      if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; setTimeout(() => (listeners.chainChanged || []).forEach((f) => f(chain)), 0); return null }
      if (method === 'wallet_addEthereumChain') return null;
      return new Promise((res, rej) => { waiting[++n] = { res, rej }; window.__sdSign(JSON.stringify({ id: n, method, params: params || [] })) });
    },
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn) },
    removeListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn) },
  };
  const detail = Object.freeze({ info: { uuid: 'mock-0001-0000-0000-000000000062', name: 'Mock Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'dev.mock.wallet' }, provider });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce); announce();
})()`

/** A wallet for the run. The owner's signs the sign-in message and nothing else; the buyer's refuses everything. */
function wallet(signsIn) {
  const account = privateKeyToAccount(generatePrivateKey())
  const w = { account, address: account.address.toLowerCase(), asked: [], usdc: 0 }
  w.request = async (method, params) => {
    w.asked.push(method)
    if (signsIn && method === 'personal_sign') return account.signMessage({ message: { raw: params[0] } })
    throw new Error('User rejected the request.')
  }
  return w
}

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
  if (d.method === 'Runtime.bindingCalled' && d.params.name === '__sdSign') {
    const { id, method, params } = JSON.parse(d.params.payload)
    const answer = (result, error) => send('Runtime.evaluate', { expression: `window.__sdDone(${id}, ${JSON.stringify(result ?? null)}, ${JSON.stringify(error ?? null)})` }, d.sessionId)
    void tab.wallet.request(method, params).then((r) => answer(r), (e) => answer(null, String(e.message)))
  } else if (d.method === 'Fetch.requestPaused') {
    // The page's own read of USDC on Base: what this scene says the wallet holds there.
    const body = { address: tab.wallet.address, at: new Date().toISOString(), ethUsd: 3000, chains: [{ key: 'base', id: 8453, name: 'base', ok: true, nativeEth: 0, stable: { symbol: 'USDC', balance: tab.wallet.usdc } }] }
    void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }, d.sessionId)
  } else if (d.method === 'Network.requestWillBeSent' && d.params.request.method !== 'GET' && d.params.request.url.startsWith(BASE)) {
    tab.writes.push(`${d.params.request.method} ${new URL(d.params.request.url).pathname}`)
  } else if (d.method === 'Runtime.exceptionThrown') {
    tab.errors.push(String(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 200))
  }
}

const Q = (sel) => `document.querySelector(${JSON.stringify(sel)})`
const BANNED = /stripe|paypal|yeetful|\binstant(ly)?\b|subscri|recurring|\bpricing\b|\bmerchants?\b|tax[\s-]?free|guarantee|about a cent|\bshops?\b|\d[\d,]* (stores|merchants|customers)\b/gi
const STOCKS = /\bstocks?\b|\bshares?\b|tokenized|Robinhood/i
/** app/checkout/copy.ts CHECKOUT_STOCK_OFF: what /checkout and /docs/checkout say while the switch is off. */
const STOCK_OFF_LINE = 'Paying with tokenized stocks is built and switched off for now.'

/** A tab in a browser context of its own: nothing is shared between the owner and the buyer. */
async function openTab(width, w, buyer = false) {
  const height = width < 600 ? 844 : 900
  const { browserContextId } = (await send('Target.createBrowserContext')).result
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId })).result
  const { sessionId: sid } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
  const t = { wallet: w, errors: [], writes: [], width }
  tabs.set(sid, t)
  for (const [m, p] of [
    ['Page.enable', {}],
    ['Runtime.enable', {}],
    ['Network.enable', {}],
    ['Network.setExtraHTTPHeaders', { headers: HDR }],
    ['Runtime.addBinding', { name: '__sdSign' }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: injected(w.account.address, buyer) }],
    ...(buyer ? [['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }] }], ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }]] : []),
    ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
    ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
    ['Emulation.setFocusEmulationEnabled', { enabled: true }],
  ]) await send(m, p, sid)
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
  t.reload = async () => {
    await send('Page.reload', {}, sid)
    await sleep(300)
    await t.until(`document.readyState === 'complete' ? 1 : null`)
  }
  t.box = (sel, scroll = false) => t.ev(`(() => { const e = ${Q(sel)}; if (!e) return null; ${scroll ? "e.scrollIntoView({ block: 'center' });" : ''} const b = e.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === e || e.contains(top) || top.contains(e)), over: top ? top.tagName + '.' + String(top.className).slice(0, 60) : null, disabled: !!e.disabled } })()`)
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
  /** A picture of what is in view. `at`: scroll that element to the top first. */
  t.shot = async (name, at = null) => {
    if (at) await t.ev(`${Q(at)}?.scrollIntoView({ block: 'start', behavior: 'instant' })`)
    await sleep(400)
    const r = await send('Page.captureScreenshot', { format: 'png' }, sid)
    fs.writeFileSync(path.join(SHOTS, `${PREFIX}-${width}-${name}.png`), Buffer.from(r.result.data, 'base64'))
  }
  /** What every screen on the path must be. `scope` is the part of the page this path is about. */
  t.screen = async (name, scope = 'body', stockWordsAllowed = ON) => {
    const s = await t.ev(`(() => { const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }; return { h1: [...document.querySelectorAll('h1')].filter(seen).length, ...(() => { let f = document.querySelector('h1'); while (f && !(/auto|scroll/.test(getComputedStyle(f).overflowY) && f.scrollHeight > f.clientHeight)) f = f.parentElement; const d = document.documentElement; return f && f.scrollWidth - f.clientWidth > d.scrollWidth - innerWidth ? { sw: f.scrollWidth, iw: f.clientWidth } : { sw: d.scrollWidth, iw: innerWidth } })(), text: ${Q(scope)}?.innerText ?? '' } })()`)
    check(`${width} ${name}: one h1`, s.h1 === 1, s.h1 === 1 ? '' : String(s.h1))
    check(`${width} ${name}: no sideways scroll`, s.sw <= s.iw, s.sw <= s.iw ? '' : `${s.sw} > ${s.iw}`)
    const bad = s.text.replace(/\bshop\.example\b/g, '').match(BANNED) ?? []
    check(`${width} ${name}: no banned word ("shop", "about a cent", "instant", another payment company, a count of stores)`, s.text.length > 40 && bad.length === 0, bad.join(', '))
    if (!stockWordsAllowed) {
      // The two public pages each say, in one sentence that main already carries, that paying with stocks is switched
      // off. That sentence is the truth, and the only stock word either page may hold: it is counted, then set aside.
      const said = s.text.split(STOCK_OFF_LINE).length - 1
      const rest = s.text.split(STOCK_OFF_LINE).join(' ').replace(/Tokenized stocks\.\s*$/m, '')
      const publicPage = name === '/checkout' || name === '/docs/checkout'
      if (publicPage) check(`${width} ${name}: says once that paying with tokenized stocks is switched off`, said === 1, String(said))
      check(`${width} ${name}: no stock word while the switch is off${publicPage ? ', but that one sentence' : ''}`, !STOCKS.test(publicPage ? rest : s.text), ((publicPage ? rest : s.text).match(/.{0,40}(stocks?|shares?|tokenized|Robinhood).{0,40}/i) ?? [])[0] ?? '')
    }
    check(`${width} ${name}: no page error`, t.errors.length === 0, t.errors.slice(0, 2).join(' | '))
    t.errors.length = 0
    return s.text
  }
  t.close = async () => {
    tabs.delete(sid)
    await send('Target.disposeBrowserContext', { browserContextId })
  }
  return t
}

const PAGE = `${Q('[data-cko-page]')}?.getAttribute('data-cko-page')`
const owners = []
const primers = []
const children = []

/** What the fund double says a wallet holds: Base, and Robinhood Chain with its gas. */
const rh = (gasUsd, rows) => ({ key: 'robinhood', name: 'Robinhood Chain', nativeUsd: gasUsd, holdings: rows })
const share = (symbol, address, units, price) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: units * price })
const BASE_NONE = { key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }
const BASE_60 = { key: 'base', name: 'Base', nativeUsd: 150, holdings: [{ symbol: 'ETH', address: '', balance: '0.05', priceUsd: 3000, valueUsd: 150, native: true }, { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', balance: '60', priceUsd: 1, valueUsd: 60 }] }
const holds = (address, chains) => fs.writeFileSync(FUND_FILE, JSON.stringify({ [address]: chains }))
/** What the list says and offers, as the page draws it. */
const LIST = `(() => { const q = (s) => document.querySelector(s); const u = q('[data-cko-source="base:USDC"]'); return { kind: q('[data-cko-fund]')?.getAttribute('data-cko-fund') ?? null, rows: [...document.querySelectorAll('[data-cko-source-kind]')].map((r) => r.getAttribute('data-cko-source-kind') + ': ' + (r.querySelector('[data-cko-source-says]')?.innerText ?? '')), way: q('[data-cko-way-kind]')?.innerText ?? '', notice: q('[data-cko-stock-notice]')?.innerText ?? '', button: (q('[data-cko-fund-start]') || q('[data-cko-stock-send]'))?.innerText ?? '', sell: !!q('[data-cko-fund-start]'), send: !!q('[data-cko-stock-send]'), pay: !!q('[data-cko-pay]'), head: q('[data-cko-fund-head]')?.innerText ?? '', none: q('[data-cko-fund-none]')?.innerText ?? '', help: q('[data-cko-gas-help]')?.innerText ?? '', usdc: u ? { on: !!u.querySelector('input')?.checked, disabled: !!u.querySelector('input')?.disabled, says: u.innerText } : null, text: q('.cko')?.innerText ?? '' } })()`

/** From /start, on screen, to the store's first run: the main button, the wallet, one signature. */
async function signIn(t, W) {
  owners.push(t.wallet.address)
  await t.goto('/start')
  await t.until(`${Q('[data-start-open]')} ? 1 : null`)
  await sleep(1200)
  check(`${W}: /start's main button takes a real press`, await t.press('[data-start-open]', false))
  const opened = await t.until(`${Q('.ca__form')} ? 'door' : ${Q('[data-rk] [role="dialog"]')} ? 'wallets' : null`, 15000)
  await sleep(700)
  if (opened === 'door') check(`${W}: the store door's "I already have a wallet" takes a real press`, await t.press('.ca__wallet'))
  const WALLET = '[data-testid="rk-wallet-option-dev.mock.wallet"]'
  await t.until(`${Q(WALLET)} ? 1 : null`, 10000)
  await sleep(500)
  check(`${W}: the throwaway wallet takes a real press`, await t.press(WALLET), `opened: ${opened}`)
  const landed = await t.until(`location.pathname === '/dashboard/checkout' && ${PAGE} === 'setup' && ${Q('#cko-name')} ? 1 : null`, 40000)
  check(`${W}: signing in lands on the store's first run, after one signature`, landed === 1 && t.wallet.asked.filter((m) => m === 'personal_sign').length === 1, `${await t.ev('location.pathname')} asked ${t.wallet.asked.join(',')}`)
}

/** The package's example store, started against this server with the store's own key and secret. */
function startExample(key, secret) {
  const out = { text: '' }
  const child = spawn('node', ['server.mjs'], { cwd: EXAMPLE, env: { PATH: process.env.PATH, HOME: process.env.HOME, PANTESSA_API_KEY: key, PANTESSA_WEBHOOK_SECRET: secret, PANTESSA_BASE_URL: BASE, PORT: String(SHOP_PORT) } })
  child.stdout.on('data', (c) => (out.text += c))
  child.stderr.on('data', (c) => (out.text += c))
  children.push(child)
  out.stop = () => child.kill()
  out.until = async (re, ms = 20000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) if (re.test(out.text)) return re.exec(out.text)
    return null
  }
  return out
}

async function run(width) {
  const W = String(width)
  const t = await openTab(width, wallet(true))
  const b = await openTab(width, wallet(false), true)
  const me = b.wallet.address
  const store = `Casa das Acoes ${width}`
  console.log(`── ${width} wide · owner ${t.wallet.address} · buyer ${me} (both fresh, never funded)`)

  // ── 1. The first run ──
  await signIn(t, W)
  const offered = await t.ev(`fetch('/api/checkout/merchant', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.stocksOffered === true)`)
  check(`${W}: this server's stocks switch is ${EXPECT}, as this run expects`, offered === ON, String(offered))
  check(`${W}: typed the store's name, and "Next" takes a real press`, (await t.type('#cko-name', store)) && (await t.press('[data-cko-next]')))
  await t.until(`${Q('[data-cko-setup="way"]')} ? 1 : null`)
  check(`${W}: "Add it to my site" takes a real press`, await t.press('[data-cko-way="site"]'))
  const payout = await t.until(`${Q('#cko-payout')}?.value || null`)
  check(`${W}: the payout step holds the wallet signed in with, and "Open my store" takes a real press`, String(payout).toLowerCase() === t.wallet.address && (await t.press('[data-cko-create]')))
  const at = await t.until(`['choice', 'keys', 'link'].includes(${PAGE}) ? ${PAGE} : null`, 20000)
  check(`${W}: the first run's screen about tokenized stocks is there only while the switch is on`, (at === 'choice') === ON, String(at))
  if (at === 'choice') {
    const text = flat(await t.screen('first run, the stocks screen', '.ckd'))
    const state = await t.ev(`({ state: ${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks'), facts: document.querySelectorAll('[data-cko-stocks-facts] dt').length, have: ${Q('[data-cko-stocks-have]')}?.innerText ?? '' })`)
    check(`${W}: it says what every store already has (sold for USDC in the buyer's own wallet, nothing to switch on) and offers the one choice, off`, /Buyers who hold tokenized stocks can already pay you/.test(state.have) && /sold for USDC in the buyer's own wallet, and you receive USDC on Base/.test(flat(state.have)) && /There is nothing to switch on/.test(state.have) && state.state === 'off' && state.facts === 7 && /receive the shares themselves/.test(text), JSON.stringify({ state: state.state, facts: state.facts }))
    check(`${W}: it says a little ETH on Robinhood Chain is needed to move shares, and that the accountant decides the books`, /a little ETH on Robinhood Chain/.test(text) && /a question for your own accountant/.test(text) && !/\bwhen paid\b/i.test(text))
    await t.shot('01-first-run-stocks')
    await t.shot('01b-first-run-stocks-choice', '[data-cko-stocks-facts]')
    const before = t.writes.length
    check(`${W}: "Leave it off and go on" takes a real press`, await t.press('[data-cko-stocks-skip="skip"]'))
    await t.until(`${PAGE} === 'keys' ? 1 : null`)
    check(`${W}: that press sends nothing: no request at all leaves the page`, (await t.ev(PAGE)) === 'keys' && t.writes.length === before, t.writes.slice(before).join(', '))
  }
  const secret = String(await t.until(`${PAGE} === 'keys' ? (${Q('[data-cko-hook-secret]')}?.textContent ?? null) : null`))
  check(`${W}: "Make my secret key" takes a real press`, await t.press('[data-cko-make-key]'))
  const key = String(await t.until(`${Q('[data-cko-key-secret]')}?.textContent || null`))
  check(`${W}: the key and the webhook secret are on screen, once`, /^yf_[0-9a-f]{20,}$/.test(key) && /^whsec_/.test(secret))
  if (!ON) await t.screen('first run, the keys', '.ckd')
  check(`${W}: "I have saved them" takes a real press`, await t.press('[data-cko-saved]'))
  await t.until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`)
  const line = async () => t.ev(`({ state: ${Q('[data-cko-store-line]')}?.getAttribute('data-cko-store-line') ?? null, text: ${Q('[data-cko-store-line]')}?.innerText ?? '', section: !!${Q('#cko-set-stocks')}, header: ${Q('.dash__sub')}?.innerText ?? '' })`)
  const first = await line()
  if (ON) check(`${W}: the store page says the store's state in one line: buyers can already pay, sold for USDC, and receiving shares is off`, first.state === 'off' && /Buyers who hold tokenized stocks can already pay: theirs is sold for USDC in their own wallet, and you receive USDC\. Receiving the shares themselves is off\./.test(first.text) && first.section && !/stock/i.test(first.header), JSON.stringify(first))
  else check(`${W}: switch off: the store page has no line and no section about stocks`, first.state === null && !first.section, JSON.stringify(first))
  await t.screen('the store page', '.ckd')
  if (!ON) {
    await t.shot('02-store-page')
    await t.shot('02b-store-settings', '#cko-set-hook')
  }
  await t.reload()
  const again = await t.until(`['store', 'choice', 'keys', 'setup'].includes(${PAGE}) && (${PAGE} !== 'store' || ${Q('[data-cko-facts]')}) ? ${PAGE} : null`)
  check(`${W}: after a reload the owner is on the store page: the stocks screen was shown once`, again === 'store', String(again))
  check(`${W}: typed and saved the webhook address of the example store`, (await t.type('#cko-hook', `http://localhost:${SHOP_PORT}/webhook`)) && (await t.press('[data-cko-hook-save]')))
  await t.until(`(${Q('code[data-checkout-webhook-url]')}?.textContent ?? '').includes(':${SHOP_PORT}/') ? 1 : null`)
  const merchantId = ownerSeed('--rows', t.wallet.address).stores[0]?.id
  if (ON) await t.shot('02-settings-off', '#cko-set-stocks')

  // ── 2. The store read, through the built package ──
  const checkout = sdk.createCheckout({ apiKey: key, baseUrl: BASE, fetch: (u, init = {}) => fetch(u, { ...init, headers: { ...(init.headers ?? {}), ...HDR } }) })
  const read = async () => checkout.store.retrieve().catch((e) => ({ error: `${e?.code}: ${e?.message}` }))
  const five = (s) => JSON.stringify(Object.keys(s ?? {})) === '["name","paused","livemode","stocks"]' && JSON.stringify(Object.keys(s.stocks ?? {})) === '["offered","shares"]'
  const raw = await fetch(`${BASE}/api/checkout/store`, { headers: { authorization: `Bearer ${key}`, ...HDR } })
  const rawBody = await raw.text()
  const s1 = await read()
  check(`${W}: checkout.store.retrieve() reads the store: its name, not paused, a test server, offered ${ON}, shares false`, s1.name === store && s1.paused === false && s1.livemode === false && s1.stocks?.offered === ON && s1.stocks?.shares === false, JSON.stringify(s1))
  check(`${W}: the answer has the five fields of the contract and nothing else: no address, key, secret, email or id`, raw.status === 200 && five(JSON.parse(rawBody)) && five(s1) && !/0x[0-9a-fA-F]{40}|yf_|whsec_|@|cm_|"id"/.test(rawBody) && /no-store/.test(raw.headers.get('cache-control') ?? ''), rawBody)
  const bad = await sdk.createCheckout({ apiKey: `${key.slice(0, -4)}0000`, baseUrl: BASE }).store.retrieve().then(() => 'answered', (e) => e?.code)
  check(`${W}: a key that is not the store's reads nothing`, bad === 'auth', String(bad))

  // ── 3. The example store of the package, against this server ──
  const example = startExample(key, secret)
  const label = (await example.until(/The button will say: "([^"]+)"/))?.[1]
  const made = (await example.until(/Order (co_[a-z0-9]{24}) for 5\.00 USDC \(test order\)\. Pay it here:\s+(\S+)/))?.[2]
  check(`${W}: the example starts, asks the store, and labels its button truthfully`, label === (ON ? 'Pay with USDC or tokenized stocks (sold for USDC in your own wallet)' : 'Pay with USDC'), String(label ?? example.text.slice(0, 300)))
  // An order's pay page is written under the site's own public address, whatever host the call reached: on a local
  // server the path is what is checked, and the page is opened on BASE.
  const exampleOrder = /\/pay\/(co_[a-z0-9]{24})$/.exec(String(made))?.[1] ?? ''
  check(`${W}: the example makes an order on this server and prints its pay page`, !!exampleOrder && (await fetch(`${BASE}/api/checkout/orders/${exampleOrder}/public`, { headers: HDR })).status === 200, String(made))

  // ── 4. An order made through the package, on the pay page of a buyer who holds shares ──
  const order = (n) => checkout.orders.create({ amount: '49.00', currency: 'USD', reference: `drive-${width}-${n}`, description: 'Two tickets', successUrl: `http://localhost:${SHOP_PORT}/thanks`, cancelUrl: `http://localhost:${SHOP_PORT}/` })
  const fundDoor = async (id) => (await fetch(`${BASE}/api/checkout/orders/${id}/fund`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ payer: me }) })).json().catch(() => ({}))
  const look = async (o, ready) => {
    await b.goto(`/pay/${o.id}`)
    await b.until(`${Q('[data-cko-wallet="connected"]')} && (${ready}) ? 1 : null`, 45000)
    await sleep(400)
    return (await b.ev(LIST)) ?? {}
  }
  holds(me, [BASE_NONE, rh(5, [share('AAPL', AAPL, 1, 300), share('SPY', SPY, 0.05, 700)])])
  const o1 = await order(1)
  check(`${W}: an order made through the package is open, a test order, and names its pay page`, o1.status === 'open' && o1.livemode === false && o1.amountUsdc === '49.00' && new URL(o1.url).pathname === `/pay/${o1.id}`, JSON.stringify({ status: o1.status, url: o1.url }))
  if (ON) {
    const sold = await look(o1, `${Q('[data-cko-fund="legs"]')} && ${Q('[data-cko-fund-start]')}`)
    check(`${W}: before the owner's choice every share row says "${SOLD}", and the button sells`, sold.rows?.length === 2 && sold.rows.every((r) => r.startsWith(`sold: ${SOLD}`)) && sold.button === 'Sell shares and pay' && !sold.send && /receives USDC, not shares/.test(sold.way), JSON.stringify({ rows: sold.rows, button: sold.button, way: sold.way }))
    const door = await fundDoor(o1.id)
    check(`${W}: and the server's list agrees: share rows, none of them sent as they are`, door.stocks === true && (door.sources ?? []).some((r) => r.kind === 'stock') && (door.sources ?? []).every((r) => !r.direct), JSON.stringify(door).slice(0, 200))
    await b.screen('the pay page, shares sold for USDC', '.cko')
    await b.shot('03-pay-list-before-opt-in', '.cko')
  } else {
    const off = await look(o1, `${Q('[data-cko-fund]')} || ${Q('[data-cko-pay]')}`)
    const door = await fundDoor(o1.id)
    check(`${W}: switch off: a wallet that holds only shares is shown no share row, by the page or by the server`, (off.rows ?? []).length === 0 && !off.sell && !off.send && !off.notice && door.stocks === false && (door.sources ?? []).every((r) => r.kind !== 'stock') && !('notice' in door), JSON.stringify({ rows: off.rows, kind: off.kind, door: JSON.stringify(door).slice(0, 160) }))
    await b.screen('the pay page', '.cko')
    await b.shot('03-pay-page', '.cko')
  }

  // ── 5. The owner's choice ──
  if (ON) {
    check(`${W}: the store page's line goes to the one setting ("Read the choice" takes a real press)`, await t.press('[data-cko-store-line-go]'))
    await sleep(600)
    const fact = flat(await t.ev(`${Q('#cko-set-stocks')}?.innerText ?? ''`))
    check(`${W}: the owner's screen says selling a stock for USDC is no longer offered at the store while this is on`, /A buyer who picks a stock at your store then sends you the shares: selling that stock for USDC is no longer offered at your store while this is on\./.test(fact), fact.slice(0, 200))
    check(`${W}: "Accept stock tokens" takes a real press`, await t.press('#cko-set-stocks [data-cko-stocks-toggle]'))
    const on = await t.until(`${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks') === 'on' && ${Q('[data-cko-buyer-sees]')} ? 1 : null`, 15000)
    const now = await line()
    check(`${W}: it is on: the setting, the store page's line and the header all say shares now`, on === 1 && now.state === 'on' && /Receiving shares as they are is on/.test(now.text) && /stock tokens/.test(now.header), JSON.stringify(now))
    await t.shot('04-settings-on', '#cko-set-stocks')
    await t.shot('04b-settings-on-buyer-sees', '[data-cko-buyer-sees]')
    await t.screen('the store page, receiving shares', '.ckd')
  } else {
    storeSeed('--accept-stocks', merchantId, 'on')
  }
  const s2 = await read()
  check(ON ? `${W}: the store read now answers shares true` : `${W}: switch off: a store that opted in still reads offered false and shares false`, five(s2) && s2.stocks?.offered === ON && s2.stocks?.shares === ON, JSON.stringify(s2))
  if (!ON) {
    await t.reload()
    await t.until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`)
    const opted = await line()
    const section = flat(await t.ev(`${Q('#cko-set-stocks')}?.innerText ?? ''`))
    check(`${W}: switch off, opted in: no line on the store page and a header that says USDC only; the one setting stays, so the owner can turn it off, and says it has no effect here`, opted.state === null && !/stock/i.test(opted.header) && opted.section && /Stocks are not switched on on this server yet, so this has no effect for now\./.test(section), JSON.stringify({ ...opted, section: section.slice(0, 120) }))
    storeSeed('--accept-stocks', merchantId, 'off')
  }

  // ── 6. The pay page of a store that receives shares ──
  if (ON) {
    const o2 = await order(2)
    const sent = await look(o2, `${Q('[data-cko-fund="send"]')} && ${Q('[data-cko-stock-send]')}`)
    check(`${W}: after the owner's choice every share row says "${SHARES}", and the button sends`, sent.rows?.length === 2 && sent.rows.every((r) => r.startsWith(`shares: ${SHARES}`)) && sent.button === 'Send shares and pay' && /Nothing is sold/.test(sent.way), JSON.stringify({ rows: sent.rows, button: sent.button, way: sent.way }))
    const door = await fundDoor(o2.id)
    check(`${W}: and no row offers to sell a stock for USDC there, on the page or in the server's list (what the guide and the owner's screen say)`, !sent.sell && !/Sold for USDC|Sell shares/.test(sent.text) && (door.sources ?? []).filter((r) => r.kind === 'stock').length === 2 && (door.sources ?? []).every((r) => r.kind !== 'stock' || r.direct === true), JSON.stringify(door.sources ?? door).slice(0, 240))
    check(`${W}: it says a small network fee in ETH on Robinhood Chain is the buyer's, and nothing about "a cent"`, /small network fee in ETH on Robinhood Chain/.test(sent.text) && !/about a cent/i.test(sent.text))
    await b.screen('the pay page, shares as they are', '.cko')
    await b.shot('05-pay-list-after-opt-in', '.cko')

    // Shares that only lack gas: the head says so, and nothing can be sent.
    holds(me, [BASE_NONE, rh(0, [share('AAPL', AAPL, 1, 300), share('SPY', SPY, 0.05, 700)])])
    const dry = await look(await order(3), Q('[data-cko-gas-help]'))
    check(`${W}: shares that only lack gas: the head says they could pay and only lack a little ETH, and what to do`, dry.head === 'Your shares could pay for this. They only lack a little ETH for gas.' && /send a little ETH to this wallet on Robinhood Chain/.test(dry.none + dry.help) && /Nothing was sent and nothing was charged\./.test(dry.none) && !dry.send && !dry.sell, JSON.stringify({ head: dry.head, none: dry.none.slice(0, 140) }))
    await b.shot('06-pay-shares-lack-gas', '.cko')

    // USDC on Base covers the order and the buyer picks shares: one press goes back to USDC.
    b.wallet.usdc = 60
    holds(me, [BASE_60, rh(5, [share('AAPL', AAPL, 1, 300), share('SPY', SPY, 0.05, 700)])])
    await look(await order(4), `${Q('[data-cko-fund="direct"]')} && ${Q('[data-cko-source="robinhood:AAPL"] input')}`)
    check(`${W}: the AAPL row takes a real press`, await b.press('[data-cko-source="robinhood:AAPL"] input'))
    await b.until(`${Q('[data-cko-fund="send"]')} && ${Q('[data-cko-stock-send]')} ? 1 : null`)
    const picked = await b.ev(LIST)
    check(`${W}: with shares picked, the USDC row is off, not disabled, and says it covers`, picked.kind === 'send' && picked.usdc?.on === false && picked.usdc.disabled === false && /covers it/.test(picked.usdc.says), JSON.stringify(picked.usdc))
    check(`${W}: the USDC row takes a real press`, await b.press('[data-cko-source="base:USDC"] input'))
    await b.until(`${Q('[data-cko-fund="direct"]')} && ${Q('[data-cko-pay]')} ? 1 : null`)
    const back = await b.ev(LIST)
    check(`${W}: USDC is switched back on: its own Pay button, no shares picked, nothing to send`, back.kind === 'direct' && back.pay && !back.send && back.usdc?.on === true && !back.notice, JSON.stringify({ kind: back.kind, pay: back.pay, send: back.send, usdc: back.usdc }))

    // The price falls between the list and the press: the door refuses, and the list is read again.
    b.wallet.usdc = 0
    holds(me, [BASE_NONE, rh(5, [share('AAPL', AAPL, 0.17, 300)])])
    const o5 = await order(5)
    const listed = await look(o5, `${Q('[data-cko-fund="send"]')} && ${Q('[data-cko-stock-send]')}`)
    holds(me, [BASE_NONE, rh(5, [share('AAPL', AAPL, 0.17, 250)])])
    const asked = b.wallet.asked.length
    check(`${W}: the notice's tick and "Send shares and pay" take real presses`, (await b.press('[data-cko-stock-notice] input')) && !!(await b.until(`${Q('[data-cko-stock-send]')} && !${Q('[data-cko-stock-send]')}.disabled ? 1 : null`, 10000)) && (await b.press('[data-cko-stock-send]')))
    await b.until(`${Q('[data-cko-fund="none"]')} ? 1 : null`, 20000)
    const fell = await b.ev(LIST)
    check(`${W}: after a refused price the list is read again: no row still says "covers it", one reading gives the worth just read, nothing was sent and nothing can be`, /covers it/.test(listed.text ?? '') && fell.kind === 'none' && !/covers it/.test(fell.text) && !fell.send && /worth about \$42\.\d\d at the prices just read, and \$49\.00 is needed\. Nothing was charged and no shares were sent\./.test(flat(fell.none)) && b.wallet.asked.slice(asked).every((m) => !/sendTransaction|signTypedData/.test(m)), JSON.stringify({ kind: fell.kind, none: flat(fell.none).slice(0, 220) }))
    await b.shot('07-pay-after-refused-price', '.cko')
    b.errors.length = 0
  }

  // ── 7. A paused store ──
  storeSeed('--pause', merchantId, 'on')
  const s3 = await read()
  storeSeed('--pause', merchantId, 'off')
  const s4 = await read()
  check(`${W}: a paused store reads paused true, and false again once it is resumed`, five(s3) && s3.paused === true && s3.stocks?.shares === ON && s4.paused === false, JSON.stringify([s3, s4]))

  // ── 8. An order paid in shares (seeded: see the header), read everywhere it is read ──
  if (ON) {
    fs.writeFileSync(MAIL_FILE, JSON.stringify({ [t.wallet.address]: [OWNER_MAIL] }))
    fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
    const paid = ownerSeed('--share-paid', t.wallet.address)
    // A read of the order is what sets its follow-up going: the email, and the webhook to the example store.
    await fetch(`${BASE}/api/checkout/orders/${paid.id}/public`, { headers: HDR })
    const GOT = '0.1234 AAPL + 0.03125 SPY (worth $43.00)'
    const landed = await example.until(new RegExp(`PAID ${paid.id} [^\\n]*`), 30000)
    check(`${W}: the server's own webhook reaches the example store, which verifies it and prints what arrived`, !!landed && landed[0].includes(GOT) && landed[0].includes('[test order]'), landed?.[0] ?? example.text.slice(-300))
    const booked = /booked: (\[.*\])/.exec(example.text.slice(example.text.indexOf(`PAID ${paid.id}`)))?.[1] ?? '[]'
    check(`${W}: the example books two share lines for it and no USDC`, JSON.parse(booked).length === 2 && JSON.parse(booked).every((l) => l.kind === 'shares' && l.order === paid.id && typeof l.priceUsd === 'number' && typeof l.valueUsd === 'number'), booked.slice(0, 200))

    const fromOrder = await checkout.orders.retrieve(paid.id)
    check(`${W}: read back through the package, the order is paid with stock, its price is not what arrived, and the helpers agree`, fromOrder.status === 'paid' && fromOrder.paidWith === 'stock' && fromOrder.amountUsdc === '43.00' && sdk.paidInShares(fromOrder) && sdk.usdcReceived(fromOrder).amount === '0.00' && sdk.describeReceived(fromOrder) === GOT, sdk.describeReceived(fromOrder))

    const request = stocksSeed('--event', t.wallet.address, paid.id)
    const event = await sdk.verifyWebhook(request.body, request.headers['x-pantessa-signature'], secret).catch((e) => ({ error: e?.message }))
    const got = sdk.sharesReceived(event)
    check(`${W}: the webhook of that order, built and signed by the server's builders, verifies with the package's verifyWebhook`, event.type === 'checkout.order.paid' && event.id === `evt_${paid.id}` && sdk.isPaidEvent(event), JSON.stringify(event).slice(0, 160))
    check(`${W}: paidInShares is true and usdcReceived is zeros: no USDC is booked for it`, sdk.paidInShares(event) === true && JSON.stringify(sdk.usdcReceived(event)) === '{"amount":"0.00","amountAtomic":"0"}' && event.data.amountUsdc === '43.00', JSON.stringify(sdk.usdcReceived(event)))
    check(`${W}: sharesReceived lists both holdings with the price each was read at, and sharesValueUsd is their worth`, got.length === 2 && got[0].symbol === 'AAPL' && got[0].amount === '0.1234' && got[0].priceUsd === 178.61 && got[0].valueUsd === 22.04 && got[1].symbol === 'SPY' && got[1].amount === '0.03125' && got[1].valueUsd === 20.96 && got.every((g) => g.chain === 'Robinhood Chain' && g.txHash === paid.txHash && !Number.isNaN(Date.parse(g.priceAsOf))) && sdk.sharesValueUsd(event) === '43.00', `${JSON.stringify(got).slice(0, 200)} ${sdk.sharesValueUsd(event)}`)
    check(`${W}: describeReceived reads "${GOT}"`, sdk.describeReceived(event) === GOT, sdk.describeReceived(event))
    const forged = await sdk.verifyWebhook(request.body.replace('"43.00"', '"4300.00"'), request.headers['x-pantessa-signature'], secret).then(() => 'verified', (e) => e?.code)
    check(`${W}: the same request with one figure changed does not verify`, forged === 'signature', String(forged))

    // The owner's list, file and email.
    await t.reload()
    const row = flat(await t.until(`${PAGE} === 'store' && ${Q('[data-checkout-order="paid"]')}?.innerText || null`, 30000))
    check(`${W}: the orders list calls the USDC figure the price, says what arrived and what it was worth at the price read for this payment, and that no USDC was sent`, /Paid/.test(row) && /Price 43\.00 USDC/.test(row) && /Arrived: 0\.1234 AAPL on Robinhood Chain \(worth 22\.04 USD at the price read for this payment\) \+ 0\.03125 SPY on Robinhood Chain \(worth 20\.96 USD at the price read for this payment\)/.test(row) && /Paid in shares\. No USDC was sent for this order\./.test(row) && !/\bwhen paid\b/i.test(row), row.slice(0, 300))
    await t.shot('08-orders-row-in-shares', '[data-checkout-orders-panel]')
    const csv = String(await t.ev(`fetch('/api/checkout/merchant/export', { cache: 'no-store' }).then((r) => r.text())`))
    const [head, ...lines] = csv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','))
    const cell = (name) => lines.find((l) => l[0] === paid.id)?.[head.indexOf(name)]
    check(`${W}: the orders file: no USDC received, the shares with their worth at the price read for this payment, on Robinhood Chain`, cell('USDC received') === '' && cell('Other tokens received') === '0.1234 AAPL (22.04 USD at the price read for this payment) + 0.03125 SPY (20.96 USD at the price read for this payment)' && cell('Chain') === 'Robinhood Chain' && cell('Amount') === '43.00' && cell('Status') === 'paid', JSON.stringify(lines.find((l) => l[0] === paid.id)))
    for (let i = 0; i < 40 && mails().length === 0; i++) await sleep(250)
    const mail = mails()[0] ?? { subject: '', text: '', to: '' }
    check(`${W}: one email to the owner: the subject names the shares and no USDC; the text gives the price, what arrived and its worth at the price read for this payment`, mails().length === 1 && mail.to === OWNER_MAIL && /^Test order paid: 0\.1234 AAPL on Robinhood Chain \+ 0\.03125 SPY on Robinhood Chain/.test(mail.subject) && !/USDC/.test(mail.subject) && mail.text.includes('Order price: 43.00 USDC') && mail.text.includes('Arrived: 0.1234 AAPL on Robinhood Chain + 0.03125 SPY on Robinhood Chain') && mail.text.includes('Worth at the price read for this payment: AAPL 22.04 USD + SPY 20.96 USD') && !/^Amount:/m.test(mail.text) && !/0x[0-9a-fA-F]{40}|yf_|whsec_/.test(`${mail.text}${mail.html ?? ''}`), `${mails().length} ${mail.subject}`)

    // The buyer's receipts: paid in shares, and paid in USDC after a sale.
    await b.goto(`/pay/${paid.id}`)
    await b.until(`${Q('[data-cko-receipt]')} ? 1 : null`, 30000)
    const receipt = flat(await b.ev(`${Q('.cko')}?.innerText ?? ''`))
    check(`${W}: the buyer's receipt says the order is paid in shares, which shares went to the store as they are, that nothing was sold, and what they were worth when pay was pressed; never USDC`, new RegExp(`This order is paid, in shares\\. 0\\.1234 AAPL and 0\\.03125 SPY went straight to ${store}, as they are\\. Nothing was sold\\.`).test(receipt) && /Paid in shares on Robinhood Chain/.test(receipt) && /worth \$43\.00 at the prices read when pay was pressed/.test(receipt) && !/USDC/.test(receipt), receipt.slice(0, 400))
    await b.screen('the receipt of an order paid in shares', '.cko')
    await b.shot('09-receipt-shares', '.cko')
    const usdc = stocksSeed('--usdc-paid', t.wallet.address)
    await b.goto(`/pay/${usdc.id}`)
    await b.until(`${Q('[data-cko-receipt]')} ? 1 : null`, 30000)
    const receipt2 = flat(await b.ev(`${Q('.cko')}?.innerText ?? ''`))
    check(`${W}: the receipt of an order paid in USDC after a sale says USDC went to the store, and that what was sold beyond the price is still in the wallet as USDC`, new RegExp(`This order is paid\\. 49\\.00 USDC went straight to ${store}\\.`).test(receipt2) && /Anything sold or converted beyond the price is still in that wallet as USDC\./.test(receipt2) && !/in shares/.test(receipt2), receipt2.slice(0, 300))
    await b.shot('10-receipt-usdc', '.cko')
    check(`${W}: nothing more was emailed, and the example was told of one payment only`, mails().length === 1 && (example.text.match(/^PAID /gm) ?? []).length === 1, `${mails().length} ${(example.text.match(/^PAID /gm) ?? []).length}`)
  }

  // ── 9. The samples: the server's and the package's ──
  const samples = stocksSeed('--samples')
  const fresh = await sdk.verifyWebhook(samples.fresh.body, samples.fresh.headers['x-pantessa-signature'], samples.secret).catch((e) => ({ error: e?.message }))
  const fixed = await sdk.verifyWebhook(samples.fixed.body, samples.fixed.headers['x-pantessa-signature'], samples.secret, { now: samples.fixedAt }).catch((e) => ({ error: e?.message }))
  const stale = await sdk.verifyWebhook(samples.fixed.body, samples.fixed.headers['x-pantessa-signature'], samples.secret).then(() => 'verified', (e) => e?.code)
  check(`${W}: the server's sampleDelivery() verifies with the package, signed now and as printed (at its own time); as printed it is too old to pass today`, fresh.id === samples.sharesEvent.id && fixed.id === samples.sharesEvent.id && stale === 'signature', JSON.stringify([fresh.error ?? fresh.id, fixed.error ?? fixed.id, stale]))
  check(`${W}: the server's share sample reads through the helpers as a payment in shares`, sdk.paidInShares(fresh) && sdk.sharesReceived(fresh).length === 2 && sdk.usdcReceived(fresh).amountAtomic === '0' && sdk.sharesValueUsd(fresh) === samples.sharesEvent.data.amountUsdc, `${sdk.describeReceived(fresh)}`)
  const diff = (mine, theirs) => { const a = keysOf(mine), z = keysOf(theirs); return [...a.filter((k) => !z.includes(k)).map((k) => `+${k}`), ...z.filter((k) => !a.includes(k)).map((k) => `-${k}`)] }
  const dShares = diff(sdk.sampleSharesPaidEvent(), samples.sharesEvent)
  const dUsdc = diff(sdk.samplePaidEvent(), samples.usdcEvent)
  check(`${W}: the package's sampleSharesPaidEvent() has exactly the keys of the server's share-paid sample`, dShares.length === 0, dShares.join(' '))
  check(`${W}: the package's samplePaidEvent() has exactly the keys of the server's USDC-paid sample`, dUsdc.length === 0, dUsdc.join(' '))
  check(`${W}: both of the package's samples are plainly not payments: a co_sample id, livemode false`, [sdk.sampleSharesPaidEvent(), sdk.samplePaidEvent()].every((e) => e.data.id.startsWith('co_sample') && e.data.livemode === false) && samples.sharesEvent.data.id.startsWith('co_sample') && samples.sharesEvent.data.livemode === false)

  // ── 10. The example store and a sample ──
  const linesBefore = (example.text.match(/^PAID /gm) ?? []).length
  const sample = spawnSync('node', ['send-sample.mjs', 'shares'], { cwd: EXAMPLE, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, PANTESSA_WEBHOOK_SECRET: secret, PORT: String(SHOP_PORT) } })
  const said = await example.until(/SAMPLE (co_sample\S*) [^\n]*/, 8000)
  check(`${W}: the example answers 200 to a signed sample of an order paid in shares`, /answered 200/.test(sample.stdout ?? ''), flat(`${sample.stdout} ${sample.stderr}`).slice(0, 200))
  check(`${W}: and ships nothing for it: it says "Not a payment", books nothing and prints no PAID line (the sample-id rule)`, !!said && /Not a payment: nothing shipped, nothing booked\./.test(said[0]) && (example.text.match(/^PAID /gm) ?? []).length === linesBefore && !/PAID co_sample/.test(example.text), said?.[0] ?? example.text.slice(-200))
  const body = JSON.stringify(sdk.sampleSharesPaidEvent())
  const wrong = await fetch(`http://localhost:${SHOP_PORT}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pantessa-signature': await sdk.signWebhookPayload(body, 'whsec_not_this_store', Math.floor(Date.now() / 1000)) }, body })
  const none = await fetch(`http://localhost:${SHOP_PORT}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  check(`${W}: it answers 400 to a bad signature, and to none`, wrong.status === 400 && none.status === 400, `${wrong.status} ${none.status}`)
  example.stop()
  await sleep(300)

  // ── 11. The guide, and the file a coding tool reads ──
  const g = await openTab(width, wallet(false))
  await g.goto('/docs/checkout/stocks')
  const guide = await g.ev(`({ state: ${Q('[data-stocks-guide]')}?.getAttribute('data-stocks-guide') ?? null, pre: document.querySelectorAll('[data-stocks-guide] pre').length, text: ${Q('[data-stocks-guide]')}?.innerText ?? '', tall: Math.round(${Q('[data-stocks-guide]')}?.getBoundingClientRect().height ?? 0) })`)
  const install = await (await fetch(`${BASE}/checkout/install.md`, { headers: HDR })).text()
  if (ON) {
    const text = flat(guide.text)
    check(`${W}: the guide is the whole guide: the two ways, the code, the samples and how to try it`, guide.state === 'on' && guide.pre >= 6 && !!(await g.ev(`!!${Q('[data-stocks-two-ways]')} && !!${Q('[data-stocks-try]')} && !!${Q('[data-stocks-not-there]')}`)), JSON.stringify({ state: guide.state, pre: guide.pre }))
    check(`${W}: the guide says what the pay page did: at a store that receives shares, selling a stock for USDC is no longer offered`, /USDC is no longer offered there\./.test(text) && /cannot sell them for USDC there either/.test(text))
    check(`${W}: the guide says both ways need a little ETH on Robinhood Chain, the shares' worth is the price read when the buyer pressed, a sample is skipped by its id, and livemode is not the test`, /needs a little ETH on Robinhood Chain for this way too/.test(text) && /needs a little ETH on Robinhood Chain to pay for the transaction/.test(text) && /At the price read when the buyer pressed/.test(text) && /skip a sample before they ship or record anything/.test(text) && /Do not use livemode for either check/.test(text) && !/about a cent/i.test(text) && !/\bwhen paid\b/i.test(text))
    await g.screen('the guide', '[data-stocks-guide]')
    await g.shot('11-guide-top')
    await g.shot('12-guide-try-it', '[data-stocks-try]')
    check(`${W}: /checkout/install.md has its section on tokenized stocks, with the sample-id rule`, /^## Tokenized stocks$/m.test(install) && /co_sample/.test(install) && !/about a cent/i.test(install))
  } else {
    check(`${W}: switch off: the guide is one screen that says paying with tokenized stocks is built and switched off here, with no code`, guide.state === 'off' && guide.pre === 0 && /Paying with tokenized stocks is built and switched off on this server\./.test(guide.text) && /Nothing on this server lists, sells or sends a tokenized stock\./.test(guide.text) && guide.tall <= (width < 600 ? 844 : 900), JSON.stringify({ state: guide.state, pre: guide.pre, tall: guide.tall }))
    await g.screen('the guide, switched off', '[data-stocks-guide]', true)
    await g.shot('11-guide-switched-off')
    check(`${W}: switch off: /checkout/install.md carries no stock word`, install.length > 2000 && !STOCKS.test(install), (install.match(/.{0,40}(stocks?|shares?|tokenized|Robinhood).{0,40}/i) ?? [])[0] ?? '')
    // The pages a visitor, an owner and a developer read first. The home's front is the part about Checkout.
    for (const [p, scope, name] of [['/', '.mkt-frame__front', 'home'], ['/checkout', 'main', 'checkout'], ['/docs/checkout', 'main', 'docs-checkout']]) {
      await g.goto(p)
      await sleep(1200)
      await g.screen(p, (await g.ev(`!!${Q(scope)}`)) ? scope : 'body')
      await g.shot(`13-${name}`)
    }
  }
  await g.close()
  await b.close()
  await t.close()
}

try {
  if (ON) {
    // The stock door reads the chain's token list before anything else, which the fund double never does. One call
    // to it, from a throwaway store of its own, so the lists below are drawn from a server that has read it.
    const primer = storeSeed('--seed', '')
    primers.push(primer)
    const who = `0x${'5c'.repeat(20)}`
    holds(who, [BASE_NONE, rh(5, [share('AAPL', AAPL, 1, 300)])])
    storeSeed('--accept-stocks', primer.merchantId, 'on')
    const made = await (await fetch(`${BASE}/api/checkout/orders`, { method: 'POST', headers: { authorization: `Bearer ${primer.apiKey}`, 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ amount: '49.00', currency: 'USD', successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', description: 'Two tickets' }) })).json()
    await fetch(`${BASE}/api/checkout/orders/${made.id}/stock`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ payer: who, select: ['robinhood:AAPL'], stockNoticeSeen: true }) })
  }
  for (const w of WIDTHS) await run(w)
} catch (e) {
  check('the drive ran to the end', false, String(e?.stack ?? e).slice(0, 500))
} finally {
  for (const c of children) c.kill()
  const total = { merchants: 0, orders: 0, links: 0, keys: 0, deliveries: 0 }
  for (const o of owners) {
    try {
      const c = ownerSeed('--clean', o)
      for (const k of Object.keys(total)) total[k] += c[k] ?? 0
      const left = ownerSeed('--rows', o)
      check(`cleaned up after ${o.slice(0, 8)}`, left.stores.length + left.links.length + left.keys.length === 0)
    } catch (e) {
      check(`cleaned up after ${o.slice(0, 8)}`, false, String(e).slice(0, 200))
    }
  }
  for (const p of primers) {
    try {
      storeSeed('--clean', p.merchantId, p.keyId)
    } catch (e) {
      check(`cleaned up the throwaway store ${p.merchantId}`, false, String(e).slice(0, 200))
    }
  }
  console.log(`   removed ${JSON.stringify(total)}${primers.length ? ` and ${primers.length} throwaway store` : ''}`)
  fs.writeFileSync(MAIL_FILE, '{}')
  fs.writeFileSync(FUND_FILE, '{}')
  fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
  ws.close()
  chrome.kill()
}
console.log(`\nstocks drive: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
