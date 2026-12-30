// A store owner's first run of /dashboard/checkout, pressed in a real browser (squad merchant-start, 2026-12-21).
//
// A signed-in owner with NO store names a store, says where the money goes, makes the secret key, copies both secrets
// (the clipboard is read back), reaches the settled view, sets a webhook address that points at a small server this
// script runs, presses "Send a test event" and that server receives a correctly signed `checkout.test` (never
// `checkout.order.paid`), watches the checklist's test line turn done, makes a pay link with two fields, sees the link
// with its QR code, and finds it in the list. That is the SITE way through the first run's one question. Then the
// LINKS way, with another fresh owner: name, "Send pay links", payout, a first link in place with Copy, Open and its QR
// code, and a store page that asks for no key and no webhook; no key is made and the webhook secret is never on screen,
// until the owner presses for a key and the store becomes a site store. Each way once at 390 wide and once at 1440.
//
// TOKENIZED STOCKS (squad stocks, 2026-12-29). Where the server offers them, both ways meet one screen after the payout
// address (what the store already has, and the choice to receive the shares themselves) and go on with one press that
// sends nothing. A third fresh owner then walks the choice: skips it in the first run, finds the store page's one line,
// is refused once (the server's own refusal, played back by this script, because the payment double passes every
// address), opts in, sees what a buyer will see, reads a share-paid order in the list, the email and the file, and opts
// out. With the switch off the same owner meets no screen, no line, no section and no stock word. EXPECT_STOCKS=on|off
// says which of the two this run must be; CHECKOUT_MAIL_FAKE_FILE (the file the server was started with) lets it read
// the email.
//
//   MK2_AI_MOCK=1 XCALLS_FAKE=1 CREDITS_X402_FAKE=1 CHECKOUT_LOCAL_URLS=1 CHECKOUT_STOCK_SOURCES=1 npx next start -p <port>
//   BASE=http://localhost:<port> [CDP_PORT=9645] [SHOP_PORT=4598] [SHOTS=<dir>] [SHOT_PREFIX=qa] node scripts/checkout-merchant-drive.mjs
//
// No money anywhere: the owner is an address nobody holds a key to (a session cookie is minted for it on the TEST
// database), the mock wallet signs NOTHING, and no order is paid. Every press is a real mouse event at the element's
// centre after checking it is the element on top there (a drive that calls element.click() proves nothing). Every
// request the page makes carries `x-yf-internal-run: 1`, and everything the owner made is removed at the end
// (scripts/checkout-merchant-drive-seed.ts --clean).
import { spawn, spawnSync } from 'node:child_process'
import { createHmac, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9645)
const SHOP_PORT = Number(process.env.SHOP_PORT ?? 4598)
const BASE = process.env.BASE ?? 'http://localhost:4845'
const SHOTS = process.env.SHOTS ?? path.join(os.tmpdir(), 'checkout-merchant-drive')
const PROFILE = path.join(os.tmpdir(), `checkout-merchant-drive-profile-${PORT}`)
const PREFIX = process.env.SHOT_PREFIX ?? 'qa'
const HDR = { 'x-yf-internal-run': '1' }
const WIDTHS = (process.env.WIDTHS ?? '390,1440').split(',').map(Number)

if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error('BASE must be a local server started with CHECKOUT_LOCAL_URLS=1.')
  process.exit(1)
}
fs.mkdirSync(SHOTS, { recursive: true })

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} merchant drive: ${name}${extra ? ` — ${extra}` : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seedRun = (...args) => {
  const r = spawnSync('npx', ['tsx', 'scripts/checkout-merchant-drive-seed.ts', ...args], { encoding: 'utf8' })
  const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) throw new Error(`seed ${args[0]} failed: ${(r.stderr ?? '').slice(-300)}`)
  return JSON.parse(line)
}

// ── the store's own server: it receives the webhook ──
const hooks = []
const shop = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/hook') {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      hooks.push({ raw, signature: String(req.headers['x-pantessa-signature'] ?? ''), event: req.headers['x-pantessa-event'], delivery: req.headers['x-pantessa-delivery'], at: Date.now() })
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}')
    })
    return
  }
  res.writeHead(404).end()
})
await new Promise((r) => shop.listen(SHOP_PORT, '127.0.0.1', r))
const HOOK_URL = `http://localhost:${SHOP_PORT}/hook`

/** The receiver's check, as a careful handler does it: HMAC-SHA256(secret, "<t>.<raw>"), timing-safe, fresh t. */
const signedBy = (hook, secret) => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(hook.signature)
  if (!m || !secret) return false
  const want = createHmac('sha256', secret).update(`${m[1]}.${hook.raw}`).digest()
  return Math.abs(Date.now() / 1000 - Number(m[1])) < 300 && timingSafeEqual(want, Buffer.from(m[2], 'hex'))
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
  const detail=Object.freeze({info:{uuid:'mock-0001-0000-0000-000000000045',name:'Mock Wallet',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'dev.mock.wallet'},provider});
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
/** While set, a request to turn "accept stock tokens" ON is answered with the server's own refusal, and counted. */
let refusal = null
const refused = []
/** Every write the page sends, as "METHOD /path": the links way must never ask for a key. */
const writes = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
    return
  }
  if (d.method === 'Fetch.requestPaused') {
    const r = d.params.request
    const refuse = refusal && r.method === 'PATCH' && /"acceptStocks":true/.test(r.postData ?? '')
    if (refuse) refused.push(r.postData)
    void send(refuse ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest', refuse ? { requestId: d.params.requestId, responseCode: 400, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ error: refusal })).toString('base64') } : { requestId: d.params.requestId }, d.sessionId)
    return
  }
  if (d.method === 'Network.requestWillBeSent' && d.params.request.method !== 'GET' && d.params.request.url.startsWith(BASE)) writes.push(`${d.params.request.method} ${new URL(d.params.request.url).pathname}`)
  if (d.method === 'Runtime.exceptionThrown') pageErrors.push((d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? 'exception').slice(0, 200))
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
/** Focus a field by a real press, empty it, and type into it. */
const type = async (sel, text) => {
  if (!(await press(sel))) return false
  await ev(`${Q(sel)}.select()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, sessionId)
  await send('Input.insertText', { text }, sessionId)
  await sleep(150)
  return (await ev(`${Q(sel)}.value`)) === text
}
const clip = () => ev(`navigator.clipboard.readText().catch((e) => 'ERR ' + e.message)`)
const sideways = () => ev(`(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, over: [...document.querySelectorAll('.ckd *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 }).map((e) => e.tagName + '.' + String(e.className).slice(0, 30)).slice(0, 4) }))()`)
const shot = async (name, full = false) => {
  let clip
  if (full) {
    const h = await ev('document.documentElement.scrollHeight')
    const w = await ev('window.innerWidth')
    clip = { x: 0, y: 0, width: w, height: Math.min(h, 16000), scale: 1 }
  }
  const r = await send('Page.captureScreenshot', { format: 'png', ...(full ? { captureBeyondViewport: true, clip } : {}) }, sessionId)
  const file = path.join(SHOTS, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  console.log(`   shot ${file}`)
}
const PAGE = `document.querySelector('[data-cko-page]')?.getAttribute('data-cko-page')`
const TEXT = `document.querySelector('.ckd')?.innerText ?? ''`

const facts = async () => ev(`[...document.querySelectorAll('[data-fact]')].map((f) => f.getAttribute('data-fact') + ':' + (f.hasAttribute('data-done') ? 'done' : 'todo') + (f.hasAttribute('data-next') ? ':NEXT' : '')).join(' ')`)
const steps = () => ev(`[...document.querySelectorAll('[data-cko-steps] li')].map((l) => l.innerText.replace(/[^A-Za-z ]/g, '').trim() + (l.getAttribute('data-at') === 'now' ? '*' : '')).join(',')`)

/** A tab signed in as a fresh owner with no store, on the first run's first screen. */
async function openAs(width) {
  const height = width < 600 ? 844 : 900
  hooks.length = 0
  const seed = seedRun('--owner')
  owners.push(seed.owner)
  writes.length = 0
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId
  for (const [m, p] of [
    ['Page.enable', {}],
    ['Runtime.enable', {}],
    ['Network.enable', {}],
    ['Network.setExtraHTTPHeaders', { headers: HDR }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(seed.owner) }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('wagmi.recentConnectorId','"dev.mock.wallet"')}catch{}` }],
    ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
    ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
    ['Emulation.setFocusEmulationEnabled', { enabled: true }],
  ]) await send(m, p, sessionId)
  await send('Browser.grantPermissions', { origin: BASE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
  await send('Network.setCookie', { name: 'yf_session', value: seed.cookie, url: BASE }, sessionId)
  return { seed, targetId }
}

/** Steps shared by both ways: the name, the one question, the payout. */
async function toPayout(W, way, seed) {
  check(`${W}: typed the store's name`, await type('#cko-name', 'Casa da Drive QA'))
  check(`${W}: "Next" takes a real press`, await press('[data-cko-next]'))
  const asked = await until(`${Q('[data-cko-setup="way"]')} ? [...document.querySelectorAll('[data-cko-way]')].map((b) => b.getAttribute('data-cko-way')).join(',') : null`, 10000)
  check(`${W}: one question with two choices, links first`, asked === 'links,site', String(asked))
  await shot(`${PREFIX}-${W.replace(" ", "-")}-02-question`)
  check(`${W}: the "${way}" choice takes a real press`, await press(`[data-cko-way="${way}"]`))
  const payout = await until(`${Q('[data-cko-setup="payout"]')} && ${Q('#cko-payout')} ? ${Q('#cko-payout')}.value : null`, 10000)
  check(`${W}: the payout step prefills the wallet signed in with, and reads it back in groups`, String(payout).toLowerCase() === seed.owner && !!(await ev(`!!${Q('[data-cko-readback]')}`)), String(payout))
  const get = String(await ev(`${Q('[data-cko-get]')}?.innerText ?? ''`))
  check(`${W}: it says what the owner receives and what they can do with it`, /digital dollar/.test(get) && /your own wallet/.test(get) && /exchange or a bank/.test(get), get.replace(/\n+/g, ' | '))
}

const STOCK_WORDS = /\bstocks?\b|\bshares\b|tokenized|Robinhood/i
const EXPECT = process.env.EXPECT_STOCKS === 'on' ? true : process.env.EXPECT_STOCKS === 'off' ? false : null
const MAIL_FILE = process.env.CHECKOUT_MAIL_FAKE_FILE ?? ''
const mails = () => (MAIL_FILE && fs.existsSync(`${MAIL_FILE}.sent`) ? fs.readFileSync(`${MAIL_FILE}.sent`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
/** Whether this server offers tokenized stocks, as the dashboard's own read says. */
const offered = () => ev(`fetch('/api/checkout/merchant', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.stocksOffered === true)`)
const patches = () => writes.filter((w) => w === 'PATCH /api/checkout/merchant').length

/** The first run's one screen about tokenized stocks, where the server offers them: read it, and go on with one press. */
async function pastChoice(W, stepsWant) {
  const at = await until(`['choice', 'keys', 'link'].includes(${PAGE}) ? ${PAGE} : null`, 20000)
  const on = await offered()
  if (EXPECT !== null) check(`${W}: the stocks switch is the one this run expects`, on === EXPECT, String(on))
  if (!on) return check(`${W}: with the switch off the first run has no screen about stocks`, at !== 'choice', String(at))
  const text = String(await ev(`${Q('[data-cko-first-choice]')}?.innerText ?? ''`))
  check(`${W}: after the payout address, one screen says what the store already has and the one choice, and the stepper has not moved`, at === 'choice' && /can already pay you/.test(text) && /sold for USDC in the buyer's own wallet/.test(text) && /nothing to switch on/.test(text) && /receive the shares themselves/.test(text) && (await steps()) === stepsWant, `${at} ${await steps()}`)
  const state = await ev(`({ state: ${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks'), facts: document.querySelectorAll('[data-cko-stocks-facts] dt').length, skip: ${Q('[data-cko-stocks-skip]')}?.getAttribute('data-cko-stocks-skip'), drawn: !!${Q('[data-cko-buyer-sees]')} })`)
  check(`${W}: it is off, with seven things said before the choice, and nothing is drawn of the pay page yet`, state.state === 'off' && state.facts === 7 && state.skip === 'skip' && !state.drawn, JSON.stringify(state))
  const before = patches()
  check(`${W}: "Leave it off and go on" takes a real press`, await press('[data-cko-stocks-skip]'))
  const went = await until(`['keys', 'link'].includes(${PAGE}) ? ${PAGE} : null`, 10000)
  check(`${W}: one press goes on, and it sent nothing`, !!went && patches() === before, `${went} ${patches() - before}`)
}

/** The choice about tokenized stocks, walked by a fresh owner of a links store. */
async function runStocks(width) {
  const W = `${width} stocks`
  const S = `${width}-stocks`
  const { seed, targetId } = await openAs(width)
  console.log(`── ${width} wide · the stocks choice · owner ${seed.owner} (fresh, no store)`)
  await send('Page.navigate', { url: `${BASE}/dashboard/checkout` }, sessionId)
  check(`${W}: the first run opens on the name`, !!(await until(`${PAGE} === 'setup' && ${Q('#cko-name')} ? 1 : null`, 40000)))
  await type('#cko-name', 'Casa da Drive QA')
  await press('[data-cko-next]')
  await until(`${Q('[data-cko-way="links"]')} ? 1 : null`, 10000)
  await press('[data-cko-way="links"]')
  await until(`${Q('[data-cko-create]')} ? 1 : null`, 10000)
  check(`${W}: "Open my store" takes a real press`, await press('[data-cko-create]'))
  const at = await until(`['choice', 'link'].includes(${PAGE}) ? ${PAGE} : null`, 20000)
  const on = await offered()

  if (!on) {
    // ── The switch is off: not one stock word, anywhere ──
    check(`${W}: switch off: the first run goes straight to the link`, at === 'link', String(at))
    const first = String(await ev(TEXT))
    await press('[data-cko-link-done]')
    await until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`, 15000)
    await sleep(500)
    const all = `${first}\n${await ev(TEXT)}`
    const parts = await ev(`({ line: !!${Q('[data-cko-store-line]')}, section: !!${Q('#cko-set-stocks')}, choice: !!${Q('[data-cko-stocks-choice]')} })`)
    check(`${W}: switch off: no line on the store page, no section in the settings, and not one stock word in the dashboard`, !parts.line && !parts.section && !parts.choice && !STOCK_WORDS.test(all), `${JSON.stringify(parts)} ${(all.match(/.{0,30}(stocks?|shares|tokenized|Robinhood).{0,30}/i) ?? [])[0] ?? ''}`)
    await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
    await shot(`${PREFIX}-${S}-off-store`)
    return void (await send('Target.closeTarget', { targetId }))
  }

  // ── 1. The first run offers it once, off, and one press skips it ──
  const card = String(await ev(`${Q('[data-cko-first-choice]')}?.innerText ?? ''`))
  check(`${W}: the screen says where shares would arrive, that their worth moves with the market, what the owner needs, that USDC still works and how to turn it off`, at === 'choice' && /same payout address/.test(card) && /on Robinhood Chain/.test(card) && /moves with the market, up or down/.test(card) && /recovery phrase or key you hold/.test(card) && /deposit address at an exchange/.test(card) && /a little ETH on Robinhood Chain/.test(card) && /Nothing changes for a buyer who pays with USDC/.test(card) && /no longer offered at your store/.test(card) && /One press in your store settings/.test(card) && /your own accountant/.test(card), card.replace(/\n+/g, ' | ').slice(0, 300))
  check(`${W}: it says what happens and never whether to do it`, !/\b(recommend|should|best|worth it|we suggest|good idea|upside|profit|gain|earn|invest)\b/i.test(card), (card.match(/.{0,30}\b(recommend|should|best|worth it|we suggest|good idea|upside|profit|gain|earn|invest)\b.{0,30}/i) ?? [])[0] ?? '')
  const wallet = await ev(`({ kind: ${Q('[data-cko-stocks-wallet]')}?.getAttribute('data-cko-stocks-wallet'), see: ${Q('[data-cko-stocks-see]')}?.href ?? null })`)
  check(`${W}: it knows the payout address is the wallet signed in with, and links to that address on the chain's explorer`, wallet.kind === 'mine' && wallet.see === `https://robinhoodchain.blockscout.com/address/${seed.owner}`, JSON.stringify(wallet))
  const s0 = await sideways()
  check(`${W}: the screen has no sideways scroll`, s0.sw <= s0.iw && s0.over.length === 0, JSON.stringify(s0))
  await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-01-first-run`)
  await ev(`${Q('[data-cko-stocks-wallet]')}?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-01b-first-run-end`)
  check(`${W}: "Leave it off and go on" takes a real press`, await press('[data-cko-stocks-skip="skip"]'))
  check(`${W}: next is the first link, and no change was sent`, !!(await until(`${PAGE} === 'link' ? 1 : null`, 10000)) && patches() === 0, String(patches()))
  check(`${W}: "I will make one later" takes a real press`, await press('[data-cko-link-done]'))
  await until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`, 15000)
  await sleep(400)

  // ── 2. The store page: its state in one line, with a way in ──
  const line = await ev(`({ state: ${Q('[data-cko-store-line]')}?.getAttribute('data-cko-store-line'), text: ${Q('[data-cko-store-line]')}?.innerText ?? '', header: document.querySelector('.dash__sub')?.innerText ?? '' })`)
  check(`${W}: the store page says in one line what the store has and that receiving shares is off; the header still says USDC only`, line.state === 'off' && /can already pay/.test(line.text) && /you receive USDC/.test(line.text) && /Receiving the shares themselves is off/.test(line.text) && !/stock/i.test(line.header), JSON.stringify(line))
  await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-02-store-off`)
  check(`${W}: "Read the choice" takes a real press`, await press('[data-cko-store-line-go]'))
  await sleep(500)
  const inView = await ev(`(() => { const b = ${Q('#cko-set-stocks')}?.getBoundingClientRect(); return !!b && b.top >= 0 && b.top < window.innerHeight && location.hash === '#cko-set-stocks' })()`)
  check(`${W}: it lands on the one setting that flips it, with the same explanation`, inView === true && (await ev(`document.querySelectorAll('#cko-set-stocks [data-cko-stocks-facts] dt').length`)) === 7 && (await ev(`document.querySelectorAll('[data-cko-stocks-toggle]').length`)) === 1)

  // ── 3. An address the server refuses: words to act on ──
  refusal = String(/acceptStocks && !\(await payeeCanHold[^\n]*error: `([^`]+)`/.exec(fs.readFileSync('app/api/checkout/merchant/route.ts', 'utf8'))?.[1] ?? '').replace('${STOCK_CHAIN_LABEL}', 'Robinhood Chain')
  check(`${W}: the route still refuses a payout address that cannot hold shares, in its own sentence`, /contract wallet on Base/.test(refusal) && /Nothing was changed/.test(refusal), refusal.slice(0, 80))
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/checkout/merchant', requestStage: 'Request' }] }, sessionId)
  check(`${W}: "Accept stock tokens" takes a real press (the server's refusal is played back)`, await press('[data-cko-stocks-toggle]'))
  const no = String((await until(`${Q('[data-cko-stocks-refused]')}?.innerText || null`, 10000)) ?? '')
  check(`${W}: refused: it says nothing was changed, why in plain words, and three things the owner can do`, refused.length >= 1 && /Not turned on\. Nothing was changed/.test(no) && /could not confirm that it can hold shares on Robinhood Chain/.test(no) && /Try again in a few minutes/.test(no) && /change the payout address to a plain wallet/.test(no) && /leave it off/.test(no) && (await ev(`${Q('[data-cko-stocks-refused-change]')}?.getAttribute('href')`)) === '#cko-set-payout', no.replace(/\n+/g, ' | ').slice(0, 240))
  check(`${W}: refused: the store is still off, on the page and on the server`, (await ev(`${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks')`)) === 'off' && (await ev(`fetch('/api/checkout/merchant', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.merchant.acceptStocks)`)) === false)
  await ev(`${Q('#cko-set-stocks')}?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-03-settings-off`)
  await ev(`${Q('[data-cko-stocks-refused]')}?.scrollIntoView({ block: 'center' })`)
  await shot(`${PREFIX}-${S}-04-refused`)
  refusal = null
  await send('Fetch.disable', {}, sessionId)

  // ── 4. Opting in ──
  check(`${W}: "Accept stock tokens" takes a real press`, await press('[data-cko-stocks-toggle]'))
  const nowOn = await until(`${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks') === 'on' && ${Q('[data-cko-buyer-sees]')} ? 1 : null`, 15000)
  const buyer = String(await ev(`(${Q('[data-cko-buyer-sees]')}?.innerText ?? '') + ' ' + (${Q('[data-cko-buyer-notice]')}?.innerText ?? '')`))
  // RE-PINNED 2026-12-29 (squad stocks, lane payfix): the buyer's notice says "store" where it said "shop".
  check(`${W}: it is on, and the page draws what a buyer will see, with the notice the buyer reads before sending`, nowOn === 1 && /What a buyer sees now/.test(buyer) && /shares as they are/.test(buyer) && /can be a taxable event/.test(buyer) && /The store receives the shares themselves, not dollars/.test(buyer) && (await ev(`${Q('[data-cko-buyer-sees]')}.querySelectorAll('button, a, input').length`)) === 0, buyer.replace(/\n+/g, ' | ').slice(0, 200))
  await ev(`${Q('[data-cko-buyer-sees]')}?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-05-on-buyer-sees`)
  const lineOn = await ev(`({ state: ${Q('[data-cko-store-line]')}?.getAttribute('data-cko-store-line'), text: ${Q('[data-cko-store-line]')}?.innerText ?? '', see: ${Q('[data-cko-store-line-see]')}?.href ?? null, header: document.querySelector('.dash__sub')?.innerText ?? '', to: ${Q('.ckd-store__to')}?.innerText ?? '' })`)
  check(`${W}: the store page's line, its header and its "Paid to" now say shares may arrive on Robinhood Chain, and USDC as before`, lineOn.state === 'on' && /Receiving shares as they are is on/.test(lineOn.text) && /pay in USDC as before/.test(lineOn.text) && lineOn.see === `https://robinhoodchain.blockscout.com/address/${seed.owner}` && /stock tokens/.test(lineOn.header) && /stock tokens on Robinhood Chain/.test(lineOn.to), JSON.stringify(lineOn).slice(0, 300))
  await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-06-store-on`)

  // ── 5. A share-paid order: the list, the email, the file ──
  if (MAIL_FILE) {
    fs.writeFileSync(MAIL_FILE, JSON.stringify({ [seed.owner]: ['owner@shop.example'] }))
    fs.rmSync(`${MAIL_FILE}.sent`, { force: true })
  }
  const paid = seedRun('--share-paid', seed.owner)
  await ev(`fetch('/api/checkout/orders/${paid.id}/public', { cache: 'no-store' }).then((r) => r.status)`)
  await send('Page.reload', {}, sessionId)
  const row = String((await until(`${PAGE} === 'store' && ${Q('[data-checkout-order="paid"]')}?.innerText || null`, 30000)) ?? '')
  const tx = await ev(`[...${Q('[data-checkout-order="paid"]')}.querySelectorAll('a')].find((a) => a.innerText === 'Transaction')?.href ?? null`)
  check(`${W}: the order's row calls the USDC figure its price, says what arrived and what it was worth at the price read for this payment, and that no USDC was sent`, /Paid/.test(row) && /Price 43\.00 USDC/.test(row) && /Arrived: 0\.1234 AAPL on Robinhood Chain \(worth 22\.04 USD at the price read for this payment\) \+ 0\.03125 SPY on Robinhood Chain \(worth 20\.96 USD at the price read for this payment\)/.test(row) && /Paid in shares\. No USDC was sent for this order\./.test(row), row.replace(/\n+/g, ' | ').slice(0, 300))
  check(`${W}: its transaction link goes to the Robinhood Chain explorer`, tx === `https://robinhoodchain.blockscout.com/tx/${paid.txHash}`, String(tx))
  await ev(`${Q('[data-cko-seat="orders"]')}?.scrollIntoView({ block: 'start' })`)
  await sleep(200)
  await shot(`${PREFIX}-${S}-07-order-in-shares`)
  const csv = String(await ev(`fetch('/api/checkout/merchant/export', { cache: 'no-store' }).then((r) => r.text())`))
  const [head, ...lines] = csv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','))
  const cell = (name) => lines.find((l) => l[0] === paid.id)?.[head.indexOf(name)]
  check(`${W}: the orders file: no USDC received, the shares with what they were worth at the price read for this payment, and Robinhood Chain`, cell('USDC received') === '' && cell('Other tokens received') === '0.1234 AAPL (22.04 USD at the price read for this payment) + 0.03125 SPY (20.96 USD at the price read for this payment)' && cell('Chain') === 'Robinhood Chain' && cell('Amount') === '43.00' && cell('Status') === 'paid', JSON.stringify(lines.find((l) => l[0] === paid.id)))
  if (MAIL_FILE) {
    for (let i = 0; i < 40 && mails().length === 0; i++) await sleep(250)
    const mail = mails()[0] ?? { subject: '', text: '' }
    console.log(`   email subject: ${mail.subject}\n${String(mail.text).split('\n').map((l) => `   | ${l}`).join('\n')}`)
    check(`${W}: one email: its subject names the shares and no USDC; it gives the price, what arrived, what it was worth at the price read for this payment, and says no USDC was sent`, mails().length === 1 && /^Test order paid: 0\.1234 AAPL on Robinhood Chain \+ 0\.03125 SPY on Robinhood Chain/.test(mail.subject) && !/USDC/.test(mail.subject) && mail.text.includes('Order price: 43.00 USDC') && mail.text.includes('Arrived: 0.1234 AAPL on Robinhood Chain + 0.03125 SPY on Robinhood Chain') && mail.text.includes('Worth at the price read for this payment: AAPL 22.04 USD + SPY 20.96 USD') && !/^Amount:/m.test(mail.text), `${mails().length} ${mail.subject}`)
  } else console.log('   (no CHECKOUT_MAIL_FAKE_FILE: the email was not read)')

  // ── 6. Opting out ──
  await ev(`${Q('#cko-set-stocks')}?.scrollIntoView({ block: 'start' })`)
  check(`${W}: "Stop accepting stock tokens" takes a real press`, /Stop accepting/.test(String(await ev(`${Q('[data-cko-stocks-toggle]')}?.innerText`))) && (await press('[data-cko-stocks-toggle]')))
  const nowOff = await until(`${Q('[data-cko-accept-stocks]')}?.getAttribute('data-cko-accept-stocks') === 'off' && ${Q('[data-cko-store-line]')}?.getAttribute('data-cko-store-line') === 'off' ? 1 : null`, 15000)
  const after = await ev(`({ header: document.querySelector('.dash__sub')?.innerText ?? '', drawn: !!${Q('[data-cko-buyer-sees]')}, said: ${Q('#cko-set-stocks [data-checkout-note]')}?.innerText ?? '', row: ${Q('[data-checkout-order="paid"]')}?.innerText ?? '' })`)
  check(`${W}: off again: the line and the header say USDC, the drawing is gone, and the order already paid in shares still reads as shares`, nowOff === 1 && !/stock/i.test(after.header) && !after.drawn && /Every order is paid in USDC on Base again/.test(after.said) && /Paid in shares/.test(after.row), JSON.stringify(after).slice(0, 300))
  await shot(`${PREFIX}-${S}-08-off-again`)
  const s2 = await sideways()
  check(`${W}: no sideways scroll, nothing past the right edge`, s2.sw <= s2.iw && s2.over.length === 0, JSON.stringify(s2))
  const text = String(await ev(TEXT))
  check(`${W}: no price of Checkout, no "instant", no payment company, and Robinhood only as the chain's name`, !/stripe|instant|subscri|\bfee\b|partner/i.test(text) && (text.match(/Robinhood(?! Chain)/g) ?? []).length === 0, (text.match(/.{0,30}(stripe|instant|subscri|\bfee\b|partner|Robinhood(?! Chain)).{0,30}/i) ?? [])[0] ?? '')
  check(`${W}: the mock wallet was asked to sign nothing`, ((await ev('window.__asked || []')) ?? []).length === 0)
  await send('Target.closeTarget', { targetId })
}

async function run(width) {
  const W = `${width}`
  const { seed, targetId } = await openAs(width)
  console.log(`── ${W} wide · site way · owner ${seed.owner} (fresh, no store)`)

  // ── 1. No store: the first run opens on the name ─────────────────────
  await send('Page.navigate', { url: `${BASE}/dashboard/checkout` }, sessionId)
  const opened = await until(`${PAGE} === 'setup' && ${Q('#cko-name')} ? 1 : null`, 40000)
  check(`${W}: a signed-in owner with no store lands on the first run, step 1 of 4`, opened === 1 && (await ev(`${Q('[data-cko-steps]')}?.getAttribute('data-cko-steps')`)) === '1', String(await ev(PAGE)))
  await shot(`${PREFIX}-${W}-01-name`)
  await toPayout(W, 'site', seed)
  check(`${W}: the stepper reads the site way`, (await steps()) === 'Store,Payout*,Keys,Next', String(await steps()))
  await shot(`${PREFIX}-${W}-02-payout`)

  // ── 2. Open my store: the secret, then the key ───────────────────────
  check(`${W}: "Open my store" takes a real press`, await press('[data-cko-create]'))
  await pastChoice(W, 'Store,Payout*,Keys,Next')
  const hookSecret = await until(`${PAGE} === 'keys' ? (${Q('[data-cko-hook-secret]')}?.textContent ?? null) : null`, 20000)
  check(`${W}: the store is open and the webhook secret is on screen once`, /^whsec_/.test(String(hookSecret)), String(hookSecret).slice(0, 10))
  check(`${W}: "Make my secret key" takes a real press`, await press('[data-cko-make-key]'))
  const key = await until(`${Q('[data-cko-key-secret]')}?.textContent || null`, 20000)
  check(`${W}: the yf_ key is made right here, beside the secret`, /^yf_[0-9a-f]{20,}$/.test(String(key)), String(key).slice(0, 6))
  await shot(`${PREFIX}-${W}-03-keys`)
  check(`${W}: Copy (secret key) takes a real press`, await press('[data-cko-key] [data-cko-copy]'))
  await sleep(250)
  check(`${W}: the clipboard holds the key`, (await clip()) === key)
  check(`${W}: Copy (webhook secret) takes a real press`, await press('[data-cko-hook-secret-box] [data-cko-copy]'))
  await sleep(250)
  check(`${W}: the clipboard holds the webhook secret`, (await clip()) === hookSecret)
  check(`${W}: "Copy both lines" takes a real press`, await press('[data-cko-copy=".env"]'))
  await sleep(250)
  const env = String(await clip())
  check(`${W}: the clipboard holds both .env lines with the real values`, env.includes(`PANTESSA_API_KEY=${key}`) && env.includes(`PANTESSA_WEBHOOK_SECRET=${hookSecret}`), env.replace(/=\S+/g, '=…'))
  check(`${W}: "I have saved them" takes a real press`, await press('[data-cko-saved]'))
  const settled = await until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`, 15000)
  const html = String(await ev('document.documentElement.outerHTML'))
  check(`${W}: the settled view opens, and neither secret is anywhere in the page any more`, settled === 1 && !html.includes(String(key)) && !html.includes(String(hookSecret)))
  const f0 = await facts()
  check(`${W}: the checklist reads the server: store and key done, webhook, test, link and paid not yet`, f0 === 'store:done key:done hook:todo:NEXT test:todo link:todo paid:todo', f0)
  await shot(`${PREFIX}-${W}-04-settled`)

  // ── 3. The webhook address and a test event ──────────────────────────
  check(`${W}: typed the webhook address`, await type('#cko-hook', HOOK_URL))
  check(`${W}: Save (webhook address) takes a real press`, await press('[data-cko-hook-save]'))
  const using = await until(`(${Q('code[data-checkout-webhook-url]')}?.textContent ?? '') === ${JSON.stringify(HOOK_URL)} ? 1 : null`, 15000)
  check(`${W}: the payment messages panel now says where it sends`, using === 1)
  check(`${W}: "Send a test event" takes a real press`, await press('[data-checkout-test-send]'))
  const result = await until(`${Q('[data-checkout-test-result]')}?.getAttribute('data-checkout-test-result') ?? null`, 20000)
  const resultText = String(await ev(`${Q('[data-checkout-test-result]')}?.innerText ?? ''`))
  check(`${W}: the panel says it was delivered, with the status`, result === 'ok' && /200/.test(resultText), resultText.replace(/\n/g, ' | '))
  const got = hooks.filter((h) => h.event === 'checkout.test')
  const body = got[0] ? JSON.parse(got[0].raw) : {}
  check(`${W}: the store's server received exactly one checkout.test, and no paid event at all`, got.length === 1 && hooks.every((h) => h.event === 'checkout.test') && body.type === 'checkout.test' && !hooks.some((h) => /checkout\.order\.paid/.test(h.raw)), JSON.stringify(hooks.map((h) => h.event)))
  check(`${W}: its signature verifies with the webhook secret that was shown once`, !!got[0] && signedBy(got[0], hookSecret), got[0]?.signature.slice(0, 20))
  check(`${W}: the test event names no order and no amount`, !!got[0] && !/"(order|orderId|amount|amountUsdc|payoutAddress)"/.test(got[0].raw), got[0]?.raw.slice(0, 160))
  const testDone = await until(`${Q('[data-fact="test"]')}?.hasAttribute('data-done') ? 1 : null`, 8000)
  check(`${W}: the checklist's test line turns done without a reload`, testDone === 1, String(await facts()))
  await shot(`${PREFIX}-${W}-05-test-event`)

  // ── 4. A pay link with two fields ────────────────────────────────────
  const visibleFields = await ev(`[...${Q('[data-checkout-link-form]')}.querySelectorAll('input, select, textarea')].filter((e) => !e.closest('details:not([open])') && e.offsetParent !== null).map((e) => e.id || e.getAttribute('aria-label')).join(',')`)
  check(`${W}: the link form shows two fields (what it is for, the amount and its currency) and nothing else until More`, visibleFields === 'cko-link-title,cko-link-amount,Currency', String(visibleFields))
  check(`${W}: typed what it is for`, await type('#cko-link-title', 'Stay 12 to 15 March (QA drive)'))
  check(`${W}: typed 0.50`, await type('#cko-link-amount', '0.50'))
  check(`${W}: "Make link" takes a real press`, await press('[data-checkout-link-make]'))
  await sleep(800)
  const tooSmall = String(await ev(`${Q('[data-checkout-links-panel]')}?.innerText ?? ''`))
  check(`${W}: 0.50 is refused in a sentence and no link is made`, /at least 1 US dollar/.test(tooSmall) && !(await ev(`!!${Q('[data-checkout-link-made]')}`)))
  check(`${W}: typed 40`, await type('#cko-link-amount', '40'))
  check(`${W}: "Make link" takes a real press again`, await press('[data-checkout-link-make]'))
  const linkUrl = await until(`${Q('[data-checkout-link-url]')}?.textContent || null`, 15000)
  check(`${W}: the link is shown large, on this server's /pay/l/ path`, new RegExp(`^${BASE.replace(/[/.]/g, '\\$&')}/pay/l/[A-Za-z0-9_-]+$`).test(String(linkUrl)), String(linkUrl))
  const qr = await ev(`(() => { const s = ${Q('[data-checkout-link-qr] svg')}; if (!s) return null; const b = s.getBoundingClientRect(); return { w: Math.round(b.width), paths: s.querySelectorAll('path').length } })()`)
  check(`${W}: with a QR code drawn on the page`, !!qr && qr.w >= 96 && qr.paths > 0, JSON.stringify(qr))
  await shot(`${PREFIX}-${W}-06-link-made`)
  check(`${W}: Copy link takes a real press`, await press('[data-checkout-link-copy]'))
  await sleep(250)
  check(`${W}: the clipboard holds the link`, (await clip()) === linkUrl)
  const row = await until(`[...document.querySelectorAll('[data-checkout-link-row]')].find((r) => r.innerText.includes('QA drive'))?.innerText || null`, 10000)
  check(`${W}: the list shows the link, its amount, not paid yet`, !!row && /40/.test(row) && /Not paid yet/i.test(row), String(row).replace(/\n/g, ' | '))
  const linkFact = await until(`${Q('[data-fact="link"]')}?.hasAttribute('data-done') ? 1 : null`, 5000)
  check(`${W}: the checklist's pay link line turns done without a reload`, linkFact === 1, String(await facts()))

  // ── 5. What the server stored ────────────────────────────────────────
  const rows = seedRun('--rows', seed.owner)
  const link = rows.links[0] ?? {}
  check(`${W}: the server stored one store, one key, one internal link with Pantessa's own thank-you page`, rows.stores.length === 1 && rows.keys.length === 1 && rows.links.length === 1 && link.isInternal === true && link.successUrl === `${BASE}/pay/thanks` && link.amount === '40.00', JSON.stringify({ s: rows.stores.length, k: rows.keys.length, l: rows.links.length, internal: link.isInternal, successUrl: link.successUrl, amount: link.amount }))
  check(`${W}: the store's stored secret is the one the receiver verified with`, rows.stores[0]?.webhookSecret === hookSecret)
  const dRow = rows.deliveries[0] ?? {}
  check(`${W}: one delivery record: checkout.test, no order, host only, 200, and no secret in it`, rows.deliveries.length === 1 && dRow.event_type === 'checkout.test' && dRow.order_id === null && dRow.url_host === 'localhost' && Number(dRow.status_code) === 200 && !JSON.stringify(rows.deliveries).includes(String(hookSecret)), JSON.stringify(dRow).slice(0, 220))

  // ── 6. The integrated page, looked at whole ──────────────────────────
  await ev('window.scrollTo(0, 0)')
  const s = await sideways()
  check(`${W}: no sideways scroll, nothing past the right edge`, s.sw <= s.iw && s.over.length === 0, JSON.stringify(s))
  const text = String(await ev(TEXT))
  const heads = await ev(`[...document.querySelectorAll('.ckd h1, .ckd h2, .ckd h3')].map((h) => h.innerText.trim().toLowerCase())`)
  const dup = heads.filter((h, i) => heads.indexOf(h) !== i)
  check(`${W}: no heading is said twice`, dup.length === 0, JSON.stringify(heads))
  check(`${W}: the visible words say "store", never "merchant"; "webhook address" and "quote address", never "URL"`, !/\bmerchants?\b/i.test(text) && !/\b(webhook|quote) URL\b/i.test(text), (text.match(/.{0,40}\b(merchants?|webhook URL|quote URL)\b.{0,40}/gi) ?? []).join(' || '))
  const told = (text.match(/A webhook is a message/g) ?? []).length
  check(`${W}: what a webhook is, is said once on the page`, told === 1, String(told))
  check(`${W}: no price, no "Stripe", no "instant", no "subscription" on the page`, !/stripe|instant|subscri|\$\s?\d+(\.\d+)?\s*(\/|a|per)\s*(month|mo)|\bfee\b/i.test(text), (text.match(/.{0,30}(stripe|instant|subscri|\bfee\b).{0,30}/gi) ?? []).join(' || '))
  check(`${W}: the mock wallet was asked to sign nothing`, ((await ev('window.__asked || []')) ?? []).length === 0, JSON.stringify(await ev('window.__asked || []')))
  // The whole integrated page, seat by seat (the dashboard scrolls inside its own frame, so one tall shot is not it).
  for (const seat of ['links', 'orders', 'signals', 'keys', 'settings']) {
    await ev(`document.querySelector('[data-cko-seat="${seat}"]')?.scrollIntoView({ block: 'start' })`)
    await sleep(200)
    await shot(`${PREFIX}-${W}-08-seat-${seat}`)
  }
  await send('Target.closeTarget', { targetId })
}

/** The links way: no website, no server, no key. */
async function runLinks(width) {
  const W = `${width} links`
  const S = `${width}-links`
  const { seed, targetId } = await openAs(width)
  console.log(`── ${width} wide · links way · owner ${seed.owner} (fresh, no store)`)
  await send('Page.navigate', { url: `${BASE}/dashboard/checkout` }, sessionId)
  check(`${W}: the first run opens on the name`, !!(await until(`${PAGE} === 'setup' && ${Q('#cko-name')} ? 1 : null`, 40000)))
  const header = String(await ev(`document.querySelector('.dash__sub')?.innerText ?? ''`))
  check(`${W}: the header says USDC and no stocks before the store takes them`, /USDC/.test(header) && !/stock/i.test(header), header)
  await toPayout(W, 'links', seed)
  check(`${W}: the stepper reads the links way`, (await steps()) === 'Store,Payout*,Link,Share', String(await steps()))
  await shot(`${PREFIX}-${S}-03-payout`)
  check(`${W}: "Open my store" takes a real press`, await press('[data-cko-create]'))
  await pastChoice(W, 'Store,Payout*,Link,Share')
  const form = await until(`${PAGE} === 'link' && ${Q('#cko-link-title')} && ${Q('[data-checkout-links-empty]')} ? 1 : null`, 20000)
  check(`${W}: next is the link maker, in place`, form === 1 && (await steps()) === 'Store,Payout,Link*,Share', String(await steps()))
  const secret = String(seedRun('--rows', seed.owner).stores[0]?.webhookSecret ?? '')
  /** True while no secret of any kind, and no word of one, is on screen. */
  const clean = async () => {
    const html = String(await ev('document.documentElement.outerHTML'))
    const text = String(await ev(TEXT))
    return /^whsec_/.test(secret) && !html.includes(secret) && !/whsec_|yf_[0-9a-f]{8}/.test(html) && !/secret|webhook/i.test(text)
  }
  check(`${W}: no key, no webhook secret and no word about either on the link step`, await clean())
  await shot(`${PREFIX}-${S}-04-link-form`)
  check(`${W}: typed what it is for`, await type('#cko-link-title', 'Invoice 104 (QA drive)'))
  check(`${W}: typed 40`, await type('#cko-link-amount', '40'))
  check(`${W}: "Make link" takes a real press`, await press('[data-checkout-link-make]'))
  const url = await until(`${Q('[data-cko-first-link="made"]')} && ${Q('[data-checkout-link-url]')}?.textContent || null`, 15000)
  const made = await ev(`(() => { const open = ${Q('[data-checkout-link-open]')}; const s = ${Q('[data-checkout-link-qr] svg')}; return { open: open?.href ?? null, qr: s ? Math.round(s.getBoundingClientRect().width) : 0 } })()`)
  check(`${W}: the link is made, with Open and its QR code, and the stepper is on Share`, String(url).startsWith(`${BASE}/pay/l/`) && made.open === url && made.qr >= 96 && (await steps()) === 'Store,Payout,Link,Share*', JSON.stringify({ url, ...made }))
  check(`${W}: it says what happens when the link is paid`, /When it is paid, the money goes straight to you/.test(String(await ev(TEXT))))
  check(`${W}: Copy link takes a real press`, await press('[data-checkout-link-copy]'))
  await sleep(250)
  check(`${W}: the clipboard holds the link`, (await clip()) === url)
  check(`${W}: still no secret and no word of one`, await clean())
  const s1 = await sideways()
  check(`${W}: the link step has no sideways scroll`, s1.sw <= s1.iw && s1.over.length === 0, JSON.stringify(s1))
  await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-05-link-made`)

  await ev(`${Q('[data-cko-link-done]')}?.scrollIntoView({ block: 'end' })`)
  await shot(`${PREFIX}-${S}-05b-link-made-end`)
  check(`${W}: "Go to my store" takes a real press`, await press('[data-cko-link-done]'))
  await until(`${PAGE} === 'store' && ${Q('[data-cko-facts]')} ? 1 : null`, 15000)
  await sleep(400)
  const f1 = await facts()
  check(`${W}: the store page: opened, link made, next is a paid order, and one optional line for a site`, f1 === 'store:done link:done paid:todo:NEXT key:todo', String(f1))
  const optional = String(await ev(`${Q('[data-fact="key"]')}?.innerText ?? ''`))
  check(`${W}: that line reads as optional`, /when you want to/.test(optional) && /optional/i.test(optional), optional.replace(/\n+/g, ' | '))
  const parts = await ev(`({ keys: ${Q('[data-cko-keys]')}?.getAttribute('data-cko-keys'), more: ${Q('[data-cko-signals-more]')}?.open ?? null, told: (document.querySelector('.ckd')?.textContent.match(/A webhook is a message/g) ?? []).length })`)
  check(`${W}: the key card is the quiet one, webhook messages are a closed line, and a webhook is explained once`, parts.keys === 'optional' && parts.more === false && parts.told === 1, JSON.stringify(parts))
  check(`${W}: the page asked for no key: its only writes are the store and the link`, writes.filter((w) => /\/api\/(checkout|keys)/.test(w)).join(',') === 'POST /api/checkout/merchant,POST /api/checkout/links', writes.join(','))
  const rows = seedRun('--rows', seed.owner)
  check(`${W}: the server stored one store, one link and no key`, rows.stores.length === 1 && rows.links.length === 1 && rows.keys.length === 0, JSON.stringify({ s: rows.stores.length, l: rows.links.length, k: rows.keys.length }))
  await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
  await shot(`${PREFIX}-${S}-06-store`)
  await ev(`${Q('[data-cko-seat="keys"]')}?.scrollIntoView({ block: 'start' })`)
  await sleep(200)
  await shot(`${PREFIX}-${S}-07-optional`)

  // The other way is one press away.
  check(`${W}: "Make my secret key" on the store page takes a real press`, await press('[data-cko-make-key]'))
  const key = await until(`${Q('[data-cko-key-secret]')}?.textContent || null`, 20000)
  const f2 = await until(`${Q('[data-fact="hook"]')} ? 1 : null`, 15000).then(facts)
  check(`${W}: the key stays on screen while the page turns into a site store's`, /^yf_[0-9a-f]{20,}$/.test(String(key)) && (await ev(`${Q('[data-cko-key-secret]')}?.textContent`)) === key && f2 === 'store:done key:done hook:todo:NEXT test:todo link:done paid:todo', String(f2))
  await shot(`${PREFIX}-${S}-08-key-made`)

  // Stock tokens on: the header follows the store's own setting.
  if (!(await offered())) check(`${W}: with the switch off the settings have no stock toggle`, !(await ev(`!!${Q('[data-cko-stocks-toggle]')}`)))
  else if (await press('[data-cko-stocks-toggle]')) {
    const on = await until(`/stock tokens/.test(document.querySelector('.dash__sub')?.innerText ?? '') ? document.querySelector('.dash__sub').innerText : null`, 15000)
    check(`${W}: with stock tokens accepted, the header says so`, !!on, String(on))
    await ev(`document.querySelector('.ckd')?.scrollIntoView({ block: 'start' })`)
    await shot(`${PREFIX}-${S}-09-stocks-on`)
  } else check(`${W}: "Accept stock tokens" takes a real press (the server runs with CHECKOUT_STOCK_SOURCES=1)`, false)
  const s2 = await sideways()
  check(`${W}: no sideways scroll, nothing past the right edge`, s2.sw <= s2.iw && s2.over.length === 0, JSON.stringify(s2))
  check(`${W}: the mock wallet was asked to sign nothing`, ((await ev('window.__asked || []')) ?? []).length === 0)
  await send('Target.closeTarget', { targetId })
}

try {
  for (const w of WIDTHS) {
    await run(w)
    await runLinks(w)
    await runStocks(w)
  }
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
  shop.close()
}
console.log(`\nmerchant drive: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
