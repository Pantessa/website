// WHERE A BUY FROM THE ASSET PAGE LANDS, driven in a real browser (2026-12-09).
// Nate, pressing the picture's buy on /t/ANT: "The app currently goes from the
// asset page to buy to the jobs page, should it not go to the app page?"
//
// The press did land on the apps page (the 2026-12-04 arrival rule). Then the
// reply compiled a JOB, and a turn that births a job flipped the rail to
// Jobs. Since the apps page (2026-11-17) the lit APPS tab is the place the
// page and its docked chat live in, so that flip took the visitor off the
// page their buy had just opened on (lib/apps-page railTabAfterJob).
//
// Headless Chrome over CDP (Node's own WebSocket, no Playwright on this Mac),
// signed in the way the harness signs in (the .env.local burner's SIWE cookie
// + a watch-only EIP-6963 wallet on the same address). By default every
// `POST /api/chat` is CAUGHT AND ANSWERED BY THE DRIVE with a reply that
// carries a job id, so no turn reaches the server and nothing can spend:
//
//   1. /t/<SYM>, the order ticket's Buy → the bare /chat, ONE turn with the
//      button's sentence and the venue's app on; the reply compiles a job and
//      the page is STILL the apps view: APPS lit in the rail, the page beside
//      the chat with the venue's app on it, the dock open, the job's card in
//      the dock
//   2. /t/<SYM>, the "ways to act" picture's lead button → the same landing
//   3. a job compiled from the FULL-WIDTH conversation (the CHATS tab) still
//      turns the drawer to Jobs: the conversation does not move there
//   4. no page exceptions
//
// --real lets the turn through to the server instead (a real compile on the
// burner: built, never signed; the picture's job is canceled from its own
// card after the shot). --shot=/abs/x.png writes the ticket's landing there
// and the picture's to x-ways.png. A watch-only wallet cannot sign: nothing
// here can send a transaction.
//
// Usage: BASE=http://localhost:4530 node scripts/buy-landing-drive.mjs [--sym=ANT --venue=robinhood] [--usd=5] [--real] [--shot=/abs/landing.png] [--w=1440 --h=900]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'

const args = process.argv.slice(2)
const flag = (k, d) => {
  const hit = args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`))
  if (!hit) return d
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9457)
const BASE = process.env.BASE ?? 'http://localhost:4530'
const PROFILE = `/tmp/claude-buy-landing-drive-${PORT}`
const HDR = { 'x-yf-internal-run': '1' }
const SYM = String(flag('sym', 'ANT')).toUpperCase()
const REAL = flag('real', false) === true
const SHOT = flag('shot', '')
const W = Number(flag('w', 1440))
const H = Number(flag('h', 900))
// The app of the venue the symbol trades on (ANT is a Robinhood Chain listing).
const VENUE = new RegExp(String(flag('venue', 'robinhood')), 'i')
// --usd=N sizes the picture's buy (its "other" field) before the press.
const USD = Number(flag('usd', 0)) || 0
const DRIVE_JOB = 'drive-job-0000'

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} buy landing: ${name}${extra && !ok ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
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
// Watch-only: it answers who and where, and refuses everything that signs.
const mockWallet = (addr) => `(() => { const ADDR='${addr}'; const provider={request:async({method})=>{ if(method==='eth_accounts'||method==='eth_requestAccounts')return[ADDR]; if(method==='eth_chainId')return'0x2105'; if(method==='wallet_switchEthereumChain')return null; if(method==='wallet_getPermissions'||method==='wallet_requestPermissions')return[{parentCapability:'eth_accounts'}]; throw Object.assign(new Error('watch-only wallet: '+method),{code:4200}) },on:()=>{},removeListener:()=>{}};
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000001',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
  const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail})); window.addEventListener('eip6963:requestProvider',announce); announce();
  try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{} })()`

for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: HDR })).status < 500) break
  } catch {
    /* not up yet */
  }
  await sleep(500)
}
const account = privateKeyToAccount(burnerKey())
const session = await signIn(account)
console.log(`signed in as ${account.address.slice(0, 6)}…${account.address.slice(-4)} on ${BASE}${REAL ? ' (REAL turns: built on the server, never signed)' : ''}`)

// The burner's saved apps are whatever the last run on this database left.
// Start every door from a set WITHOUT the venue's app, so "the venue's app is
// on the page" proves the buy turned it on and it stayed on.
async function resetSavedApps() {
  const rows = await (await fetch(`${BASE}/api/servers`, { headers: HDR })).json()
  const ids = (Array.isArray(rows) ? rows : []).filter((r) => ['uniswap-free', 'snapshot-free', 'hyperliquid-free'].includes(r.slug) && !VENUE.test(r.slug)).map((r) => r.id)
  const res = await fetch(`${BASE}/api/working-set`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: `yf_session=${session}`, ...HDR }, body: JSON.stringify({ serviceIds: ids }) })
  if (!res.ok || ids.length === 0) throw new Error(`could not reset the burner's saved apps (${res.status}, ${ids.length} ids)`)
}

fs.rmSync(PROFILE, { recursive: true, force: true })
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })
async function version() {
  for (let i = 0; i < 50; i++) {
    try {
      return await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
    } catch {
      await sleep(200)
    }
  }
  throw new Error('chrome did not start')
}
const v = await version()
const ws = new WebSocket(v.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
const events = []
const chatPosts = new Map() // sessionId → [{ message, slugs }]
const send = (method, params = {}, sessionId) =>
  new Promise((res) => {
    const i = ++id
    pending.set(i, res)
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
const json = (body, code = 200) => ({ responseCode: code, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') })
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
    return
  }
  if (d.method === 'Fetch.requestPaused') {
    const req = d.params.request
    const requestId = d.params.requestId
    if (/\/api\/jobs\//.test(req.url)) {
      // The drive's own job has no row: the card says so and stops polling.
      void send('Fetch.fulfillRequest', { requestId, ...json({ error: 'not found' }, 404) }, d.sessionId)
      return
    }
    let body = {}
    try {
      body = JSON.parse(req.postData ?? '{}')
    } catch {
      /* recorded as empty */
    }
    const rows = Array.isArray(body.activeServers) ? body.activeServers : []
    const list = chatPosts.get(d.sessionId) ?? []
    list.push({ message: body.message, slugs: rows.map((r) => r.slug) })
    chatPosts.set(d.sessionId, list)
    if (REAL) void send('Fetch.continueRequest', { requestId }, d.sessionId)
    else void send('Fetch.fulfillRequest', { requestId, ...json({ reply: 'Job compiled by the drive: this turn never reached the server.', jobId: DRIVE_JOB }) }, d.sessionId)
    return
  }
  events.push(d)
}

async function tab() {
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
  const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
  await send('Page.enable', {}, sessionId)
  await send('Runtime.enable', {}, sessionId)
  await send('Network.enable', {}, sessionId)
  await send('Network.setExtraHTTPHeaders', { headers: HDR }, sessionId)
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/chat', requestStage: 'Request' }, ...(REAL ? [] : [{ urlPattern: `*/api/jobs/${DRIVE_JOB}*`, requestStage: 'Request' }])] }, sessionId)
  await send('Network.setCookie', { name: 'yf_session', value: session, url: BASE }, sessionId)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(account.address) }, sessionId)
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sessionId)
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)
  const ev = async (s) => {
    const r = await send('Runtime.evaluate', { expression: s, returnByValue: true, awaitPromise: true }, sessionId)
    return r.result?.result?.value
  }
  const go = async (path) => {
    await send('Page.navigate', { url: `${BASE}${path}` }, sessionId)
    await sleep(600)
  }
  const until = async (expr, ms = 25000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      const val = await ev(expr).catch(() => null)
      if (val) return val
      await sleep(250)
    }
    return null
  }
  // A press the way a mouse makes it (hit-tested): `element.click()` skips
  // hit-testing and proves nothing about a press. Returns false when the
  // point belongs to something else (a cover over the button).
  const press = async (sel) => {
    const box = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, own: !!hit && (hit === el || el.contains(hit)) } })()`)
    if (!box || !box.own) return false
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId)
    return true
  }
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  }
  const type = async (text) => send('Input.insertText', { text }, sessionId)
  const enter = async () => {
    const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r' }, sessionId)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId)
  }
  const posts = () => chatPosts.get(sessionId) ?? []
  const fired = async (n = 1, ms = 25000) => {
    const end = Date.now() + ms
    while (Date.now() < end && posts().length < n) await sleep(250)
    return posts()
  }
  const errors = () => events.filter((e) => e.sessionId === sessionId && e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text)
  return { ev, go, until, press, shot, type, enter, posts, fired, errors }
}

const here = `location.pathname + location.search`
const walletHere = `!/Sign in\\b|Connect\\b/.test(document.querySelector('.mkt-frame__acct')?.textContent ?? 'Sign in')`
// What the page is, read from the DOM alone: the rail's lit tab, the apps
// page beside the chat, the dock, and where the job's card sits.
const LANDING = `(() => {
  const lit = [...document.querySelectorAll('button[aria-pressed="true"][aria-label]')].filter((b) => b.offsetParent !== null).map((b) => b.getAttribute('aria-label')).filter((l) => /^[A-Z]+$/.test(l ?? ''))
  const dock = document.querySelector('.apg-dock')
  const job = [...document.querySelectorAll('.apg-dock p, .apg-dock div, .apg-dock span')].some((n) => /Job not found\\.|needs your signature|Loading job/.test(n.textContent ?? ''))
  return JSON.stringify({ path: location.pathname + location.search, lit: [...new Set(lit)], appsView: document.querySelector('main')?.hasAttribute('data-apps-view') ?? false, marks: [...document.querySelectorAll('[data-apps-mark]')].map((m) => m.getAttribute('data-apps-mark')), page: !!document.querySelector('[data-apps-page]'), dock: dock ? dock.getAttribute('data-chat-dock') : null, jobInDock: job })
})()`
const TICKET = '.mkt-railticket .mkt-ticket__send[data-ask]'
const WAY = `.wta button[data-ask][data-side="buy"], .wta button[data-ask]`

const landsOnApp = async (t, name, sel) => {
  const ask = await t.until(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); return b && !b.disabled ? b.getAttribute('data-ask') : null })()`, 30000)
  await t.until(walletHere, 15000)
  check(`${name} on /t/${SYM} offers a buy`, typeof ask === 'string' && /buy/i.test(ask), String(ask))
  if (typeof ask !== 'string') return null
  const pressed = await t.press(sel)
  check(`${name}: the button takes a real press (nothing lies over it)`, pressed === true)
  const landed = await t.until(`location.pathname === '/chat' ? (${here}) : null`, 15000)
  check(`${name}: the press lands on the bare /chat (the app), never a ?prompt= URL`, landed === '/chat', String(landed ?? (await t.ev(here))))
  const posts = await t.fired(1)
  check(`${name}: ONE turn fires there with the button's sentence, unprompted`, posts.length === 1 && posts[0].message === ask, JSON.stringify(posts.map((p) => p.message)))
  check(`${name}: …with the venue's app ON in the set the turn carries`, posts[0]?.slugs.some((x) => VENUE.test(x)) === true, JSON.stringify(posts[0]?.slugs))
  // The reply (a job) lands, then the page is read twice a second for a
  // while: the old flip to Jobs came right after the reply.
  await t.until(`/Job compiled|Job not found|needs your signature/.test(document.querySelector('.apg-dock, main')?.textContent ?? '')`, REAL ? 60000 : 15000)
  await sleep(2500)
  const at = JSON.parse((await t.ev(LANDING)) ?? '{}')
  check(`${name}: with the job compiled the page is STILL the apps view (APPS lit in the rail, never JOBS)`, at.appsView === true && at.page === true && at.lit.includes('APPS') && !at.lit.includes('JOBS'), JSON.stringify(at))
  check(`${name}: …and the venue's app is one of the apps on that page`, Array.isArray(at.marks) && at.marks.some((x) => VENUE.test(x)), JSON.stringify(at.marks))
  // Signed in, the thread is saved and the address becomes its own
  // (/chat/<thread>); it never gains a ?tab=.
  // With --real the wallet's own balance decides whether this size compiles
  // a job or asks to run a smaller one: the card is only required of the
  // drive's own reply, which always carries a job.
  if (REAL && !at.jobInDock) console.log(`⚪ buy landing: ${name}: the server answered without a job at this size (the burner's balance decides): the card is NOT CHECKED`)
  check(`${name}: …the chat is docked open beside the page${REAL ? '' : ", the job's card is in it"}, and the address names no other tab`, at.dock === 'open' && (REAL || at.jobInDock === true) && /^\/chat(\/[A-Za-z0-9_-]+)?$/.test(at.path), JSON.stringify(at))
  return { ask, posts, at }
}

try {
  // ── 1. the order ticket's Buy ─────────────────────────────────────────
  await resetSavedApps()
  const a = await tab()
  await a.go(`/t/${SYM}`)
  const one = await landsOnApp(a, 'the order ticket', TICKET)
  if (SHOT && one) {
    await sleep(1500)
    await a.shot(String(SHOT))
    console.log(`shot → ${SHOT}`)
  }

  // ── 2. the "ways to act" picture's button ─────────────────────────────
  await resetSavedApps()
  const b = await tab()
  await b.go(`/t/${SYM}`)
  const hasWay = await b.until(`!!document.querySelector(${JSON.stringify(WAY)})`, 30000)
  if (hasWay && USD > 0) {
    await b.press('.wta-size--custom input')
    await b.type(String(USD))
    const sized = await b.until(`(() => { const x = document.querySelector(${JSON.stringify(WAY)}); return !!x && !x.disabled && (x.getAttribute('data-ask') ?? '').includes('$${USD} ') })()`, 30000)
    check(`the ways-to-act picture: sized to $${USD}, its button says so`, sized === true, String(await b.ev(`document.querySelector(${JSON.stringify(WAY)})?.getAttribute('data-ask')`)))
  }
  if (hasWay) {
    const two = await landsOnApp(b, 'the ways-to-act picture', WAY)
    if (SHOT && two) {
      await sleep(1500)
      const file = String(SHOT).replace('.png', '-ways.png')
      await b.shot(file)
      console.log(`shot → ${file}`)
    }
    if (REAL && two) {
      // A real compile leaves a job row on the burner. Nothing was signed:
      // cancel it with the card's own control, pressed like a mouse.
      const hasCancel = await b.ev(`(() => { const x = [...document.querySelectorAll('.apg-dock button')].find((n) => (n.textContent ?? '').trim() === 'cancel'); if (!x) return false; x.setAttribute('data-drive-cancel', ''); return true })()`)
      if (hasCancel) {
        await b.press('[data-drive-cancel]')
        const gone = await b.until(`/canceled/i.test(document.querySelector('.apg-dock')?.textContent ?? '')`, 15000)
        check('the real job (built, never signed) is canceled from its own card', gone === true)
      }
    }
  }
  else console.log(`⚪ buy landing: the ways-to-act picture offered no button on /t/${SYM} (its quotes did not answer here): NOT CHECKED`)

  // ── 3. a job compiled from the full-width conversation ────────────────
  if (!REAL) {
    const c = await tab()
    await c.go('/chat?tab=chats')
    await c.until(`!!document.querySelector('textarea')`, 20000)
    await c.until(`[...document.querySelectorAll('nav button[aria-pressed="true"]')].some((x) => /CHATS/.test(x.textContent ?? ''))`, 10000)
    await sleep(1500)
    const before = JSON.parse((await c.ev(LANDING)) ?? '{}')
    await c.ev(`(() => { const t = document.querySelector('textarea'); t.focus(); return true })()`)
    await c.type('Fund Robinhood Chain with $7 from Base, then buy $5 of AAPL')
    await sleep(300)
    await c.enter()
    const posts3 = await c.fired(1, 15000)
    await sleep(2500)
    const after = JSON.parse((await c.ev(LANDING)) ?? '{}')
    check('a job compiled in the full-width conversation (the CHATS tab) still turns the drawer to Jobs, and the conversation stays where it is', before.appsView === false && posts3.length === 1 && after.appsView === false && after.lit.includes('JOBS') && after.path.startsWith('/chat'), `${JSON.stringify(before)} → ${JSON.stringify(after)} posts ${posts3.length}`)
    const errs3 = c.errors()
    check('no page exceptions in the conversation', errs3.length === 0, errs3.slice(0, 3).join(' | '))
  }

  // ── 4. clean ──────────────────────────────────────────────────────────
  const errs = [...a.errors(), ...b.errors()]
  check('no page exceptions on any screen', errs.length === 0, errs.slice(0, 3).join(' | '))
} catch (e) {
  check('the drive ran to the end', false, String(e?.stack ?? e))
} finally {
  console.log(`\nbuy landing drive: ${pass} passed / ${fail} failed`)
  ws.close()
  chrome.kill('SIGKILL')
  await sleep(300)
  fs.rmSync(PROFILE, { recursive: true, force: true })
  process.exit(fail ? 1 : 0)
}
