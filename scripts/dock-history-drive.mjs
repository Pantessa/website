// PAST CHATS, DRIVEN (2026-12-16). Headless Chrome over CDP opens the apps
// page as a signed-in wallet (the scaffolding of scripts/apps-dock-drive.mjs),
// seeds a few chats through the chat API, and PRESSES LIKE A MOUSE (a drive
// that calls element.click() proves nothing about a press):
//   - the dock's empty state lists the newest three and counts the rest,
//   - the header's button opens the list over the thread; Escape puts it away,
//   - a row opens its chat: the address becomes /chat/<id>, the thread loads,
//     and the apps page with its dock is still what is showing,
//   - the open chat is marked in the list, and delete removes a row,
//   - on the full-width conversation the toolbar's button opens the drawer.
// Every request carries `x-yf-internal-run: 1`; the seeded chats are deleted
// at the end, pass or fail.
//
//   BASE=http://localhost:4791 node scripts/dock-history-drive.mjs --out=/abs/dir/prefix
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'

const arg = (name, dflt = null) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return dflt
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = Number(process.env.CDP_PORT ?? 9000 + Math.floor(Math.random() * 900))
const BASE = process.env.BASE ?? 'http://localhost:4700'
const W = Number(arg('w', 1440))
const H = Number(arg('h', 900))
const WAIT = Number(arg('wait', 9000))
const APPS = arg('apps', 'hyperliquid-free')
const OUT = arg('out')
const PROFILE = `/tmp/claude-dock-history-drive-${PORT}`
const HDR = { 'x-yf-internal-run': '1' }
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

for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: HDR })).status < 500) break
  } catch {
    /* not up yet */
  }
  await sleep(500)
}
const account = privateKeyToAccount(burnerKey())
const address = account.address
const session = await signIn(account)
const api = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie: `yf_session=${session}`, ...HDR, ...(init.headers ?? {}) } })

// Seed: five chats, oldest first, each with one exchange, so the list has an
// order to prove and "All N chats" has something to count.
const STAMP = Date.now().toString(36)
const TITLES = ['one', 'two', 'three', 'four', 'five'].map((w) => `History drive ${STAMP} ${w}`)
const seeded = []
// "four" remembers an app of its own (opening it brings that app back);
// the others recorded none (opening one keeps the apps on screen).
const OTHER_APP = arg('other', 'uniswap-free')
const directory = await (await api('/api/servers')).json()
const otherApp = directory.find((s) => s.slug === OTHER_APP)
if (!otherApp) throw new Error(`no ${OTHER_APP} in the directory`)
for (const title of TITLES) {
  const res = await api('/api/chats', { method: 'POST', body: JSON.stringify({ title, activeServerIds: title.endsWith(' four') ? [otherApp.id] : [] }) })
  if (res.status !== 201) throw new Error(`could not seed a chat (${res.status})`)
  const chat = await res.json()
  seeded.push({ id: chat.id, title })
  await api(`/api/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ role: 'user', content: `Ask of ${title}` }) })
  await api(`/api/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ role: 'assistant', content: `Answer of ${title}` }) })
  await sleep(40)
}
const newest = seeded[seeded.length - 1]
const target = seeded[1] // "two": not in the newest three, so only the full list reaches it

fs.rmSync(PROFILE, { recursive: true, force: true })
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })
let exitCode = 0
try {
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
  let id = 0
  const pending = new Map()
  const events = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
    } else events.push(d)
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const i = ++id
      pending.set(i, res)
      ws.send(JSON.stringify({ id: i, method, params, sessionId }))
    })
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result
  const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
  await send('Page.enable', {}, sessionId)
  await send('Runtime.enable', {}, sessionId)
  await send('Network.enable', {}, sessionId)
  await send('Network.setExtraHTTPHeaders', { headers: HDR }, sessionId)
  await send('Network.setCookie', { name: 'yf_session', value: session, url: BASE }, sessionId)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockWallet(address) }, sessionId)
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sessionId)
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)
  const ev = async (s) => {
    const r = await send('Runtime.evaluate', { expression: s, returnByValue: true, awaitPromise: true }, sessionId)
    return r.result?.result?.value
  }
  const until = async (expr, ms = 15000) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (await ev(expr)) return true
      await sleep(150)
    }
    return false
  }
  /** Press like a mouse: move to the element's centre, wait until it has
   *  stopped moving (a toolbar re-lays itself out as its doors arrive), check
   *  it is what the pointer would hit, then down and up. Returns false when
   *  it is covered or never settles. */
  const press = async (selector) => {
    const at = () =>
      ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return null
        el.scrollIntoView({ block: 'nearest' })
        const r = el.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
    let p = await at()
    if (!p) return false
    for (let i = 0; i < 12; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }, sessionId)
      await sleep(160)
      const q = await at()
      if (!q) return false
      const still = Math.abs(q.x - p.x) < 1 && Math.abs(q.y - p.y) < 1
      p = q
      if (still) break
      if (i === 11) return false
    }
    // Hit-test with the pointer already there (a control that shows on hover).
    const ok = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const hit = document.elementFromPoint(${p.x}, ${p.y}); return !!el && !!hit && (hit === el || el.contains(hit)) })()`)
    if (!ok) return false
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 }, sessionId)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 }, sessionId)
    return true
  }
  const key = async (k, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }, sessionId)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }, sessionId)
  }
  let shots = 0
  const shot = async (name) => {
    if (!OUT || OUT === true) return
    const s = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
    const file = `${OUT}-${++shots}-${name}.png`
    fs.writeFileSync(file, Buffer.from(s.result.data, 'base64'))
    console.log(`shot → ${file}`)
  }
  const bad = []
  const expect = (ok, what, extra) => {
    console.log(`${ok ? '✅' : '❌'} ${what}${!ok && extra !== undefined ? `\n     ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`)
    if (!ok) bad.push(what)
  }

  await send('Page.navigate', { url: `${BASE}/chat?mcps=${APPS}` }, sessionId)
  await sleep(WAIT)
  const ready = await until(`!!document.querySelector('[data-apps-page]') && !!document.querySelector('[data-chat-dock="open"] [data-composer-input]')`)
  if (!ready) throw new Error('the apps page with an open dock is not showing')

  // 1 ── The empty state offers the newest three and counts the rest.
  await until(`document.querySelectorAll('[data-dock-recent-row]').length >= 3`)
  const recent = await ev(`(() => ({ rows: [...document.querySelectorAll('[data-dock-recent] .apgd-chat__title')].map((e) => e.textContent), all: document.querySelector('[data-dock-recent-all]')?.textContent ?? null }))()`)
  expect(recent.rows.length === 3 && recent.rows[0] === newest.title && recent.rows[1] === seeded[3].title && recent.rows[2] === seeded[2].title, 'the empty dock lists the newest three chats, newest first', recent)
  expect(/^All \d+ chats$/.test(recent.all ?? ''), 'the empty dock counts the rest ("All N chats")', recent.all)
  await shot('recent')

  // 2 ── The header's button opens the list over the thread.
  expect(await press('[data-chat-dock="open"] [data-dock-history-open]'), 'the header\'s Past chats button takes a press')
  await until(`!!document.querySelector('[data-dock-history]')`, 4000)
  const open = await ev(`(() => {
    const h = document.querySelector('[data-dock-history]')
    if (!h) return null
    const dock = document.querySelector('[data-chat-dock]').getBoundingClientRect()
    const r = h.getBoundingClientRect()
    const input = document.querySelector('[data-chat-dock] [data-composer-input]')
    return {
      titles: [...h.querySelectorAll('.apgd-chat__title')].map((e) => e.textContent),
      covers: Math.abs(r.left - dock.left) <= 1 && Math.abs(r.right - dock.right) <= 1 && Math.abs(r.top - dock.top) <= 1 && Math.abs(r.bottom - dock.bottom) <= 1,
      composerHidden: !!input && getComputedStyle(input).visibility === 'hidden',
      focusOnBack: document.activeElement?.hasAttribute('data-dock-history-close') ?? false,
      overflowX: h.scrollWidth - h.clientWidth,
      pageStill: !!document.querySelector('[data-apps-page]'),
    }
  })()`)
  expect(!!open, 'the list opens')
  if (open) {
    const mine = open.titles.filter((t) => t.startsWith(`History drive ${STAMP}`))
    expect(mine.join('|') === [...TITLES].reverse().join('|'), 'the list holds every chat, newest first', mine)
    expect(open.covers, 'the list covers the dock and nothing else')
    expect(open.composerHidden, 'the composer under the list is out of reach')
    expect(open.focusOnBack, 'the keyboard lands on the list\'s way back')
    expect(open.overflowX <= 0, 'the list does not scroll sideways', open.overflowX)
    expect(open.pageStill, 'the apps page is still beside it')
  }
  await shot('list')

  // 3 ── Escape puts it away and gives the keyboard back.
  await key('Escape', 'Escape', 27)
  await until(`!document.querySelector('[data-dock-history]')`, 3000)
  const closed = await ev(`(() => ({ gone: !document.querySelector('[data-dock-history]'), focus: document.activeElement?.hasAttribute('data-dock-history-open') ?? false, composer: getComputedStyle(document.querySelector('[data-chat-dock] [data-composer-input]')).visibility }))()`)
  expect(closed.gone && closed.composer === 'visible', 'Escape puts the list away and the chat is back', closed)
  expect(closed.focus, 'the keyboard goes back to the button that opened it', closed)

  // 4 ── A row opens its chat, on the same page.
  await press('[data-chat-dock="open"] [data-dock-history-open]')
  await until(`!!document.querySelector('[data-dock-history-row="${target.id}"]')`, 4000)
  expect(await press(`[data-dock-history-row="${target.id}"]`), 'a row takes a press')
  const landed = await until(`location.pathname === '/chat/${target.id}' && !document.querySelector('[data-dock-history]') && [...document.querySelectorAll('[data-chat-dock="open"] [data-bubble]')].some((b) => b.textContent.includes(${JSON.stringify(`Answer of ${target.title}`)}))`, 20000)
  const after = await ev(`(() => ({ path: location.pathname, list: !!document.querySelector('[data-dock-history]'), page: !!document.querySelector('[data-apps-page]'), dock: document.querySelector('[data-chat-dock]')?.getAttribute('data-chat-dock') ?? null, bubbles: [...document.querySelectorAll('[data-chat-dock] [data-bubble]')].map((b) => b.textContent.slice(0, 60)) }))()`)
  expect(landed, 'the row opens its chat: its address, its messages, the list put away', after)
  expect(after.page && after.dock === 'open', 'the apps page and its dock are still what is showing', after)
  const APPS_ON = `[...document.querySelectorAll('[data-apps-page] [data-name], [data-apps-row] [data-name]')].map((e) => e.getAttribute('data-name'))`
  const keptApps = await ev(APPS_ON)
  expect(keptApps.length > 0, 'a chat that recorded no apps keeps the apps on screen (never a blank page)', keptApps)
  await shot('opened')

  // 5 ── The open chat is marked; delete removes a row for good.
  await press('[data-chat-dock="open"] [data-dock-history-open]')
  await until(`!!document.querySelector('[data-dock-history]')`, 4000)
  const marked = await ev(`(() => { const li = document.querySelector('[data-dock-history-row="${target.id}"]')?.closest('.apgd-chat'); return li ? { current: li.hasAttribute('data-current'), when: li.querySelector('.apgd-chat__when')?.textContent } : null })()`)
  expect(!!marked && marked.current && marked.when === 'open', 'the chat on screen is marked in the list', marked)
  await shot('list-current')
  const victim = seeded[0]
  const delSel = `.apgd-chat:has([data-dock-history-row="${victim.id}"]) [data-dock-history-delete]`
  expect(await press(delSel), 'a row\'s delete button takes a press')
  await until(`!document.querySelector('[data-dock-history-row="${victim.id}"]')`, 4000)
  await sleep(600)
  const gone = await api(`/api/chats/${victim.id}`)
  const stillOpen = await ev(`location.pathname === '/chat/${target.id}' && !!document.querySelector('[data-dock-history]')`)
  expect(gone.status === 404 && stillOpen, 'delete removes that chat, and only that chat', { status: gone.status, stillOpen })

  // 5b ── A chat that remembers its apps brings them back.
  const withApp = seeded[3]
  expect(await press(`[data-dock-history-row="${withApp.id}"]`), 'a second row takes a press')
  await until(`location.pathname === '/chat/${withApp.id}' && !document.querySelector('[data-dock-history]')`, 20000)
  const back = await until(`(${APPS_ON}).some((n) => /${otherApp.name.split(' ')[0]}/i.test(n ?? ''))`, 8000)
  expect(back, `a chat that remembers its apps brings them back (${otherApp.name})`, await ev(APPS_ON))
  await shot('opened-with-its-app')
  await press('[data-chat-dock="open"] [data-dock-history-open]')
  await until(`!!document.querySelector('[data-dock-history]')`, 4000)

  // 6 ── New chat from the list: a bare /chat, the empty dock, the page beside it.
  expect(await press('[data-dock-history-new]'), 'the list\'s New chat takes a press')
  const fresh = await until(`location.pathname === '/chat' && !document.querySelector('[data-dock-history]') && !!document.querySelector('[data-chat-dock="open"] [data-dock-empty]') && !!document.querySelector('[data-apps-page]')`, 15000)
  expect(fresh, 'New chat lands on an empty dock beside the apps page', await ev(`({ path: location.pathname, empty: !!document.querySelector('[data-dock-empty]'), page: !!document.querySelector('[data-apps-page]') })`))

  // 7 ── Full width: the toolbar's button opens the history drawer.
  expect(await press('[data-chat-dock="open"] [data-dock-expand]'), 'the dock expands to full width')
  await until(`!document.querySelector('[data-apps-page]') && !!document.querySelector('[data-chat-history]')`, 5000)
  expect(await press('[data-chat-history]'), 'the full-width chat\'s Past chats button takes a press')
  const drawer = await until(`[...document.querySelectorAll('aside span')].some((s) => s.textContent.trim() === 'Chat history') && [...document.querySelectorAll('aside span')].some((s) => s.textContent === ${JSON.stringify(newest.title)})`, 6000)
  expect(drawer, 'the history drawer opens beside the full-width chat, with the chats in it')
  expect((await ev(`document.querySelector('[data-chat-history]')?.getAttribute('aria-pressed')`)) === 'true', 'the button says the drawer is open')
  await sleep(700)
  await shot('full-width')

  const errors = events.filter((e) => e.sessionId === sessionId && e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? e.params.exceptionDetails?.text)
  expect(errors.length === 0, 'no page error', errors)
  console.log(bad.length ? `\n${bad.length} failed` : '\nthe past chats held')
  exitCode = bad.length ? 1 : 0
  ws.close()
} catch (e) {
  console.log(`❌ ${e instanceof Error ? e.message : e}`)
  exitCode = 1
} finally {
  for (const c of seeded) await api(`/api/chats/${c.id}`, { method: 'DELETE' }).catch(() => {})
  chrome.kill()
  await new Promise((r) => chrome.once('exit', r))
  fs.rmSync(PROFILE, { recursive: true, force: true })
}
process.exit(exitCode)
