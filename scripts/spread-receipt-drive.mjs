// The line under a finished payment, pressed in a real browser (components/checkout/OwnStoreLine, 2026-12-29).
//
// An order is paid on the hosted pay page with the payment double, at a phone's width and at a desk's. Before the
// payment, while the wallet is asked, while it is being confirmed, expired and failed, the page has no such line.
// Once paid, the receipt ends with it: below the receipt, the button back to the store and the footer, as text. It
// is not printed and not in the copied receipt. A press on it opens the start page in a new tab, and a buyer who is
// being taken back to the store is still taken back. The thank-you page is walked the same way. No money anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 CHECKOUT_FUND_FAKE_FILE=<file> npx next start -p <port>
//   FUND_FILE=<the same file> BASE=http://localhost:<port> node scripts/spread-receipt-drive.mjs
//
// The buyer's wallet is a FRESH, NEVER-FUNDED throwaway key that signs ONLY an EIP-3009 TransferWithAuthorization on
// USDC's own Base domain, from itself, to the store's payout address, for exactly the order's amount (the same
// wallet as scripts/checkout-drive.mjs). Every press is real mouse events at the element's centre, after checking it
// is the element on top there. The store, its key and its orders live in the TEST database
// (scripts/checkout-drive-seed.ts) and are removed at the end.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9672)
const BASE = process.env.BASE ?? 'http://localhost:4872'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'spread-receipt-drive')
const PROFILE = process.env.PROFILE ?? path.join(os.tmpdir(), `spread-receipt-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
const FUND_FILE = process.env.FUND_FILE ?? path.join(os.tmpdir(), 'spread-receipt-drive-holdings.json')
fs.writeFileSync(FUND_FILE, '{}')
const USDC_DOMAIN = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }
const ASK = 'Take payments yourself?'
const OPEN = 'Open your own store'

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} receipt drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/checkout-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// ── the store's "site": only the page a buyer is taken back to ──
const shop = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>shop</title><h1 id="shop">${req.url?.startsWith('/done') ? 'Thank you' : 'The shop'}</h1>`)
})
await new Promise((r) => shop.listen(0, '127.0.0.1', r))
const SHOP = `http://localhost:${shop.address().port}`

// ── the throwaway buyer: one EIP-3009 authorization for the order, nothing else ──
const account = privateKeyToAccount(generatePrivateKey())
const ME = account.address.toLowerCase()
let signDelay = 0
let expect = { to: '', value: '' }
const signedTyped = []
async function signerRequest(method, params = []) {
  if (method === 'eth_estimateGas') return '0x20000'
  if (method === 'eth_signTypedData_v4') {
    if (signDelay) await sleep(signDelay)
    const [from, json] = params
    if (String(from).toLowerCase() !== ME) throw new Error('from is not the drive wallet')
    const td = typeof json === 'string' ? JSON.parse(json) : json
    const d = td.domain ?? {}
    if (d.name !== USDC_DOMAIN.name || d.version !== USDC_DOMAIN.version || Number(d.chainId) !== USDC_DOMAIN.chainId || String(d.verifyingContract).toLowerCase() !== USDC_DOMAIN.verifyingContract) throw new Error(`the drive signs only USDC's Base domain, not ${JSON.stringify(d)}`)
    const m = td.message ?? {}
    if (td.primaryType !== 'TransferWithAuthorization' || String(m.from).toLowerCase() !== ME || String(m.to).toLowerCase() !== expect.to || String(m.value) !== expect.value) throw new Error(`the drive signs only this order's authorization, not ${td.primaryType} ${JSON.stringify(m)}`)
    const { EIP712Domain: _drop, ...types } = td.types
    const sig = await account.signTypedData({ domain: d, types, primaryType: td.primaryType, message: m })
    signedTyped.push({ to: String(m.to).toLowerCase(), value: String(m.value) })
    return sig
  }
  const e = new Error('User rejected the request.')
  e.code = 4001
  throw e
}
const balancesBody = (url) => ({ address: ME, at: new Date().toISOString(), ethUsd: 1437.4, chains: (new URL(url).searchParams.get('chains') ?? 'base').split(',').map((key) => ({ key, id: { base: 8453, ethereum: 1, arbitrum: 42161, optimism: 10 }[key] ?? 0, name: key, ok: true, nativeEth: 0, stable: key === 'base' ? { symbol: 'USDC', balance: 500 } : null })) })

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
// What the page hands the clipboard is kept here to be read: the press is real, the clipboard is not the machine's.
const clipboardSpy = `(() => { window.__copied = []; try { Object.defineProperty(Clipboard.prototype, 'writeText', { configurable: true, value: (t) => { window.__copied.push(String(t)); return Promise.resolve() } }) } catch {} })()`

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
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }] }],
  ['Runtime.addBinding', { name: '__cwSign' }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(account.address) }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: clipboardSpy }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }],
  ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
  ['Emulation.setFocusEmulationEnabled', { enabled: true }],
]) await send(m, p, sessionId)

const ev = async (expr, sid = sessionId) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid)).result?.result?.value
const until = async (expr, ms = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const val = await ev(expr).catch(() => null)
    if (val) return val
    await sleep(250)
  }
  return null
}
/** The whole page, top to bottom, so the last line is in the picture. */
const shot = async (name) => {
  const { cssContentSize: size } = (await send('Page.getLayoutMetrics', {}, sessionId)).result
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 } }, sessionId)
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
const size = async (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 500 ? 2 : 1, mobile: w < 500 }, sessionId)
const media = async (kind, theme = 'dark') => send('Emulation.setEmulatedMedia', { media: kind === 'print' ? 'print' : '', features: [{ name: 'prefers-color-scheme', value: theme }] }, sessionId)

const PAY = `document.querySelector('[data-cko-pay]')`
const STATUS = `document.querySelector('[data-cko-status]')?.getAttribute('data-cko-status')`
const THANKS = `document.querySelector('[data-cko-thanks]')?.getAttribute('data-cko-thanks')`
const OWN = `document.querySelector('[data-cko-own-store]')`
const OWN_LINK = `document.querySelector('[data-cko-own-store] a')`
/** True when the line is nowhere: not as an element, and not as words. */
const ABSENT = `(${OWN} === null && !document.body.innerText.includes(${JSON.stringify(ASK)}) && !document.body.innerText.includes(${JSON.stringify(OPEN)}))`
/** Where the line is and what it looks like, beside everything it must sit under. `inside` is the page's column. */
const measure = (inside) => `(() => {
  const own = ${OWN}; if (!own) return null
  const a = own.querySelector('a'); const box = own.getBoundingClientRect(); const cs = getComputedStyle(own); const as = getComputedStyle(a)
  const col = document.querySelector(${JSON.stringify(inside)})
  const bottomOf = (sel) => { const all = [...document.querySelectorAll(sel)].filter((e) => !own.contains(e) && e.getClientRects().length); return all.length ? Math.max(...all.map((e) => e.getBoundingClientRect().bottom)) : null }
  const others = [...col.querySelectorAll('*')].filter((e) => !own.contains(e) && e !== own && e.getClientRects().length)
  const go = document.querySelector('[data-cko-continue]')
  return {
    text: own.innerText, links: own.querySelectorAll('a').length, buttons: own.querySelectorAll('button, .btn, [role="button"]').length, tag: a.tagName, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), cls: a.className,
    last: col.lastElementChild === own, lowest: others.every((e) => e.getBoundingClientRect().bottom <= box.top + 0.5), inStatus: !!own.closest('[role="status"]'), inReceipt: !!own.closest('[data-cko-receipt]'),
    top: Math.round(box.top + scrollY), height: Math.round(box.height), lines: Math.round((box.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - parseFloat(cs.borderTopWidth)) / parseFloat(cs.lineHeight)), font: cs.fontSize, weight: as.fontWeight, bg: as.backgroundColor, border: as.borderTopWidth, underline: as.textDecorationLine,
    receipt: bottomOf('[data-cko-receipt]'), go: bottomOf('[data-cko-continue]'), foot: bottomOf('.cko__foot'), vouch: bottomOf('[data-cko-vouch]'),
    goFont: go ? getComputedStyle(go).fontSize : null, goHeight: go ? Math.round(go.getBoundingClientRect().height) : null, goBg: go ? getComputedStyle(go).backgroundColor : null,
    tap: Math.round(a.getBoundingClientRect().height), page: document.documentElement.scrollWidth, y: scrollY,
  }
})()`
const pagesAt = async (prefix) => ((await send('Target.getTargets')).result?.targetInfos ?? []).filter((t) => t.type === 'page' && t.targetId !== targetId && t.url.startsWith(prefix))
/** Press the line's link; the start page opens in a tab of its own. Returns what that tab shows, and closes it. */
const pressOwn = async () => {
  const pressed = await press(OWN_LINK)
  let tab = null
  for (let i = 0; i < 60 && !tab; i++) {
    tab = (await pagesAt(`${BASE}/start`))[0] ?? null
    if (!tab) await sleep(250)
  }
  if (!tab) return { pressed, url: null, h1: null }
  const sid = (await send('Target.attachToTarget', { targetId: tab.targetId, flatten: true })).result.sessionId
  let h1 = null
  for (let i = 0; i < 60 && !h1; i++) {
    h1 = await ev(`document.querySelector('h1')?.textContent ?? null`, sid).catch(() => null)
    if (!h1) await sleep(250)
  }
  const url = await ev('location.pathname + location.search', sid).catch(() => null)
  await send('Target.closeTarget', { targetId: tab.targetId })
  return { pressed, url, h1 }
}

let seed = null
try {
  seed = seedRun('--seed', '')
  const api = (pathname, init = {}) => fetch(`${BASE}${pathname}`, { ...init, headers: { authorization: `Bearer ${seed.apiKey}`, 'content-type': 'application/json', ...HDR, ...(init.headers ?? {}) } })
  const makeOrder = async (body = {}) => {
    const res = await api('/api/checkout/orders', { method: 'POST', body: JSON.stringify({ amount: '49.00', currency: 'USD', description: 'Two tickets, Saturday', successUrl: `${SHOP}/done`, cancelUrl: `${SHOP}/back`, ...body }) })
    if (res.status !== 201) throw new Error(`the order was not made: ${res.status} ${(await res.text()).slice(0, 200)}`)
    return res.json()
  }
  expect = { to: seed.payout, value: '49000000' }
  // What the SERVER reads for this wallet (lib/checkout/fund-server fakeHoldings): enough USDC on Base to pay directly.
  fs.writeFileSync(FUND_FILE, JSON.stringify({ [ME]: [{ key: 'base', name: 'Base', nativeUsd: 0, holdings: [{ symbol: 'USDC', address: USDC_DOMAIN.verifyingContract, balance: '500', priceUsd: 1, valueUsd: 500 }] }] }))
  console.log(`   buyer ${account.address} (fresh, unfunded) · store payout ${seed.payout} · shop ${SHOP}`)

  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const at = `${w}`
    await size(w, h)
    await media('screen')
    const order = await makeOrder()
    const url = `${BASE}/pay/${order.id}`

    // ── Before the payment ───────────────────────────────────────────────
    await goto(url)
    await until(`${PAY} && !${PAY}.disabled && document.querySelector('[data-cko-wallet="connected"]') ? 1 : null`, 40000)
    check(`${at}: a page waiting to be paid, wallet connected, has no such line`, (await ev(STATUS)) === 'open' && (await ev(ABSENT)) === true)
    await shot(`receipt-open-${w}.png`)

    // ── While the wallet is asked ────────────────────────────────────────
    signDelay = 2500
    check(`${at}: the Pay button takes a real press`, await press(PAY))
    const signing = await until(`document.querySelector('[data-cko-steps="sign"]') ? 1 : null`, 10000)
    check(`${at}: while the wallet is asked to sign there is no such line`, signing === 1 && (await ev(ABSENT)) === true)
    signDelay = 0

    // ── Paid ─────────────────────────────────────────────────────────────
    const paid = await until(`${STATUS} === 'paid' && document.querySelector('[data-cko-receipt]') ? 1 : null`, 30000)
    check(`${at}: one signature, to the store's payout address, for the exact amount; the page shows its receipt`, paid === 1 && signedTyped.at(-1)?.to === seed.payout && signedTyped.at(-1)?.value === '49000000', JSON.stringify(signedTyped.at(-1) ?? null))
    const counting = await ev(`document.querySelector('[data-cko-return]')?.textContent ?? null`)
    check(`${at}: the return to the store is being counted down, and the line is there under it`, /^Taking you back in [1-8] s\./.test(counting ?? '') && (await ev(`${OWN} !== null`)) === true, String(counting))

    if (w < 500) {
      // The buyer presses the line while being taken back: the start page opens beside, and the trip back still happens.
      const opened = await pressOwn()
      check(`${at}: a press on the line during the count opens the start page in a new tab`, opened.pressed && opened.url === '/start' && opened.h1 === 'Open your store', JSON.stringify(opened))
      const landed = await until(`location.href.startsWith(${JSON.stringify(`${SHOP}/done`)}) ? location.href : null`, 15000)
      check(`${at}: and the buyer is still taken back to the store, with order=<id>`, landed === `${SHOP}/done?order=${order.id}`, String(landed))
      await goto(url)
      await until(`${STATUS} === 'paid' && document.querySelector('[data-cko-receipt]') ? 1 : null`, 20000)
      check(`${at}: the order opened again says it is paid, with no count`, /This order is paid\./.test((await ev(`document.querySelector('[data-cko-receipt]')?.innerText`)) ?? '') && (await ev(`document.querySelector('[data-cko-return]') === null`)) === true)
    } else {
      check(`${at}: "Stay on this receipt" takes a real press and stops the count`, (await press(`document.querySelector('[data-cko-stay]')`)) && (await until(`document.querySelector('[data-cko-return]') === null ? 1 : null`, 5000)) === 1)
    }

    const m = await ev(measure('section.cko'))
    check(`${at}: the receipt page ends with the line: one question, one link, the words as written`, !!m && m.text === `${ASK} ${OPEN}` && m.links === 1 && m.tag === 'A' && m.href === '/start' && m.target === '_blank' && /noopener/.test(m.rel ?? ''), JSON.stringify(m && { text: m.text, href: m.href, target: m.target, rel: m.rel }))
    check(`${at}: it is the last thing in the column, under the receipt, the note on who a store is, the button back and the footer`, !!m && m.last && m.lowest && m.receipt < m.top - m.y && m.vouch < m.top - m.y && m.go < m.top - m.y && m.foot <= m.top - m.y + 0.5 && !m.inStatus && !m.inReceipt, JSON.stringify(m && { last: m.last, lowest: m.lowest, top: m.top, receipt: Math.round(m.receipt), go: Math.round(m.go), foot: Math.round(m.foot), inStatus: m.inStatus, inReceipt: m.inReceipt }))
    check(`${at}: it is text and not a button: one line, 12 px, no fill, no border, underlined, smaller and shorter than the button back to the store`, !!m && m.buttons === 0 && m.cls === '' && m.lines === 1 && m.font === '12px' && Number(m.weight) <= 400 && m.bg === 'rgba(0, 0, 0, 0)' && m.border === '0px' && /underline/.test(m.underline) && parseFloat(m.goFont) > 12 && m.goHeight >= 44 && m.height < m.goHeight && m.goBg !== 'rgba(0, 0, 0, 0)', JSON.stringify(m && { lines: m.lines, font: m.font, weight: m.weight, bg: m.bg, height: m.height, goFont: m.goFont, goHeight: m.goHeight }))
    check(`${at}: the link gives a thumb at least 32 px, and the page does not scroll sideways`, !!m && m.tap >= 32 && m.page <= w, JSON.stringify(m && { tap: m.tap, page: m.page }))
    await shot(`receipt-paid-${w}.png`)

    // ── The copied receipt ───────────────────────────────────────────────
    check(`${at}: "Copy receipt" takes a real press`, (await press(`document.querySelector('[data-cko-copy-receipt]')`)) && (await until(`window.__copied.length ? 1 : null`, 5000)) === 1)
    const copied = (await ev(`window.__copied.at(-1) ?? ''`)) ?? ''
    check(`${at}: the copied receipt names the store, the amount and the order, and carries nothing of the line`, copied.startsWith('Paid to Casa do Drive') && copied.includes('For: Two tickets, Saturday') && copied.includes('$49.00') && copied.includes(`Order: ${order.id}`) && !copied.includes(ASK) && !copied.includes(OPEN) && !/\/start|your own store|Take payments/i.test(copied), copied.replace(/\n/g, ' | ').slice(0, 260))

    // ── On paper ─────────────────────────────────────────────────────────
    await media('print')
    const paper = await ev(`(() => { const d = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).display : null }; return { own: d('[data-cko-own-store]'), rows: d('.cko__rows'), vouch: d('[data-cko-vouch]'), go: d('[data-cko-continue]'), acts: d('.cko__receiptacts'), foot: d('.cko__foot'), words: document.querySelector('section.cko').innerText } })()`)
    check(`${at}: on paper the line is not printed; the receipt, the note on who a store is and the footer still are`, !!paper && paper.own === 'none' && paper.rows !== 'none' && paper.vouch !== 'none' && paper.foot !== 'none' && paper.go === 'none' && paper.acts === 'none' && !paper.words.includes(ASK) && !paper.words.includes(OPEN) && paper.words.includes('A store picks its own name. Pantessa does not check who a store is.'), JSON.stringify(paper && { own: paper.own, rows: paper.rows, vouch: paper.vouch, go: paper.go }))
    await shot(`receipt-print-${w}.png`)
    await media('screen')
    if (w >= 500) {
      await media('screen', 'light')
      await sleep(300)
      await shot(`receipt-paid-${w}-light.png`)
      await media('screen')
    }

    // ── The press ────────────────────────────────────────────────────────
    const opened = await pressOwn()
    check(`${at}: the line's link takes a real press and lands on the start page, in a new tab`, opened.pressed && opened.url === '/start' && opened.h1 === 'Open your store', JSON.stringify(opened))
    check(`${at}: the receipt is still where it was`, (await ev(`location.pathname`)) === `/pay/${order.id}` && (await ev(`document.querySelector('[data-cko-receipt]') !== null`)) === true)

    // ── The thank-you page ───────────────────────────────────────────────
    await goto(`${BASE}/pay/thanks?order=${order.id}`)
    check(`${at}: the thank-you page of a paid order draws`, (await until(`${THANKS} === 'paid' ? 1 : null`, 20000)) === 1)
    const t = await ev(measure('main.ckt__col'))
    check(`${at}: the paid thank-you page ends with the same line, last and lowest, as text`, !!t && t.text === `${ASK} ${OPEN}` && t.links === 1 && t.buttons === 0 && t.href === '/start' && t.target === '_blank' && t.last && t.lowest && t.lines === 1 && t.font === '12px' && t.bg === 'rgba(0, 0, 0, 0)' && t.tap >= 32 && t.page <= w, JSON.stringify(t && { text: t.text, last: t.last, lowest: t.lowest, lines: t.lines, font: t.font, tap: t.tap, page: t.page }))
    await shot(`receipt-thanks-paid-${w}.png`)
    await media('print')
    check(`${at}: the thank-you page does not print it`, (await ev(`getComputedStyle(${OWN}).display`)) === 'none' && (await ev(`document.querySelector('main.ckt__col').innerText.includes('You can close this page.')`)) === true)
    await media('screen')
    const fromThanks = await pressOwn()
    check(`${at}: pressed there, it lands on the start page`, fromThanks.pressed && fromThanks.url === '/start' && fromThanks.h1 === 'Open your store', JSON.stringify(fromThanks))

    // ── Every state that is not paid ─────────────────────────────────────
    const other = await makeOrder()
    await goto(`${BASE}/pay/thanks?order=${other.id}`)
    check(`${at}: the thank-you page of an order not yet paid has no such line`, (await until(`${THANKS} === 'open' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    if (w < 500) await shot(`receipt-thanks-open-${w}.png`)
    seedRun('--state', other.id, 'settling')
    await goto(`${BASE}/pay/${other.id}`)
    check(`${at}: a payment being confirmed has no such line on the pay page`, (await until(`${STATUS} === 'processing' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    if (w < 500) await shot(`receipt-confirming-${w}.png`)
    await goto(`${BASE}/pay/thanks?order=${other.id}`)
    check(`${at}: nor on the thank-you page`, (await until(`${THANKS} === 'processing' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    seedRun('--state', other.id, 'failed')
    await goto(`${BASE}/pay/${other.id}`)
    check(`${at}: a failed order has no such line on the pay page`, (await until(`${STATUS} === 'failed' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    if (w < 500) await shot(`receipt-failed-${w}.png`)
    await goto(`${BASE}/pay/thanks?order=${other.id}`)
    check(`${at}: nor on the thank-you page`, (await until(`${THANKS} === 'failed' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    const late = await makeOrder()
    seedRun('--expire', late.id)
    await goto(`${BASE}/pay/${late.id}`)
    check(`${at}: an expired order has no such line on the pay page`, (await until(`${STATUS} === 'expired' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    if (w < 500) await shot(`receipt-expired-${w}.png`)
    await goto(`${BASE}/pay/thanks?order=${late.id}`)
    check(`${at}: nor on the thank-you page`, (await until(`${THANKS} === 'expired' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
    await goto(`${BASE}/pay/thanks`)
    check(`${at}: the thank-you page with no order has no such line`, (await until(`${THANKS} === 'unknown' ? 1 : null`, 20000)) === 1 && (await ev(ABSENT)) === true)
  }

  check('no page threw an error on any screen', pageErrors.length === 0, pageErrors.join(' · ').slice(0, 300))
} catch (e) {
  check('the drive ran to its end', false, String(e?.message ?? e).slice(0, 300))
} finally {
  try {
    if (seed) console.log(`   cleaned ${JSON.stringify(seedRun('--clean', seed.merchantId, seed.keyId))}`)
  } catch (e) {
    console.log(`   clean-up failed: ${String(e?.message ?? e).slice(0, 200)} (store ${seed?.merchantId})`)
  }
  ws.close()
  chrome.kill('SIGKILL')
  shop.close()
  fs.writeFileSync(FUND_FILE, '{}')
  fs.rmSync(PROFILE, { recursive: true, force: true })
}
console.log(`\nreceipt drive: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}\n`)
process.exit(fail ? 1 : 0)
