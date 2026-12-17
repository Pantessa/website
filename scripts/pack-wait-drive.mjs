// "Swap, then pay" pressed in a real browser (lib/crypto-pay/pack-wait, components/pay/PackWaitStrip, 2026-12-17).
//
// A wallet short of USDC presses the pay button, is offered the swap that covers the pack, presses it once, and the
// payment is asked for by itself when the USDC lands. This drive walks that with no money anywhere:
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 npx next start -p <port>      (the payment double, on Base)
//   BASE=http://localhost:<port> node scripts/pack-wait-drive.mjs
//
// The wallet is a FRESH, NEVER-FUNDED throwaway key (the harness of scripts/pay-usdc-drive.mjs). It signs ONLY an
// EIP-3009 TransferWithAuthorization on USDC's own Base domain, from itself, for exactly the pack's price; anything
// else is refused, so no swap is ever signed here. What the wallet "holds" is told to the page by this script: the
// two balance reads (GET /api/wallet and GET /api/wallet/balances) are answered here, so the drive can say "the USDC
// landed" without a chain. Everything else is the real page and the real server.
//
// Scenes:
//   A  short of USDC       → no signature is asked; the panel offers "Swap … ETH and pay $10"
//   B  one press           → the chat opens with the swap sent, a wait is written, the strip waits, nothing is asked
//   C  the USDC lands      → the wallet is asked exactly once, signs, and the pack lands; the wait is over
//   D  the wallet says no  → nothing is charged, the pay button stays, and neither time nor a reload asks again
//   E  another wallet      → the strip says whose wait it is and asks for nothing; Stop ends it
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9477)
const BASE = process.env.BASE ?? 'http://localhost:4490'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'pack-wait-drive')
const PROFILE = path.join(os.tmpdir(), `pack-wait-drive-profile-${PORT}`)
// Internal-run: the payment row and the grant are stamped internal.
const HDR = { 'x-yf-internal-run': '1' }
const USDC_DOMAIN = { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }
const PACK_ATOMIC = '10000000'
const WAIT_KEY = 'pantessa.pack-wait.v1'

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server running the payment double.')
  process.exit(1)
}

fs.mkdirSync(SHOTS, { recursive: true })
let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} pack wait drive: ${name}${extra ? ` — ${extra}` : ''}`)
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
const chatTurn = []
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
  // The two balance reads are answered here; every other request goes to the server untouched.
  if (d.method === 'Fetch.requestPaused') {
    const url = d.params.request.url
    const body = /\/api\/wallet\/balances\?/.test(url) ? balancesBody(url) : walletBody()
    void send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'cache-control', value: 'no-store' }], body: b64(body) }, d.sessionId)
    return
  }
  if (d.method === 'Network.responseReceived' && /\/api\/x402\/answers/.test(d.params.response.url)) calls.push(d.params.response.status)
  // The chat turn, for the line that says why a run stalled: sent, answered (status), or failed.
  if (d.method === 'Network.requestWillBeSent' && /\/api\/chat$/.test(d.params.request.url)) chatTurn.push(`sent:${d.params.requestId}`)
  if (d.method === 'Network.responseReceived' && /\/api\/chat$/.test(d.params.response.url)) chatTurn.push(`status:${d.params.response.status}`)
  if (d.method === 'Network.loadingFinished' && chatTurn.includes(`sent:${d.params.requestId}`)) chatTurn.push('finished')
  if (d.method === 'Network.loadingFailed' && chatTurn.includes(`sent:${d.params.requestId}`)) chatTurn.push(`failed:${d.params.errorText}`)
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
  ['Fetch.enable', { patterns: [{ urlPattern: '*/api/wallet/balances?*' }, { urlPattern: '*/api/wallet?address=*' }] }],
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
const STRIP = `document.querySelector('[data-pack-wait]')`
const STRIP_STATE = `${STRIP}?.getAttribute('data-pack-wait') ?? null`
const STRIP_NOTE = `${STRIP}?.querySelector('.pricing__usdcnote')?.textContent ?? ''`
const STORED = `(() => { try { return JSON.parse(localStorage.getItem('${WAIT_KEY}') ?? 'null') } catch { return 'unreadable' } })()`
const short = `${account.address.slice(0, 6)}…${account.address.slice(-4)}`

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
  check('A: the swap is the ETH on Ethereum, into USDC on Base', /^Swap 0\.\d+ ETH on Ethereum to USDC on Base$/.test(fundAsk ?? ''), String(fundAsk))
  const fine = await ev(`document.querySelector('[data-fund="swap"] .fundw__fine')?.textContent ?? ''`)
  check('A: the line under it says the payment is a second signature of the wallet\'s own', /your wallet is asked to sign the \$10 payment\. Two signatures, both yours\. Nothing is paid until the second one\.$/.test(fine), fine)
  check('A: nothing is waiting before the press', (await ev(STORED)) === null)
  await ev(`${FUND}.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('pack-wait-A-offer.png')

  // ── B: one press ───────────────────────────────────────────────────────
  await ev(`${FUND}.click()`)
  const inChat = await until(`location.pathname === '/chat' && ${STRIP} ? 1 : null`, 30000)
  check('B: the press opens the chat with the strip above the composer', inChat === 1, String(await ev('location.pathname')))
  const stored = await ev(STORED)
  check('B: a wait was written for this wallet, with the way back and no amount or payee', stored && stored.v === 1 && stored.address === ME && stored.asked === false && stored.done === false && stored.backHref === '/x/kylesamani/SOL' && Object.keys(stored).every((k) => ['v', 'address', 'openedAt', 'asked', 'done', 'backHref', 'backLabel'].includes(k)), JSON.stringify(stored))
  const sent = await until(`[...document.querySelectorAll('main *, [data-chat] *, body *')].some((n) => n.children.length === 0 && n.textContent === ${JSON.stringify(fundAsk)}) ? 1 : null`, 30000)
  check('B: the swap sentence was sent in the chat', sent === 1)
  const waiting = await until(`${STRIP}?.querySelector('[data-pack-wait-held]')?.getAttribute('data-pack-wait-held') === '0.00' ? ${STRIP}.textContent : null`, 20000)
  check('B: the strip says what it is waiting for', (await ev(STRIP_STATE)) === 'waiting' && new RegExp(`${short} holds \\$0\\.00 of USDC on Base so far\\. When \\$10 is there, your wallet is asked to sign the payment for 1,000 answers\\. Nothing is paid until you sign it\\.`).test(waiting ?? ''), String(waiting))
  await sleep(7000)
  check('B: while the USDC is not there the wallet is asked for no payment', !asked.includes('eth_signTypedData_v4') && calls.length <= 1, `asked ${JSON.stringify(asked)} · calls ${JSON.stringify(calls)}`)
  await shot('pack-wait-B-waiting.png')

  // ── C: the USDC lands ──────────────────────────────────────────────────
  // The strip does not wait on the chat's reply to the swap (it can stall), so neither does the drive.
  mode = 'sign'
  calls.length = 0
  asked.length = 0
  usdcOnBase = 10.31
  const paid = await until(`(() => { const t = ${STRIP_NOTE}; return /answers were added/.test(t) ? t : null })()`, 40000)
  check('C: when the USDC lands the wallet is asked exactly once, for the pack', asked.filter((m) => m === 'eth_signTypedData_v4').length === 1 && signedTyped.length === 1 && signedTyped[0].value === PACK_ATOMIC && signedTyped[0].chainId === 8453, `asked ${JSON.stringify(asked)}`)
  check('C: the server asked for payment, then took it', JSON.stringify(calls) === '[402,200]', JSON.stringify(calls))
  check('C: the strip confirms the answers and the wallet', new RegExp(`^1,000 answers were added to ${short}\\.`).test(paid ?? ''), String(paid))
  check('C: the strip reads paid and offers the way back', (await ev(STRIP_STATE)) === 'paid' && (await ev(`${STRIP}?.querySelector('a.pricing__backlink')?.getAttribute('href') ?? null`)) === '/x/kylesamani/SOL')
  const after = await ev(STORED)
  check('C: the wait is over in storage too', after && after.done === true && after.asked === true, JSON.stringify(after))
  await shot('pack-wait-C-paid.png')
  await ev(`${STRIP}.querySelector('[data-pack-wait-stop]').click()`)
  check('C: Close takes the strip and the record away', (await until(`${STRIP} ? null : 1`, 5000)) === 1 && (await ev(STORED)) === null)

  // ── D: the wallet says no ──────────────────────────────────────────────
  mode = 'refuse'
  calls.length = 0
  asked.length = 0
  signedTyped.length = 0
  usdcOnBase = 12
  await ev(`localStorage.setItem('${WAIT_KEY}', JSON.stringify({ v: 1, address: '${ME}', openedAt: Date.now(), asked: false, done: false }))`)
  await goto(`${BASE}/chat`)
  const no = await until(`(${STRIP_NOTE}) || null`, 40000)
  check('D: a "no" in the wallet says nothing was charged', no === 'You did not sign, so nothing was charged.', String(no))
  check('D: the pay button stays in the strip', (await until(`${STRIP}?.querySelector('button[data-pay-token="USDC"]') && !${STRIP}.querySelector('button[data-pay-token="USDC"]').disabled ? 1 : null`, 5000)) === 1)
  await sleep(8000)
  check('D: time does not ask again', asked.filter((m) => m === 'eth_signTypedData_v4').length === 1, JSON.stringify(asked))
  await goto(`${BASE}/chat`)
  await until(`${STRIP}?.querySelector('button[data-pay-token="USDC"]') ? 1 : null`, 30000)
  await sleep(8000)
  check('D: a reload does not ask again, and the button is there to press', asked.filter((m) => m === 'eth_signTypedData_v4').length === 1 && (await ev(`${STRIP}?.getAttribute('data-pack-wait-asked')`)) === '1' && (await ev(STRIP_STATE)) === 'landed', `asked ${JSON.stringify(asked)} · ${await ev(STRIP_STATE)}`)
  check('D: nothing was settled', !calls.includes(200), JSON.stringify(calls))
  await shot('pack-wait-D-said-no.png')

  // ── E: another wallet's wait ───────────────────────────────────────────
  asked.length = 0
  const other = '0x00000000000000000000000000000000000000aa'
  await ev(`localStorage.setItem('${WAIT_KEY}', JSON.stringify({ v: 1, address: '${other}', openedAt: Date.now(), asked: false, done: false }))`)
  await goto(`${BASE}/chat`)
  const whose = await until(`${STRIP_STATE} === 'other-wallet' ? ${STRIP}.textContent : null`, 30000)
  await sleep(7000)
  check('E: a wait for another wallet names it and asks this one for nothing', /This is waiting on 0x0000…00aa\. Connect that wallet to finish/.test(whose ?? '') && asked.length === 0, `${whose} · asked ${JSON.stringify(asked)}`)
  await ev(`${STRIP}.querySelector('[data-pack-wait-stop]').click()`)
  check('E: Stop ends the wait', (await until(`${STRIP} ? null : 1`, 5000)) === 1 && (await ev(STORED)) === null)
  // A record that is not a wait draws nothing.
  await ev(`localStorage.setItem('${WAIT_KEY}', JSON.stringify({ v: 1, address: 'not-a-wallet', openedAt: Date.now() }))`)
  await goto(`${BASE}/chat`)
  await sleep(4000)
  check('E: a record that is not a wait draws nothing', (await ev(`${STRIP} ? 'strip' : 'none'`)) === 'none')
  check('no page exceptions', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
} finally {
  ws.close()
  chrome.kill()
  await new Promise((r) => chrome.once('exit', r))
  fs.rmSync(PROFILE, { recursive: true, force: true })
}
console.log(`\n   the chat's own reply to the swap sentence (not a check, it can stall): ${chatTurn.map((t) => t.replace(/^sent:.*/, 'sent')).join(' → ') || 'never sent'}`)
console.log(`\n   wallet for cleanup: ${ME}`)
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
