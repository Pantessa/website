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
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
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
    'L1: a connected wallet holding USDC on Ethereum is shown what the link buys, then its one way to pay, picked, with the conversion, the buffer in words, the signatures and the buy as the last step',
    k1 === 'legs' && t1.startsWith(`${ASK}. Paid in USDC on Base, from this wallet.`) && /One way to pay from this wallet\./.test(t1) && /USDC on Ethereum/.test(t1) && /\$400\.00 · covers it · 3 signatures, about 6 min/.test(t1) && /Convert 51\.5 USDC on Ethereum \(about \$51\.50\) into USDC on Base, in your own wallet/.test(t1) && /plus 3% \(at least \$0\.25\) for fees and price moves/.test(t1) && /About 3 signatures and 6 minutes\./.test(t1) && t1.includes(`\n${ASK}\n`) && (await ev(LEGS)) === '1' && (await ev(`${SRC('ethereum:USDC')}?.checked`)) === true,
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
  ws.close()
  chrome.kill('SIGKILL')
  fs.rmSync(FUND_FILE, { force: true })
}
console.log(`\nlink ways drive: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}\n`)
process.exit(fail ? 1 : 0)
