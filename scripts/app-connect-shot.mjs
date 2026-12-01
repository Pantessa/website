// THE IPHONE CONNECT PAGES, SEEN (squad ios-connect, 2026-11-30): headless
// Chrome over CDP opens /app/connect or /app/pair signed out or signed in,
// presses what it is told to with a real mouse, and saves a screenshot. The
// sign-in is the harness's (scripts/apps-page-shot.mjs): the .env.local
// burner's SIWE cookie plus a watch-only wallet on the same address. A
// watch-only wallet cannot sign: nothing here can move money.
//
//   BASE=http://localhost:4920 node scripts/app-connect-shot.mjs --path=/app/pair --w=390 --h=844 \
//     --theme=dark --out=/abs/dir --name=web-pair-390-dark --port=9620
//
//   --signed-out            no session, no wallet
//   --click=a,b             press each selector's centre in turn (real mouse events)
//   --mock='<url part>=<status>:<json>'   answer matching requests ourselves (repeatable);
//                           prefix the url part with a method, e.g. 'POST /api/app/pair=500:{}'
//   --pair                  after load, read the code on the page and pair a phone with it
//                           (POST /api/app/token, deviceName "QA iPhone"), then wait for the page
//   --wait=4000 --settle=1500   ms after load, ms after the clicks
//   --full                  the whole document
//   --ua=iphone             iPhone Safari's user agent (what iOS's sign-in sheet,
//                           ASWebAuthenticationSession, sends); any other value is used as the UA
// Prints one JSON line: state, texts it found, overflow, small targets, console errors.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'

const args = process.argv.slice(2)
const flag = (k, d) => {
  const hit = args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`))
  if (!hit) return d
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const flags = (k) => args.filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3))
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BASE = process.env.BASE ?? 'http://localhost:4920'
const PORT = Number(flag('port', 9620))
const W = Number(flag('w', 390))
const H = Number(flag('h', 844))
const PATHNAME = String(flag('path', '/app/pair'))
const OUT = flag('out')
const NAME = String(flag('name', 'shot'))
const WAIT = Number(flag('wait', 4000))
const SETTLE = Number(flag('settle', 1500))
const HDR = { 'x-yf-internal-run': '1' }
const IPHONE_SAFARI_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
if (!OUT || OUT === true) {
  console.error('app-connect-shot: --out=/absolute/dir is required')
  process.exit(2)
}
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function burnerKey() {
  const env = fs.readFileSync('.env.local', 'utf8')
  const pk = (env.match(/^PRIVATE_KEY=(.*)$/m)?.[1] ?? '').trim().replace(/^"|"$/g, '')
  if (!pk) throw new Error('no PRIVATE_KEY in .env.local')
  return pk.startsWith('0x') ? pk : `0x${pk}`
}
function cookie(res, name) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = c.match(new RegExp(`^${name}=([^;]+)`))
    if (m) return m[1]
  }
  return null
}
async function signIn(account) {
  const n = await fetch(`${BASE}/api/auth/nonce`, { headers: HDR })
  const nonceCookie = cookie(n, 'yf_siwe_nonce')
  const { nonce } = await n.json()
  const message = createSiweMessage({ address: account.address, chainId: 8453, domain: new URL(BASE).host, nonce, uri: BASE, version: '1' })
  const signature = await account.signMessage({ message })
  const v = await fetch(`${BASE}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...HDR, ...(nonceCookie ? { cookie: `yf_siwe_nonce=${nonceCookie}` } : {}) },
    body: JSON.stringify({ message, signature }),
  })
  const session = cookie(v, 'yf_session')
  if (!session) throw new Error(`SIWE sign-in failed (${v.status})`)
  return session
}
const mockWallet = (addr) => `(() => { const ADDR='${addr}'; const provider={request:async({method})=>{ if(method==='eth_accounts'||method==='eth_requestAccounts')return[ADDR]; if(method==='eth_chainId')return'0x2105'; if(method==='wallet_switchEthereumChain')return null; throw new Error('unsupported: '+method)}, on:()=>{}, removeListener:()=>{} };
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000001',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
  const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail})); window.addEventListener('eip6963:requestProvider',announce); announce();
  try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{} })()`

let address = null
let session = null
if (!flag('signed-out')) {
  const account = privateKeyToAccount(burnerKey())
  address = account.address
  session = await signIn(account)
}
const mocks = flags('mock').map((m) => {
  const eq = m.indexOf('=')
  let key = m.slice(0, eq)
  let method = null
  const sp = key.match(/^(GET|POST|DELETE) (.*)$/)
  if (sp) [method, key] = [sp[1], sp[2]]
  const rest = m.slice(eq + 1)
  const colon = rest.indexOf(':')
  return { key, method, status: Number(rest.slice(0, colon)), body: rest.slice(colon + 1) }
})

const PROFILE = path.join(os.tmpdir(), `claude-app-connect-shot-${PORT}`)
fs.rmSync(PROFILE, { recursive: true, force: true })
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })
let code = 0
try {
  let v = null
  for (let i = 0; i < 60 && !v; i++) {
    try {
      v = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
    } catch {
      await sleep(200)
    }
  }
  if (!v) throw new Error('chrome did not start')
  const ws = new WebSocket(v.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const pending = new Map()
  const events = []
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const i = ++id
      pending.set(i, res)
      ws.send(JSON.stringify({ id: i, method, params, sessionId }))
    })
  const mocked = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
      return
    }
    if (d.method === 'Fetch.requestPaused') {
      const { requestId, request } = d.params
      const hit = mocks.find((k) => request.url.includes(k.key) && (!k.method || k.method === request.method))
      if (hit) {
        mocked.push(`${request.method} ${new URL(request.url).pathname} → ${hit.status}`)
        void send('Fetch.fulfillRequest', { requestId, responseCode: hit.status, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(hit.body).toString('base64') }, d.sessionId)
      } else {
        // Our own requests carry the internal-run mark; nobody else's do (a
        // custom header on a font or a provider call fails its CORS preflight).
        const headers = Object.entries({ ...request.headers, ...HDR }).map(([name, value]) => ({ name, value: String(value) }))
        void send('Fetch.continueRequest', { requestId, headers }, d.sessionId)
      }
      return
    }
    events.push(d)
  }
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
  const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
  const S = (method, params = {}) => send(method, params, sessionId)
  await S('Page.enable')
  await S('Runtime.enable')
  await S('Log.enable')
  await S('Network.enable')
  await S('Fetch.enable', { patterns: [{ urlPattern: `${BASE}/*` }] })
  if (session) await S('Network.setCookie', { name: 'yf_session', value: session, url: BASE })
  if (address) await S('Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(address) })
  const ua = flag('ua')
  if (ua && ua !== true) await S('Emulation.setUserAgentOverride', { userAgent: ua === 'iphone' ? IPHONE_SAFARI_UA : String(ua), platform: 'iPhone' })
  await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: Number(flag('dpr', 2)), mobile: W < 768 })
  if (W < 768) await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await S('Emulation.setFocusEmulationEnabled', { enabled: true })
  const theme = flag('theme')
  if (theme === 'dark' || theme === 'light') await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  const ev = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.result?.result?.value
  }
  await S('Page.navigate', { url: `${BASE}${PATHNAME}` })
  await sleep(WAIT)

  let paired = null
  if (flag('pair')) {
    const shown = await ev(`document.querySelector('[data-appc-code]')?.textContent ?? null`)
    if (!shown) paired = 'no code on the page'
    else {
      const res = await fetch(`${BASE}/api/app/token`, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify({ pairCode: shown, deviceName: 'QA iPhone' }) })
      paired = `token ${res.status}`
      await sleep(3500)
    }
  }
  const presses = []
  const click = flag('click')
  if (click && click !== true) {
    for (const sel of click.split(',')) {
      const at = JSON.parse(
        (await ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'null'; b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const h = document.elementFromPoint(x, y); const act = h && h.closest('button, a'); return JSON.stringify({ x, y, hit: act ? (act.textContent || '').trim().slice(0, 40) : null }) })()`)) ?? 'null',
      )
      if (!at) presses.push(`${sel}: NO ELEMENT`)
      else {
        presses.push(`${sel}: ${at.hit === null ? 'NOTHING CLICKABLE' : `"${at.hit}"`}`)
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
          await S('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
      }
      await sleep(SETTLE)
    }
  }

  const m = JSON.parse(
    await ev(`JSON.stringify((() => {
      const t = (sel) => document.querySelector(sel)?.textContent?.trim() ?? null
      const small = innerWidth < 768 ? [...document.querySelectorAll('main a, main button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && Math.min(r.width, r.height) < 44 && getComputedStyle(e).display !== 'inline' }).map((e) => (e.textContent || '').trim().slice(0, 30) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)) : []
      const qr = document.querySelector('[data-appc-qr]')
      return {
        url: location.pathname + location.search,
        theme: document.documentElement.dataset.theme,
        states: [...document.querySelectorAll('[data-appc-state]')].map((e) => e.getAttribute('data-appc-state')),
        title: t('.appc-title'),
        code: t('[data-appc-code]'),
        returnHref: document.querySelector('[data-appc-return]')?.getAttribute('href')?.replace(/code=[0-9a-f]+/, 'code=<hex>') ?? null,
        alerts: [...document.querySelectorAll('.appc-alert')].map((e) => e.textContent),
        devices: document.querySelector('[data-appc-devices]')?.getAttribute('data-appc-devices') ?? null,
        rows: [...document.querySelectorAll('.appc-row__name')].map((e) => e.textContent),
        qr: qr ? { w: Math.round(qr.getBoundingClientRect().width), bg: getComputedStyle(qr).backgroundColor, drawn: !!qr.querySelector('svg') } : null,
        nav: !!document.querySelector('header.nav, nav.nav, .nav__tab'),
        robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
        door: !!document.querySelector('[data-sheet="door"]'),
        // What a person can press on this screen without scrolling: each
        // visible button's words, its top/bottom, and whether it is fully in view.
        buttons: [...document.querySelectorAll('[data-sheet="door"] button, [data-sheet="door"] input, main button, main a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.classList.contains('ca__backdrop') }).map((e) => { const r = e.getBoundingClientRect(); return ((e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').trim().slice(0, 28)) + ' @' + Math.round(r.top) + '-' + Math.round(r.bottom) + (r.bottom <= innerHeight ? '' : ' BELOW') + (document.activeElement === e ? ' FOCUSED' : '') + (e.disabled ? ' DISABLED' : '') }),
        viewportH: innerHeight,
        overflowX: document.documentElement.scrollWidth > innerWidth,
        docHeight: document.documentElement.scrollHeight,
        smallTargets: small,
      }
    })())`),
  )
  const errors = events
    .filter((e) => e.sessionId === sessionId)
    .flatMap((e) => {
      if (e.method === 'Runtime.exceptionThrown') return [e.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? e.params.exceptionDetails?.text]
      if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') return [e.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)]
      if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') return [`${e.params.entry.text} ${e.params.entry.url ?? ''}`.slice(0, 300)]
      return []
    })
  // Not this page's: Vercel's analytics script (only exists on Vercel), and
  // providers that allow pantessa.com but not localhost (Coinbase, WalletConnect).
  const foreign = (t) => /_vercel\/insights|api\.cdp\.coinbase\.com|web3modal\.org|walletconnect|cca-lite/.test(t)
  const thirdParty = errors.filter(foreign).length
  const own = errors.filter((t) => !foreign(t))
  const file = path.join(OUT, `${NAME}.png`)
  let shotParams = { format: 'png' }
  if (flag('full')) shotParams = { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: m.docHeight, scale: 1 } }
  const shot = await S('Page.captureScreenshot', shotParams)
  fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'))
  console.log(JSON.stringify({ file, w: W, ...m, paired, presses, mocked: [...new Set(mocked)], errors: own, thirdPartyNoise: thirdParty }))
  if (own.length || m.overflowX) code = 1
  ws.close()
} finally {
  chrome.kill()
  await new Promise((r) => chrome.once('exit', r))
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // Chrome was still letting go of its profile: the next run clears it
  }
}
process.exit(code)
