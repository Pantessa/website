// "Pay with USDC" on /pricing, pressed in a real browser (lib/crypto-pay, components/PayWithUsdc, 2026-12-15).
//
// The server must run the payment double, so no money moves:
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CREDITS_X402_NETWORK=base-sepolia npx next start -p <port>
//   BASE=http://localhost:<port> node scripts/pay-usdc-drive.mjs
//
// The wallet is a FRESH, NEVER-FUNDED throwaway key, generated per run and announced into the page as an EIP-6963
// "Mock Wallet" (the harness of scripts/cow-refusal-drive.mjs). The page never sees the key: eth_signTypedData_v4
// reaches this script over a CDP binding, and the script signs ONLY an EIP-3009 TransferWithAuthorization on USDC's
// own Base Sepolia domain, from this wallet, for exactly the pack's price. Anything else is refused, so the drive
// also proves what the button asks a wallet to sign.
//
// Scenes:
//   A  the wallet says no  → "You did not sign, so nothing was charged." and nothing is sent to settle
//   B  the wallet signs    → the pack lands on the wallet and the page opens the payment's receipt (2026-12-18)
//   C  the USDT button     → the wallet is moved to Arbitrum and signs under Tether's own domain; a second pack lands
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9473)
const BASE = process.env.BASE ?? 'http://localhost:4490'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'pay-usdc-drive')
const PROFILE = path.join(os.tmpdir(), `pay-usdc-drive-profile-${PORT}`)
// Internal-run: the payment row and the grant are stamped internal.
const HDR = { 'x-yf-internal-run': '1' }
const USDC_DOMAIN = { name: 'USDC', version: '2', chainId: 84532, verifyingContract: '0x036cbd53842c5426634e7929541ec2318f3dcf7e' }
const USDT_DOMAIN = { name: 'USD\u20AE0', version: '1', chainId: 42161, verifyingContract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9' }
const isDomain = (d, want) => d.name === want.name && d.version === want.version && Number(d.chainId) === want.chainId && String(d.verifyingContract).toLowerCase() === want.verifyingContract
const PACK_ATOMIC = '10000000'

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} pay usdc drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── the throwaway signer: one EIP-3009 authorization for the pack, nothing else ──
const account = privateKeyToAccount(generatePrivateKey())
let mode = 'refuse' // 'sign' | 'refuse'
const signedTyped = []
async function signerRequest(method, params = []) {
  if (method === 'eth_signTypedData_v4') {
    if (mode === 'refuse') {
      const e = new Error('User rejected the request.')
      e.code = 4001
      throw e
    }
    const [from, json] = params
    if (String(from).toLowerCase() !== account.address.toLowerCase()) throw new Error('from is not the drive wallet')
    const td = typeof json === 'string' ? JSON.parse(json) : json
    const d = td.domain ?? {}
    if (!isDomain(d, USDC_DOMAIN) && !isDomain(d, USDT_DOMAIN)) {
      throw new Error(`the drive signs only USDC's Base Sepolia domain or Tether's Arbitrum domain, not ${JSON.stringify(d)}`)
    }
    const m = td.message ?? {}
    if (td.primaryType !== 'TransferWithAuthorization' || String(m.from).toLowerCase() !== account.address.toLowerCase() || String(m.value) !== PACK_ATOMIC) {
      throw new Error(`the drive signs only the pack's own authorization, not ${td.primaryType} ${JSON.stringify(m)}`)
    }
    const { EIP712Domain: _drop, ...types } = td.types
    const sig = await account.signTypedData({ domain: d, types, primaryType: td.primaryType, message: m })
    signedTyped.push({ token: isDomain(d, USDT_DOMAIN) ? 'USDT' : 'USDC', chainId: Number(d.chainId), primaryType: td.primaryType, value: String(m.value), to: String(m.to), validBefore: Number(m.validBefore) })
    return sig
  }
  throw new Error(`the drive does not ${method}`)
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
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000003',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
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
const BTN = `document.querySelector('[data-pay-usdc] button[data-pay-token="USDC"]')`
const BTN_T = `document.querySelector('[data-pay-usdc] button[data-pay-token="USDT"]')`
const NOTE = `document.querySelector('[data-pay-usdc] .pricing__usdcnote')?.textContent ?? ''`
// The receipt page the buy button opens once a payment settles: its words, the balance it was left, and its robots tag.
const SLIP = `(() => { if (!/^\\/receipt\\/[A-Za-z0-9_-]{8,32}$/.test(location.pathname)) return null; const s = document.querySelector('.receipt'); const h = document.querySelector('[data-receipt-holds]'); return s && h ? JSON.stringify({ text: s.innerText, holds: h.getAttribute('data-receipt-holds'), robots: document.querySelector('meta[name=robots]')?.content ?? '' }) : null })()`

try {
  console.log(`   wallet ${account.address} (fresh, unfunded)`)
  await send('Page.navigate', { url: `${BASE}/pricing` }, sessionId)
  const label = await until(`${BTN}?.textContent || null`, 30000)
  check('with a wallet connected the pack card offers USDC beside the card button', label === 'Buy $10 in USDC', String(label))
  check('and USDT under it, where that rail is open', (await ev(`${BTN_T}?.textContent ?? null`)) === 'Buy $10 in USDT')
  const fine = await ev(`document.querySelector('[data-pay-usdc] .pricing__usdcfine')?.textContent ?? ''`)
  check('the line under it names the wallet and says where the answers go', new RegExp(`^From ${account.address.slice(0, 6)}…${account.address.slice(-4)}, in USDC on Base Sepolia or USDT on Arbitrum\\. One signature, no gas\\. The answers go to the wallet that pays\\.$`).test(fine), fine)
  await ev(`document.querySelector('[data-pay-usdc]').scrollIntoView({ block: 'center' })`)
  await sleep(400)
  await shot('pay-usdc-0-offer.png')

  // ── A: the wallet says no ──────────────────────────────────────────────
  mode = 'refuse'
  await ev(`${BTN}.click()`)
  const no = await until(`(${NOTE}) || null`, 20000)
  check('a wallet "no" says nothing was charged', no === 'You did not sign, so nothing was charged.', String(no))
  check('and only the unpaid ask reached the server', JSON.stringify(calls) === '[402]', JSON.stringify(calls))
  check('the button is back', (await until(`${BTN} && !${BTN}.disabled ? ${BTN}.textContent : null`, 5000)) === 'Buy $10 in USDC')
  await shot('pay-usdc-A-wallet-no.png')

  // ── B: the wallet signs ────────────────────────────────────────────────
  mode = 'sign'
  calls.length = 0
  await ev(`${BTN}.click()`)
  const done = JSON.parse((await until(SLIP, 30000)) ?? 'null')
  const now = Math.floor(Date.now() / 1000)
  check('the wallet was asked for exactly one signature: the pack, in USDC', signedTyped.length === 1 && signedTyped[0].value === PACK_ATOMIC && signedTyped[0].validBefore > now && signedTyped[0].validBefore <= now + 900, JSON.stringify(signedTyped))
  check('the server asked for payment, then took it', JSON.stringify(calls) === '[402,200]', JSON.stringify(calls))
  const shortAddr = `${account.address.slice(0, 6)}…${account.address.slice(-4)}`
  check('the page opens the receipt, which names the answers, the wallet, what was paid and the new balance', !!done && /Payment received/.test(done.text) && done.text.includes(`1,000 answers were added to ${shortAddr}`) && /\$10\.00 in USDC on Base Sepolia/.test(done.text) && done.text.includes(account.address.toLowerCase()) && done.holds === '1000', JSON.stringify(done ?? (await ev(NOTE))))
  check('the receipt is not indexed, says the double moved no money, and offers the copy by email', !!done && /noindex/.test(done.robots) && /test payment/.test(done.text) && /Want a copy by email/.test(done.text))
  check('the buy button is left behind once paid: one press, one pack', (await ev(`${BTN} ? 'still' : 'gone'`)) === 'gone')
  await shot('pay-usdc-B-paid.png')

  // ── C: the USDT button, on a fresh load of the page ────────────────────
  calls.length = 0
  signedTyped.length = 0
  await send('Page.navigate', { url: `${BASE}/pricing` }, sessionId)
  const labelT = await until(`${BTN_T}?.textContent || null`, 30000)
  check('the USDT button is offered again on a fresh page', labelT === 'Buy $10 in USDT', String(labelT))
  await ev(`document.querySelector('[data-pay-usdc]').scrollIntoView({ block: 'center' })`)
  await ev(`${BTN_T}.click()`)
  await until(`window.__cwChain === '0xa4b1' ? 1 : null`, 30000)
  const chainT = await ev(`window.__cwChain ?? null`)
  const doneT = JSON.parse((await until(SLIP, 30000)) ?? 'null')
  check('the wallet was moved to Arbitrum before it was asked to sign', chainT === '0xa4b1', String(chainT))
  check('it was asked for exactly one signature: the pack, in Tether on Arbitrum', signedTyped.length === 1 && signedTyped[0].token === 'USDT' && signedTyped[0].chainId === 42161 && signedTyped[0].value === PACK_ATOMIC, JSON.stringify(signedTyped))
  check('the server asked for payment, then took it', JSON.stringify(calls) === '[402,200]', JSON.stringify(calls))
  check('the receipt names the second pack, paid in USDT on Arbitrum, and the new balance', !!doneT && doneT.text.includes(`1,000 answers were added to ${shortAddr}`) && /\$10\.00 in USDT on Arbitrum/.test(doneT.text) && doneT.holds === '2000', JSON.stringify(doneT ?? (await ev(NOTE))))
  await shot('pay-usdc-C-usdt-paid.png')
  check('no page exceptions', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
} finally {
  ws.close()
  chrome.kill()
  await new Promise((r) => chrome.once('exit', r))
  fs.rmSync(PROFILE, { recursive: true, force: true })
}
console.log(`\n   wallet for cleanup: ${account.address.toLowerCase()}`)
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
