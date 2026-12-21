// A payout change that is WAITING, seen and cancelled in a real browser (lib/checkout/change-spec, 2026-12-21).
//
// A signed-in owner whose store has a paid order and a payout change waiting on it opens /dashboard/checkout: the
// banner names the address the store pays now, the one it would change to and when; the settings say the next change
// would wait too. Then the email's link is opened with NO sign-in (a fresh page with no cookie and no wallet): the
// secret leaves the address bar, the change is shown, one press cancels it, and the same link a second time no longer
// works. Then a second waiting change is cancelled with one press on the dashboard. Once at 390 wide and once at 1440.
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 npx next start -p <port>
//   BASE=http://localhost:<port> [CDP_PORT=9655] [SHOTS=<dir>] node scripts/checkout-change-drive.mjs
//
// No money anywhere: the owner is an address nobody holds a key to (a session cookie is minted for it on the TEST
// database), the mock wallet signs NOTHING, the store's one paid order is a row the seed wrote. Every press is a real
// mouse event at the element's centre after checking it is the element on top there. Every request the page makes
// carries `x-yf-internal-run: 1`, and everything made is removed at the end (scripts/checkout-change-drive-seed.ts).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9655)
const BASE = process.env.BASE ?? 'http://localhost:4845'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'checkout-change-drive')
const PROFILE = path.join(os.tmpdir(), `checkout-change-drive-profile-${PORT}`)
const HDR = { 'x-yf-internal-run': '1' }
const WIDTHS = (process.env.WIDTHS ?? '390,1440').split(',').map(Number)

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server.')
  process.exit(1)
}
fs.mkdirSync(SHOTS, { recursive: true })

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} change drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/checkout-change-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// A wallet that is connected as the owner and signs nothing at all.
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
      window.__asked=(window.__asked||[]).concat(method);
      const e=new Error('User rejected the request.'); e.code=4001; throw e;
    },
    on:(ev,fn)=>{(listeners[ev]=listeners[ev]||[]).push(fn)},
    removeListener:(ev,fn)=>{listeners[ev]=(listeners[ev]||[]).filter((f)=>f!==fn)},
  };
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000046',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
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
/** Every URL the browser asked a server for, so the drive can show the cancel secret was in none of them. */
const asked = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
    return
  }
  if (d.method === 'Runtime.exceptionThrown') pageErrors.push((d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 200))
  if (d.method === 'Network.requestWillBeSent') asked.push(`${d.params.request.url} ${JSON.stringify(d.params.request.headers?.Referer ?? d.params.request.headers?.referer ?? '')}`)
}
const send = (method, params = {}, sessionId) =>
  new Promise((res) => {
    const i = ++seq
    pending.set(i, res)
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })

const owners = []
let sessionId = null
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }, sessionId)).result?.result?.value
const until = async (expr, ms = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const val = await ev(expr).catch(() => null)
    if (val) return val
    await sleep(250)
  }
  return null
}
const Q = (sel) => `document.querySelector(${JSON.stringify(sel)})`
/** A real press: mouse events at the element's centre, only if the element is what is on top there. */
const press = async (sel) => {
  const at = await ev(`(() => { const el = ${Q(sel)}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === el || el.contains(top)), disabled: !!el.disabled } })()`)
  if (!at || !at.hit || at.disabled) return false
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId)
  return true
}
const type = async (sel, text) => {
  if (!(await press(sel))) return false
  await send('Input.insertText', { text }, sessionId)
  await sleep(150)
  return (await ev(`${Q(sel)}.value`)) === text
}
const sideways = (root) => ev(`(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, over: [...document.querySelectorAll('${root} *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 }).length }))()`)
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
  const file = path.join(SHOTS, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  console.log(`   shot ${file}`)
}
const open = async (width, { owner, cookie } = {}) => {
  const height = width < 600 ? 844 : 900
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId
  for (const [m, p] of [
    ['Page.enable', {}],
    ['Runtime.enable', {}],
    ['Network.enable', {}],
    ['Network.setExtraHTTPHeaders', { headers: HDR }],
    ...(owner ? [['Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(owner) }], ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }]] : []),
    ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
    ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
    ['Emulation.setFocusEmulationEnabled', { enabled: true }],
  ]) await send(m, p, sessionId)
  if (cookie) await send('Network.setCookie', { name: 'yf_session', value: cookie, url: BASE }, sessionId)
  else await send('Network.clearBrowserCookies', {}, sessionId)
  return targetId
}
const PENDING = `${Q('[data-cko-payout-pending]')}`
const STATE = `document.querySelector('[data-cko-change]')?.getAttribute('data-cko-change')`

async function run(width) {
  const W = `${width}`
  const seed = seedRun('--make')
  owners.push(seed.owner)
  console.log(`── ${W} wide · owner ${seed.owner} (a store with a paid order and a change waiting)`)

  // ── 1. The dashboard shows the waiting change ────────────────────────
  let tab = await open(width, seed)
  await send('Page.navigate', { url: `${BASE}/dashboard/checkout` }, sessionId)
  const banner = await until(`${PENDING} ? ${PENDING}.innerText : null`, 40000)
  check(`${W}: the store's page opens with the waiting change at the top: what it pays now, what it would change to, and when`, !!banner && String(banner).toLowerCase().includes(seed.pays) && String(banner).toLowerCase().includes(seed.to) && /Takes effect/i.test(String(banner)) && (await ev(`${Q('[data-cko-payout-pending-when]')}.innerText.length > 8`)), String(banner).slice(0, 80))
  check(`${W}: it says honestly whether an email went out (none here: this owner has no email on file)`, /No email about it was sent/.test(String(banner)))
  check(`${W}: the settings still show the address the store pays NOW, with a line about the one waiting`, String(await ev(`${Q('[data-cko-payout-now]')}?.innerText`)).toLowerCase() === seed.pays && /is waiting/.test(String(await ev(`${Q('[data-cko-payout-waiting]')}?.innerText`))))
  const side = await sideways('.ckd')
  check(`${W}: nothing on the page runs off sideways`, side.sw <= side.iw + 1 && side.over === 0, JSON.stringify(side))
  await ev(`${PENDING}.scrollIntoView({ block: 'start' })`)
  await sleep(200)
  await shot(`change-${W}-01-banner`)

  // ── 2. A new change would wait too, and the card says so before the wallet is asked ──
  check(`${W}: "Change address" takes a real press`, await press('[data-cko-payout-open]'))
  check(`${W}: typed a new address`, await type('#cko-payout', `0x${'ab'.repeat(20)}`))
  check(`${W}: "Check the address" takes a real press`, await press('[data-cko-payout-next]'))
  const card = await until(`${Q('[data-cko-payout-confirm]')} ? ${Q('[data-cko-payout-confirm]')}.innerText : null`, 10000)
  check(`${W}: the confirm card says the change waits 24 hours and can be cancelled, before anything is signed`, (await ev(`${Q('[data-cko-payout-held]')}?.getAttribute('data-cko-payout-held')`)) === 'yes' && /waits 24 hours/.test(String(card)) && /cancels the change/.test(String(card)), String(card).slice(0, 80))
  await shot(`change-${W}-02-confirm`)
  check(`${W}: the mock wallet was asked to sign nothing`, ((await ev('window.__asked || []')) ?? []).length === 0)
  await send('Target.closeTarget', { targetId: tab })

  // ── 3. The email's link, with no sign-in and no wallet ───────────────
  asked.length = 0
  tab = await open(width)
  await send('Page.navigate', { url: `${BASE}/checkout/change#${seed.token}` }, sessionId)
  const ready = await until(`${STATE} === 'ready' ? 1 : null`, 30000)
  check(`${W}: the link opens with no session and shows the store and both addresses`, ready === 1 && String(await ev(`${Q('[data-cko-change-from]')}?.innerText`)).toLowerCase() === seed.pays && String(await ev(`${Q('[data-cko-change-to]')}?.innerText`)).toLowerCase() === seed.to && (await ev(`${Q('[data-cko-change-store]')}?.innerText`)) === 'Casa da Espera', String(await ev(STATE)))
  check(`${W}: the secret is gone from the address bar`, (await ev('location.href')) === `${BASE}/checkout/change`)
  const side2 = await sideways('.ckx')
  check(`${W}: nothing on the cancel page runs off sideways`, side2.sw <= side2.iw + 1 && side2.over === 0, JSON.stringify(side2))
  await shot(`change-${W}-03-link`)
  check(`${W}: "Cancel this change" takes a real press`, await press('[data-cko-change-cancel]'))
  const done = await until(`${STATE} === 'done' ? 1 : null`, 15000)
  check(`${W}: the change is cancelled and the page says which address the store keeps`, done === 1 && String(await ev(`${Q('[data-cko-change-keeps]')}?.innerText`)).toLowerCase() === seed.pays, String(await ev(STATE)))
  await shot(`change-${W}-04-cancelled`)
  check(`${W}: the secret was in no URL and no referrer the browser sent to a server`, asked.length > 0 && !asked.some((u) => u.includes(seed.token) || u.includes(seed.token.slice(3))), `${asked.length} requests`)
  // The same link again, in this same tab (the browser treats it as a move within the page) and then loaded afresh.
  await send('Page.navigate', { url: `${BASE}/checkout/change#${seed.token}` }, sessionId)
  const gone = await until(`${STATE} === 'gone' ? 1 : null`, 15000)
  check(`${W}: the same link a second time no longer works (single-use), and its secret leaves the address bar again`, gone === 1 && (await ev('location.href')) === `${BASE}/checkout/change`, String(await ev(STATE)))
  await send('Page.navigate', { url: 'about:blank' }, sessionId)
  await send('Page.navigate', { url: `${BASE}/checkout/change#${seed.token}` }, sessionId)
  check(`${W}: loaded afresh it no longer works either`, (await until(`${STATE} === 'gone' ? 1 : null`, 15000)) === 1, String(await ev(STATE)))
  await send('Page.navigate', { url: `${BASE}/checkout/change` }, sessionId)
  check(`${W}: the page with no secret says the link is not complete`, (await until(`${STATE} === 'none' ? 1 : null`, 15000)) === 1)
  await send('Target.closeTarget', { targetId: tab })
  const rows1 = seedRun('--rows', seed.owner)
  check(`${W}: on the record the change is cancelled by email, and the store still pays the old address`, rows1.pays === seed.pays && rows1.changes.length === 1 && rows1.changes[0].status === 'cancelled' && rows1.changes[0].cancelled_via === 'email', JSON.stringify(rows1.changes))

  // ── 4. A second waiting change, cancelled with one press on the dashboard ──
  const second = seedRun('--hold', seed.owner)
  tab = await open(width, seed)
  await send('Page.navigate', { url: `${BASE}/dashboard/checkout` }, sessionId)
  const banner2 = await until(`${PENDING} ? ${PENDING}.innerText : null`, 40000)
  check(`${W}: the second waiting change is on the store's page`, String(banner2).toLowerCase().includes(second.to))
  check(`${W}: "Cancel the change" takes a real press`, await press('[data-cko-payout-cancel]'))
  const cleared = await until(`${PENDING} ? null : (${Q('[data-cko-page]')}?.getAttribute('data-cko-page') === 'store' ? 1 : null)`, 15000)
  check(`${W}: one press and the banner is gone; the settings show the same address and no waiting line`, cleared === 1 && String(await ev(`${Q('[data-cko-payout-now]')}?.innerText`)).toLowerCase() === seed.pays && !(await ev(`!!${Q('[data-cko-payout-waiting]')}`)))
  await shot(`change-${W}-05-after-press`)
  const rows2 = seedRun('--rows', seed.owner)
  check(`${W}: on the record the second change is cancelled from the dashboard, and the store still pays the old address`, rows2.pays === seed.pays && rows2.changes[1]?.status === 'cancelled' && rows2.changes[1]?.cancelled_via === 'dashboard', JSON.stringify(rows2.changes))
  check(`${W}: the mock wallet was asked to sign nothing`, ((await ev('window.__asked || []')) ?? []).length === 0)
  await send('Target.closeTarget', { targetId: tab })
}

try {
  for (const w of WIDTHS) await run(w)
  check('no page error in any run', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
} catch (e) {
  check('the drive ran to the end', false, String(e?.stack ?? e).slice(0, 400))
} finally {
  for (const o of owners) {
    try {
      console.log(`   clean ${JSON.stringify(seedRun('--clean', o))}`)
    } catch (e) {
      console.log(`   ❌ clean failed for ${o}: ${String(e).slice(0, 200)}`)
      fail++
    }
  }
  ws.close()
  chrome.kill()
}
console.log(`\nchange drive: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
