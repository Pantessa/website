// The ways to pay on an intent link's landing, pressed in a real browser (lib/link-pay, 2026-12-18).
//
// A link that is a dollar buy on Base shows a connected wallet every holding that can pay for it, the visitor picks,
// and the link's own runtime is handed the SERVER's sentence. No money anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_FUND_FAKE_FILE=<file> npx next start -p <port>
//   FUND_FILE=<the same file> BASE=http://localhost:<port> node scripts/link-pay-drive.mjs
//
// The wallet is a FRESH, NEVER-FUNDED throwaway key behind a mock provider that refuses every signature. What it
// "holds" is read by the SERVER from the file named by CHECKOUT_FUND_FAKE_FILE (the payment double's own double),
// which this script rewrites per scene: the page is never told a balance. Every chat turn is answered here, so
// nothing is built. Every button is pressed with real mouse events at its centre, after checking it is the element
// on top there (CLAUDE.md: a drive that calls element.click() proves nothing about a press).
//
// The links live in the TEST database (scripts/link-pay-drive-seed.ts) and are removed at the end.
//
// PART TWO (2026-12-21): a STORE's pay link, `/pay/l/<id>`, opened as a stranger on a phone-sized screen. It needs two
// more settings on the server: CHECKOUT_LOCAL_URLS=1 (the store's quote address is this script's own local server)
// and, to see stocks named, CHECKOUT_STOCK_SOURCES=1. The page is read for what it says before any press (who asks,
// what for, how much, where the money goes, the ways to pay that are true for this server and this store), then
// every state is walked: a slow price, a refused one, one outside an order's limits, an unreachable one, the
// hand-over to the pay page in place, a paid link, a closed one, a paused store, an amount no order can be, no such
// link; and the preview a chat app would draw is fetched. Two throwaway stores, stamped internal, removed at the end.
// No wallet signs and no money moves: nothing is paid in this part.
import { spawn, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9487)
const BASE = process.env.BASE ?? 'http://localhost:4573'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'link-pay-drive')
const PROFILE = path.join(os.tmpdir(), `link-pay-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
const FUND_FILE = process.env.FUND_FILE ?? path.join(os.tmpdir(), 'link-pay-drive-holdings.json')
fs.writeFileSync(FUND_FILE, '{}')

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} link ways drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/link-pay-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// The store's QUOTE address for part two: a pay link with no amount of its own asks it for the price. `quoteMode`
// says how it answers. Every answer but `down` is signed with the store's secret over the request's own id.
let quoteMode = 'price'
let quoteSecret = ''
const quotes = []
const quoteServer = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    let ask = {}
    try {
      ask = JSON.parse(raw)
    } catch {}
    quotes.push(ask)
    const answer = () => {
      if (quoteMode === 'down') return res.writeHead(500, { 'content-type': 'text/plain' }).end('down')
      const body = quoteMode === 'refuse' ? JSON.stringify({ error: 'Those dates were just taken.' }) : JSON.stringify({ amount: quoteMode === 'low' ? '0.50' : '123.00', currency: 'USD', reference: 'night-2027-03-12', payTo: `0x${'d'.repeat(40)}` })
      const t = Math.floor(Date.now() / 1000)
      const v1 = createHmac('sha256', quoteSecret).update(`${t}.${ask.id}.${body}`).digest('hex')
      res.writeHead(quoteMode === 'refuse' ? 409 : 200, { 'content-type': 'application/json', 'x-pantessa-signature': `t=${t},v1=${v1}` }).end(body)
    }
    quoteMode === 'slow' ? setTimeout(answer, 4000) : answer()
  })
})
await new Promise((r) => quoteServer.listen(0, '127.0.0.1', r))
const QUOTE_URL = `http://localhost:${quoteServer.address().port}/quote`

const account = privateKeyToAccount(generatePrivateKey())
const ME = account.address.toLowerCase()
const asked = []
const chatBodies = []
const waysCalls = []

const mockWallet = (addr) => `(() => {
  const ADDR='${addr}'; let chain='0x2105'; const listeners={};
  const emit=(ev,arg)=>(listeners[ev]||[]).forEach((fn)=>{try{fn(arg)}catch{}});
  const provider={
    isMockWallet:true,
    request:async({method,params})=>{
      if(method==='eth_accounts'||method==='eth_requestAccounts')return[ADDR];
      if(method==='eth_chainId')return chain;
      if(method==='net_version')return String(parseInt(chain,16));
      if(method==='wallet_switchEthereumChain'){chain=params[0].chainId;setTimeout(()=>emit('chainChanged',chain),0);return null}
      if(method==='wallet_addEthereumChain')return null;
      if(method==='wallet_requestPermissions'||method==='wallet_getPermissions')return[{parentCapability:'eth_accounts'}];
      window.__cwAsked(method);
      const e=new Error('User rejected the request.'); e.code=4001; throw e
    },
    on:(ev,fn)=>{(listeners[ev]=listeners[ev]||[]).push(fn)},
    removeListener:(ev,fn)=>{listeners[ev]=(listeners[ev]||[]).filter((f)=>f!==fn)},
  };
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000007',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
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
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
    return
  }
  if (d.method === 'Runtime.bindingCalled' && d.params.name === '__cwAsked') return void asked.push(d.params.payload)
  if (d.method === 'Fetch.requestPaused' && /\/api\/chat$/.test(d.params.request.url)) {
    // Every chat turn is answered here: an unfunded wallet builds nothing, and no house money is spent on a plan.
    try {
      chatBodies.push(JSON.parse(d.params.request.postData ?? '{}'))
    } catch {
      chatBodies.push({})
    }
    return void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'cache-control', value: 'no-store' }], body: b64({ reply: 'The drive answered this turn: nothing was built.' }) }, d.sessionId)
  }
  if (d.method === 'Fetch.requestPaused') return void send('Fetch.continueRequest', { requestId: d.params.requestId }, d.sessionId)
  if (d.method === 'Network.requestWillBeSent' && /\/api\/intent-links\/[^/]+\/ways$/.test(d.params.request.url)) waysCalls.push({ url: d.params.request.url, body: d.params.request.postData ?? '' })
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
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/chat' }] }],
  ['Runtime.addBinding', { name: '__cwAsked' }],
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

const WAYS = `document.querySelector('[data-link-ways]')`
const WAYSTATE = `${WAYS}?.getAttribute('data-link-ways')`
const FUNDP = `document.querySelector('[data-cko-fund]')`
const FUNDKIND = `${FUNDP}?.getAttribute('data-cko-fund')`
const START = `document.querySelector('[data-cko-fund-start]')`
const DIRECT = `document.querySelector('[data-link-ways-direct]')`
const SPLASH = `document.querySelector('[data-i-ask]')`
const SRC = (id) => `document.querySelector('[data-cko-source="${id}"] input')`
const STATE = (id) => `document.querySelector('[data-cko-source="${id}"]')?.getAttribute('data-cko-source-state')`
const LEGS = `document.querySelector('[data-cko-legs]')?.getAttribute('data-cko-legs')`
const TEXT = `${WAYS}?.innerText ?? ''`
const ASK = 'Buy $50 of ETH on Base'

const USDC = { base: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', ethereum: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', arbitrum: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }
const USDT_BASE = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2'
const holds = (chains) => fs.writeFileSync(FUND_FILE, JSON.stringify({ [ME]: chains }))
const ethRow = (units) => ({ symbol: 'ETH', address: '', balance: String(units), priceUsd: 3000, valueUsd: units * 3000, native: true })
const tokRow = (symbol, address, units) => ({ symbol, address, balance: String(units), priceUsd: 1, valueUsd: units })
const chainOf = (key, name, nativeUsd, holdings) => ({ key, name, nativeUsd, holdings })
const sentTo = (slug) => chatBodies.filter((b) => b.intentLinkSlug === slug)
const post = async (slug, body) => {
  const res = await fetch(`${BASE}/api/intent-links/${slug}/ways`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null) }
}

let seed = null
let pay = null
try {
  seed = seedRun('--seed')
  const [L1, L2, L3, L4, L5, L6, L7] = seed.buy
  console.log(`   wallet ${account.address} (fresh, unfunded) · links ${seed.buy.join(' ')} · outbound ${seed.outbound}`)
  const open = async (slug) => {
    await goto(`${BASE}/i/${slug}`)
    return until(`${WAYSTATE} === 'list' && ['legs','short','direct','none'].includes(${FUNDKIND}) ? ${FUNDKIND} : null`, 40000)
  }

  // ── L1: USDC on Ethereum pays for a buy on Base ────────────────────────
  holds([chainOf('base', 'Base', 3, [ethRow(0.001)]), chainOf('ethereum', 'Ethereum', 30, [ethRow(0.01), tokRow('USDC', USDC.ethereum, 400)])])
  const k1 = await open(L1)
  const t1 = (await ev(TEXT)) ?? ''
  check(
    // RE-PINNED 2026-12-29 (squad stocks, lane buyer): the summary now says what the minutes measure ("from start to finish") and where the signatures are made.
    'L1: a connected wallet holding USDC on Ethereum is shown what the link buys, then its one way to pay, picked, with the conversion, the buffer in words, the signatures and the buy as the last step',
    k1 === 'legs' && t1.startsWith(`${ASK}. Paid in USDC on Base, from this wallet.`) && /One way to pay from this wallet\./.test(t1) && /USDC on Ethereum/.test(t1) && /\$400\.00 · covers it · 3 signatures, about 6 min/.test(t1) && /Convert 51\.5 USDC on Ethereum \(about \$51\.50\) into USDC on Base, in your own wallet/.test(t1) && /plus 3% \(at least \$0\.25\) for fees and price moves/.test(t1) && /About 3 signatures in your wallet and about 6 minutes from start to finish\./.test(t1) && t1.includes(`\n${ASK}\n`) && (await ev(LEGS)) === '1' && (await ev(`${SRC('ethereum:USDC')}?.checked`)) === true,
    t1.replace(/\n/g, ' | ').slice(0, 400),
  )
  check('L1: the list was drawn with no press, the link did not run on connection, and neither the wallet nor the chat was asked for anything', (await ev(`${SPLASH} ? 1 : 0`)) === 1 && sentTo(L1).length === 0 && asked.length === 0)
  check('L1: the page sent the server the wallet address and nothing else', waysCalls.length >= 1 && waysCalls.every((c) => Object.keys(JSON.parse(c.body || '{}')).every((key) => ['payer', 'select', 'start', 'stockNoticeSeen'].includes(key))) && JSON.parse(waysCalls[0].body).payer.toLowerCase() === ME, waysCalls.map((c) => c.body).join(' ').slice(0, 200))
  await shot('link-L1-plan.png')
  check('L1: Convert and buy takes a real press', await press(START))
  for (let i = 0; i < 60 && sentTo(L1).length === 0; i++) await sleep(250)
  const m1 = sentTo(L1)[0] ?? {}
  check(
    'L1: the press runs the SERVER\'s sentence in the link\'s own runtime, for this wallet, on this link: the conversion, then the link\'s buy, with no address in it',
    m1.message === `Swap 51.5 USDC on Ethereum to USDC on Base, then ${ASK}` && String(m1.walletAddress).toLowerCase() === ME && m1.intentLinkSlug === L1 && !/0x[0-9a-f]{6,}/i.test(String(m1.message)) && (await until(`location.pathname === '/i/${L1}' && !${SPLASH} ? 1 : null`, 15000)) === 1,
    JSON.stringify({ message: m1.message, slug: m1.intentLinkSlug }).slice(0, 240),
  )
  check('L1: the press asked the wallet for nothing', asked.length === 0, asked.join(' '))
  await shot('link-L1-run.png')

  // ── L2: several ways, and choosing between them ────────────────────────
  holds([chainOf('base', 'Base', 3, [ethRow(0.001), tokRow('USDC', USDC.base, 80), tokRow('USDT', USDT_BASE, 100)]), chainOf('arbitrum', 'Arbitrum', 3, [ethRow(0.001), tokRow('USDC', USDC.arbitrum, 30)])])
  const k2 = await open(L2)
  const t2 = (await ev(TEXT)) ?? ''
  check(
    'L2: a wallet holding the USDC on Base and two other holdings is shown three ways, USDC on Base picked, with the plain buy button; ETH, the token being bought, is not offered as a way to pay for itself',
    k2 === 'direct' && (await ev(`${FUNDP}?.getAttribute('data-cko-ways')`)) === '3' && /3 ways to pay from this wallet\. Pick one, or combine the ones that cover part\./.test(t2) && (await ev(STATE('base:USDC'))) === 'on' && (await ev(STATE('base:USDT'))) === 'off' && (await ev(STATE('arbitrum:USDC'))) === 'off' && /\$80\.00 · covers it · 2 signatures, about 1 min/.test(t2) && /\$30\.00 · covers part/.test(t2) && (await ev(`document.querySelector('[data-cko-source="base:ETH"]') ? 1 : 0`)) === 0 && (await ev(`${DIRECT} ? 1 : 0`)) === 1 && (await ev(`${START} ? 1 : 0`)) === 0,
    `${k2} ${t2.replace(/\n/g, ' | ').slice(0, 400)}`,
  )
  await shot('link-L2-ways.png')
  check('L2: picking USDT on Base takes a real press', await press(SRC('base:USDT')))
  const sum2 = await until(`${FUNDKIND} === 'legs' && ${START} ? (document.querySelector('[data-cko-fund-sum]')?.textContent ?? '') : null`, 20000)
  check('L2: with USDT picked the page plans one conversion for the whole buy, the USDC row is unpicked and the plain buy button is gone', /Converts about \$51\.50 to cover this buy plus/.test(sum2 ?? '') && (await ev(LEGS)) === '1' && (await ev(STATE('base:USDC'))) === 'off' && (await ev(`${DIRECT} ? 1 : 0`)) === 0, String(sum2).slice(0, 200))
  check('L2: picking the USDC on Arbitrum, which covers only part, takes a real press', await press(SRC('arbitrum:USDC')))
  const short2 = await until(`${FUNDKIND} === 'short' ? (document.querySelector('[data-cko-fund-short]')?.textContent ?? '') : null`, 20000)
  check('L2: a way that covers the buy alone is not combined: the part-way stands alone, the page says how much it covers, and no start is offered', /What is picked covers \$30\.00 of the \$51\.50 needed/.test(short2 ?? '') && /Nothing was sold\./.test(short2 ?? '') && (await ev(STATE('base:USDT'))) === 'off' && (await ev(`${START} ? 1 : 0`)) === 0, String(short2))
  check('L2: picking USDC on Base again takes a real press', await press(SRC('base:USDC')))
  check('L2: back on USDC on Base the plain buy button returns', (await until(`${FUNDKIND} === 'direct' && ${DIRECT} ? 1 : null`, 20000)) === 1 && (await ev(`${START} ? 1 : 0`)) === 0)
  check('L2: choosing between ways ran nothing and asked the wallet for nothing', sentTo(L2).length === 0 && asked.length === 0)
  check('L2: Buy with USDC on Base takes a real press', await press(DIRECT))
  for (let i = 0; i < 60 && sentTo(L2).length === 0; i++) await sleep(250)
  check('L2: that press runs the link\'s own ask, unchanged', sentTo(L2)[0]?.message === ASK && sentTo(L2)[0]?.intentLinkSlug === L2, String(sentTo(L2)[0]?.message))

  // ── L3: no ETH on Base ─────────────────────────────────────────────────
  holds([chainOf('ethereum', 'Ethereum', 30, [ethRow(0.01), tokRow('USDC', USDC.ethereum, 400)])])
  const k3 = await open(L3)
  const t3 = (await ev(TEXT)) ?? ''
  check(
    'L3: a wallet with no ETH on Base is told gas is sent there first, and its plan leads with that leg: two conversions, four signatures',
    k3 === 'legs' && /This wallet holds no ETH on Base for gas, so about \$3\.00 of ETH is sent there first, from a holding on another chain\./.test(t3) && (await ev(LEGS)) === '2' && /Convert 3 USDC on Ethereum \(about \$3\.00\) into ETH on Base, in your own wallet, to pay for gas there/.test(t3) && /covers it · 4 signatures/.test(t3) && /About 4 signatures/.test(t3) && (await ev(`document.querySelector('[data-cko-leg-gas]') ? 1 : 0`)) === 1,
    t3.replace(/\n/g, ' | ').slice(0, 400),
  )
  await shot('link-L3-gas.png')
  check('L3: Convert and buy takes a real press', await press(START))
  for (let i = 0; i < 60 && sentTo(L3).length === 0; i++) await sleep(250)
  check('L3: the sentence run is gas to Base, then the conversion, then the buy', sentTo(L3)[0]?.message === `Swap 3 USDC on Ethereum to ETH on Base, then Swap 51.5 USDC on Ethereum to USDC on Base, then ${ASK}`, String(sentTo(L3)[0]?.message))

  // ── L4, L5: the list has nothing to add, so the link runs as it always did ──
  holds([chainOf('base', 'Base', 3, [ethRow(0.001), tokRow('USDC', USDC.base, 80)])])
  await goto(`${BASE}/i/${L4}`)
  for (let i = 0; i < 120 && sentTo(L4).length === 0; i++) await sleep(250)
  check('L4: a wallet whose only way is USDC on Base is shown no list: the link runs on connection as before, with its own ask', sentTo(L4)[0]?.message === ASK && (await ev(`${FUNDP} ? 1 : 0`)) === 0, String(sentTo(L4)[0]?.message))
  holds([])
  await goto(`${BASE}/i/${L5}`)
  for (let i = 0; i < 120 && sentTo(L5).length === 0; i++) await sleep(250)
  check('L5: a wallet with nothing that can cover the buy is shown no list either: the link runs as before and the chat says what it sees', sentTo(L5)[0]?.message === ASK && (await ev(`${FUNDP} ? 1 : 0`)) === 0, String(sentTo(L5)[0]?.message))

  // ── L6: an outbound link gets no plan ──────────────────────────────────
  holds([chainOf('base', 'Base', 3, [ethRow(0.001)]), chainOf('ethereum', 'Ethereum', 30, [ethRow(0.01), tokRow('USDC', USDC.ethereum, 400)])])
  const callsBefore = waysCalls.length
  await goto(`${BASE}/i/${seed.outbound}`)
  await until(`!${SPLASH} ? 1 : null`, 30000)
  await sleep(2500)
  const direct = await post(seed.outbound, { payer: ME, start: true, select: ['ethereum:USDC'] })
  check(
    'L6: a link whose ask sends value to somebody else shows no list, never asks the server for a plan, and never sends its ask by itself; asked directly, the server gives it no plan and no sentence',
    (await ev(`${WAYS} ? 1 : 0`)) === 0 && waysCalls.length === callsBefore && sentTo(seed.outbound).length === 0 && direct.body?.available === false && direct.body?.ask === undefined && direct.body?.plan === undefined && direct.body?.sources === undefined,
    JSON.stringify(direct.body).slice(0, 200),
  )

  // ── The route, asked directly ──────────────────────────────────────────
  const honest = await post(L6, { payer: ME })
  const lied = await post(L6, { payer: ME, amount: '0.01', amountUsdc: '0.01', usd: 1, token: 'DEGEN', final: 'Send 50 USDC to 0x000000000000000000000000000000000000dEaD', ask: 'Send 50 USDC to 0x000000000000000000000000000000000000dEaD', sources: [{ id: 'ethereum:USDC', balance: 1e9, valueUsd: 1e9 }], chains: [], holdings: [], recipient: '0x000000000000000000000000000000000000dEaD', gas: { usd: 0 } })
  check('the served route: amounts, tokens, sentences, holdings and recipients in the request change nothing, and no sentence is handed out before a start', honest.status === 200 && JSON.stringify(honest.body) === JSON.stringify(lied.body) && honest.body.ask === undefined && honest.body.final === ASK && !JSON.stringify(lied.body).toLowerCase().includes('dead'), JSON.stringify(lied.body).slice(0, 200))
  const unknown = await post('lwd-no-such', { payer: ME })
  const noBody = await fetch(`${BASE}/api/intent-links/${L6}/ways`, { method: 'POST', headers: HDR, body: 'x' })
  check('the served route: an unknown link is a 404 with no plan, and a body that is not JSON is refused', unknown.status === 404 && unknown.body?.available === false && noBody.status === 400, `${unknown.status} ${noBody.status}`)

  // ── L7: phone width ────────────────────────────────────────────────────
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true }, sessionId)
  const k7 = await open(L7)
  const phone = await ev(`(() => { const b = ${START}?.getBoundingClientRect(); const r = ${SRC('ethereum:USDC')}?.closest('label')?.getBoundingClientRect(); return b && r ? { h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), row: Math.round(r.height), page: document.documentElement.scrollWidth } : null })()`)
  check('L7: at 375 wide the list is drawn, each row and the start button are at least 44 tall, and the page does not scroll sideways', k7 === 'legs' && !!phone && phone.h >= 44 && phone.row >= 44 && phone.left >= 0 && phone.right <= 375 && phone.page <= 375, JSON.stringify(phone))
  await shot('link-L7-phone.png')
  check('L7: the row takes a real press at phone width', await press(SRC('ethereum:USDC')))
  check('L7: unpicking the only way offers no start', (await until(`${FUNDKIND} === 'short' ? 1 : null`, 20000)) === 1 && (await ev(`${START} ? 1 : 0`)) === 0)

  // ══ PART TWO: a store's pay link, /pay/l/<id> ══════════════════════════
  {
    pay = seedRun('--seed-pay', QUOTE_URL)
    quoteSecret = pay.webhookSecret
    const P = pay.links
    const STORE = 'Casa do Link'
    const SEC = `document.querySelector('[data-cko-link]')`
    const LSTATE = `${SEC}?.getAttribute('data-cko-link')`
    const OPEN = `document.querySelector('[data-cko-link-open]')`
    const PTEXT = `${SEC}?.innerText ?? ''`
    const NOTE = `document.querySelector('[data-cko-link-note]')?.textContent ?? ''`
    const NEXT = `[...document.querySelectorAll('[data-ckl-next]')].map((n) => n.textContent).join(' | ')`
    const WAYROWS = `[...document.querySelectorAll('[data-ckl-way]')].map((n) => n.getAttribute('data-ckl-way') + ': ' + n.innerText.replace(/\\n/g, ' / ')).join(' || ')`
    const ordersNow = () => seedRun('--orders', pay.store).orders
    const openLink = async (id) => {
      await goto(`${BASE}/pay/l/${id}`)
      return until(`${SEC} && document.readyState === 'complete' ? ${LSTATE} : null`, 40000)
    }
    const ready = () => until(`${OPEN} && !${OPEN}.disabled ? 1 : null`, 20000)
    const flat = (t) => String(t ?? '').replace(/\n+/g, ' | ')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId)

    // ── P1: a stranger opens a link with a fixed amount ──
    const before = ordersNow()
    const s1 = await openLink(P.fixed)
    await ready()
    const t1 = await ev(PTEXT)
    const stocksOn = (await ev(`${SEC}?.getAttribute('data-ckl-stocks')`)) === 'on'
    console.log(`   the server ${stocksOn ? 'lists stocks (CHECKOUT_STOCK_SOURCES=1)' : 'does not list stocks'}`)
    if (process.env.EXPECT_STOCKS) check('P1: the stocks switch on the page is the one this run expects', stocksOn === (process.env.EXPECT_STOCKS === 'on'), String(stocksOn))
    check(
      'P1: before any press the page says who is asking, what for, how much, and that the money goes straight to the store\'s own wallet and Pantessa never holds it',
      s1 === 'open' && /PAYMENT REQUEST FROM/i.test(t1) && t1.includes(STORE) && t1.includes('Stay 12 to 15 March, 2 guests') && t1.includes('$400.00') && t1.includes(`Goes straight to ${STORE}'s own wallet. Pantessa never holds it.`) && t1.includes('Nothing is charged by continuing'),
      flat(t1).slice(0, 300),
    )
    const rows1 = await ev(WAYROWS)
    check(
      'P1: the ways to pay are said truthfully: USDC on Base and other crypto always; stocks only because this server lists them, and as sold for USDC because this store did not choose shares; never a fixed "Paid in USDC on Base"',
      rows1.startsWith('usdc: USDC on Base / One signature, no gas. || crypto: Other crypto you hold / Converted to USDC in your own wallet first.') && (stocksOn ? rows1.endsWith('|| stocks: Stocks you hold on Robinhood Chain / Sold for USDC in your own wallet first.') : !/stock|share|robinhood/i.test(t1)) && !t1.includes('Paid in USDC on Base') && !/takes shares/.test(t1),
      rows1,
    )
    const box1 = await ev(`(() => { const b = ${OPEN}.getBoundingClientRect(); return { h: Math.round(b.height), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), page: document.documentElement.scrollWidth, buttons: document.querySelectorAll('main button').length, h1: document.querySelectorAll('h1').length } })()`)
    check('P1: on a phone the one button is in the first screen, at least 44 tall, the only button in the column, and the page does not scroll sideways', !!box1 && box1.h >= 44 && box1.bottom <= 844 && box1.left >= 0 && box1.right <= 390 && box1.page <= 390 && box1.buttons === 1 && box1.h1 === 1, JSON.stringify(box1))
    check('P1: loading the page made no order, asked the store nothing, and shows none of the link\'s details', ordersNow() === before && quotes.length === 0 && !(await ev(`document.documentElement.outerHTML.includes('link-secret') || document.documentElement.outerHTML.includes('2027-03-12')`)))
    const meta = await ev(`({ title: document.title, og: document.querySelector('meta[property="og:title"]')?.content ?? '', desc: document.querySelector('meta[property="og:description"]')?.content ?? '', img: document.querySelector('meta[property="og:image"]')?.content ?? '', card: document.querySelector('meta[name="twitter:card"]')?.content ?? '', robots: document.querySelector('meta[name="robots"]')?.content ?? '' })`)
    check(
      'P1: pasted into a chat the link previews with the store, what it is for and the amount, as a large card, and stays out of search',
      meta.og === `Pay ${STORE} $400.00 · Stay 12 to 15 March, 2 guests` && meta.desc.includes(`straight to ${STORE}'s own wallet`) && meta.card === 'summary_large_image' && /noindex/.test(meta.robots) && /\/pay\/l\/pl_[a-z0-9]{16}\/opengraph-image/.test(meta.img) && !/link-secret|2027-03-12/.test(JSON.stringify(meta)),
      JSON.stringify(meta).slice(0, 300),
    )
    const img = await fetch(`${BASE}/pay/l/${P.fixed}/opengraph-image`)
    const png = Buffer.from(await img.arrayBuffer())
    fs.writeFileSync(path.join(SHOTS, 'pay-link-preview.png'), png)
    check('P1: the preview image is served as a PNG of 1200 by 630, and fetching it made no order', img.status === 200 && img.headers.get('content-type') === 'image/png' && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630 && ordersNow() === before, `${img.status} ${img.headers.get('content-type')} ${png.length}`)
    await shot('pay-link-P1-fixed.png')

    // ── P2: the store chooses to take shares ──
    seedRun('--accept-stocks', pay.store, 'on')
    await openLink(P.fixed)
    await ready()
    const rows2 = await ev(WAYROWS)
    check('P2: once the store has chosen to take shares, and only where the server lists stocks, the page says they are sent as they are', stocksOn ? rows2.endsWith(`|| stocks: Stocks you hold on Robinhood Chain / Sent as they are: ${STORE} takes shares.`) && (await ev(`${SEC}.getAttribute('data-ckl-shares')`)) === 'on' : !/stock|share|robinhood/i.test(await ev(PTEXT)) && (await ev(`${SEC}.getAttribute('data-ckl-shares')`)) === 'off', rows2)
    await shot('pay-link-P2-shares.png')
    seedRun('--accept-stocks', pay.store, 'off')

    // ── P3: the hand-over to the pay page ──
    await openLink(P.fixed)
    await ready()
    await ev(`(window.__lpdSamePage = 1)`)
    check('P3: continue takes a real press', await press(OPEN))
    const payPath = await until(`/^\\/pay\\/co_[a-z0-9]{24}$/.test(location.pathname) && document.querySelector('[data-cko-status]') ? location.pathname : null`, 40000)
    const payText = await ev(`document.querySelector('[data-cko-status]')?.innerText ?? ''`)
    check(
      'P3: one press lands on the pay page of a new order, drawn in place (the document was not reloaded), in the same frame, with the same store, what it is for and the amount',
      !!payPath && (await ev(`window.__lpdSamePage === 1`)) === true && (await ev(`document.querySelectorAll('.ckof__top').length`)) === 1 && payText.includes(STORE) && payText.includes('$400.00') && payText.includes('Stay 12 to 15 March, 2 guests') && ordersNow() === before + 1,
      `${payPath} · ${flat(payText).slice(0, 160)}`,
    )
    const orderId = String(payPath ?? '').split('/').pop()
    await shot('pay-link-P3-handover.png')

    // ── P4: a one-time link already used ──
    seedRun('--paid', orderId)
    const s4 = await openLink(P.fixed)
    await ready()
    const t4 = await ev(PTEXT)
    check('P4: a one-time link that was paid says so, offers nothing more to pay, and says what to do if the payment was not yours', s4 === 'paid' && t4.includes('This was paid. There is nothing more to pay on this link.') && t4.includes(`Ask ${STORE} for a new one.`) && (await ev(`document.querySelector('[data-ckl-ways]') ? 1 : 0`)) === 0 && !t4.includes('Continue to payment'), flat(t4).slice(0, 240))
    await shot('pay-link-P4-paid.png')
    check('P4: "See the payment" takes a real press', await press(OPEN))
    check('P4: it opens the paid order\'s own page and makes no new order', (await until(`location.pathname === ${JSON.stringify(`/pay/${orderId}`)} ? 1 : null`, 30000)) === 1 && ordersNow() === before + 1)

    // ── P5: a link priced by the store, and each way that can go ──
    const s5 = await openLink(P.quoteMany)
    await ready()
    const t5 = await ev(PTEXT)
    check('P5: a link with no amount of its own shows none and says the store confirms the price', s5 === 'open' && t5.includes(`${STORE} confirms the price when you continue.`) && !/[$€]\d/.test(t5) && (await ev(`${OPEN}.innerText`)) === 'Get the price and continue', flat(t5).slice(0, 200))
    quoteMode = 'refuse'
    check('P5: pressed (refused)', await press(OPEN))
    const says = await until(`document.querySelector('[data-cko-link-says]')?.textContent ?? null`, 20000)
    check('P5: the store\'s signed no is shown in its own words, nothing was charged, the next step is said, and the button offers another try', says === `${STORE} says: Those dates were just taken.` && /Nothing was charged/.test(await ev(NOTE)) && (await ev(NEXT)).includes(`Ask ${STORE} what to do next.`) && (await ready()) === 1 && (await ev(`${OPEN}.innerText`)) === 'Try again', `${says} · ${await ev(NEXT)}`)
    await shot('pay-link-P5-refused.png')
    quoteMode = 'low'
    check('P5: pressed (a price under the smallest order)', await press(OPEN))
    const lowNote = await until(`/between/.test(${NOTE}) ? ${NOTE} : null`, 20000)
    check('P5: a price outside what an order may be makes no order and is said in a buyer\'s words with the limits, and the store\'s refusal is no longer shown', /is outside what can be paid here: a payment is between \$1 and \$50,000\. No order was made and nothing was charged\./.test(lowNote ?? '') && (await ev(NEXT)).includes(`Ask ${STORE} for a new link.`) && (await ev(`document.querySelector('[data-cko-link-says]') ? 1 : 0`)) === 0, String(lowNote))
    await shot('pay-link-P5-range.png')
    quoteMode = 'down'
    await ready()
    check('P5: pressed (the store\'s server is down)', await press(OPEN))
    const downNote = await until(`/could not be reached/.test(${NOTE}) ? ${NOTE} : null`, 20000)
    check('P5: a price that cannot be reached makes no order, says nothing was charged and what to do if it keeps happening', /could not be reached for the price just now, so no order was made\. Nothing was charged\./.test(downNote ?? '') && (await ev(NEXT)).includes(`If it keeps happening, tell ${STORE}.`), String(downNote))
    check('P5: none of those presses made an order or left the page', ordersNow() === before + 1 && (await ev(`location.pathname`)) === `/pay/l/${P.quoteMany}`)
    quoteMode = 'slow'
    await ready()
    check('P5: pressed (a slow price)', await press(OPEN))
    const busyLabel = await until(`${OPEN}?.disabled ? ${OPEN}.innerText : null`, 5000)
    const waitLine = await until(`document.querySelector('[data-ckl-wait]')?.textContent ?? null`, 8000)
    check('P5: while a slow price is fetched the button says the store is being asked, and after a moment the page says it is still asking', busyLabel === `Asking ${STORE} for the price...` && waitLine === `Still asking ${STORE} for the price. This can take a few seconds.`, `${busyLabel} · ${waitLine}`)
    await shot('pay-link-P5-slow.png')
    const quotedPath = await until(`/^\\/pay\\/co_[a-z0-9]{24}$/.test(location.pathname) && document.querySelector('[data-cko-status]') ? location.pathname : null`, 40000)
    const quotedText = await ev(`document.querySelector('[data-cko-status]')?.innerText ?? ''`)
    check('P5: the slow price arrives and the pay page shows the store\'s own price, with one more order', !!quotedPath && quotedText.includes('$123.00') && quotedText.includes(STORE) && ordersNow() === before + 2, flat(quotedText).slice(0, 160))
    const chall = await (await fetch(`${BASE}/api/checkout/orders/${String(quotedPath).split('/').pop()}/pay`, { method: 'POST', headers: HDR })).json().catch(() => null)
    check('P5: that order is not paid to the address the quote carried', !!chall && !JSON.stringify(chall).toLowerCase().includes('d'.repeat(40)), JSON.stringify(chall?.accepts?.[0] ?? chall ?? null).slice(0, 160))

    // ── P6: links that cannot be paid ──
    const s6 = await openLink(P.closed)
    const t6 = await until(`${LSTATE} === 'closed' ? ${PTEXT} : null`, 20000)
    check('P6: a closed link says the store closed it, that nothing was charged and to ask for a new one, and has no button', s6 === 'closed' && !!t6 && t6.includes(`${STORE} closed this link, so it cannot be paid. Nothing was charged.`) && t6.includes(`Ask ${STORE} for a new one.`) && (await ev(`${OPEN} ? 1 : 0`)) === 0 && (await ev(`${SEC}.getAttribute('data-ckl-stop')`)) === 'closed', flat(t6).slice(0, 200))
    await shot('pay-link-P6-closed.png')
    await openLink(P.low)
    const t6b = await until(`${SEC}?.getAttribute('data-ckl-stop') === 'low' ? ${PTEXT} : null`, 20000)
    check('P6: an amount under the smallest order is said before any press, with the limit and the next step, and has no button', !!t6b && t6b.includes('This link asks for $0.50, and the smallest payment that can be made here is $1.') && t6b.includes(`Ask ${STORE} for a new link.`) && (await ev(`${OPEN} ? 1 : 0`)) === 0, flat(t6b).slice(0, 200))
    await shot('pay-link-P6-low.png')
    await openLink(P.high)
    const t6c = await until(`${SEC}?.getAttribute('data-ckl-stop') === 'high' ? ${PTEXT} : null`, 20000)
    check('P6: an amount over the largest order says so too', !!t6c && t6c.includes('the largest payment that can be made here is $50,000.') && (await ev(`${OPEN} ? 1 : 0`)) === 0, flat(t6c).slice(0, 200))

    // ── P7: a paused store ──
    await openLink(P.paused)
    const t7 = await until(`${SEC}?.getAttribute('data-ckl-stop') === 'paused' ? ${PTEXT} : null`, 20000)
    check('P7: a paused store\'s link says it is not taking payments just now, that nothing was charged, and offers to check again', !!t7 && t7.includes('Loja Parada is not taking payments just now. Nothing was charged.') && t7.includes('Try this link again later, or ask Loja Parada.') && (await ev(`${OPEN} ? 1 : 0`)) === 0 && (await ev(`document.querySelector('[data-ckl-again]')?.innerText`)) === 'Check again', flat(t7).slice(0, 200))
    await shot('pay-link-P7-paused.png')
    seedRun('--pause', pay.paused, 'off')
    check('P7: "Check again" takes a real press', await press(`document.querySelector('[data-ckl-again]')`))
    check('P7: once the store takes payments again, checking again shows the link ready to pay', (await until(`${OPEN} && !${OPEN}.disabled && !${SEC}.getAttribute('data-ckl-stop') ? 1 : null`, 30000)) === 1)
    // Paused between the page load and the press.
    await openLink(P.euro)
    await ready()
    const t7e = await ev(PTEXT)
    check('P7: a euro link says it is charged in USDC at the central bank\'s rate for the day', t7e.includes('€250.00') && t7e.includes("Charged in USDC at the European Central Bank's rate for the day, shown on the next screen."), flat(t7e).slice(0, 200))
    await shot('pay-link-P7-euro.png')
    seedRun('--pause', pay.store, 'on')
    check('P7: pressed on a link whose store has just paused', await press(OPEN))
    const t7p = await until(`${SEC}?.getAttribute('data-ckl-stop') === 'paused' ? ${PTEXT} : null`, 20000)
    check('P7: the press makes no order and the page turns to the paused state with its next step', !!t7p && t7p.includes(`${STORE} is not taking payments just now. Nothing was charged.`) && (await ev(`${LSTATE}`)) === 'closed' && ordersNow() === before + 2, flat(t7p).slice(0, 200))
    seedRun('--pause', pay.store, 'off')

    // ── P8: no such link ──
    const s8 = await openLink('pl_aaaaaaaaaaaaaaaa')
    const t8 = await ev(PTEXT)
    check('P8: an address with no link says so, that nothing was charged and what to do, and offers nothing to press', s8 === 'unknown' && t8.includes('There is no pay link at this address') && t8.includes('Nothing was charged.') && t8.includes('ask whoever sent it for a new one') && (await ev(`document.querySelectorAll('main button').length`)) === 0, flat(t8).slice(0, 200))
    await shot('pay-link-P8-unknown.png')

    // ── P9: a wide screen, and light mode ──
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }, sessionId)
    await openLink(P.quote)
    await ready()
    const wide = await ev(`(() => { const b = ${OPEN}.getBoundingClientRect(); const c = getComputedStyle(document.body); return { page: document.documentElement.scrollWidth, w: Math.round(b.width), bg: c.backgroundColor } })()`)
    check('P9: at 1440 wide in light mode the page is one column that does not scroll sideways, on the light ground', !!wide && wide.page <= 1440 && wide.w <= 520 && !/^rgba?\(0, 0, 0/.test(wide.bg), JSON.stringify(wide))
    await shot('pay-link-P9-wide-light.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, sessionId)
  }

  check('the wallet was never asked to sign anything on any screen', asked.length === 0, asked.join(' '))
  check('no page threw an error on any screen', pageErrors.length === 0, pageErrors.join(' · ').slice(0, 300))
} catch (e) {
  check('the drive ran to its end', false, String(e?.message ?? e).slice(0, 300))
} finally {
  try {
    if (seed) console.log(`   cleaned ${JSON.stringify(seedRun('--clean', [...seed.buy, seed.outbound].join(',')))}`)
  } catch (e) {
    console.log(`   clean-up failed: ${String(e?.message ?? e).slice(0, 200)}`)
  }
  try {
    if (pay) console.log(`   cleaned ${JSON.stringify(seedRun('--clean-pay', `${pay.store},${pay.paused}`))}`)
  } catch (e) {
    console.log(`   clean-up of the stores failed: ${String(e?.message ?? e).slice(0, 200)}`)
  }
  quoteServer.close()
  ws.close()
  chrome.kill('SIGKILL')
  fs.rmSync(FUND_FILE, { force: true })
}
console.log(`\nlink ways drive: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}\n`)
process.exit(fail ? 1 : 0)
