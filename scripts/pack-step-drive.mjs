// "Swap, then pay" as ONE job, pressed in a real browser (lib/crypto-pay/pack-step, 2026-12-17).
//
// A wallet short of USDC presses the pay button and is offered one press that runs the whole errand in Pantessa's
// chat: the swap, then the $10 payment as the job's last step. This drive walks the page side of that with no money
// anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 npx next start -p <port>      (the payment double, on Base)
//   BASE=http://localhost:<port> node scripts/pack-step-drive.mjs
//
// The wallet is a FRESH, NEVER-FUNDED throwaway key (the harness of scripts/pay-usdc-drive.mjs). It signs ONLY an
// EIP-3009 TransferWithAuthorization on USDC's own Base domain, from itself, for exactly the pack's price; anything
// else is refused, so no swap is ever signed here.
//
// Three things are said to the page by this script, because an unfunded wallet cannot make them true:
//   what the wallet holds  the two balance reads (GET /api/wallet, GET /api/wallet/balances) are answered here
//   the job                the server refuses to make a job a wallet cannot fund, so scripts/pack-step-run.ts --seed
//                          makes one in the test database whose pay step is already OFFERED (the swap "landed")
//   the chat's reply       the one chat turn that carries the sentence is answered here with that job's id
// Everything after that is the real page and the real server: the job card's polls, the pay door, the payment's row,
// the runner finishing the step. scripts/pack-step-run.ts proves the server's side of the same step on its own, and
// the sentence itself is sent to the real chat route by the checks in the pull request (a funded public address).
//
// Scenes:
//   A  short of USDC        → no signature is asked; the panel offers "Swap … ETH and pay $10", one job
//   B  one press            → the chat opens, the whole sentence is sent with its apps lit, the job card shows the
//                             pay step with one button, and the way back is kept for this wallet
//   C  short at pay time    → the card says what the wallet holds, asks for no signature, offers no second job
//   D  the wallet says no   → nothing is charged, the button stays, the job is still waiting
//   E  the wallet signs     → one signature, the pay door settles, the step and the job are done, the way back shows
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9477)
const BASE = process.env.BASE ?? 'http://localhost:4490'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'pack-step-drive')
const PROFILE = path.join(os.tmpdir(), `pack-step-drive-profile-${PORT}`)
// Internal-run: the payment row and the grant are stamped internal.
const HDR = { 'x-yf-internal-run': '1' }
const USDC_DOMAIN = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }
const PACK_ATOMIC = '10000000'
const RETURN_KEY = 'pantessa.pack-return.v1'

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} pack step drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── the throwaway signer: one EIP-3009 authorization for the pack, nothing else ──
const account = privateKeyToAccount(generatePrivateKey())
const ME = account.address.toLowerCase()
let mode = 'refuse' // 'sign' | 'refuse'
/** Every request that reached the wallet for a signature or a transaction, signed or not. */
const asked = []
const signedTyped = []
async function signerRequest(method, params = []) {
  asked.push(method)
  if (method === 'eth_signTypedData_v4') {
    if (mode === 'refuse') {
      const e = new Error('User rejected the request.')
      e.code = 4001
      throw e
    }
    const [from, json] = params
    if (String(from).toLowerCase() !== ME) throw new Error('from is not the drive wallet')
    const td = typeof json === 'string' ? JSON.parse(json) : json
    const d = td.domain ?? {}
    if (d.name !== USDC_DOMAIN.name || d.version !== USDC_DOMAIN.version || Number(d.chainId) !== USDC_DOMAIN.chainId || String(d.verifyingContract).toLowerCase() !== USDC_DOMAIN.verifyingContract) {
      throw new Error(`the drive signs only USDC's Base domain, not ${JSON.stringify(d)}`)
    }
    const m = td.message ?? {}
    if (td.primaryType !== 'TransferWithAuthorization' || String(m.from).toLowerCase() !== ME || String(m.value) !== PACK_ATOMIC) {
      throw new Error(`the drive signs only the pack's own authorization, not ${td.primaryType} ${JSON.stringify(m)}`)
    }
    const { EIP712Domain: _drop, ...types } = td.types
    const sig = await account.signTypedData({ domain: d, types, primaryType: td.primaryType, message: m })
    signedTyped.push({ chainId: Number(d.chainId), value: String(m.value), to: String(m.to) })
    return sig
  }
  // A swap, a sign-in, anything else: this wallet does none of it.
  const e = new Error('User rejected the request.')
  e.code = 4001
  throw e
}

// ── what the wallet "holds", as this script tells the page ──────────────────
let usdcOnBase = 0
const CHAIN_IDS = { base: 8453, ethereum: 1, arbitrum: 42161, optimism: 10 }
const CHAIN_NAMES = { base: 'Base', ethereum: 'Ethereum', arbitrum: 'Arbitrum', optimism: 'Optimism', robinhood: 'Robinhood Chain' }
const ETH_USD = 1437.4
function balancesBody(url) {
  const keys = (new URL(url).searchParams.get('chains') ?? 'ethereum,base').split(',')
  return {
    address: ME,
    at: new Date().toISOString(),
    ethUsd: ETH_USD,
    chains: keys.map((key) => ({ key, id: CHAIN_IDS[key] ?? 0, name: CHAIN_NAMES[key] ?? key, ok: true, nativeEth: key === 'ethereum' ? 0.0131 : 0, stable: key === 'base' ? { symbol: 'USDC', balance: usdcOnBase } : null })),
  }
}
// The wallet in Nate's screenshot (2026-12-17): $18.83 of ETH and $1.99 of USDC, all on Ethereum, nothing on Base.
function walletBody() {
  return {
    address: ME,
    totalUsd: 20.82,
    chains: [
      {
        key: 'ethereum',
        name: 'Ethereum',
        nativeUsd: 18.83,
        holdings: [
          { symbol: 'ETH', balance: '0.0131', priceUsd: ETH_USD, valueUsd: 18.83, native: true },
          { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', balance: '1.9865', priceUsd: 1, valueUsd: 1.99 },
        ],
      },
      { key: 'base', name: 'Base', nativeUsd: 0, holdings: usdcOnBase > 0 ? [{ symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', balance: String(usdcOnBase), priceUsd: 1, valueUsd: usdcOnBase }] : [] },
    ],
  }
}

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
      if(method==='wallet_switchEthereumChain'){chain=params[0].chainId;window.__cwChain=chain;setTimeout(()=>emit('chainChanged',chain),0);return null}
      if(method==='wallet_addEthereumChain')return null;
      if(method==='wallet_requestPermissions'||method==='wallet_getPermissions')return[{parentCapability:'eth_accounts'}];
      return remote(method,params||[])
    },
    on:(ev,fn)=>{(listeners[ev]=listeners[ev]||[]).push(fn)},
    removeListener:(ev,fn)=>{listeners[ev]=(listeners[ev]||[]).filter((f)=>f!==fn)},
  };
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000004',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
  const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail}));
  window.addEventListener('eip6963:requestProvider',announce); announce();
})()`

// ── Chrome over CDP (Node's own WebSocket) ──────────────────────────────────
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
const calls = []
/** The body of every chat turn the page sent, and the reply this script gives the next one (null: the server answers). */
const chatBodies = []
let chatReply = null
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
  // The two balance reads are answered here, and one chat turn (see scene B); every other request goes to the server untouched.
  if (d.method === 'Fetch.requestPaused') {
    const url = d.params.request.url
    if (/\/api\/chat$/.test(url)) {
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
    const body = /\/api\/wallet\/balances\?/.test(url) ? balancesBody(url) : walletBody()
    void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'cache-control', value: 'no-store' }], body: b64(body) }, d.sessionId)
    return
  }
  if (d.method === 'Network.responseReceived' && /\/api\/x402\/answers/.test(d.params.response.url)) calls.push(d.params.response.status)
  if (d.method === 'Runtime.exceptionThrown') pageErrors.push((d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 160))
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
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }, { urlPattern: '*/api/wallet?address=*' }, { urlPattern: '*/api/chat' }] }],
  ['Runtime.addBinding', { name: '__cwSign' }],
  ['Network.setExtraHTTPHeaders', { headers: HDR }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(account.address) }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }],
  ['Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }],
  ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
  ['Emulation.setFocusEmulationEnabled', { enabled: true }],
]) await send(m, p, sessionId)

const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)
  return r.result?.result?.value
}
const until = async (expr, ms = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const val = await ev(expr).catch(() => null)
    if (val) return val
    await sleep(400)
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
const BTN = `document.querySelector('[data-pay-usdc] button[data-pay-token="USDC"]')`
const NOTE = `document.querySelector('[data-pay-usdc] .pricing__usdcnote')?.textContent ?? ''`
const FUND = `document.querySelector('[data-fund="swap"] [data-fund-ask]')`
const STEP = `document.querySelector('[data-pack-step]')`
const STEP_BTN = `document.querySelector('[data-pack-step] button[data-pay-token="USDC"]')`
const STEP_NOTE = `document.querySelector('[data-pack-step] .pricing__usdcnote')?.textContent ?? ''`
const BACK = `document.querySelector('[data-pack-step-back]')`
const STORED = `(() => { try { return JSON.parse(localStorage.getItem('${RETURN_KEY}') ?? 'null') } catch { return 'unreadable' } })()`
const short = `${account.address.slice(0, 6)}…${account.address.slice(-4)}`
const signs = () => asked.filter((m) => m === 'eth_signTypedData_v4').length

try {
  console.log(`   wallet ${account.address} (fresh, unfunded)`)

  // ── A: short of USDC ───────────────────────────────────────────────────
  usdcOnBase = 0
  await goto(`${BASE}/pricing?back=%2Fx%2Fkylesamani%2FSOL`)
  await until(`${BTN} && !${BTN}.disabled ? 1 : null`, 30000)
  await ev(`${BTN}.scrollIntoView({ block: 'center' })`)
  await ev(`${BTN}.click()`)
  const shortNote = await until(`(${NOTE}) || null`, 20000)
  check('A: a wallet short of USDC is told what it holds, and is not asked to sign', shortNote === 'This wallet holds $0.00 of USDC on Base, and the pack costs $10. Nothing was charged.' && asked.length === 0, `${shortNote} · asked ${JSON.stringify(asked)}`)
  const fundLabel = await until(`${FUND}?.textContent || null`, 20000)
  const fundAsk = await ev(`${FUND}?.getAttribute('data-fund-ask') ?? null`)
  check('A: the panel offers one press that swaps and pays', /^Swap 0\.\d+ ETH and pay \$10$/.test(fundLabel ?? '') && (await ev(`${FUND}?.getAttribute('data-fund-then-pay')`)) === '1', String(fundLabel))
  check('A: the press carries the whole errand: the swap, then the pack', /^Swap 0\.\d+ ETH on Ethereum to USDC on Base, then buy 1,000 answers with USDC on Base$/.test(fundAsk ?? ''), String(fundAsk))
  const fine = await ev(`document.querySelector('[data-fund="swap"] .fundw__fine')?.textContent ?? ''`)
  check('A: the line under it says it is one job and nothing is paid without a signature', /^This opens Pantessa's chat, which runs it as one job: the swap first, then the \$10 payment once the USDC has landed on Base\. Nothing is paid until you sign the payment\.$/.test(fine), fine)
  check('A: nothing is kept before the press', (await ev(STORED)) === null)
  await ev(`${FUND}.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('pack-step-A-offer.png')

  // ── B: one press ───────────────────────────────────────────────────────
  const seeded = spawnSync('npx', ['tsx', 'scripts/pack-step-run.ts', '--seed', account.address], { encoding: 'utf8', env: { ...process.env, BASE } })
  const seed = JSON.parse((seeded.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? 'null')
  if (!seed?.jobId) throw new Error(`could not seed a job: ${(seeded.stderr ?? '').slice(-300)}`)
  const jobUrl = `${BASE}/api/jobs/${seed.jobId}?t=${seed.jobToken}`
  const jobNow = async () => (await (await fetch(jobUrl, { headers: HDR, cache: 'no-store' })).json()).job
  chatReply = { reply: '🧭 **Job compiled:** Pay $10 in USDC on Base for 1,000 answers.', jobId: seed.jobId, jobToken: seed.jobToken, buildPath: 'native-job' }
  await ev(`${FUND}.click()`)
  const inChat = await until(`location.pathname === '/chat' && ${STEP} ? 1 : null`, 40000)
  check('B: the press opens the chat and the job card shows the pay step', inChat === 1, String(await ev('location.pathname')))
  const turn = chatBodies.find((b) => b.message === fundAsk)
  check('B: the whole sentence was sent as one chat turn, for this wallet', !!turn && String(turn.walletAddress).toLowerCase() === ME, JSON.stringify(chatBodies.map((b) => b.message)))
  check('B: with its apps lit, so the turn reaches the job compiler and not the Auto-Router', !!turn && turn.autoRouter !== true && Array.isArray(turn.activeServerIds) && turn.activeServerIds.length > 0, JSON.stringify({ autoRouter: turn?.autoRouter, ids: turn?.activeServerIds }))
  const stored = await ev(STORED)
  check('B: the way back is kept for this wallet, with no amount and no payee', stored && stored.v === 1 && stored.address === ME && stored.href === '/x/kylesamani/SOL' && typeof stored.label === 'string' && stored.label.length > 0 && Object.keys(stored).sort().join() === 'address,at,href,label,v', JSON.stringify(stored))
  await until(`${STEP_BTN} && !${STEP_BTN}.disabled ? 1 : null`, 20000)
  check('B: the step pays in one token: one button, in USDC', (await ev(`document.querySelectorAll('[data-pack-step] button[data-pay-token]').length`)) === 1 && (await ev(`${STEP_BTN}?.textContent`)) === 'Pay $10 in USDC' && (await ev(`${STEP}?.getAttribute('data-pack-step-chain')`)) === '8453')
  check('B: the card names the step', (await ev(`document.body.innerText.includes('Pay $10 in USDC on Base for 1,000 answers')`)) === true)
  await sleep(2500)
  check('B: nothing asks the wallet before a press', asked.length === 0 && !calls.includes(200), `asked ${JSON.stringify(asked)} · calls ${JSON.stringify(calls)}`)
  await ev(`${STEP}.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('pack-step-B-offered.png')
  // The same card at phone width: the button is a full thumb target and nothing scrolls sideways.
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true }, sessionId)
  await sleep(1200)
  await ev(`${STEP}.scrollIntoView({ block: 'center' })`)
  await sleep(400)
  const phone = await ev(`(() => { const b = ${STEP_BTN}?.getBoundingClientRect(); return b ? { w: Math.round(b.width), h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), page: document.documentElement.scrollWidth } : null })()`)
  check('B: at 375 wide the pay button is on screen, at least 44 tall, and the page does not scroll sideways', !!phone && phone.h >= 44 && phone.left >= 0 && phone.right <= 375 && phone.page <= 375, JSON.stringify(phone))
  await shot('pack-step-B-phone.png')
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  await sleep(800)

  // ── C: short at pay time ───────────────────────────────────────────────
  usdcOnBase = 4
  calls.length = 0
  await ev(`${STEP_BTN}.click()`)
  const stillShort = await until(`(${STEP_NOTE}) || null`, 20000)
  check('C: a wallet whose swap came up short is told what it holds, and is not asked to sign', stillShort === 'This wallet holds $4.00 of USDC on Base, and the pack costs $10. Nothing was charged.' && asked.length === 0, `${stillShort} · asked ${JSON.stringify(asked)}`)
  await sleep(1500)
  check('C: the job does not offer a second job from inside itself', (await ev(`document.querySelector('[data-pack-step] [data-fund]') ? 'panel' : 'none'`)) === 'none')

  // ── D: the wallet says no ──────────────────────────────────────────────
  usdcOnBase = 10.31
  mode = 'refuse'
  calls.length = 0
  // The page keeps a balance read for five seconds (lib/use-stable-balances): press after it has gone stale.
  await sleep(6000)
  await until(`${STEP_BTN} && !${STEP_BTN}.disabled ? 1 : null`, 10000)
  await ev(`${STEP_BTN}.click()`)
  const no = await until(`(() => { const t = ${STEP_NOTE}; return /did not sign/.test(t) ? t : null })()`, 30000)
  check('D: a "no" in the wallet says nothing was charged', no === 'You did not sign, so nothing was charged.' && signs() === 1, `${no} · asked ${JSON.stringify(asked)}`)
  check('D: nothing was settled and the job is still waiting on the payment', !calls.includes(200) && (await jobNow()).status === 'waiting_signature', JSON.stringify(calls))
  await sleep(6000)
  check('D: the button stays, and time does not ask again', (await ev(`${STEP_BTN} && !${STEP_BTN}.disabled ? 1 : 0`)) === 1 && signs() === 1, JSON.stringify(asked))

  // ── E: the wallet signs ────────────────────────────────────────────────
  mode = 'sign'
  calls.length = 0
  await ev(`${STEP_BTN}.click()`)
  const paidText = await until(`document.body.innerText.includes('Paid. 1,000 answers were added to this wallet.') ? 1 : null`, 40000)
  check('E: one press, one signature, for the pack on USDC\'s own Base contract', signs() === 2 && signedTyped.length === 1 && signedTyped[0].value === PACK_ATOMIC && signedTyped[0].chainId === 8453, `asked ${JSON.stringify(asked)} · signed ${JSON.stringify(signedTyped)}`)
  check('E: the pay door asked for payment, then took it', JSON.stringify(calls) === '[402,200]', JSON.stringify(calls))
  check('E: the card says the step is paid', paidText === 1)
  const after = await jobNow()
  const result = after.steps[0].result ?? {}
  check('E: on the server the step and the job are done, by the payment\'s own row', after.status === 'done' && after.steps[0].status === 'done' && typeof result.paymentId === 'string' && result.detail === 'Paid. 1,000 answers were added to this wallet.', JSON.stringify({ status: after.status, step: after.steps[0].status, result }))
  check('E: the pay button is gone', (await until(`${STEP_BTN} ? null : 1`, 10000)) === 1)
  const backHref = await until(`${BACK}?.getAttribute('href') ?? null`, 10000)
  check('E: the way back to the scan is offered under the paid step', backHref === '/x/kylesamani/SOL' && (await ev(`${BACK}?.textContent`)) === stored?.label, String(backHref))
  await ev(`${BACK}?.scrollIntoView({ block: 'center' })`)
  await sleep(400)
  await shot('pack-step-E-paid.png')
  await sleep(5000)
  check('E: nothing asks the wallet again afterwards', signs() === 2 && JSON.stringify(calls) === '[402,200]', `asked ${JSON.stringify(asked)} · calls ${JSON.stringify(calls)}`)
  await ev(`${BACK}.addEventListener('click', (e) => e.preventDefault(), { once: true }); ${BACK}.click()`)
  check('E: following the way back clears it', (await ev(STORED)) === null)
  check('no page exceptions', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
} finally {
  ws.close()
  chrome.kill()
  await new Promise((r) => chrome.once('exit', r))
  fs.rmSync(PROFILE, { recursive: true, force: true })
}
console.log(`\n   wallet for cleanup: ${ME}`)
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
