// THE LANDING'S EYES (squad landing, 2026-11-10): one headless-Chrome shot +
// measure tool every lane uses to SEE its own work and prove the page's
// posture at a width. No Playwright on this machine: Chrome over CDP through
// Node's own WebSocket (the recipe scripts/guest-chat-drive.mjs proved).
//
//   BASE=http://localhost:4500 node scripts/landing-shot.mjs --path=/ --w=1440 --h=900 --out=/abs/dir --name=home
//
// Flags (all optional but --out):
//   --path=/            the page (default /)
//   --w= --h=           viewport (1440x900; 375x812 and 390x844 are the phone)
//   --dpr=1             device pixel ratio (2 for a crisp crop to read small type)
//   --theme=dark|light  emulates prefers-color-scheme
//   --full              the whole document, not the viewport (tall pages: prefer --sel)
//   --sel=<css>         shoot just this element (scrolled into view, clipped to its box)
//   --scroll=<css|px>   scroll this element into view (or to a y offset) before the shot
//   --click=<css>       click this element (center point, a real mouse event) before the shot
//   --hover=<css>       hover it before the shot
//   --eval=<js>         run this in the page after load, before the shot; its value is printed as `eval`
//   --hide=a,b          hide these selectors (a fixed overlay sits on an element crop)
//   --ls=k=v            localStorage entry set BEFORE the page's own scripts (repeatable; v may be JSON)
//   --reduce            emulate prefers-reduced-motion: reduce
//   --wait=2500         settle time after load, ms
//   --rect=a,b,c        print the bounding box of each selector
//   --port=9500         CDP port — give every lane its own
//   --scope=main        where smallTargets looks (`body` takes the top bar, tab bar and footer too)
//   --ua=<string>       user agent override (e.g. an iPhone UA with "Twitter for iPhone" for X's in-app browser)
//   --name=shot         file name stem
//
// Prints one JSON line: { file, width, height, docWidth, overflowX, smallTargets,
// errors, sockets, rects, title, eval, cutRight, gutter, smallInputs, ellipsis,
// darkFills, console, failed }. `overflowX` is true when the document is
// wider than the viewport (a phone must be false). `smallTargets` lists visible
// links/buttons/tabs/summaries/labels-that-press inside --scope (default `main`)
// under 44px on the short side — only reported when --w is under 768.
// The strict half (squad called-prime, qa): `cutRight` lists every visible box
// past the left/right edge that is NOT inside a scroll rail — `cut:` when an
// `overflow: hidden` ancestor clips it (overflowX stays false for those),
// `none:` when nothing does. `railCuts` names text a horizontal scroll rail
// cuts at its visible edge (a rail may run off; it must not cut a word blind). `gutter` lists text inside the 16px side gutters,
// `smallInputs` focusable fields under 16px (iOS zooms), `ellipsis` text cut
// with an ellipsis, `darkFills` near-black fills in the light theme, `console`
// console errors and `failed` failed or 4xx/5xx requests (`own:` same origin,
// `ext:` third party). `sockets` counts WebSockets the page opened (the home
// opens none). Exit code 1 on a page error, so a lane can gate on it.
//
// Every same-origin request carries `x-yf-internal-run: 1` — nothing here reads
// as a stranger's visit. Third-party requests do not: the header would turn
// them into CORS preflights the font and wallet hosts refuse.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
const flag = (k, d) => {
  const hit = args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`))
  if (!hit) return d
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const flags = (k) => args.filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3))

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BASE = process.env.BASE ?? 'http://localhost:4500'
const PORT = Number(flag('port', 9500))
const W = Number(flag('w', 1440))
const H = Number(flag('h', 900))
const DPR = Number(flag('dpr', 1))
const PATHNAME = String(flag('path', '/'))
const OUT = flag('out')
const NAME = String(flag('name', 'shot'))
const WAIT = Number(flag('wait', 2500))
const SCOPE = String(flag('scope', 'main'))
if (!OUT || OUT === true) {
  console.error('landing-shot: --out=/absolute/dir is required')
  process.exit(2)
}
fs.mkdirSync(OUT, { recursive: true })
// A fresh profile per run: Chrome's helpers can still be writing into the old
// one after the kill, and removing it under them is the ENOTEMPTY exit.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), `claude-landing-shot-${PORT}-`))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ORIGIN = new URL(BASE).origin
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
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
    } else if (d.method === 'Fetch.requestPaused') {
      // Only same-origin requests are paused (the pattern below): mark them internal.
      const headers = Object.entries(d.params.request.headers ?? {}).map(([name, value]) => ({ name, value: String(value) }))
      headers.push({ name: 'x-yf-internal-run', value: '1' })
      ws.send(JSON.stringify({ id: ++id, method: 'Fetch.continueRequest', params: { requestId: d.params.requestId, headers }, sessionId: d.sessionId }))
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
  const S = (method, params = {}) => send(method, params, sessionId)
  await S('Page.enable')
  await S('Runtime.enable')
  await S('Network.enable')
  await S('Log.enable')
  await S('Fetch.enable', { patterns: [{ urlPattern: `${ORIGIN}/*`, requestStage: 'Request' }] })
  const ua = flag('ua')
  if (ua && ua !== true) await S('Emulation.setUserAgentOverride', { userAgent: String(ua), platform: /iPhone|iPad/.test(String(ua)) ? 'iPhone' : undefined })
  await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DPR, mobile: W < 768 })
  if (W < 768) await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await S('Emulation.setFocusEmulationEnabled', { enabled: true })
  const media = []
  const theme = flag('theme')
  if (theme === 'dark' || theme === 'light') media.push({ name: 'prefers-color-scheme', value: theme })
  if (flag('reduce')) media.push({ name: 'prefers-reduced-motion', value: 'reduce' })
  if (media.length) await S('Emulation.setEmulatedMedia', { features: media })
  const ls = flags('ls').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])
  if (ls.length) {
    await S('Page.addScriptToEvaluateOnNewDocument', { source: `try { for (const [k, v] of ${JSON.stringify(ls)}) localStorage.setItem(k, v) } catch {}` })
  }
  const ev = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)
    return r.result?.result?.value
  }

  // The server may still be starting.
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}${PATHNAME}`, { headers: { 'x-yf-internal-run': '1' } })).status < 500) break
    } catch {
      /* not up yet */
    }
    await sleep(500)
  }
  await S('Page.navigate', { url: `${BASE}${PATHNAME}` })
  for (let i = 0; i < 80; i++) {
    if ((await ev('document.readyState').catch(() => '')) === 'complete') break
    await sleep(250)
  }
  await sleep(WAIT)

  const center = async (sel) =>
    ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)

  // --hide=a,b : take these out of the shot (the floating Ask pill is fixed to
  // the viewport and lands on top of an element crop).
  const hide = flag('hide')
  if (hide && hide !== true) {
    await ev(`for (const el of document.querySelectorAll(${JSON.stringify(String(hide))})) el.style.visibility = 'hidden'`)
  }
  const scroll = flag('scroll')
  if (scroll && scroll !== true) {
    if (/^\d+$/.test(scroll)) await ev(`window.scrollTo(0, ${Number(scroll)})`)
    else await ev(`document.querySelector(${JSON.stringify(scroll)})?.scrollIntoView({ block: 'start' })`)
    await sleep(500)
  }
  const js = flag('eval')
  let evalOut
  if (js && js !== true) {
    evalOut = await ev(String(js)).catch((e) => `ERR ${e.message}`)
    await sleep(400)
  }
  const hover = flag('hover')
  if (hover && hover !== true) {
    const p = await center(hover)
    if (p) await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y })
    await sleep(400)
  }
  const click = flag('click')
  if (click && click !== true) {
    const p = await center(click)
    if (!p) console.error(`landing-shot: --click found nothing for ${click}`)
    else {
      await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y })
      await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 })
      await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 })
    }
    await sleep(900)
  }

  const metrics = await ev(`(() => {
    const de = document.documentElement
    const out = { width: innerWidth, height: innerHeight, docWidth: de.scrollWidth, docHeight: de.scrollHeight, title: document.title, path: location.pathname + location.search + location.hash }
    out.overflowX = de.scrollWidth > innerWidth + 1
    if (innerWidth < 768) {
      const small = []
      const pressable = ['a[href]', 'button', '[role="tab"]', '[role="button"]', 'summary', 'label[for]', 'label:has(input, select, textarea)'].map((q) => ${JSON.stringify(SCOPE)} + ' ' + q).join(', ')
      for (const el of document.querySelectorAll(pressable)) {
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue
        if (el.closest('[hidden], [aria-hidden="true"]')) continue
        // A label counts only when the label IS the press (it drives a checkbox, a radio or a
        // hidden control, e.g. the footer's fold rows); a caption over a visible field is not one.
        if (el.tagName === 'LABEL') {
          const ctl = el.htmlFor ? document.getElementById(el.htmlFor) : el.querySelector('input, select, textarea')
          if (!ctl) continue
          const cr = ctl.getBoundingClientRect()
          const shown = cr.width > 2 && cr.height > 2 && getComputedStyle(ctl).visibility !== 'hidden'
          if (shown && ctl.type !== 'checkbox' && ctl.type !== 'radio') continue
        }
        if (Math.min(r.width, r.height) < 43.5) small.push((el.getAttribute('data-journey') || el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))
      }
      out.smallTargets = small.slice(0, 40)
      out.smallTargetCount = small.length
    }
    // Strict half. A box past the side edges that no scroll rail holds: 'cut:' an
    // overflow-hidden ancestor clips it (invisible to overflowX), 'none:' nothing does.
    const W = innerWidth
    const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden], [aria-hidden="true"]') }
    const desc = (el) => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; const c = (typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '')).trim().split(/\\s+/).filter(Boolean).slice(0, 2); if (c.length) s += '.' + c.join('.'); return s }
    const holder = (el) => { for (let p = el.parentElement; p && p !== de; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') { const r = p.getBoundingClientRect(); if (r.right <= W + 0.5 && r.left >= -0.5) return (o === 'auto' || o === 'scroll') ? 'rail' : 'cut' } } return 'none' }
    const off = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.right > W + 0.5 || r.left < -0.5) }
    const cut = []
    for (const el of document.body.querySelectorAll('*')) {
      if (!off(el) || !vis(el)) continue
      const k = holder(el)
      if (k === 'rail') continue
      const p = el.parentElement
      if (p && off(p) && holder(p) === k) continue
      const r = el.getBoundingClientRect()
      cut.push(k + ':' + desc(el) + ' L' + Math.round(r.left) + ' R' + Math.round(r.right) + (el.textContent.trim() ? ' "' + el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 24) + '"' : ''))
    }
    out.cutRight = cut.slice(0, 20)
    out.cutRightCount = cut.length
    // A deliberate rail may run off the edge, but must not cut a word with no cue:
    // list the text a horizontal scroller cuts at its visible right edge.
    const railCuts = []
    for (const r of document.body.querySelectorAll('*')) {
      const o = getComputedStyle(r).overflowX
      if ((o !== 'auto' && o !== 'scroll') || r.scrollWidth <= r.clientWidth + 1 || !vis(r)) continue
      const rr = r.getBoundingClientRect(), edge = Math.min(rr.right, W)
      const tw = document.createTreeWalker(r, NodeFilter.SHOW_TEXT)
      let n
      while ((n = tw.nextNode())) {
        if (!n.textContent.trim() || !n.parentElement || !vis(n.parentElement)) continue
        const rg = document.createRange(); rg.selectNodeContents(n)
        const b = rg.getBoundingClientRect()
        if (b.left < edge - 1 && b.right > edge + 1) { railCuts.push(desc(r) + ' cuts "' + n.textContent.trim().slice(0, 24) + '" at ' + Math.round(edge)); break }
      }
    }
    out.railCuts = railCuts.slice(0, 10)
    // Text inside the 16px gutters (leaf text runs, by Range; scrollers and fixed bars excluded).
    const gut = []
    if (W < 768) {
      const tw = document.createTreeWalker(document.querySelector('main') || document.body, NodeFilter.SHOW_TEXT)
      let n
      while ((n = tw.nextNode())) {
        if (!n.textContent.trim()) continue
        const el = n.parentElement
        if (!el || !vis(el)) continue
        let p = el, skip = false
        while (p && p !== document.body) { const cs = getComputedStyle(p); if (cs.overflowX !== 'visible' || cs.position === 'fixed') { skip = true; break } p = p.parentElement }
        if (skip) continue
        const rg = document.createRange(); rg.selectNodeContents(n)
        for (const r of rg.getClientRects()) { if (r.width < 4) continue; if (r.right > W - 15.5 || r.left < 15.5) { gut.push(desc(el) + ' "' + n.textContent.trim().slice(0, 20) + '" ' + Math.round(r.left) + '-' + Math.round(r.right)); break } }
      }
    }
    out.gutter = [...new Set(gut)].slice(0, 10)
    out.smallInputs = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]), select, textarea')].filter(vis).filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => desc(e) + ' ' + getComputedStyle(e).fontSize)
    const ell = []
    for (const el of document.body.querySelectorAll('*')) { const cs = getComputedStyle(el); if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && vis(el)) ell.push(desc(el) + ' "' + el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 30) + '"') }
    out.ellipsis = ell.slice(0, 10)
    const dark = []
    if (matchMedia('(prefers-color-scheme: light)').matches) {
      const lum = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); if (a < 0.5) return null; return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 }
      for (const el of document.body.querySelectorAll('*')) { if (!vis(el)) continue; const L = lum(getComputedStyle(el).backgroundColor); if (L != null && L < 0.15) { const r = el.getBoundingClientRect(); if (r.width * r.height > 400) dark.push(desc(el) + ' ' + getComputedStyle(el).backgroundColor) } }
    }
    out.darkFills = [...new Set(dark)].slice(0, 10)
    return out
  })()`)
  const rects = {}
  const rectSel = flag('rect')
  if (rectSel && rectSel !== true) {
    for (const sel of String(rectSel).split(',')) {
      rects[sel] = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) } })()`)
    }
  }

  // The phone frame scrolls INSIDE an element (app/native-shell.css), so the
  // document is one viewport tall and a tall shot would be clipped. For --full
  // and --sel, grow the viewport by the tallest inner scroller's overflow:
  // everything lays out at once, nothing is hidden behind a scroll.
  if (flag('full') || (flag('sel') && flag('sel') !== true)) {
    const grow = await ev(`(() => { let best = 0; for (const el of document.querySelectorAll('body *')) { const extra = el.scrollHeight - el.clientHeight; if (extra < 40) continue; const oy = getComputedStyle(el).overflowY; if (oy !== 'auto' && oy !== 'scroll') continue; if (extra > best) best = extra } return best })()`)
    if (grow > 0) {
      await S('Emulation.setDeviceMetricsOverride', { width: W, height: Math.min(H + grow, 16000), deviceScaleFactor: DPR, mobile: W < 768 })
      await sleep(900)
    }
  }

  let shot
  const sel = flag('sel')
  if (sel && sel !== true) {
    // Measure in document coordinates with every scroller (the window AND inner
    // frames like .mkt-frame) back at 0, and make the viewport tall enough to
    // hold the box. scrollIntoView + scrollY was wrong inside an inner scroller:
    // scrollY stays 0 there, and the capture's resize then clamped the scroller
    // back, so the crop landed on the wrong place.
    const measure = `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; window.scrollTo(0, 0); for (const s of document.querySelectorAll('body *')) if (s.scrollTop) s.scrollTop = 0; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.ceil(r.width), height: Math.ceil(r.height), vh: innerHeight } })()`
    let box = await ev(measure)
    if (!box) throw new Error(`--sel found nothing for ${sel}`)
    if (box.y + box.height > box.vh) {
      await S('Emulation.setDeviceMetricsOverride', { width: W, height: Math.min(Math.ceil(box.y + box.height) + 1, 16000), deviceScaleFactor: DPR, mobile: W < 768 })
      await sleep(900)
      box = await ev(measure)
    }
    await sleep(400)
    const { vh: _vh, ...clip } = box
    shot = await S('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
  } else if (flag('full')) {
    const tall = await ev('Math.max(document.documentElement.scrollHeight, innerHeight)')
    shot = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: metrics.width, height: Math.min(tall, 16000), scale: 1 } })
  } else {
    shot = await S('Page.captureScreenshot', { format: 'png' })
  }
  const file = path.join(String(OUT), `${NAME}-${W}x${H}${theme && theme !== true ? `-${theme}` : ''}.png`)
  fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'))

  const mine = (method) => events.filter((e) => e.sessionId === sessionId && e.method === method)
  const errors = mine('Runtime.exceptionThrown').map((e) => (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text ?? '').split('\n')[0])
  const sockets = mine('Network.webSocketCreated').map((e) => e.params.url)
  const consoleErrors = [
    ...mine('Runtime.consoleAPICalled').filter((e) => e.params.type === 'error').map((e) => (e.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')),
    ...mine('Log.entryAdded').filter((e) => e.params.entry.level === 'error').map((e) => `${e.params.entry.text} ${e.params.entry.url ?? ''}`.trim()),
  ].map((t) => String(t).split('\n')[0].slice(0, 160))
  const urlOf = new Map(mine('Network.requestWillBeSent').map((e) => [e.params.requestId, e.params.request.url]))
  const tag = (u) => (String(u).startsWith(ORIGIN) ? 'own: ' + String(u).slice(ORIGIN.length) : 'ext: ' + String(u).replace(/^https?:\/\//, '')).slice(0, 110)
  const failed = [
    ...mine('Network.responseReceived').filter((e) => e.params.response.status >= 400).map((e) => `${e.params.response.status} ${tag(e.params.response.url)}`),
    ...mine('Network.loadingFailed').filter((e) => !e.params.canceled).map((e) => `${e.params.errorText} ${tag(urlOf.get(e.params.requestId) ?? '?')}`),
  ]
  console.log(JSON.stringify({ file, ...metrics, rects, errors, sockets, ...(js && js !== true ? { eval: evalOut } : {}), console: consoleErrors, failed }))
  if (errors.length) code = 1
  ws.close()
} catch (err) {
  console.error(`landing-shot: ${err?.message ?? err}`)
  code = 2
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise((r) => chrome.once('exit', r))
    chrome.kill('SIGKILL')
    await gone
  }
  // Cleanup never changes the verdict: the shot is already written.
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  } catch {
    /* a helper still writing; the OS tmp cleaner takes the rest */
  }
}
process.exit(code)
