// Pantessa Checkout end to end, pressed in a real browser (lib/checkout, 2026-12-18).
//
// A merchant's server makes an order with its secret key, the buyer pays it on the hosted pay page, the merchant's
// webhook receives `checkout.order.paid`, and the buyer lands on the merchant's success address. No money anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 npx next start -p <port>   (the payment double)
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
const shop = http.createServer((req, res) => {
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
let expect = { to: '', value: '' }
const asked = []
const signedTyped = []
async function signerRequest(method, params = []) {
  asked.push(method)
  if (method === 'eth_signTypedData_v4' && mode === 'sign') {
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
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }] }],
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
  seed = seedRun('--seed', `${SHOP}/hook`)
  const api = (pathname, init = {}) => fetch(`${BASE}${pathname}`, { ...init, headers: { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', ...HDR, ...(init.headers ?? {}) } })
  const makeOrder = async (body = {}) => {
    const res = await api('/api/checkout/orders', { method: 'POST', body: JSON.stringify({ amount: '123.45', currency: 'USD', reference: 'stay-2027-06-01', metadata: { kind: 'stay', email: 'guest-secret@example.com' }, successUrl: `${SHOP}/done`, cancelUrl: `${SHOP}/back`, ...body }) })
    return { status: res.status, body: await res.json() }
  }
  console.log(`   buyer ${account.address} (fresh, unfunded) · merchant payout ${seed.payout}`)

  // ── The merchant's server makes an order ───────────────────────────────
  const made = await makeOrder({ payTo: ME, payoutAddress: ME })
  const order = made.body
  check('the merchant\'s key makes an order and gets the pay page\'s address', made.status === 201 && /^co_[a-z0-9]{24}$/.test(order.id ?? '') && order.url?.endsWith(`/pay/${order.id}`) && order.amountUsdc === '123.45' && order.livemode === false, JSON.stringify(made).slice(0, 200))
  expect = { to: seed.payout, value: '123450000' }
  const pub = await (await fetch(`${BASE}/api/checkout/orders/${order.id}/public`, { headers: HDR })).json()
  const pubText = JSON.stringify(pub)
  check('the public read shows the name, the amount and the way back, and none of the metadata, the reference or the payout address', pub.merchant === 'Casa do Drive' && pub.status === 'open' && pub.amountUsdc === '123.45' && pub.returnUrl === `${SHOP}/back` && !pubText.includes('guest-secret') && !pubText.includes('stay-2027') && !pubText.includes(seed.payout) && !/metadata|reference|payout/i.test(pubText), pubText.slice(0, 200))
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
  check('A: nothing on the page shows the payout address, the metadata or the reference', !(await ev(`document.documentElement.outerHTML.toLowerCase().includes(${JSON.stringify(seed.payout)}) || document.documentElement.outerHTML.includes('guest-secret') || document.documentElement.outerHTML.includes('stay-2027')`)))
  check('A: nothing asks the wallet before a press', asked.length === 0 && payCalls.length === 0)
  await shot('checkout-A-open.png')
  check('A: the Pay button takes a real press', await press(PAY))
  const shortNote = await until(`(${NOTE}) || null`, 20000)
  check('A: a wallet short of USDC is told what it holds and what the order needs, and is not asked to sign', shortNote?.startsWith('This wallet holds 20.00 USDC on Base, and this order needs 123.45 USDC on Base. Nothing was charged.') && signs() === 0, `${shortNote} · asked ${JSON.stringify(asked)}`)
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
  check('C: pressed again', await press(PAY))
  const paidSeen = await until(`${STATUS} === 'paid' || location.href.startsWith(${JSON.stringify(SHOP)}) ? 1 : null`, 30000)
  check('C: one signature, to the merchant\'s payout address, for the exact amount, in pure ASCII typed data', signedTyped.length === 1 && signedTyped[0].to === seed.payout && signedTyped[0].value === '123450000', JSON.stringify(signedTyped))
  check('C: the pay call asked for the price (402) and then settled (200)', paidSeen === 1 && payCalls.join() === '402,200', JSON.stringify(payCalls))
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
  check('D: the paid order\'s page says Paid, offers no Pay button and goes on to the merchant', !!paidText && paidText.includes('Paid. 123.45 USDC went to Casa do Drive.') && (await ev(`${PAY} === null`)) === true, String(paidText).replace(/\n/g, ' | ').slice(0, 160))
  await until(`location.href.startsWith(${JSON.stringify(SHOP)}) ? 1 : null`, 8000)
  const second = (await makeOrder()).body
  seedRun('--expire', second.id)
  await goto(`${BASE}/pay/${second.id}`)
  const expText = await until(`${STATUS} === 'expired' ? ${TEXT} : null`, 20000)
  check('D: an expired order says so, offers no Pay button, and links back to the shop', !!expText && expText.includes('This order expired before it was paid. Nothing was charged.') && (await ev(`${PAY} === null`)) === true && (await ev(`document.querySelector('.cko__back')?.getAttribute('href')`)) === `${SHOP}/back`, String(expText).replace(/\n/g, ' | ').slice(0, 160))
  await shot('checkout-D-expired.png')
  const expPay = await fetch(`${BASE}/api/checkout/orders/${second.id}/pay`, { method: 'POST', headers: HDR })
  check('D: the expired order gives no challenge', expPay.status === 410, String(expPay.status))
  await goto(`${BASE}/pay/co_aaaaaaaaaaaaaaaaaaaaaaaa`)
  check('D: an address with no order has its own screen', (await until(`${STATUS} === 'unknown' ? ${TEXT} : null`, 15000))?.includes('There is no order at this address') === true)
  check('D: none of those screens asked the wallet for anything', signs() === before)

  // ── E: phone width ─────────────────────────────────────────────────────
  const third = (await makeOrder()).body
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true }, sessionId)
  await goto(`${BASE}/pay/${third.id}`)
  await until(`${PAY} && !${PAY}.disabled ? 1 : null`, 30000)
  const phone = await ev(`(() => { const b = ${PAY}?.getBoundingClientRect(); return b ? { h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), page: document.documentElement.scrollWidth } : null })()`)
  check('E: at 375 wide the Pay button is on the first screen, at least 44 tall, and the page does not scroll sideways', !!phone && phone.h >= 44 && phone.left >= 0 && phone.right <= 375 && phone.top < 812 && phone.page <= 375, JSON.stringify(phone))
  await shot('checkout-E-phone.png')

  check('no page threw an error on any screen', pageErrors.length === 0, pageErrors.join(' · ').slice(0, 300))
} catch (e) {
  check('the drive ran to its end', false, String(e?.message ?? e).slice(0, 300))
} finally {
  try {
    if (seed) console.log(`   cleaned ${JSON.stringify(seedRun('--clean', seed.merchantId, seed.keyId))}`)
  } catch (e) {
    console.log(`   clean-up failed: ${String(e?.message ?? e).slice(0, 200)} (merchant ${seed?.merchantId})`)
  }
  ws.close()
  chrome.kill('SIGKILL')
  shop.close()
}
console.log(`\ncheckout drive: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}\n`)
process.exit(fail ? 1 : 0)
