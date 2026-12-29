// Pantessa Checkout end to end, pressed in a real browser (lib/checkout, 2026-12-18).
//
// A merchant's server makes an order with its secret key, the buyer pays it on the hosted pay page, the merchant's
// webhook receives `checkout.order.paid`, and the buyer lands on the merchant's success address. No money anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 CHECKOUT_FUND_FAKE_FILE=<file> npx next start -p <port>
//                                                              (the payment double, and the file its wallet read uses)
//   FUND_FILE=<the same file> BASE=http://localhost:<port> node scripts/checkout-drive.mjs
//   BASE=http://localhost:<port> node scripts/checkout-drive.mjs
//
// The buyer's wallet is a FRESH, NEVER-FUNDED throwaway key. It signs ONLY an EIP-3009 TransferWithAuthorization on
// USDC's own Base domain, from itself, to the merchant's payout address, for exactly the order's amount; anything
// else is refused. What the wallet "holds" is told to the page by this script (an unfunded wallet holds nothing).
// Every button is pressed with real mouse events at its centre, after checking it is the element on top there
// (CLAUDE.md: a drive that calls element.click() proves nothing about a press).
//
// The merchant, its API key and its orders live in the TEST database (scripts/checkout-drive-seed.ts) and are removed
// at the end. The merchant's "site" is a small server this script runs: it receives the webhook and serves the
// success address.
import { spawn, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9481)
const SHOP_PORT = Number(process.env.SHOP_PORT ?? 4599)
const BASE = process.env.BASE ?? 'http://localhost:4571'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'checkout-drive')
const PROFILE = path.join(os.tmpdir(), `checkout-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
// The holdings the SERVER reads for the drive's wallet in scenes F to H (lib/checkout/fund-server fakeHoldings).
const FUND_FILE = process.env.FUND_FILE ?? path.join(os.tmpdir(), 'checkout-drive-holdings.json')
fs.writeFileSync(FUND_FILE, '{}')
const jobIds = []
const chatBodies = []
let chatReply = null
const USDC_DOMAIN = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} checkout drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// ── the merchant's "site": the webhook receiver and the success address ──
const hooks = []
// The merchant's QUOTE address (a pay link with no amount of its own asks it for the price). `quoteMode` says how
// this shop answers: a signed price, an unsigned one, or a signed no.
const quotes = []
let quoteMode = 'price'
let quoteSecret = ''
const shop = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/quote') {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const ask = JSON.parse(raw)
      quotes.push({ raw, ask, signature: req.headers['x-pantessa-signature'] })
      const t = Math.floor(Date.now() / 1000)
      // An address to be paid rides along on purpose: nothing may read it.
      const body = quoteMode === 'refuse'
        ? JSON.stringify({ error: 'Those dates were <b>just taken</b>.' })
        : JSON.stringify({ amount: '400.00', currency: 'USD', reference: 'stay-2027-03-12', description: 'Stay 12 to 15 March', metadata: { kind: 'stay', checkIn: ask.data?.params?.checkIn ?? null, email: 'guest-secret@example.com' }, successUrl: `http://localhost:${SHOP_PORT}/done`, cancelUrl: `http://localhost:${SHOP_PORT}/back`, payTo: account.address, payoutAddress: account.address })
      const v1 = createHmac('sha256', quoteMode === 'unsigned' ? 'not-the-secret' : quoteSecret).update(`${t}.${ask.id}.${body}`).digest('hex')
      res.writeHead(quoteMode === 'refuse' ? 409 : 200, { 'content-type': 'application/json', 'x-pantessa-signature': `t=${t},v1=${v1}` }).end(body)
    })
    return
  }
  if (req.method === 'POST' && req.url === '/hook') {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      hooks.push({ raw, signature: req.headers['x-pantessa-signature'], event: req.headers['x-pantessa-event'], delivery: req.headers['x-pantessa-delivery'] })
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}')
    })
    return
  }
  res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>shop</title><h1 id="shop">${req.url?.startsWith('/done') ? 'Thank you' : 'The shop'}</h1>`)
})
await new Promise((r) => shop.listen(SHOP_PORT, '127.0.0.1', r))
const SHOP = `http://localhost:${SHOP_PORT}`

// ── the throwaway buyer: one EIP-3009 authorization for the order, nothing else ──
const account = privateKeyToAccount(generatePrivateKey())
const ME = account.address.toLowerCase()
let mode = 'refuse'
// How long the wallet "thinks" before it signs, so the page's signing step can be read while it is up.
let signDelay = 0
let expect = { to: '', value: '' }
const asked = []
const signedTyped = []
// Transactions the page ASKED the wallet to send (scene S). Every one is recorded and refused: this wallet sends nothing.
const askedTx = []
async function signerRequest(method, params = []) {
  asked.push(method)
  if (method === 'eth_estimateGas') return '0x20000'
  if (method === 'eth_sendTransaction') askedTx.push(params[0] ?? {})
  if (method === 'eth_signTypedData_v4' && mode === 'sign') {
    if (signDelay) await sleep(signDelay)
    const [from, json] = params
    if (String(from).toLowerCase() !== ME) throw new Error('from is not the drive wallet')
    const td = typeof json === 'string' ? JSON.parse(json) : json
    const d = td.domain ?? {}
    if (d.name !== USDC_DOMAIN.name || d.version !== USDC_DOMAIN.version || Number(d.chainId) !== USDC_DOMAIN.chainId || String(d.verifyingContract).toLowerCase() !== USDC_DOMAIN.verifyingContract) throw new Error(`the drive signs only USDC's Base domain, not ${JSON.stringify(d)}`)
    const m = td.message ?? {}
    if (td.primaryType !== 'TransferWithAuthorization' || String(m.from).toLowerCase() !== ME || String(m.to).toLowerCase() !== expect.to || String(m.value) !== expect.value) throw new Error(`the drive signs only this order's authorization, not ${td.primaryType} ${JSON.stringify(m)}`)
    // eslint-disable-next-line no-control-regex
    if (/[^\x00-\x7f]/.test(JSON.stringify(td))) throw new Error('the typed data is not pure ASCII')
    const { EIP712Domain: _drop, ...types } = td.types
    const sig = await account.signTypedData({ domain: d, types, primaryType: td.primaryType, message: m })
    signedTyped.push({ to: String(m.to).toLowerCase(), value: String(m.value) })
    return sig
  }
  const e = new Error('User rejected the request.')
  e.code = 4001
  throw e
}

let usdcOnBase = 0
const balancesBody = (url) => ({ address: ME, at: new Date().toISOString(), ethUsd: 1437.4, chains: (new URL(url).searchParams.get('chains') ?? 'base').split(',').map((key) => ({ key, id: { base: 8453, ethereum: 1, arbitrum: 42161, optimism: 10 }[key] ?? 0, name: key, ok: true, nativeEth: 0, stable: key === 'base' ? { symbol: 'USDC', balance: usdcOnBase } : null })) })

const mockWallet = (addr) => `(() => {
  const ADDR='${addr}'; let chain='0x2105'; const listeners={};
  const emit=(ev,arg)=>(listeners[ev]||[]).forEach((fn)=>{try{fn(arg)}catch{}});
  window.__cwPending=window.__cwPending||{};
  window.__cwResolve=(id,result,error,code)=>{const p=window.__cwPending[id];if(!p)return;delete window.__cwPending[id];if(error){const e=new Error(error);e.code=code||-32603;p.rej(e)}else p.res(result)};
  const remote=(method,params)=>new Promise((res,rej)=>{const id=String(Math.random()).slice(2);window.__cwPending[id]={res,rej};window.__cwSign(JSON.stringify({id,method,params}))});
  const provider={
    isMockWallet:true,
    request:async({method,params})=>{
      if(method==='eth_accounts'||method==='eth_requestAccounts')return[ADDR];
      if(method==='eth_chainId')return chain;
      if(method==='net_version')return String(parseInt(chain,16));
      if(method==='wallet_switchEthereumChain'){chain=params[0].chainId;setTimeout(()=>emit('chainChanged',chain),0);return null}
      if(method==='wallet_addEthereumChain')return null;
      if(method==='wallet_requestPermissions'||method==='wallet_getPermissions')return[{parentCapability:'eth_accounts'}];
      return remote(method,params||[])
    },
    on:(ev,fn)=>{(listeners[ev]=listeners[ev]||[]).push(fn)},
    removeListener:(ev,fn)=>{listeners[ev]=(listeners[ev]||[]).filter((f)=>f!==fn)},
  };
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000005',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
  const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail}));
  window.addEventListener('eip6963:requestProvider',announce); announce();
})()`

// ── Chrome over CDP ─────────────────────────────────────────────────────
fs.rmSync(PROFILE, { recursive: true, force: true })
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })
let v = null
for (let i = 0; i < 50 && !v; i++) {
  try {
    v = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
  } catch {
    await sleep(200)
  }
}
if (!v) throw new Error('chrome did not start')
const ws = new WebSocket(v.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let seq = 0
const pending = new Map()
const pageErrors = []
const payCalls = []
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
    return
  }
  if (d.method === 'Runtime.bindingCalled' && d.params.name === '__cwSign') {
    const { id: reqId, method, params } = JSON.parse(d.params.payload)
    void signerRequest(method, params)
      .then((result) => send('Runtime.evaluate', { expression: `window.__cwResolve(${JSON.stringify(reqId)}, ${JSON.stringify(result ?? null)}, null)` }, d.sessionId))
      .catch((e) => send('Runtime.evaluate', { expression: `window.__cwResolve(${JSON.stringify(reqId)}, null, ${JSON.stringify(String(e.message))}, ${Number(e.code) || -32603})` }, d.sessionId))
    return
  }
  if (d.method === 'Fetch.requestPaused' && /\/api\/chat$/.test(d.params.request.url)) {
    // One chat turn per funding scene is answered here with a seeded job: an unfunded wallet cannot run a swap.
    try {
      chatBodies.push(JSON.parse(d.params.request.postData ?? '{}'))
    } catch {
      chatBodies.push({})
    }
    if (!chatReply) return void send('Fetch.continueRequest', { requestId: d.params.requestId }, d.sessionId)
    const reply = chatReply
    chatReply = null
    return void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'cache-control', value: 'no-store' }], body: b64(reply) }, d.sessionId)
  }
  if (d.method === 'Fetch.requestPaused') {
    void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'cache-control', value: 'no-store' }], body: b64(balancesBody(d.params.request.url)) }, d.sessionId)
    return
  }
  if (d.method === 'Network.responseReceived' && /\/api\/checkout\/orders\/[^/]+\/pay$/.test(d.params.response.url)) payCalls.push(d.params.response.status)
  if (d.method === 'Runtime.exceptionThrown') pageErrors.push((d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 200))
}
const send = (method, params = {}, sessionId) =>
  new Promise((res) => {
    const i = ++seq
    pending.set(i, res)
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })

const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
for (const [m, p] of [
  ['Page.enable', {}],
  ['Runtime.enable', {}],
  ['Network.enable', {}],
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }, { urlPattern: '*/api/chat' }] }],
  ['Runtime.addBinding', { name: '__cwSign' }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(account.address) }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }],
  ['Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }],
  ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
  ['Emulation.setFocusEmulationEnabled', { enabled: true }],
]) await send(m, p, sessionId)

const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)).result?.result?.value
const until = async (expr, ms = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const val = await ev(expr).catch(() => null)
    if (val) return val
    await sleep(300)
  }
  return null
}
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
  const file = path.join(SHOTS, name)
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  console.log(`   📸 ${file}`)
}
const goto = async (url) => {
  await send('Page.navigate', { url }, sessionId)
  await sleep(600)
}
/** A real press: mouse events at the element's centre, only if the element is what is on top there. */
const press = async (sel) => {
  const at = await ev(`(() => { const el = ${sel}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === el || el.contains(top)), disabled: !!el.disabled } })()`)
  if (!at || !at.hit || at.disabled) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId)
  return true
}
const PAY = `document.querySelector('[data-cko-pay]')`
const STATUS = `document.querySelector('[data-cko-status]')?.getAttribute('data-cko-status')`
const NOTE = `document.querySelector('[data-cko-note]')?.textContent ?? ''`
const TEXT = `document.querySelector('.cko')?.innerText ?? ''`
const signs = () => asked.filter((m) => m === 'eth_signTypedData_v4').length

let seed = null
try {
  seed = seedRun('--seed', `${SHOP}/hook`, `${SHOP}/quote`)
  quoteSecret = seed.webhookSecret
  const api = (pathname, init = {}) => fetch(`${BASE}${pathname}`, { ...init, headers: { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', ...HDR, ...(init.headers ?? {}) } })
  const makeOrder = async (body = {}) => {
    const res = await api('/api/checkout/orders', { method: 'POST', body: JSON.stringify({ amount: '123.45', currency: 'USD', reference: 'stay-2027-06-01', metadata: { kind: 'stay', email: 'guest-secret@example.com' }, successUrl: `${SHOP}/done`, cancelUrl: `${SHOP}/back`, ...body }) })
    return { status: res.status, body: await res.json() }
  }
  console.log(`   buyer ${account.address} (fresh, unfunded) · merchant payout ${seed.payout}`)

  // ── The merchant's server makes an order ───────────────────────────────
  // What it is for, as a shop might send it: markup and a direction mark ride along and must come out as plain words.
  const made = await makeOrder({ payTo: ME, payoutAddress: ME, description: 'Stay 1 to 4 June,  <b>2 guests</b>\u202e' })
  const order = made.body
  check('the merchant\'s key makes an order and gets the pay page\'s address', made.status === 201 && /^co_[a-z0-9]{24}$/.test(order.id ?? '') && order.url?.endsWith(`/pay/${order.id}`) && order.amountUsdc === '123.45' && order.livemode === false, JSON.stringify(made).slice(0, 200))
  expect = { to: seed.payout, value: '123450000' }
  const pub = await (await fetch(`${BASE}/api/checkout/orders/${order.id}/public`, { headers: HDR })).json()
  const pubText = JSON.stringify(pub)
  check('the public read shows the name, the amount and the way back, and none of the metadata, the reference or the payout address', pub.merchant === 'Casa do Drive' && pub.status === 'open' && pub.amountUsdc === '123.45' && pub.returnUrl === `${SHOP}/back` && !pubText.includes('guest-secret') && !pubText.includes('stay-2027') && !pubText.includes(seed.payout) && !/metadata|reference|payout/i.test(pubText), pubText.slice(0, 200))
  const WHAT = 'Stay 1 to 4 June, 2 guests'
  const mine = await (await api(`/api/checkout/orders/${order.id}`)).json()
  check('what the order is for: made with a description, it comes back as plain text on the answer, on the order and on the public read', order.description === WHAT && mine.description === WHAT && pub.description === WHAT && mine.reference === 'stay-2027-06-01' && mine.metadata?.kind === 'stay', JSON.stringify({ made: order.description, read: mine.description, pub: pub.description }))
  const longWords = await makeOrder({ description: 'x'.repeat(161) })
  const notWords = await makeOrder({ description: { html: '<b>no</b>' } })
  const noWords = await makeOrder({ description: '   ' })
  check('a description is one short line: 161 characters and a non-string are refused, a blank one is no description', longWords.status === 400 && /description must be plain text of at most 160 characters/.test(longWords.body.error ?? '') && notWords.status === 400 && noWords.status === 201 && noWords.body.description === null, JSON.stringify({ long: longWords.status, obj: notWords.status, blank: noWords.status }))
  check('the public read says when it was paid only once it is, whether the store is paused, and names no transaction', pub.paidAt === null && pub.paused === false && typeof pub.stocks === 'boolean' && !/txHash|payer/i.test(pubText), pubText.slice(0, 200))
  const ch = await fetch(`${BASE}/api/checkout/orders/${order.id}/pay`, { method: 'POST', headers: { ...HDR, 'content-type': 'application/json' }, body: JSON.stringify({ payTo: ME, amount: '1' }) })
  const chBody = await ch.json()
  check('the 402 challenge names the merchant\'s stored payout address and the exact amount, whatever the caller sends in a body', ch.status === 402 && chBody.accepts?.length === 1 && chBody.accepts[0].payTo.toLowerCase() === seed.payout && chBody.accepts[0].amount === '123450000' && !!ch.headers.get('payment-required'), JSON.stringify(chBody.accepts?.[0] ?? chBody).slice(0, 200))
  const euro = await makeOrder({ amount: '100', currency: 'EUR' })
  check('a euro order is converted at the ECB rate into at least as many USDC, with the rate on the order (or refused when the rate cannot be read)', (euro.status === 201 && Number(euro.body.amountUsdc) > 50 && Number(euro.body.amountUsdc) < 200) || euro.status === 503, JSON.stringify(euro).slice(0, 160))
  const otherKey = await fetch(`${BASE}/api/checkout/orders/${order.id}`, { headers: { authorization: `Bearer yf_${'1'.repeat(64)}`, ...HDR } })
  check('a key that is not the merchant\'s cannot read the order', otherKey.status === 401, String(otherKey.status))

  // ── A: the pay page, a wallet short of USDC ────────────────────────────
  usdcOnBase = 20
  await goto(order.url.replace(/^https?:\/\/[^/]+/, BASE))
  await until(`${PAY} && !${PAY}.disabled && document.querySelector('[data-cko-wallet="connected"]') ? 1 : null`, 40000)
  const text = await ev(TEXT)
  check('A: the page shows the merchant, the amount, USDC on Base and a countdown', text.includes('Casa do Drive') && text.includes('$123.45') && text.includes('123.45 USDC on Base') && /This price is held for \d+:\d\d/.test(text), text.replace(/\n/g, ' | ').slice(0, 220))
  check('A: the page says what the order is for, in plain text, and that the money goes straight to the store\'s own wallet', (await ev(`document.querySelector('[data-cko-what]')?.textContent`)) === WHAT && (await ev(`document.querySelector('[data-cko-what]')?.children.length`)) === 0 && /straight to Casa do Drive's own wallet\. Pantessa never holds it\./.test(text), text.replace(/\n/g, ' | ').slice(0, 260))
  check('A: nothing on the page shows the payout address, the metadata or the reference', !(await ev(`document.documentElement.outerHTML.toLowerCase().includes(${JSON.stringify(seed.payout)}) || document.documentElement.outerHTML.includes('guest-secret') || document.documentElement.outerHTML.includes('stay-2027')`)))
  check('A: nothing asks the wallet before a press', asked.length === 0 && payCalls.length === 0)
  await shot('checkout-A-open.png')
  check('A: the Pay button takes a real press', await press(PAY))
  const shortNote = await until(`(${NOTE}) || null`, 20000)
  check('A: a wallet short of USDC is told what it holds and what the order needs, and is not asked to sign', shortNote?.startsWith('This wallet holds 20.00 USDC on Base. This order needs 123.45, so 103.45 USDC is missing. Nothing was charged.') && signs() === 0, `${shortNote} · asked ${JSON.stringify(asked)}`)
  await shot('checkout-A-short.png')

  // ── B: the wallet says no ──────────────────────────────────────────────
  usdcOnBase = 500
  mode = 'refuse'
  await until(`${PAY} && !${PAY}.disabled ? 1 : null`, 10000)
  await sleep(5200) // the balance read is remembered for five seconds
  check('B: pressed again', await press(PAY))
  const noNote = await until(`(${NOTE}).includes('did not sign') ? ${NOTE} : null`, 20000)
  check('B: the wallet refuses, nothing is charged, the order is still open', noNote === 'You did not sign, so nothing was charged.' && signs() === 1 && (await ev(STATUS)) === 'open' && !payCalls.includes(200), `${noNote} · ${JSON.stringify(payCalls)}`)

  // ── C: the wallet signs ────────────────────────────────────────────────
  mode = 'sign'
  payCalls.length = 0
  await until(`${PAY} && !${PAY}.disabled ? 1 : null`, 10000)
  signDelay = 2500
  check('C: pressed again', await press(PAY))
  const signing = await until(`document.querySelector('[data-cko-steps="sign"]')?.innerText ?? null`, 10000)
  check('C: while the wallet is asked, the page names the step and says what the signature does: the amount, the store, no gas', /Sign in your wallet/.test(signing ?? '') && (signing ?? '').includes('Your wallet shows one message to sign: 123.45 USDC to Casa do Drive. No gas, and nothing else is approved.') && (await ev(`${PAY}?.disabled`)) === true, String(signing).replace(/\n/g, ' | ').slice(0, 240))
  await shot('checkout-C-signing.png')
  signDelay = 0
  const paidSeen = await until(`${STATUS} === 'paid' || location.href.startsWith(${JSON.stringify(SHOP)}) ? 1 : null`, 30000)
  check('C: one signature, to the merchant\'s payout address, for the exact amount, in pure ASCII typed data', signedTyped.length === 1 && signedTyped[0].to === seed.payout && signedTyped[0].value === '123450000', JSON.stringify(signedTyped))
  check('C: the pay call asked for the price (402) and then settled (200)', paidSeen === 1 && payCalls.join() === '402,200', JSON.stringify(payCalls))
  const rc = await ev(`(() => { const r = document.querySelector('[data-cko-receipt]'); return r ? { text: r.innerText, tx: document.querySelector('[data-cko-tx]')?.getAttribute('href') ?? null, back: document.querySelector('[data-cko-continue]')?.getAttribute('href') ?? null, wait: document.querySelector('[data-cko-return]')?.textContent ?? null, at: location.href } : null })()`)
  check('C: paid shows a receipt before anything moves: the store, what for, the amount, the time, the order, the transaction on the explorer, and the way back as a button', !!rc && rc.text.includes('Paid. 123.45 USDC went straight to Casa do Drive.') && rc.text.includes(WHAT) && rc.text.includes('$123.45') && rc.text.includes(order.id) && /When/.test(rc.text) && /^https:\/\/basescan\.org\/tx\/0x[0-9a-f]{64}$/.test(rc.tx ?? '') && rc.back === `${SHOP}/done?order=${order.id}`, JSON.stringify(rc ?? null).replace(/\\n/g, ' | ').slice(0, 320))
  check('C: the return to the store is counted down in sight and can be stopped', /^Taking you back in [1-8] s\./.test(rc?.wait ?? '') && (await ev(`!!document.querySelector('[data-cko-stay]')`)) === true, String(rc?.wait))
  if ((await ev(`location.href.startsWith(${JSON.stringify(BASE)})`)) === true) await shot('checkout-C-paid.png')
  const landed = await until(`location.href.startsWith(${JSON.stringify(`${SHOP}/done`)}) ? location.href : null`, 15000)
  check('C: the buyer lands on the merchant\'s success address with order=<id>', landed === `${SHOP}/done?order=${order.id}`, String(landed))

  // ── The merchant hears about it ────────────────────────────────────────
  const t0 = Date.now()
  while (hooks.length === 0 && Date.now() - t0 < 15000) await sleep(300)
  const hook = hooks[0]
  const parts = Object.fromEntries(String(hook?.signature ?? '').split(',').map((kv) => kv.split('=')))
  const sigOk = !!hook && createHmac('sha256', seed.webhookSecret).update(`${parts.t}.${hook.raw}`).digest('hex') === parts.v1 && Math.abs(Date.now() / 1000 - Number(parts.t)) < 120
  const event = hook ? JSON.parse(hook.raw) : null
  check('the merchant\'s webhook receives checkout.order.paid, signed with its secret over "<t>.<body>"', sigOk && hook.event === 'checkout.order.paid' && event.type === 'checkout.order.paid' && event.id === `evt_${order.id}`, JSON.stringify({ n: hooks.length, sig: hook?.signature?.slice(0, 30) }))
  check('the event carries the order, its reference and metadata, the amount, the payer and the transaction', !!event && event.data.id === order.id && event.data.reference === 'stay-2027-06-01' && event.data.metadata?.email === 'guest-secret@example.com' && event.data.amountUsdc === '123.45' && event.data.payer === ME && /^0x[0-9a-f]{64}$/.test(event.data.txHash ?? '') && event.data.livemode === false, JSON.stringify(event?.data ?? null).slice(0, 240))
  const read = await (await api(`/api/checkout/orders/${order.id}`)).json()
  const list = await (await api('/api/checkout/orders?status=paid')).json()
  check('the merchant reads the order as paid, by this payer, and finds it in its list of paid orders', read.status === 'paid' && read.payer === ME && read.txHash === event?.data.txHash && read.metadata?.kind === 'stay' && Array.isArray(list.orders) && list.orders.length === 1 && list.orders[0].id === order.id, JSON.stringify({ status: read.status, n: list.orders?.length }))
  await sleep(1500)
  check('the webhook is delivered once', hooks.length === 1, String(hooks.length))

  // ── D: the other screens ───────────────────────────────────────────────
  const before = signs()
  await goto(`${BASE}/pay/${order.id}`)
  const paidText = await until(`${STATUS} === 'paid' ? ${TEXT} : null`, 20000)
  check('D: an order found already paid says so, with its receipt and no Pay button', !!paidText && paidText.includes('This order is paid. 123.45 USDC went straight to Casa do Drive. Nothing more is owed.') && paidText.includes(order.id) && (await ev(`${PAY} === null`)) === true, String(paidText).replace(/\n/g, ' | ').slice(0, 200))
  check('D: the receipt on this device still links to its transaction after a reload', /^https:\/\/basescan\.org\/tx\/0x[0-9a-f]{64}$/.test((await ev(`document.querySelector('[data-cko-tx]')?.getAttribute('href') ?? ''`)) ?? ''))
  await sleep(9500)
  check('D: an order found already paid is not left by itself: the receipt stays until the buyer presses', (await ev(`location.href`)) === `${BASE}/pay/${order.id}` && (await ev(`document.querySelector('[data-cko-return]') === null`)) === true)
  await shot('checkout-D-receipt.png')
  check('D: the way back takes a real press', await press(`document.querySelector('[data-cko-continue]')`))
  check('D: and lands on the store\'s success address', (await until(`location.href.startsWith(${JSON.stringify(`${SHOP}/done`)}) ? location.href : null`, 10000)) === `${SHOP}/done?order=${order.id}`)
  const second = (await makeOrder()).body
  seedRun('--expire', second.id)
  await goto(`${BASE}/pay/${second.id}`)
  const expText = await until(`${STATUS} === 'expired' ? ${TEXT} : null`, 20000)
  check('D: an expired order says so, offers no Pay button, and links back to the shop', !!expText && expText.includes('This order expired before it was paid. Nothing was charged.') && (await ev(`${PAY} === null`)) === true && (await ev(`document.querySelector('[data-cko-back]')?.getAttribute('href')`)) === `${SHOP}/back` && /Back to localhost/.test(expText), String(expText).replace(/\n/g, ' | ').slice(0, 160))
  await shot('checkout-D-expired.png')
  const expPay = await fetch(`${BASE}/api/checkout/orders/${second.id}/pay`, { method: 'POST', headers: HDR })
  check('D: the expired order gives no challenge', expPay.status === 410, String(expPay.status))
  await goto(`${BASE}/pay/co_aaaaaaaaaaaaaaaaaaaaaaaa`)
  check('D: an address with no order has its own screen', (await until(`${STATUS} === 'unknown' ? ${TEXT} : null`, 15000))?.includes('There is no order at this address') === true)
  // A payment still being confirmed, and one that failed: states the payment double never leaves an order in.
  const slow = (await makeOrder()).body
  seedRun('--state', slow.id, 'settling')
  await goto(`${BASE}/pay/${slow.id}`)
  const slowText = await until(`${STATUS} === 'processing' ? ${TEXT} : null`, 20000)
  await sleep(2200)
  const slowLater = await ev(`document.querySelector('[data-cko-processing]')?.innerText ?? ''`)
  check('D: a payment being confirmed says so, says not to pay again, shows a clock that moves, and offers neither Pay nor Cancel', !!slowText && slowText.includes('Your payment is being confirmed on Base.') && slowText.includes('Do not pay again') && /waiting 0:0[1-9]/.test(slowLater) && (await ev(`${PAY} === null`)) === true && (await ev(`document.querySelector('[data-cko-back]') === null`)) === true, String(slowLater).replace(/\n/g, ' | ').slice(0, 240))
  await shot('checkout-D-processing.png')
  seedRun('--state', slow.id, 'failed')
  await goto(`${BASE}/pay/${slow.id}`)
  const failText = await until(`${STATUS} === 'failed' ? ${TEXT} : null`, 20000)
  check('D: a failed order says the store was not told, where to write, with the order id to copy, and gives the way back', !!failText && failText.includes('This order could not be completed.') && failText.includes('Casa do Drive was not told it was paid.') && failText.includes(slow.id) && (await ev(`document.querySelector('a[href^="mailto:hello@pantessa.com"]') ? 1 : 0`)) === 1 && (await ev(`${PAY} === null`)) === true && (await ev(`document.querySelector('[data-cko-back]')?.getAttribute('href')`)) === `${SHOP}/back`, String(failText).replace(/\n/g, ' | ').slice(0, 240))
  await shot('checkout-D-failed.png')
  // A store that stopped taking payments: said before a press, with no button to press.
  const held = (await makeOrder()).body
  seedRun('--pause', seed.merchantId, 'on')
  await goto(`${BASE}/pay/${held.id}`)
  const pausedText = await until(`document.querySelector('[data-cko-paused-note]') ? ${TEXT} : null`, 20000)
  check('D: a paused store\'s order says so before any press, offers no Pay button, and gives the way back', !!pausedText && pausedText.includes('Casa do Drive is not taking payments just now. Nothing was charged.') && (await ev(`${PAY} === null`)) === true && (await ev(`document.querySelector('[data-cko-back]')?.getAttribute('href')`)) === `${SHOP}/back`, String(pausedText).replace(/\n/g, ' | ').slice(0, 200))
  await shot('checkout-D-paused.png')
  seedRun('--pause', seed.merchantId, 'off')
  check('D: none of those screens asked the wallet for anything', signs() === before)

  // ── R: the receipt stays when the buyer asks ───────────────────────────
  {
    const kept = (await makeOrder({ amount: '49.00', description: WHAT })).body
    usdcOnBase = 500
    mode = 'sign'
    expect = { to: seed.payout, value: '49000000' }
    await goto(`${BASE}/pay/${kept.id}`)
    await until(`${PAY} && !${PAY}.disabled && document.querySelector('[data-cko-wallet="connected"]') ? 1 : null`, 40000)
    check('R: Pay takes a real press', await press(PAY))
    const counting = await until(`document.querySelector('[data-cko-return]')?.textContent ?? null`, 30000)
    check('R: paid, and the return is being counted', /^Taking you back in [1-8] s\./.test(counting ?? ''), String(counting))
    check('R: "Stay on this receipt" takes a real press', await press(`document.querySelector('[data-cko-stay]')`))
    check('R: the count is gone at once', (await until(`document.querySelector('[data-cko-receipt]') && !document.querySelector('[data-cko-return]') ? 1 : null`, 5000)) === 1)
    await sleep(9500)
    check('R: well past the count the buyer is still on the receipt, with the way back as a button', (await ev(`location.href`)) === `${BASE}/pay/${kept.id}` && (await ev(`document.querySelector('[data-cko-continue]')?.getAttribute('href')`)) === `${SHOP}/done?order=${kept.id}`, String(await ev(`location.href`)))
    check('R: "Copy receipt" takes a real press', await press(`document.querySelector('[data-cko-copy-receipt]')`))
  }

  // ── N: nobody connected, and an app's own browser ──────────────────────
  // A second tab with no wallet in it at all: what a stranger with nothing installed meets.
  {
    const t2 = (await send('Target.createTarget', { url: 'about:blank' })).result.targetId
    const s2 = (await send('Target.attachToTarget', { targetId: t2, flatten: true })).result.sessionId
    for (const [m, p] of [['Page.enable', {}], ['Runtime.enable', {}], ['Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }], ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }]]) await send(m, p, s2)
    const ev2 = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, s2)).result?.result?.value
    const until2 = async (expr, ms = 20000) => {
      const t0 = Date.now()
      while (Date.now() - t0 < ms) {
        const val = await ev2(expr).catch(() => null)
        if (val) return val
        await sleep(300)
      }
      return null
    }
    const fresh = (await makeOrder({ description: WHAT })).body
    await send('Page.navigate', { url: `${BASE}/pay/${fresh.id}` }, s2)
    const noWallet = await until2(`document.querySelector('[data-cko-wallet="none"] [data-cko-how]') && !${PAY}.disabled ? ${TEXT} : null`, 40000)
    const stocksOn = (await (await fetch(`${BASE}/api/checkout/orders/${fresh.id}/public`, { headers: HDR })).json()).stocks === true
    check('N: with no wallet the button says what a press does, and the page says who is paid, how much, in what, and that connecting charges nothing', !!noWallet && /Connect a wallet to pay/.test(noWallet) && noWallet.includes('Casa do Drive') && noWallet.includes('$123.45') && noWallet.includes('123.45 USDC on Base') && noWallet.includes('Nothing is charged when you connect.') && noWallet.includes("straight to Casa do Drive's own wallet"), String(noWallet).replace(/\n/g, ' | ').slice(0, 300))
    const saysEmail = /Make one at the same step with your email, Google or Apple\. A new wallet starts empty\./.test(noWallet ?? '')
    check('N: shares are named only when the server\'s stocks switch is on', /stocks/i.test(noWallet ?? '') === stocksOn, `stocks ${stocksOn}`)
    check('N: at 390 wide the page does not scroll sideways', (await ev2(`document.documentElement.scrollWidth`)) <= 390)
    const shot2 = async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' }, s2)
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.result.data, 'base64'))
      console.log(`   📸 ${path.join(SHOTS, name)}`)
    }
    await shot2('checkout-N-no-wallet.png')
    // The press, with a real mouse: it opens the door (wallet, email, Google, Apple) and asks no wallet for anything.
    const at2 = await ev2(`(() => { const el = ${PAY}; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === el || el.contains(top)) } })()`)
    if (at2?.hit) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at2.x, y: at2.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }, s2)
    const doorText = await until2(`(() => { const d = document.querySelector('[role="dialog"]'); return d && d.innerText.length > 20 ? d.innerText : null })()`, 20000)
    check('N: the press opens the door, and the page promised email, Google or Apple only if the door offers a way in by email', at2?.hit === true && /wallet/i.test(doorText ?? '') && saysEmail === /email/i.test(doorText ?? ''), `page says email: ${saysEmail} · door: ${String(doorText).replace(/\n/g, ' | ').slice(0, 200)}`)
    await shot2('checkout-N-door.png')
    // The same page inside Instagram's browser on an iPhone.
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 359.0.0.28.89 (iPhone15,2; iOS 18_1; en_US; en; scale=3.00; 1179x2556; 665236729)' }, s2)
    await send('Page.navigate', { url: `${BASE}/pay/${fresh.id}` }, s2)
    const inApp = await until2(`document.querySelector('[data-cko-inapp]')?.innerText ?? null`, 40000)
    check('N: inside an app\'s own browser the page says so before the press, names the way out and offers the address to carry', /You are inside Instagram's browser\. A wallet app usually cannot open from here\./.test(inApp ?? '') && /Open in browser/.test(inApp ?? '') && (await ev2(`!!document.querySelector('[data-cko-copy-page]')`)) === true && (await ev2(`document.documentElement.scrollWidth`)) <= 390, String(inApp).replace(/\n/g, ' | ').slice(0, 240))
    await shot2('checkout-N-in-app.png')
    await send('Target.closeTarget', { targetId: t2 })
  }


  // ── F, G, H: pay with anything you hold (step 3) ───────────────────────
  // What the wallet holds on every chain is read by the SERVER; for this unfunded wallet the server reads the file
  // named by CHECKOUT_FUND_FAKE_FILE (the payment double's own double), which this script rewrites per scene.
  const holds = (chains) => fs.writeFileSync(FUND_FILE, JSON.stringify({ [ME]: chains }))
  const ethRow = (units) => ({ symbol: 'ETH', address: '', balance: String(units), priceUsd: 3000, valueUsd: units * 3000, native: true })
  const usdcRow = (address, units) => ({ symbol: 'USDC', address, balance: String(units), priceUsd: 1, valueUsd: units })
  const FUNDP = `document.querySelector('[data-cko-fund]')`
  const FUNDKIND = `${FUNDP}?.getAttribute('data-cko-fund')`
  const START = `document.querySelector('[data-cko-fund-start]')`
  const STEPPAY = `document.querySelector('[data-order-step] [data-cko-pay]')`
  let upfront = null
  const fundOrderOf = async () => (await makeOrder({ amount: '49.00', reference: 'fund-drive' })).body
  const openShort = async (o) => {
    usdcOnBase = 0
    await goto(`${BASE}/pay/${o.id}`)
    await until(`document.querySelector('[data-cko-wallet="connected"]') ? 1 : null`, 40000)
    // The ways to pay are listed for a connected wallet with NO press (a buyer on a live page did not find them behind the button).
    upfront = await until(`['legs','short','none','direct','failed'].includes(${FUNDKIND}) ? ${FUNDKIND} : null`, 30000)
    return upfront
  }
  /** The plan's one press, then the chat with the job whose pay step is offered, then the payment in the job card. */
  const convertAndPay = async (o, tag) => {
    const signsBefore = signs()
    const hooksBefore = hooks.length
    // The job's pay step builds only for the wallet that started the plan on this order, so the start the press is
    // about to make is made here first (the press then finds the hold already extended: once is once).
    const pre = await fetch(`${BASE}/api/checkout/orders/${o.id}/fund`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ payer: ME, start: true }) })
    if (pre.status !== 200) throw new Error(`the start was refused: ${pre.status}`)
    const job = seedRun('--job', account.address, o.id)
    jobIds.push(job.jobId)
    chatReply = { reply: 'Job compiled: convert, then pay the order.', jobId: job.jobId, jobToken: job.jobToken, buildPath: 'native-job' }
    check(`${tag}: Convert and pay takes a real press`, await press(START))
    const inChat = await until(`location.pathname === '/chat' && ${STEPPAY} ? 1 : null`, 45000)
    const sent = chatBodies.find((b) => typeof b.message === 'string' && b.message.includes(o.id)) ?? {}
    const said = String(sent.message ?? JSON.stringify(chatBodies.map((b) => b.message)))
    check(`${tag}: the press opens the chat and sends the server's own sentence for this wallet, ending in this order's pay step, with no address in it`, inChat === 1 && String(sent.walletAddress).toLowerCase() === ME && said.includes(`then pay order ${o.id}`) && !/0x[0-9a-f]{40}/i.test(said), said.slice(0, 200))
    const merchantSees = await (await api(`/api/checkout/orders/${o.id}`)).json()
    check(`${tag}: the merchant reads the order as still open, funding, its hold extended to 45 minutes after it was made, and unpaid`, merchantSees.status === 'open' && merchantSees.funding === true && Math.round((new Date(merchantSees.expiresAt) - new Date(merchantSees.createdAt)) / 60000) === 45 && merchantSees.payer === null, JSON.stringify(merchantSees).slice(0, 200))
    check(`${tag}: no signature was asked for by the plan or the press`, signs() === signsBefore)
    await shot(`checkout-${tag}-job.png`)
    usdcOnBase = 60 // the conversions landed
    // The page keeps a balance read for five seconds; a real conversion takes minutes. Wait it out, and for the wallet.
    await sleep(5500)
    await until(`document.querySelector('[data-order-step] [data-cko-wallet="connected"]') ? 1 : null`, 20000)
    expect = { to: seed.payout, value: '49000000' }
    mode = 'sign'
    const typedBefore = signedTyped.length
    check(`${tag}: the pay step's button in the job card takes a real press`, await press(STEPPAY))
    const landed = await until(`location.href.startsWith(${JSON.stringify(`${SHOP}/done`)}) ? location.href : null`, 40000)
    check(`${tag}: one signature, to the merchant's payout address, for the exact amount; the buyer lands on the shop's success address`, signedTyped.length === typedBefore + 1 && signedTyped.at(-1)?.to === seed.payout && signedTyped.at(-1)?.value === '49000000' && landed === `${SHOP}/done?order=${o.id}`, String(landed))
    for (let i = 0; i < 40 && hooks.length === hooksBefore; i++) await sleep(250)
    const event = hooks.length > hooksBefore ? JSON.parse(hooks.at(-1).raw) : null
    check(`${tag}: the merchant's webhook receives checkout.order.paid for this order, paid by this wallet`, event?.type === 'checkout.order.paid' && event.data.id === o.id && event.data.payer === ME, JSON.stringify(event ?? null).slice(0, 160))
    let jobDone = null
    for (let i = 0; i < 20 && jobDone !== 'done'; i++) {
      jobDone = (await (await fetch(`${BASE}/api/jobs/${job.jobId}?t=${job.jobToken}`, { headers: HDR, cache: 'no-store' })).json()).job?.status
      if (jobDone !== 'done') await sleep(500)
    }
    check(`${tag}: the job's pay step is finished by the order's own paid row`, jobDone === 'done', String(jobDone))
    mode = 'refuse'
  }

  // F: a wallet with only ETH on Base.
  holds([{ key: 'base', name: 'Base', nativeUsd: 150, holdings: [ethRow(0.05)] }])
  const oF = await fundOrderOf()
  const signsF = signs()
  const kindF = await openShort(oF)
  const textF = await ev(`${FUNDP}?.innerText ?? ''`)
  check('F: a wallet with only ETH on Base is shown its ETH, ticked, with a one-conversion plan, the buffer in words and the signature count', kindF === 'legs' && (await ev(`document.querySelector('[data-cko-legs]')?.getAttribute('data-cko-legs')`)) === '1' && /ETH on Base\s+0\.05\d* ETH/.test(textF) && /Convert 0\.01\d+ ETH on Base/.test(textF) && /plus 3% \(at least \$0\.25\) for fees and price moves/.test(textF) && /About 2 signatures/.test(textF) && /Pay 49\.00 USDC to Casa do Drive/.test(textF), textF.slice(0, 300))
  check('F: the plan asked the wallet for nothing', signs() === signsF)
  check('F: the ways to pay were listed with no press, and a wallet that cannot pay in USDC on Base is not shown the plain Pay button', upfront === 'legs' && (await ev(`${PAY} ? 1 : 0`)) === 0, String(upfront))
  await shot('checkout-F-plan.png')
  await convertAndPay(oF, 'F')

  // G: USDC split across two chains, each short on its own.
  holds([
    { key: 'base', name: 'Base', nativeUsd: 3, holdings: [ethRow(0.001)] },
    { key: 'arbitrum', name: 'Arbitrum', nativeUsd: 3, holdings: [ethRow(0.001), usdcRow('0xaf88d065e77c8cc2239327c5edb3a432268e5831', 30)] },
    { key: 'optimism', name: 'Optimism', nativeUsd: 3, holdings: [ethRow(0.001), usdcRow('0x0b2c639c533813f4aa9d7837caf62653d097ff85', 30)] },
  ])
  const oG = await fundOrderOf()
  const kindG = await openShort(oG)
  const SRC = (id) => `document.querySelector('[data-cko-source="${id}"] input')`
  check('G: USDC on two chains, each short alone, is combined: both ticked, two conversions', kindG === 'legs' && (await ev(`document.querySelector('[data-cko-legs]')?.getAttribute('data-cko-legs')`)) === '2' && (await ev(`${SRC('arbitrum:USDC')}?.checked && ${SRC('optimism:USDC')}?.checked`)) === true)
  check('G: unticking one takes a real press', await press(SRC('optimism:USDC')))
  const shortG = await until(`${FUNDKIND} === 'short' ? (document.querySelector('[data-cko-fund-short]')?.textContent ?? '') : null`, 20000)
  check('G: one chain alone does not cover it: the page says how much is covered, offers no start, and asks for nothing', /What is picked covers \$30\.00 of the \$50\.47 needed/.test(shortG ?? '') && (await ev(`${START} ? 1 : 0`)) === 0, String(shortG))
  check('G: ticking it again takes a real press', await press(SRC('optimism:USDC')))
  check('G: both ticked covers it again', (await until(`${FUNDKIND} === 'legs' && ${START} && !${START}.disabled ? 1 : null`, 20000)) === 1)
  await shot('checkout-G-plan.png')
  // Before starting: the order page reloaded mid-funding says so.
  await convertAndPay(oG, 'G')

  // H: nothing sufficient.
  holds([{ key: 'base', name: 'Base', nativeUsd: 1.5, holdings: [ethRow(0.0005)] }, { key: 'arbitrum', name: 'Arbitrum', nativeUsd: 0, holdings: [usdcRow('0xaf88d065e77c8cc2239327c5edb3a432268e5831', 4)] }])
  const oH = await fundOrderOf()
  const signsH = signs()
  const kindH = await openShort(oH)
  const textH = await ev(`${FUNDP}?.innerText ?? ''`)
  check('H: a wallet with nothing sufficient is told plainly, is offered no conversion and no start, and is asked for nothing', kindH === 'none' && /This wallet is 49\.00 USDC short\./.test(textH) && /What else it holds comes to about \$1\.20 once converted, and \$50\.47 is needed\. Nothing was charged\. Add 49\.00 USDC on Base to this wallet/.test(textH) && (await ev(`${START} ? 1 : 0`)) === 0 && signs() === signsH, `${kindH} ${textH.slice(0, 200)}`)
  const stillOpen = await (await api(`/api/checkout/orders/${oH.id}`)).json()
  check('H: its order is untouched: open, not funding, its hold not extended', stillOpen.status === 'open' && stillOpen.funding === false && Math.round((new Date(stillOpen.expiresAt) - new Date(stillOpen.createdAt)) / 60000) === 15, JSON.stringify(stillOpen).slice(0, 160))
  await shot('checkout-H-nothing.png')

  // I: a wallet that holds the USDC AND something else is shown both ways, and chooses.
  holds([{ key: 'base', name: 'Base', nativeUsd: 150, holdings: [ethRow(0.05), usdcRow('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 60)] }])
  const oI = await fundOrderOf()
  const signsI = signs()
  const kindI = await openShort(oI)
  usdcOnBase = 60
  const STATE = (id) => `document.querySelector('[data-cko-source="${id}"]')?.getAttribute('data-cko-source-state')`
  check('I: a wallet holding the USDC and ETH is shown two ways to pay, USDC on Base picked, with the plain Pay button', kindI === 'direct' && (await ev(`${FUNDP}?.getAttribute('data-cko-ways')`)) === '2' && (await ev(STATE('base:USDC'))) === 'on' && (await ev(STATE('base:ETH'))) === 'off' && (await ev(`${PAY} && !${PAY}.disabled ? 1 : 0`)) === 1 && /2 ways to pay from this wallet/.test((await ev(`${FUNDP}?.innerText ?? ''`)) ?? ''), `${kindI} ${await ev(`${FUNDP}?.innerText ?? ''`)}`.slice(0, 300))
  await shot('checkout-I-ways.png')
  check('I: picking ETH takes a real press', await press(SRC('base:ETH')))
  const sumI = await until(`${FUNDKIND} === 'legs' && ${START} ? (document.querySelector('[data-cko-fund-sum]')?.textContent ?? '') : null`, 20000)
  check('I: with ETH picked the page plans one conversion for the whole order, the USDC row is unpicked and the plain Pay button is gone', /to cover this order plus/.test(sumI ?? '') && (await ev(`document.querySelector('[data-cko-legs]')?.getAttribute('data-cko-legs')`)) === '1' && (await ev(STATE('base:USDC'))) === 'off' && (await ev(`${PAY} ? 1 : 0`)) === 0, String(sumI).slice(0, 200))
  await shot('checkout-I-eth.png')
  check('I: picking USDC on Base again takes a real press', await press(SRC('base:USDC')))
  check('I: back on USDC on Base the plain Pay button returns and no conversion is offered', (await until(`${FUNDKIND} === 'direct' && ${PAY} ? 1 : null`, 20000)) === 1 && (await ev(`${START} ? 1 : 0`)) === 0)
  check('I: choosing between ways asked the wallet for nothing', signs() === signsI)
  usdcOnBase = 0

  // A funding order that runs out says where the USDC is.
  holds([{ key: 'base', name: 'Base', nativeUsd: 150, holdings: [ethRow(0.05)] }])
  const oX = await fundOrderOf()
  const startX = await fetch(`${BASE}/api/checkout/orders/${oX.id}/fund`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ payer: ME, start: true }) })
  await goto(`${BASE}/pay/${oX.id}`)
  const fundingText = await until(`${STATUS} === 'funding' ? ${TEXT} : null`, 20000)
  check('the page of an order in funding says the conversion was started and that nothing is charged if time runs out', startX.status === 200 && /You started converting what you hold into USDC/.test(fundingText ?? ''), String(fundingText).slice(0, 200))
  seedRun('--expire', oX.id)
  await goto(`${BASE}/pay/${oX.id}`)
  const ranOut = await until(`${STATUS} === 'expired' ? ${TEXT} : null`, 20000)
  check('a funding order that runs out is expired, and the page says anything converted is still in the wallet as USDC', /Nothing was charged\. Anything you converted is still in your wallet as USDC\./.test(ranOut ?? ''), String(ranOut).slice(0, 200))

  // ── L: a pay link priced by the merchant's quote address ──────────────
  {
    holds([])
    const OPEN = `document.querySelector('[data-cko-link-open]')`
    const LNOTE = `document.querySelector('[data-cko-link-note]')?.textContent ?? ''`
    const LSTATE = `document.querySelector('[data-cko-link]')?.getAttribute('data-cko-link')`
    const ordersNow = async () => (await (await api('/api/checkout/orders?limit=500')).json()).orders.length
    const mk = await api('/api/checkout/links', { method: 'POST', body: JSON.stringify({ title: 'Stay 12 to 15 March, 2 guests', params: { checkIn: '2027-03-12', checkOut: '2027-03-15', guests: 2, email: 'link-secret@example.com' }, successUrl: `${SHOP}/done`, payTo: ME, payoutAddress: ME }) })
    const link = await mk.json()
    check('L: the merchant\'s key makes a pay link with no amount, and gets its address', mk.status === 201 && /^pl_[a-z0-9]{16}$/.test(link.id ?? '') && link.url?.endsWith(`/pay/l/${link.id}`) && link.priced === 'quote' && link.once === true && link.livemode === false && !JSON.stringify(link).toLowerCase().includes(ME), JSON.stringify(link).slice(0, 200))
    const noQuote = await api('/api/checkout/links', { method: 'POST', body: JSON.stringify({ title: 'x', successUrl: `${SHOP}/done` }) })
    check('L: a link needs a title a person can read', noQuote.status === 400, String(noQuote.status))
    const before = await ordersNow()
    const signsBefore = signs()
    await goto(`${BASE}/pay/l/${link.id}`)
    const lt = await until(`${OPEN} && !${OPEN}.disabled ? ${TEXT} : null`, 30000)
    check('L: the link\'s page names the merchant and what is paid for, and says the merchant confirms the price', !!lt && lt.includes('Casa do Drive') && lt.includes('Stay 12 to 15 March, 2 guests') && lt.includes('Casa do Drive confirms the price when you continue.') && lt.includes('Nothing is charged by continuing'), String(lt).replace(/\n/g, ' | ').slice(0, 240))
    check('L: loading the page asked the merchant nothing, made no order, and shows none of the link\'s details', quotes.length === 0 && (await ordersNow()) === before && !(await ev(`document.documentElement.outerHTML.includes('link-secret') || document.documentElement.outerHTML.includes('2027-03-12')`)), `quotes ${quotes.length}`)
    await shot('checkout-L-link.png')

    quoteMode = 'unsigned'
    check('L: continue takes a real press', await press(OPEN))
    const n1 = await until(`(${LNOTE}) || null`, 20000)
    check('L: a price that is not signed by the merchant is not a price: no order is made and the visitor is told nothing was charged', /could not be reached for the price just now, so no order was made\. Nothing was charged\./.test(n1 ?? '') && quotes.length === 1 && (await ordersNow()) === before && (await ev(`location.pathname`)) === `/pay/l/${link.id}`, `${n1} · quotes ${quotes.length}`)

    quoteMode = 'refuse'
    await until(`${OPEN} && !${OPEN}.disabled ? 1 : null`, 10000)
    check('L: pressed again', await press(OPEN))
    const says = await until(`document.querySelector('[data-cko-link-says]')?.textContent ?? null`, 20000)
    check('L: the merchant\'s signed no is shown in its own words, as plain text, and no order is made', says === 'Casa do Drive says: Those dates were just taken.', String(says))
    check('L: still no order', (await ordersNow()) === before)
    await shot('checkout-L-refused.png')

    quoteMode = 'price'
    usdcOnBase = 500
    mode = 'sign'
    await until(`${OPEN} && !${OPEN}.disabled ? 1 : null`, 10000)
    check('L: pressed a third time', await press(OPEN))
    const payPath = await until(`/^\\/pay\\/co_[a-z0-9]{24}$/.test(location.pathname) && ${PAY} && !${PAY}.disabled ? location.pathname : null`, 40000)
    const orderId = String(payPath ?? '').split('/').pop()
    const q = quotes[quotes.length - 1]
    const qp = Object.fromEntries(String(q?.signature ?? '').split(',').map((kv) => kv.split('=')))
    check('L: the merchant was asked with a request signed by its secret, naming the link and carrying the link\'s stored details', !!q && createHmac('sha256', seed.webhookSecret).update(`${qp.t}.${q.raw}`).digest('hex') === qp.v1 && q.ask.type === 'checkout.link.quote' && q.ask.data.link === link.id && q.ask.data.params?.checkIn === '2027-03-12' && q.ask.data.params?.guests === 2 && q.ask.livemode === false, JSON.stringify(q?.ask ?? null).slice(0, 200))
    const pt = await ev(TEXT)
    // A quoted link's order is for what the store's SIGNED quote says (its `description`), else the link's title
    // (app/api/checkout/links/[id]/open describeOrder). This quote says 'Stay 12 to 15 March'.
    check('L: the visitor lands on an ordinary pay page with the merchant\'s price and what it is for (the signed quote\'s own words)', !!payPath && pt.includes('Casa do Drive') && pt.includes('$400.00') && pt.includes('400.00 USDC on Base') && (await ev(`document.querySelector('[data-cko-what]')?.textContent`)) === 'Stay 12 to 15 March', String(pt).replace(/\n/g, ' | ').slice(0, 200))
    check('L: nothing asked the wallet to sign on the way', signs() === signsBefore)
    const lo = await (await api(`/api/checkout/orders/${orderId}`)).json()
    check('L: the order is the merchant\'s own: its price and reference from the quote, the link on it, and one more order in all', lo.amountUsdc === '400.00' && lo.reference === 'stay-2027-03-12' && lo.payLink === link.id && lo.metadata?.payLink === link.id && lo.metadata?.kind === 'stay' && lo.successUrl === `${SHOP}/done` && lo.description === 'Stay 12 to 15 March' && (await ordersNow()) === before + 1, JSON.stringify(lo).slice(0, 240))
    const lch = await (await fetch(`${BASE}/api/checkout/orders/${orderId}/pay`, { method: 'POST', headers: HDR })).json()
    check('L: the order is paid to the merchant\'s stored address, whatever address the quote carried', lch.accepts?.[0]?.payTo?.toLowerCase() === seed.payout && lch.accepts?.[0]?.amount === '400000000', JSON.stringify(lch.accepts?.[0] ?? null).slice(0, 160))
    await shot('checkout-L-pay.png')

    // The same link again while its order is open: the same order, and the merchant is not asked twice.
    const asks = quotes.length
    const again = await (await fetch(`${BASE}/api/checkout/links/${link.id}/open`, { method: 'POST', headers: { ...HDR, 'content-type': 'application/json' }, body: JSON.stringify({ amount: '1', currency: 'USD', payTo: ME, params: { guests: 99 } }) })).json()
    check('L: opening the link again hands back the same open order whatever the request sends, without asking the merchant again', again.url?.endsWith(`/pay/${orderId}`) && again.reused === true && quotes.length === asks && (await ordersNow()) === before + 1, JSON.stringify(again))

    expect = { to: seed.payout, value: '400000000' }
    signedTyped.length = 0
    hooks.length = 0
    await sleep(5200) // the balance read is remembered for five seconds
    check('L: the Pay button takes a real press', await press(PAY))
    const done = await until(`location.href.startsWith(${JSON.stringify(`${SHOP}/done`)}) ? location.href : null`, 40000)
    check('L: one signature to the merchant\'s address for the quoted amount, and the visitor lands on the merchant\'s success address', signedTyped.length === 1 && signedTyped[0].to === seed.payout && signedTyped[0].value === '400000000' && done === `${SHOP}/done?order=${orderId}`, `${JSON.stringify(signedTyped)} · ${done}`)
    const t1 = Date.now()
    while (hooks.length === 0 && Date.now() - t1 < 15000) await sleep(300)
    const le = hooks[0] ? JSON.parse(hooks[0].raw) : null
    check('L: the merchant\'s webhook hears the order was paid, with the link and the stay on it', le?.type === 'checkout.order.paid' && le.data.id === orderId && le.data.metadata?.payLink === link.id && le.data.metadata?.checkIn === '2027-03-12' && le.data.payer === ME, JSON.stringify(le ?? null).slice(0, 200))

    await goto(`${BASE}/pay/l/${link.id}`)
    const paidLink = await until(`${LSTATE} === 'paid' ? ${TEXT} : null`, 20000)
    check('L: the paid link says it was paid and offers nothing more to pay', !!paidLink && paidLink.includes('This was paid. There is nothing more to pay on this link.') && quotes.length === asks, String(paidLink).replace(/\n/g, ' | ').slice(0, 160))
    await shot('checkout-L-paid.png')

    const closed = await (await api('/api/checkout/links', { method: 'POST', body: JSON.stringify({ title: 'Deposit for the long stay', amount: '250', currency: 'USD', successUrl: `${SHOP}/done`, once: false }) })).json()
    await goto(`${BASE}/pay/l/${closed.id}`)
    const fixedText = await until(`${OPEN} && !${OPEN}.disabled ? ${TEXT} : null`, 20000)
    check('L: a link with its own amount shows it and asks the merchant nothing', !!fixedText && fixedText.includes('$250.00') && fixedText.includes('Deposit for the long stay') && closed.priced === 'fixed', String(fixedText).replace(/\n/g, ' | ').slice(0, 160))
    await api(`/api/checkout/links/${closed.id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) })
    check('L: pressed on a link its merchant has just closed', await press(OPEN))
    const closedNote = await until(`${LSTATE} === 'closed' ? ${TEXT} : null`, 20000)
    check('L: a closed link cannot be opened, makes no order and says nothing was charged', !!closedNote && closedNote.includes('closed this link') && closedNote.includes('Nothing was charged') && quotes.length === asks && (await ordersNow()) === before + 1, String(closedNote).replace(/\n/g, ' | ').slice(0, 200))
    await goto(`${BASE}/pay/l/pl_aaaaaaaaaaaaaaaa`)
    check('L: an address with no link has its own screen', (await until(`${LSTATE} === 'unknown' ? ${TEXT} : null`, 15000))?.includes('There is no pay link at this address') === true)
  }

  // ── S: a shop that takes shares as they are (lib/checkout/stock-direct) ──
  // The wallet "holds" shares on Robinhood Chain (the server's double). It SENDS nothing: every transaction the page
  // asks for is recorded and refused, so this proves what the page would send and where, and that nothing is marked paid.
  {
    const AAPL = '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9'
    const SPY = '0x117cc2133c37b721f49de2a7a74833232b3b4c0c'
    const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3'
    const stockRow = (symbol, address, units, price) => ({ symbol, address, balance: String(units), priceUsd: price, valueUsd: units * price })
    const shares = (rows, gasUsd = 5) => holds([{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [] }, { key: 'robinhood', name: 'Robinhood Chain', nativeUsd: gasUsd, holdings: rows }])
    const post = async (id, door, body) => {
      const r = await fetch(`${BASE}/api/checkout/orders/${id}/${door}`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify(body) })
      return { status: r.status, body: await r.json().catch(() => ({})) }
    }
    shares([stockRow('AAPL', AAPL, 1, 300), stockRow('SPY', SPY, 0.05, 700)])
    const so = await fundOrderOf()
    const off = await post(so.id, 'fund', { payer: ME })
    if (off.body.stocks !== true) console.log('   S skipped: start the server with CHECKOUT_STOCK_SOURCES=1 to run the share-payment scene')
    else {
      const refusedOff = await post(so.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      check('S: a merchant who has not opted in: no row sends shares, and the stock door refuses', !off.body.direct && off.body.sources.every((s) => !s.direct) && refusedOff.status === 403, `${refusedOff.status}`)
      seedRun('--accept-stocks', seed.merchantId, 'on')
      const on = await post(so.id, 'fund', { payer: ME })
      const aapl = on.body.sources?.find((s) => s.id === 'robinhood:AAPL')
      check('S: opted in: the share that covers the order alone is picked, as a SEND, with the notice', on.body.direct === true && on.body.plan?.kind === 'send' && JSON.stringify(on.body.selected) === '["robinhood:AAPL"]' && aapl?.direct === true && aapl?.alone === true && /taxable/.test(on.body.notice ?? ''), JSON.stringify(on.body.plan).slice(0, 200))
      check('S: the list names no address', !JSON.stringify(on.body).toLowerCase().includes(seed.payout.slice(2)))
      const noNotice = await post(so.id, 'stock', { payer: ME, select: ['robinhood:AAPL'] })
      check('S: no price is given until the notice is acknowledged', noNotice.status === 409 && noNotice.body.status === 'notice')
      // A request that tries to name where the shares go, and how many: none of it is read.
      const q1 = await post(so.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true, payTo: ME, payoutAddress: ME, to: ME, amount: '1', atoms: '1', priceUsd: 1000000 })
      const tx = q1.body.plan?.tx
      const atoms = q1.body.plan?.legs?.[0]?.atoms ?? ''
      check('S: the quote is one transfer of AAPL to the ORDER\'s payee, whatever the request said', q1.status === 200 && q1.body.plan?.kind === 'transfer' && tx?.to === AAPL && tx?.data?.startsWith('0xa9059cbb') && tx.data.includes(seed.payout.slice(2)) && !tx.data.includes(ME.slice(2)), JSON.stringify(q1.body).slice(0, 240))
      const worth = (Number(BigInt(atoms || '0') / 10n ** 10n) / 1e8) * 300
      check('S: the share amount is the server\'s, worth the order at the price it read (49.00 at 300)', worth >= 49 && worth < 49.01 && tx?.data?.endsWith(BigInt(atoms).toString(16)), String(worth))
      const q2 = await post(so.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      check('S: asking again gives the same amount: the price stands for the hold', q2.body.plan?.legs?.[0]?.atoms === atoms && q2.body.quote === q1.body.quote)
      const bad = await post(so.id, 'stock', { txHash: 'not-a-hash' })
      check('S: a claim that is not a transaction hash is refused', bad.status === 400)

      // The page, pressed.
      const SENDB = `document.querySelector('[data-cko-stock-send]')`
      const NOTICE = `document.querySelector('[data-cko-stock-notice] input')`
      usdcOnBase = 0
      await goto(`${BASE}/pay/${so.id}`)
      await until(`document.querySelector('[data-cko-wallet="connected"]') ? 1 : null`, 40000)
      const kind = await until(`${FUNDKIND} === 'send' ? ${TEXT} : null`, 30000)
      // RE-PINNED 2026-12-29 (squad stocks, lane buyer): the share row and the plan now say "Shares as they are" in a line of their own; the row's old tail "sends shares" is gone.
      check('S: the pay page opens on "Pay with AAPL on Robinhood Chain" and says nothing is sold', !!kind && /Pay with\s+AAPL on Robinhood Chain/i.test(kind.replace(/\n/g, ' ')) && kind.includes('Nothing is sold or converted') && kind.includes('Shares as they are'), String(kind).slice(0, 200))
      check('S: the send button waits for the notice', (await ev(`${SENDB}?.disabled`)) === true)
      await shot('checkout-S-send.png')
      check('S: the notice takes a real press', await press(NOTICE))
      await until(`${SENDB} && !${SENDB}.disabled ? 1 : null`, 10000)
      const txBefore = askedTx.length
      check('S: Send shares and pay takes a real press', await press(SENDB))
      const t2 = Date.now()
      while (askedTx.length === txBefore && Date.now() - t2 < 30000) await sleep(300)
      const sentAsk = askedTx[txBefore] ?? {}
      check('S: the wallet is asked for ONE transaction: the quoted AAPL transfer to the order\'s payee, from this wallet', askedTx.length === txBefore + 1 && String(sentAsk.to).toLowerCase() === AAPL && String(sentAsk.data).toLowerCase() === tx?.data && String(sentAsk.from).toLowerCase() === ME && (!sentAsk.value || BigInt(sentAsk.value) === 0n), JSON.stringify(sentAsk).slice(0, 240))
      const said = await until(`document.querySelector('[data-cko-stock-note]')?.innerText ?? null`, 15000)
      check('S: the wallet said no, and the page says nothing was sent', !!said && said.includes('nothing was sent'), String(said))
      const after = await (await api(`/api/checkout/orders/${so.id}`)).json()
      check('S: the order is still open, with nothing received', after.status === 'open' && after.received === null && after.paidWith === null && after.txHash === null, JSON.stringify({ s: after.status, r: after.received }))
      await shot('checkout-S-refused.png')

      // Two holdings that cover it only together: one Permit2 batch, every transfer to the order's payee.
      shares([stockRow('AAPL', AAPL, 0.1, 300), stockRow('SPY', SPY, 0.05, 700)])
      const so2 = await fundOrderOf()
      const both = await post(so2.id, 'fund', { payer: ME })
      check('S: two holdings that cover it only together are both picked, as one send', both.body.plan?.kind === 'send' && both.body.plan.legs?.length === 2 && both.body.sources.filter((s) => s.direct).every((s) => !s.alone), JSON.stringify(both.body.plan).slice(0, 200))
      const qb = await post(so2.id, 'stock', { payer: ME, select: ['robinhood:AAPL', 'robinhood:SPY'], stockNoticeSeen: true })
      const bp = qb.body.plan ?? {}
      check('S: combined, it is ONE Permit2 batch: every transfer to the order\'s payee, the spender the buyer\'s own wallet', bp.kind === 'batch' && String(bp.permit2).toLowerCase() === PERMIT2 && bp.transferDetails?.length === 2 && bp.transferDetails.every((d) => d.to.toLowerCase() === seed.payout) && bp.typed?.message?.spender === ME && bp.typed.message.permitted.every((p, i) => p.amount === bp.legs[i].atoms), JSON.stringify(bp).slice(0, 240))
      const total = (bp.legs ?? []).reduce((n, l) => n + (Number(BigInt(l.atoms) / 10n ** 10n) / 1e8) * (l.symbol === 'AAPL' ? 300 : 700), 0)
      check('S: together the shares are worth the order, and no more than a cent over', total >= 49 && total < 49.02, String(total))

      // Not enough, and no gas.
      shares([stockRow('AAPL', AAPL, 0.1, 300)])
      const so3 = await fundOrderOf()
      const short = await post(so3.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      check('S: shares worth less than the order are refused, and nothing is priced', short.status === 409 && short.body.status === 'short' && !short.body.plan)
      shares([stockRow('AAPL', AAPL, 1, 300)], 0)
      const noGas = await post(so3.id, 'fund', { payer: ME })
      const noGasQ = await post(so3.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      check('S: a wallet with no ETH on Robinhood Chain is told so, on the row and at the door', /Needs a little ETH/.test(noGas.body.sources?.find((s) => s.id === 'robinhood:AAPL')?.unavailable ?? '') && noGasQ.status === 409 && /ETH on Robinhood Chain/.test(noGasQ.body.reason ?? ''), JSON.stringify(noGasQ.body).slice(0, 160))
      seedRun('--accept-stocks', seed.merchantId, 'off')
      const offAgain = await post(so3.id, 'stock', { payer: ME, select: ['robinhood:AAPL'], stockNoticeSeen: true })
      check('S: opted out again, the stock door refuses', offAgain.status === 403)
    }
  }


  // ── E: phone width ─────────────────────────────────────────────────────
  holds([])
  const third = (await makeOrder()).body
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true }, sessionId)
  await goto(`${BASE}/pay/${third.id}`)
  await until(`${PAY} && !${PAY}.disabled ? 1 : null`, 30000)
  const phone = await ev(`(() => { const b = ${PAY}?.getBoundingClientRect(); return b ? { h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), page: document.documentElement.scrollWidth } : null })()`)
  check('E: at 375 wide the Pay button is on the first screen, at least 44 tall, and the page does not scroll sideways', !!phone && phone.h >= 44 && phone.left >= 0 && phone.right <= 375 && phone.top < 812 && phone.page <= 375, JSON.stringify(phone))
  await shot('checkout-E-phone.png')

  // ── W: the main states at a phone's and a desk's width, dark and light ──
  // Every state is opened at 390 and at 1440, and once more in light mode: nothing scrolls sideways, and each is shot.
  {
    const fourth = (await makeOrder({ amount: '49.00', description: WHAT })).body
    const states = [
      ['open', `${BASE}/pay/${fourth.id}`, `${FUNDKIND} === 'direct' && ${PAY} && !${PAY}.disabled ? 1 : null`],
      ['paid', `${BASE}/pay/${order.id}`, `document.querySelector('[data-cko-receipt]') ? 1 : null`],
      ['expired', `${BASE}/pay/${second.id}`, `${STATUS} === 'expired' ? 1 : null`],
      ['unknown', `${BASE}/pay/co_aaaaaaaaaaaaaaaaaaaaaaaa`, `${STATUS} === 'unknown' ? 1 : null`],
    ]
    const wide = []
    for (const [w, h, theme] of [[390, 844, 'dark'], [1440, 900, 'dark'], [390, 844, 'light'], [1440, 900, 'light']]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 500 ? 2 : 1, mobile: w < 500 }, sessionId)
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }, sessionId)
      for (const [name, url, ready] of states) {
        // A wallet that holds the USDC and some ETH, so the open order shows its list of ways.
        holds(name === 'open' ? [{ key: 'base', name: 'Base', nativeUsd: 150, holdings: [ethRow(0.05), usdcRow('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 60)] }] : [])
        usdcOnBase = 60
        await goto(url)
        const seen = await until(ready, 30000)
        const page = await ev(`document.documentElement.scrollWidth`)
        if (seen !== 1 || page > w) wide.push(`${name} ${w} ${theme}: ${seen === 1 ? `scrolls to ${page}` : 'did not draw'}`)
        await shot(`pay-${name}-${w}-${theme}.png`)
      }
    }
    check('W: open, paid, expired and unknown draw at 390 and 1440 wide, dark and light, and none scrolls sideways', wide.length === 0, wide.join(' · '))
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, sessionId)
    holds([])
  }

  check('no page threw an error on any screen', pageErrors.length === 0, pageErrors.join(' · ').slice(0, 300))
} catch (e) {
  check('the drive ran to its end', false, String(e?.message ?? e).slice(0, 300))
} finally {
  try {
    if (seed) console.log(`   cleaned ${JSON.stringify(seedRun('--clean', seed.merchantId, seed.keyId, jobIds.join(',')))}`)
  } catch (e) {
    console.log(`   clean-up failed: ${String(e?.message ?? e).slice(0, 200)} (merchant ${seed?.merchantId})`)
  }
  ws.close()
  chrome.kill('SIGKILL')
  shop.close()
}
console.log(`\ncheckout drive: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}\n`)
process.exit(fail ? 1 : 0)
