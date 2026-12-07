// THE SCAN-LIMIT DRIVE (squad scan-gtm, lane qa, 2026-12-01).
//
// Every place a scan is refused must offer a door that is not "Dismiss": for a
// visitor signed in whose free scan is used (and who holds no answers) that door
// is pricing; for a signed-out visitor it is a sign-in (or pricing). Pressing it
// must land where it says, and the way back from /pricing must land on the same
// handle and market.
//
// Headless Chrome over CDP (the recipe of scripts/landing-shot.mjs). Every press
// is a real mouse press through Input.dispatchMouseEvent, never element.click()
// (a press that skips hit-testing proves nothing). Two visitors × three sizes ×
// three surfaces:
//   (a) chart  /t/<SYM>?x=<handle>&chart=classic → the note under the handle pill
//   (b) record /x/<handle>/<SYM>                  → the record page's refusal
//   (c) door   /x → type the handle and market → press Plot → where it lands
//
//   node scripts/scan-gtm-drive.mjs --base=http://localhost:4836 --port=9636 \
//     --out=/abs/shots --tag=before|after [--handle=somebody_new] [--sym=NVDA] [--only=1440,390] [--who=out,in]
//
// THE SERVER it runs against must be a FAKE-MODE server with the real limit on:
//   XCALLS_FAKE=1 MK2_AI_MOCK=1 XCALLS_FREE_SCANS=1 XCALLS_GUEST_SCANS=0 npx next dev -p 4836
// (never a server without XCALLS_FAKE=1: .env.local holds a real X key). This
// process itself never sets XCALLS_FAKE and never starts a scan: a scan POST seen
// from the page is reported, and the handle is one nobody has scanned, which the
// fake source answers with no posts.
//
// The signed-in visitor is a THROWAWAY wallet (random address, never the burner),
// with a session minted from SESSION_SECRET the way the other drives do, and its
// one free scan marked used by one x_scans row (status done, cost 0, handle
// `qadrive_seed`) on the TEST database. Every row this run made is deleted at the
// end: that seed row, and any x_scans row for the drive's handle started after
// the run began. DATABASE_URL and SESSION_SECRET are read from .env.local when
// the environment lacks them; neither is printed. The run refuses a DATABASE_URL
// whose host is not the TEST host.
//
// One line per step (PASS / FAIL / INFO), one PNG per step, exit 1 on any FAIL.

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
const flag = (k, d) => {
  const hit = args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`))
  if (!hit) return d
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const BASE = String(flag('base', process.env.BASE ?? 'http://localhost:4836')).replace(/\/$/, '')
const ORIGIN = new URL(BASE).origin
const PORT = Number(flag('port', 9636))
const OUT = flag('out')
const TAG = String(flag('tag', 'before'))
const HANDLE = String(flag('handle', 'somebody_new')).toLowerCase()
const SYM = String(flag('sym', 'NVDA')).toUpperCase()
const ONLY = String(flag('only', ''))
const WHO = String(flag('who', 'out,in')).split(',')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const TEST_DB_HOST = 'ep-tiny-butterfly'
const SEED_HANDLE = 'qadrive_seed'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!OUT || OUT === true) {
  console.error('scan-gtm-drive: --out=/absolute/dir is required')
  process.exit(2)
}
fs.mkdirSync(String(OUT), { recursive: true })

// ---- env (never printed) -------------------------------------------------------------
const envFile = fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : ''
const envOf = (k) => (process.env[k] ?? (envFile.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '')).trim().replace(/^"|"$/g, '')
if (process.env.XCALLS_FAKE) console.log('INFO  XCALLS_FAKE is set on the DRIVE process: it belongs on the server only (ignored here)')

let failed = 0
let total = 0
const lines = []
function step(ok, name, found) {
  total++
  if (!ok) failed++
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name} :: ${found}`
  lines.push(line)
  console.log(line)
}
const info = (name, found) => console.log(`INFO  ${name} :: ${found}`)

// ---- server preflight ------------------------------------------------------------------
{
  let ok = false
  for (let i = 0; i < 120 && !ok; i++) {
    try {
      ok = (await fetch(`${BASE}/api/x/handles`, { headers: { 'x-yf-internal-run': '1' } })).status < 500
    } catch {
      await sleep(500)
    }
  }
  if (!ok) {
    console.error(`scan-gtm-drive: no server at ${BASE}`)
    process.exit(2)
  }
  const r = await (await fetch(`${BASE}/api/x/record?handle=${HANDLE}&sym=${SYM}`, { headers: { 'x-yf-internal-run': '1' } })).json()
  if (r.status !== 'unscanned') {
    console.error(`scan-gtm-drive: @${HANDLE} on ${SYM} is "${r.status}" here, not unscanned: pick another --handle`)
    process.exit(2)
  }
  info('preflight', `@${HANDLE} on ${SYM} is unscanned; guest canScan=${r.canScan}`)
}

// ---- the signed-in visitor: a throwaway wallet whose free scan is used ---------------
const runStart = new Date()
const ADDR = `0x${crypto.randomBytes(20).toString('hex')}`
const REQUESTER = `w:${ADDR}`
let prisma = null
let sessionToken = null
if (WHO.includes('in')) {
  const dbUrl = envOf('DATABASE_URL')
  if (!dbUrl.includes(TEST_DB_HOST)) {
    console.error('scan-gtm-drive: DATABASE_URL is not the TEST database; refusing to seed')
    process.exit(2)
  }
  process.env.DATABASE_URL = dbUrl
  const { PrismaClient } = await import('@prisma/client')
  prisma = new PrismaClient()
  const { SignJWT } = await import('jose')
  const secret = envOf('SESSION_SECRET')
  if (secret.length < 16) {
    console.error('scan-gtm-drive: no SESSION_SECRET')
    process.exit(2)
  }
  sessionToken = await new SignJWT({ address: ADDR }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(secret))
  await prisma.xScan.create({
    data: { id: `qadrive-${crypto.randomBytes(6).toString('hex')}`, handle: SEED_HANDLE, symbol: 'BTC', status: 'done', provider: 'qa-drive', requestedBy: REQUESTER, isInternal: false, note: 'scan-gtm drive seed: the free scan is used', startedAt: new Date(), finishedAt: new Date(), costUsd: 0, reservedUsd: 0 },
  })
  const look = await (await fetch(`${BASE}/api/x/record?handle=${HANDLE}&sym=${SYM}`, { headers: { 'x-yf-internal-run': '1', cookie: `yf_session=${sessionToken}` } })).json()
  info('seed', `throwaway wallet ${ADDR.slice(0, 8)}… free scan used; record says canScan=${look.canScan} reason="${(look.reason ?? '').slice(0, 90)}" next=${JSON.stringify((look.next ?? []).map((n) => n.href))}`)
}

async function cleanup() {
  if (!prisma) return
  try {
    const a = await prisma.xScan.deleteMany({ where: { requestedBy: REQUESTER } })
    const b = await prisma.xScan.deleteMany({ where: { handle: HANDLE, startedAt: { gte: runStart } } })
    info('cleanup', `deleted ${a.count} seed row(s) and ${b.count} row(s) for @${HANDLE} made during the run`)
  } catch (e) {
    console.log(`FAIL  cleanup :: ${String(e?.message ?? e).slice(0, 160)}`)
    failed++
  } finally {
    await prisma.$disconnect()
  }
}

// ---- the browser -----------------------------------------------------------------------
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), `claude-scan-gtm-drive-${PORT}-`))
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })

const SIZES = [
  { w: 1440, h: 900 },
  { w: 390, h: 844 },
  { w: 320, h: 640 },
].filter((s) => !ONLY || ONLY.split(',').includes(String(s.w)))

// Where a record page's refusal lives (today's markup and the likely homes of a new one), and what is not part of it
// (the side door block offers Verify with X on every record page, refusal or not).
const RECORD_SCOPE = 'main .xrc__main, main[data-xrc] header, main [data-xrc-refusal], main [role="alert"], main [role="status"], main [data-scan]'
const RECORD_EXCLUDE = '.xrc__side, nav, footer'

// What the page offers inside a region, classified. Pure page-side code, run via Runtime.evaluate.
const DOORS_JS = (scopeSel, excludeSel) => `(() => {
  const scopes = [...document.querySelectorAll(${JSON.stringify(scopeSel)})].filter((e) => e.getClientRects().length)
  const ex = ${JSON.stringify(excludeSel)}
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[aria-hidden="true"]') }
  const seen = new Set(); const out = []
  // Each door is marked so the press can find it again after a scroll (the marks of an earlier read are cleared first).
  for (const el of document.querySelectorAll('[data-drive-door]')) el.removeAttribute('data-drive-door')
  for (const s of scopes) for (const el of s.querySelectorAll('a[href], button, [role="button"]')) {
    if (seen.has(el) || !vis(el) || (ex && el.closest(ex))) continue
    seen.add(el)
    const text = (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim()
    const href = el.tagName === 'A' ? el.getAttribute('href') : null
    let url = null; try { url = href ? new URL(href, location.href) : null } catch {}
    const r = el.getBoundingClientRect()
    let kind = 'other'
    if (/^dismiss$/i.test(text)) kind = 'dismiss'
    else if ((url && url.origin === location.origin && url.pathname === '/pricing') || /\\b(pricing|plans?|get answers|buy answers|answers? pack)\\b/i.test(text)) kind = 'pricing'
    else if (/verify with x/i.test(text)) kind = 'verify-x'
    else if (/\\b(sign in|log in|sign up|create an account|connect (a |your )?wallet)\\b/i.test(text)) kind = 'signin'
    el.setAttribute('data-drive-door', String(out.length))
    out.push({ i: out.length, kind, text: text.slice(0, 60), href, w: Math.round(r.width), h: Math.round(r.height), x: r.x + r.width / 2, y: r.y + r.height / 2 })
  }
  const words = scopes.map((s) => s.innerText.replace(/\\s+/g, ' ').trim()).join(' | ').slice(0, 260)
  return { found: scopes.length, doors: out, words }
})()`

async function main() {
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
  const listeners = new Set()
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
    } else if (d.method === 'Fetch.requestPaused') {
      const url = d.params.request.url
      // Same-origin requests carry the internal mark. A document leaving the site (Verify with X → x.com) is stopped here:
      // the drive never follows a door off the site.
      if (!url.startsWith(ORIGIN)) {
        if (d.params.resourceType === 'Document') {
          ws.send(JSON.stringify({ id: ++id, method: 'Fetch.failRequest', params: { requestId: d.params.requestId, errorReason: 'BlockedByClient' }, sessionId: d.sessionId }))
          for (const l of listeners) l({ method: 'drive.offsite', sessionId: d.sessionId, url })
        } else ws.send(JSON.stringify({ id: ++id, method: 'Fetch.continueRequest', params: { requestId: d.params.requestId }, sessionId: d.sessionId }))
        return
      }
      const headers = Object.entries(d.params.request.headers ?? {}).map(([name, value]) => ({ name, value: String(value) }))
      headers.push({ name: 'x-yf-internal-run', value: '1' })
      ws.send(JSON.stringify({ id: ++id, method: 'Fetch.continueRequest', params: { requestId: d.params.requestId, headers }, sessionId: d.sessionId }))
    } else for (const l of listeners) l(d)
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const i = ++id
      pending.set(i, res)
      ws.send(JSON.stringify({ id: i, method, params, sessionId }))
    })

  for (const who of WHO) {
    for (const size of SIZES) {
      const tag = `${who === 'in' ? 'signedin' : 'signedout'}-${size.w}x${size.h}`
      const { browserContextId } = (await send('Target.createBrowserContext', { disposeOnDetach: true })).result
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId })).result
      const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
      const S = (method, params = {}) => send(method, params, sessionId)
      const errors = []
      const bad = []
      const scanPosts = []
      const offsite = []
      const urls = new Map()
      listeners.add((d) => {
        if (d.sessionId !== sessionId) return
        if (d.method === 'drive.offsite') offsite.push(d.url)
        if (d.method === 'Runtime.exceptionThrown') errors.push(`exception: ${(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text ?? '').split('\n')[0].slice(0, 160)}`)
        if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(`console.error: ${(d.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 160)}`)
        if (d.method === 'Network.requestWillBeSent') {
          urls.set(d.params.requestId, d.params.request.url)
          if (d.params.request.method === 'POST' && d.params.request.url.startsWith(`${ORIGIN}/api/x/scan`)) scanPosts.push(d.params.request.url)
        }
        if (d.method === 'Network.responseReceived' && d.params.response.status >= 400 && d.params.response.url.startsWith(ORIGIN)) bad.push(`${d.params.response.status} ${d.params.response.url.slice(ORIGIN.length).slice(0, 90)}`)
        if (d.method === 'Network.loadingFailed' && !d.params.canceled && (urls.get(d.params.requestId) ?? '').startsWith(ORIGIN)) bad.push(`${d.params.errorText} ${(urls.get(d.params.requestId) ?? '').slice(ORIGIN.length).slice(0, 90)}`)
      })
      await S('Page.enable')
      await S('Runtime.enable')
      await S('Network.enable')
      await S('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
      await S('Emulation.setDeviceMetricsOverride', { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: size.w < 768 })
      if (size.w < 768) await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await S('Emulation.setFocusEmulationEnabled', { enabled: true })
      await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      if (who === 'in') await S('Network.setCookie', { name: 'yf_session', value: sessionToken, url: BASE, httpOnly: true })

      const ev = async (expression) => {
        const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
        if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)
        return r.result?.result?.value
      }
      const waitFor = async (expr, ms = 15000) => {
        const t0 = Date.now()
        while (Date.now() - t0 < ms) {
          if (await ev(expr).catch(() => false)) return Date.now() - t0
          await sleep(250)
        }
        return -1
      }
      const open = async (p, settle = 2500) => {
        errors.length = 0
        bad.length = 0
        await S('Page.navigate', { url: `${BASE}${p}` })
        await sleep(300)
        await waitFor('document.readyState === "complete"', 45000)
        await sleep(settle)
      }
      const shot = async (name) => {
        const r = await S('Page.captureScreenshot', { format: 'png' })
        const file = path.join(String(OUT), `${TAG}-${name}-${tag}.png`)
        if (r.result?.data) fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
        return path.basename(file)
      }
      const press = async (x, y) => {
        await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        await S('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
        await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
      }
      // A real press on the first visible element matching `sel` (scrolled into view first). Hit-tested: the point's
      // top element must be the target or inside it, or the press is reported as landing on something else.
      const pressSel = async (sel, nth = 0) => {
        const p = await ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')[${nth}]; if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'nearest' }); return true })()`)
        if (!p) return { ok: false, why: `nothing matches ${sel}` }
        await sleep(300)
        const at = await ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')[${nth}]; const r = el.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === el || el.contains(top)), top: top ? top.tagName + '.' + String(top.className).slice(0, 40) : null } })()`)
        await press(at.x, at.y)
        return { ok: at.hit, why: at.hit ? '' : `press at its centre hits ${at.top}` }
      }
      const here = () => ev('location.pathname + location.search')
      const overflow = () => ev('document.documentElement.scrollWidth > innerWidth + 1')
      const extras = async (where) => {
        if (errors.length) info(`[${tag}] ${where}: page errors`, errors.slice(0, 3).join(' | '))
        if (bad.length) info(`[${tag}] ${where}: failed requests`, [...new Set(bad)].slice(0, 5).join(' | '))
        if (await overflow().catch(() => false)) info(`[${tag}] ${where}: horizontal overflow`, `${await ev('document.documentElement.scrollWidth')}px in ${size.w}px`)
      }

      // The ONE door a visitor in this state should be offered: pricing for the signed-in visitor with no answers,
      // a sign-in (the unified modal) or pricing for a stranger. Verify with X is listed but never pressed (it leaves).
      const pickDoor = (doors) => {
        const want = who === 'in' ? ['pricing'] : ['signin', 'pricing']
        for (const k of want) {
          const d = doors.find((x) => x.kind === k)
          if (d) return d
        }
        return null
      }
      const sameTarget = (p) => {
        try {
          const u = new URL(p, BASE)
          const parts = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s).toLowerCase())
          if (parts[0] === 't') return parts[1] === SYM.toLowerCase() && (u.searchParams.get('x') ?? '').toLowerCase() === HANDLE
          if (parts[0] === 'x') return parts[1] === HANDLE && (parts[2] ?? '') === SYM.toLowerCase()
          return false
        } catch {
          return false
        }
      }

      // One surface: find the door, shoot, press it, check where it lands, and the way back.
      const surface = async (name, scopeSel, excludeSel) => {
        const got = await ev(DOORS_JS(scopeSel, excludeSel))
        const shotFile = await shot(name)
        const doors = got.doors
        const list = doors.map((d) => `${d.kind}:"${d.text}"${d.href ? `→${d.href}` : ''}(${d.h}px)`).join(', ') || 'none'
        const door = pickDoor(doors)
        const label = `[${tag}] (${name})`
        step(!!door, `${label} a door that is not Dismiss (${who === 'in' ? 'pricing' : 'sign-in or pricing'})`, `${got.found ? `"${got.words}"` : `no region ${scopeSel}`} :: doors ${list} :: ${shotFile}`)
        if (!door) return
        if (size.w < 768) step(door.h >= 44, `${label} the door is a real press target, ≥44px tall`, `${door.kind} "${door.text}" ${door.w}x${door.h}`)
        // Press it like a thumb: scrolled into view and measured again first (as pressSel does). On a phone the note
        // under the handle pill can sit below the fold, and a press at the unscrolled centre lands on the bottom nav.
        const before = await here()
        errors.length = 0
        const pressed = await pressSel(`[data-drive-door="${door.i}"]`)
        if (!pressed.ok) info(`${label} press`, pressed.why)
        await sleep(2500)
        await waitFor('document.readyState === "complete"', 20000)
        const after = await here()
        const pressFile = await shot(`${name}-pressed`)
        if (door.kind === 'pricing') {
          const u = new URL(after, BASE)
          const backRaw = u.searchParams.get('back')
          step(u.pathname === '/pricing', `${label} the pricing door lands on /pricing`, `${after} :: ${pressFile}`)
          step(!!backRaw && sameTarget(backRaw), `${label} /pricing carries back= to @${HANDLE} on ${SYM}`, `back=${backRaw ?? '(none)'}`)
          if (u.pathname === '/pricing') {
            // The way back: a visible same-site link on /pricing that returns to the same handle and market.
            await sleep(1000)
            const backLinks = await ev(`[...document.querySelectorAll('main a[href], a[href]')].filter(a => a.getClientRects().length).map(a => a.getAttribute('href')).filter(h => h && !h.startsWith('#'))`)
            const hit = (backLinks ?? []).findIndex((h) => sameTarget(h))
            if (hit < 0) {
              step(false, `${label} /pricing offers a way back to @${HANDLE} on ${SYM}`, `no link to it among ${(backLinks ?? []).length} links`)
            } else {
              const href = backLinks[hit]
              const sel = `a[href="${href.replace(/"/g, '\\"')}"]`
              const r = await pressSel(sel)
              await sleep(2500)
              await waitFor('document.readyState === "complete"', 20000)
              const back = await here()
              const backFile = await shot(`${name}-back`)
              step(r.ok && sameTarget(back), `${label} the way back lands on @${HANDLE} on ${SYM}`, `${href} → ${back} ${r.why} :: ${backFile}`)
            }
          }
        } else if (door.kind === 'signin') {
          const modal = await waitFor(`[...document.querySelectorAll('[role="dialog"]')].some(d => d.getClientRects().length && /sign in|create an account|connect/i.test((d.getAttribute('aria-label') || '') + ' ' + d.innerText))`, 6000)
          step(modal >= 0, `${label} the sign-in door opens the sign-in modal`, `${after} :: ${pressFile}`)
          step(after === before || sameTarget(after), `${label} the sign-in keeps the visitor on @${HANDLE} on ${SYM}`, `${before} → ${after}`)
          await S('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          await S('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        }
        if (offsite.length) info(`${label} offsite`, offsite.splice(0).join(' '))
      }

      try {
        // (a) the chart: the note under the handle pill (Nate's screen), and the Calls strip under the chart.
        await open(`/t/${SYM}?x=${HANDLE}&chart=classic`, 3500)
        // The record read can be slow on a cold dev server or a busy TEST database; the strip then says the record "did not
        // load". That is the environment, not the state under test: one reload, said out loud.
        let w = await waitFor(`!!document.querySelector('[data-called-note]:not([data-called-note="loading"]):not([data-called-note="scanning"]):not([data-called-note="failed"])')`, 30000)
        if (w < 0) {
          info(`[${tag}] (chart-note) retry`, `no note after 30s (strip: "${await ev(`(document.querySelector('section.xcc')?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 80)`)}"); reloading once`)
          await shot('chart-note-noload')
          await open(`/t/${SYM}?x=${HANDLE}&chart=classic`, 3500)
          w = await waitFor(`!!document.querySelector('[data-called-note]:not([data-called-note="loading"]):not([data-called-note="scanning"]):not([data-called-note="failed"])')`, 30000)
        }
        await sleep(800)
        const note = await ev(`(() => { const n = [...document.querySelectorAll('[data-called-note]')].find(e => e.getClientRects().length); const s = [...document.querySelectorAll('[data-called-status]')].map(e => e.dataset.calledStatus); return { note: n ? n.dataset.calledNote : null, text: n ? n.innerText.replace(/\\s+/g, ' ').slice(0, 200) : null, statuses: s } })()`)
        info(`[${tag}] (chart-note) note`, JSON.stringify(note))
        await surface('chart-note', '[data-called-note]', null)
        await extras('chart')
        if (scanPosts.length) step(false, `[${tag}] (chart) no scan POST from opening an address`, scanPosts.join(' '))
        scanPosts.length = 0

        // (b) the record page.
        await open(`/x/${HANDLE}/${SYM}`, 2500)
        if (scanPosts.length) step(false, `[${tag}] (record) no scan POST from opening an address`, scanPosts.join(' '))
        scanPosts.length = 0
        {
          // The page may say no on arrival, or only after the visitor presses its Scan button (the page is drawn without
          // knowing who is looking). Either way the visitor ends at a refusal: press Scan when no door is there yet.
          const first = await ev(DOORS_JS(RECORD_SCOPE, RECORD_EXCLUDE))
          const scanBtn = first.doors.find((d) => d.kind === 'other' && /^scan\b/i.test(d.text) && !d.href)
          if (!pickDoor(first.doors) && scanBtn) {
            const f = await shot('record-arrival')
            info(`[${tag}] (record) arrival`, `the page offers "${scanBtn.text}" to a visitor who cannot scan; no door until it is pressed :: ${f}`)
            await press(scanBtn.x, scanBtn.y)
            await waitFor(`!!document.querySelector('[data-scan="refused"], main [role="alert"]') || !document.querySelector('[data-scan]')`, 25000)
            await sleep(1200)
            info(`[${tag}] (record) Scan pressed`, `scan POSTs: ${scanPosts.length}; now ${await ev(`document.querySelector('[data-scan]')?.dataset.scan ?? 'no scan control'`)}`)
            scanPosts.length = 0
          }
        }
        await surface('record', RECORD_SCOPE, RECORD_EXCLUDE)
        await extras('record')

        // (c) the /x door: type the handle and the market, press Plot.
        await open('/x', 2500)
        {
          const label = `[${tag}] (xdoor)`
          const input = await pressSel('form.xcc-door--page [data-called-input], [data-called-input]')
          if (!input.ok && /nothing matches/.test(input.why)) {
            step(false, `${label} the handle field`, input.why)
          } else {
            await S('Input.insertText', { text: HANDLE })
            await sleep(200)
            const mk = await pressSel('form.xcc-door--page .xcc-door__market')
            if (mk.ok || !/nothing matches/.test(mk.why)) {
              await ev(`(() => { const m = document.querySelector('form.xcc-door--page .xcc-door__market'); m.focus(); m.select(); })()`)
              await S('Input.insertText', { text: SYM })
              await sleep(200)
            }
            const typed = await ev(`(() => ({ h: document.querySelector('form.xcc-door--page [data-called-input]')?.value, m: document.querySelector('form.xcc-door--page .xcc-door__market')?.value }))()`)
            info(`${label} typed`, JSON.stringify(typed))
            await shot('xdoor-typed')
            const plot = await pressSel('form.xcc-door--page button[type="submit"]')
            await sleep(3000)
            await waitFor('document.readyState === "complete"', 30000)
            // A scan the press starts by itself, or a confirm line: give either a moment to answer.
            await waitFor(`!document.querySelector('[data-scan="running"]')`, 20000)
            await sleep(1500)
            const landed = await here()
            step(plot.ok, `${label} Plot is a real press target`, plot.why || 'pressed')
            info(`${label} landed`, `${landed}; scan POSTs from the press: ${scanPosts.length}`)
            await surface('xdoor', `${RECORD_SCOPE}, main .xcc-door--page`, RECORD_EXCLUDE)
            await extras('xdoor')
          }
        }

        // (d) the owner's own screen, as he reported it: the chart's default look (no `chart=classic`) and /pricing with
        // the way back to it. Shots only, plus an INFO line of what the note offers; the steps above carry the asserts.
        if (who === 'in') {
          await open(`/t/${SYM}?x=${HANDLE}`, 3500)
          await waitFor(`!!document.querySelector('[data-called-note]:not([data-called-note="loading"]):not([data-called-note="scanning"])')`, 30000)
          await ev(`document.querySelector('[data-called-note]')?.scrollIntoView({ block: 'center' })`).catch(() => {})
          await sleep(800)
          const ex = await ev(DOORS_JS('[data-called-note]', null))
          info(`[${tag}] (exact) /t/${SYM}?x=${HANDLE}`, `doors ${ex.doors.map((d) => `${d.kind}:"${d.text}"${d.href ? `→${d.href}` : ''}`).join(', ') || 'none'} :: ${await shot('exact-chart')}`)
          await open(`/pricing?back=${encodeURIComponent(`/t/${SYM}?x=${HANDLE}`)}`, 2500)
          info(`[${tag}] (exact) /pricing?back=`, await shot('exact-pricing'))
        }
      } catch (e) {
        step(false, `[${tag}] drive ran to the end`, String(e?.stack ?? e).split('\n').slice(0, 2).join(' | '))
      }
      await send('Target.closeTarget', { targetId })
      await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
    }
  }
  ws.close()
}

try {
  await main()
} catch (e) {
  step(false, 'drive ran', String(e?.message ?? e))
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise((r) => chrome.once('exit', r))
    chrome.kill('SIGKILL')
    await gone
  }
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  } catch {
    /* a helper still writing */
  }
  await cleanup()
}
console.log(`\n${TAG}: ${total - failed} / ${total} PASS${failed ? `, ${failed} FAIL` : ''}`)
process.exit(failed ? 1 : 0)
