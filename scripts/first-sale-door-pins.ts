// The way into a store (squad first-sale, lane door, 2026-12-22): /start, the sign-in door's store wording, where a
// signed-out visitor of the store's dashboard goes, and the sent-home line in sight on the home.
//
//   npx tsx scripts/first-sale-door-pins.ts                                  source and pure rules
//   BASE=http://localhost:<port> [CDP_PORT=9661] [SHOTS=<dir>] npx tsx …     plus a real browser, at 390 and 1440 wide
//
// The browser half needs a local `next start`. It reads the pages signed out and presses with real mouse events. Then a
// throwaway wallet made for the run (it holds nothing and is forgotten) signs in from /start with one message. No email
// is sent and no store is made. The door's own markup is drawn only in a build that has the
// email lane (NEXT_PUBLIC_PRIVY_APP_ID); without it the button opens the wallet list, and the run says which it saw.
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { dashboardExitFor, homeReturnHref, sentHomeNotice, signInLandingFor, storeLandingFor } from '../lib/app-entry'
import { STORE_DASHBOARD_PATH, STORE_START_PATH } from '../lib/checkout/start-path'
import { emailLaneHint } from '../lib/wallet-lineup'
import { DESCRIPTION_MAX, TITLE_MAX } from '../lib/page-meta'
import { START, START_DESCRIPTION, START_TITLE } from '../components/checkout/start/words'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} door: ${name}${!ok && extra ? ` — ${extra}` : ''}`)
  if (ok) pass++
  else fail++
}
const src = (p: string) => fs.readFileSync(p, 'utf8')
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// ── Where a signed-out visitor goes, and where the sign-in lands ──
check('the two paths are /start and /dashboard/checkout', STORE_START_PATH === '/start' && STORE_DASHBOARD_PATH === '/dashboard/checkout')
check(
  'signed out on the store dashboard goes to /start, with a query, a slash or a page under it',
  ['/dashboard/checkout', '/dashboard/checkout/', '/dashboard/checkout?order=co_1', '/dashboard/checkout/x'].every((p) => dashboardExitFor(p, false) === STORE_START_PATH),
)
check(
  'every other dashboard page still goes to /',
  ['/dashboard', '/dashboard/keys', '/dashboard/plan?x=1', '/dashboard/checkouts', '/dashboard/checkout-x'].every((p) => dashboardExitFor(p, false) === '/'),
)
check('someone who just pressed Sign out goes to / from the store dashboard too', dashboardExitFor(STORE_DASHBOARD_PATH, true) === '/')
check('the sign-in lands on the store dashboard when nothing was remembered', storeLandingFor(null) === STORE_DASHBOARD_PATH)
check("an order's own address is kept through the sign-in", storeLandingFor('/dashboard/checkout?order=co_1') === '/dashboard/checkout?order=co_1')
check(
  'nothing else can choose where a store sign-in lands (another page, another site, an API route)',
  ['/wallet', '/dashboard/keys', '//evil.example/dashboard/checkout', 'https://evil.example/dashboard/checkout', '/api/x', '/dashboard/checkout/../../api/x'].every((p) => storeLandingFor(p) === STORE_DASHBOARD_PATH),
)
check(
  'the general sign-in rule is unchanged: the landing goes to /markets or back, /start stays, /start is no page to come back to',
  signInLandingFor('/') === '/markets' && signInLandingFor('/', '/wallet') === '/wallet' && signInLandingFor('/start') === '/start' && homeReturnHref('/start') === null,
)

const shell = code('app/dashboard/dashboard-shell.tsx')
check(
  "the dashboard's gate remembers the page, then leaves through dashboardExitFor and nowhere else",
  /if \(!left\) rememberSignInReturn\(pathname \+ window\.location\.search\)\s*router\.replace\(dashboardExitFor\(pathname, left\)\)/.test(shell) && (shell.match(/router\.(replace|push)\(/g) ?? []).length === 1,
)

// ── The door's store wording ──
const door = code('components/CreateAccountButton.tsx')
const css = src('app/x402-design.css').replace(/\s+/g, '')
const order = (cls: string) => Number(css.match(new RegExp(`\\.ca__form--store>\\.${cls}\\{order:(\\d+)`))?.[1] ?? NaN)
check(
  'store wording: the email, then the providers, then the wallet lane, then the terms',
  order('ca__title') < order('ca__emailrow') && order('ca__emailrow') < order('ca__providers') && order('ca__providers') < order('ca__wallet') && order('ca__wallet') < order('ca__consent'),
)
const words = door.match(/const STORE_DOOR = \{([\s\S]*?)\} as const/)?.[1] ?? ''
check(
  'store wording: the heading opens a store, the wallet lane is "I already have a wallet", and "the only signer" is not in it',
  /title: 'Open your store'/.test(words) && /wallet: 'I already have a wallet'/.test(words) && /email/.test(words) && /never holds your money/.test(words) && !/only signer/i.test(words),
)
check(
  "every other door reads what it read before: its title, its promise, its wallet button, its divider",
  /store \? STORE_DOOR\.title : walletConnectOnly \? 'Connect a wallet' : 'Sign in to Pantessa'/.test(door) &&
    /<strong>Your wallet is the only signer\.<\/strong> We never hold your funds or your keys\./.test(door) &&
    /store \? STORE_DOOR\.wallet : 'Connect a wallet'/.test(door) &&
    /store \? STORE_DOOR\.divider : walled \|\| app \? 'have a wallet app\?' : 'new here\?'/.test(door),
)
check(
  'the wording is opt-in, never on a connect-only door, and changes no lane: one email form, one provider start, one wallet lane, one terms line',
  /const store = variant === 'store' && !walletConnectOnly/.test(door) &&
    (door.match(/onSubmit=\{sendCode\}/g) ?? []).length === 1 &&
    (door.match(/onClick=\{\(\) => startOAuth\(p\.id\)\}/g) ?? []).length === 1 &&
    (door.match(/onClick=\{runWalletLane\}/g) ?? []).length === 1 &&
    (door.match(/className="ca__consent"/g) ?? []).length === 1,
)
const callers = fs
  .readdirSync('.', { recursive: true, withFileTypes: false } as never)
  .map(String)
  .filter((f) => /^(app|components|lib)\/.*\.tsx$/.test(f) && f !== 'components/CreateAccountButton.tsx' && /variant="store"/.test(code(f)))
check('only the start page asks for it', callers.join() === 'components/checkout/start/StartDoor.tsx', callers.join())
const late = { initialized: false, busy: false, timedOut: true }
check(
  'when the email lane cannot start, each door points at where its wallet lane is',
  /Connect a wallet above/.test(emailLaneHint(late)) && /just below/.test(emailLaneHint({ ...late, walletBelow: true })) && !/above/.test(emailLaneHint({ ...late, walletBelow: true })),
)

// ── /start ──
const page = code('app/start/page.tsx')
const start = code('components/checkout/start/StartDoor.tsx')
const seen = [START.takes, ...START.next, START.money].join(' ')
check(
  'page: it says what, what it takes, what is next, where the money is, then the button, in that order',
  ['START.h1', 'START.lede', 'START.takesLabel', 'START.nextLabel', 'START.moneyLabel', '<StartDoor />'].every((k, i, a) => page.indexOf(k) > 0 && (i === 0 || page.indexOf(a[i - 1]) < page.indexOf(k))),
)
check('page: an email address, about two minutes, no wallet needed, and Pantessa never holds the money', /email address/.test(seen) && /two minutes/.test(seen) && /do not need a wallet/.test(seen) && /Pantessa never holds it/.test(seen))
check(
  'page: stocks are named only behind the switch',
  /stocks \? START\.ledeStocks : START\.lede\b/.test(page) && /const stocks = stockSourcesOn\(\)/.test(page) && !/stock/i.test([seen, START.lede, START.h1, START_TITLE, START_DESCRIPTION].join(' ')) && /stocks/.test(START.ledeStocks),
)
const all = [START_TITLE, START_DESCRIPTION, START.lede, START.ledeStocks, seen, START.open, words].join(' ')
check('page: no price, no fee, no "instant", no old name, no other payment company', !/\bfees?\b|\bprice|\bfree\b|instant|yeetful|stripe|paypal|recurring|subscription/i.test(all))
check('page: indexable, a title and description that fit, and in the sitemap', !/index: false|noindex/.test(page) && START_TITLE.length <= TITLE_MAX && START_DESCRIPTION.length <= DESCRIPTION_MAX && /page\(STORE_START_PATH,/.test(code('lib/seo-urls.ts')), `${START_TITLE.length}/${START_DESCRIPTION.length}`)
check(
  'page: signed in goes on to the store dashboard; the door opens in its store wording and lands there too, read on press',
  /const go = \(\) => router\.replace\(storeLandingHere\(\)\)/.test(start) && /const enter = \(wallet: boolean\) => \{\s*const to = storeLandingHere\(\)/.test(start) && /<CreateAccountModal variant="store" redirectTo=\{door\.to\}/.test(start),
)

// ── The sent-home line ──
check(
  "the home draws the sent-home line first in its front row, once",
  /<div className="mkt-frame__front">\s*<SentHomeNotice \/>\s*<CheckoutFront/.test(code('app/page.tsx')) && !/<SentHomeNotice/.test(code('components/home/HomeSurface.tsx')) && sentHomeNotice('/dashboard/keys')?.what === 'your dashboard',
)

// ── Served, in a real browser ──
const BASE = process.env.BASE
void (async () => {
  if (BASE) {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error('BASE must be a local server')
    await served(BASE)
  }
  console.log(`\nfirst-sale door pins: ${pass} passed, ${fail} failed${BASE ? '' : ' (served half not run: no BASE)'}`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})

async function served(base: string) {
  const HDR = { 'x-yf-internal-run': '1' }
  const res = await fetch(`${base}${STORE_START_PATH}`, { headers: HDR })
  const html = await res.text()
  check('served: /start answers 200 with one h1 and the main button', res.status === 200 && (html.match(/<h1\b/g) ?? []).length === 1 && html.includes('data-start-open') && html.includes(START.open), String(res.status))
  check('served: /start has its own title and canonical and no noindex', html.includes(`<title>${START_TITLE}</title>`) && /rel="canonical" href="[^"]*\/start"/.test(html) && !/name="robots"[^>]*noindex/.test(html))
  const on = html.includes('data-stocks="on"')
  check(`served: the lede matches the stocks switch (${on ? 'on' : 'off'})`, html.includes(on ? START.ledeStocks : START.lede) && (on || !html.includes(START.ledeStocks)))

  const PORT = Number(process.env.CDP_PORT ?? 9661)
  const SHOTS = process.env.SHOTS
  const profile = path.join(os.tmpdir(), `first-sale-door-${PORT}`)
  fs.rmSync(profile, { recursive: true, force: true })
  const chrome: ChildProcess = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [`--remote-debugging-port=${PORT}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    let url = ''
    for (let i = 0; i < 50 && !url; i++) {
      url = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(async (r) => ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl).catch(() => '')
      if (!url) await sleep(200)
    }
    if (!url) throw new Error('chrome did not start')
    const ws = new WebSocket(url)
    await new Promise((r) => (ws.onopen = r))
    let seq = 0
    let signed = 0
    const account = privateKeyToAccount(generatePrivateKey())
    const pending = new Map<number, (d: any) => void>()
    const errors: string[] = []
    ws.onmessage = (m) => {
      const d = JSON.parse(String(m.data))
      if (d.id) {
        pending.get(d.id)?.(d)
        pending.delete(d.id)
      } else if (d.method === 'Runtime.bindingCalled' && d.params.name === '__pinSign') {
        const { id, hex } = JSON.parse(d.params.payload)
        signed++
        void account.signMessage({ message: { raw: hex } }).then((sig) => send('Runtime.evaluate', { expression: `window.__pinSigned(${id}, '${sig}')` }, d.sessionId))
      } else if (d.method === 'Runtime.exceptionThrown') errors.push(String(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text).slice(0, 200))
    }
    const send = (method: string, params: object = {}, sessionId?: string) =>
      new Promise<any>((r) => {
        pending.set(++seq, r)
        ws.send(JSON.stringify({ id: seq, method, params, sessionId }))
      })

    for (const width of [390, 1440]) {
      const height = width < 600 ? 844 : 900
      // A fresh browser context: nothing remembered from the width before.
      const { browserContextId } = (await send('Target.createBrowserContext')).result
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId })).result
      const { sessionId: sid } = (await send('Target.attachToTarget', { targetId, flatten: true })).result
      for (const [m, p] of [
        ['Page.enable', {}],
        ['Runtime.enable', {}],
        ['Network.enable', {}],
        ['Network.setExtraHTTPHeaders', { headers: HDR }],
        ['Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }],
        ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
      ] as const) await send(m, p, sid)
      const ev = async (expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sid)).result?.result?.value
      const until = async (expression: string, ms = 25000) => {
        for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) {
          const v = await ev(expression).catch(() => null)
          if (v) return v
        }
        return null
      }
      const goto = async (p: string) => {
        await send('Page.navigate', { url: base + p }, sid)
        await until(`location.pathname !== 'blank' && document.readyState === 'complete'`)
      }
      const box = (sel: string) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const t = document.elementFromPoint(x, y); return { x, y, top: b.top, bottom: b.bottom, hit: !!t && (t === e || e.contains(t)) } })()`)
      const press = async (sel: string) => {
        const at = await box(sel)
        if (!at?.hit) return false
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sid)
        return true
      }
      const shot = async (name: string) => {
        if (!SHOTS) return
        await sleep(600)
        fs.writeFileSync(path.join(SHOTS, `door-${name}-${width}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, sid)).result.data, 'base64'))
      }
      const W = `served ${width}`

      // The store's dashboard, signed out.
      await goto(`${STORE_DASHBOARD_PATH}?order=co_pin`)
      const ended = await until(`location.pathname !== '${STORE_DASHBOARD_PATH}' ? location.pathname : null`)
      check(`${W}: signed out on ${STORE_DASHBOARD_PATH} ends on ${STORE_START_PATH}`, ended === STORE_START_PATH, String(ended))
      await until(`document.querySelector('[data-start-open]')`)
      check(`${W}: the order it came for is remembered for the sign-in`, String(await ev(`sessionStorage.getItem('pantessa.signInReturn')`)).includes('order=co_pin'))
      await sleep(1500)
      check(`${W}: it stays on ${STORE_START_PATH}, signed out`, (await ev('location.pathname')) === STORE_START_PATH)
      const btn = await box('[data-start-open]')
      const quiet = await box('[data-start-wallet]')
      check(`${W}: the main button and the wallet line are on the first screen, nothing over them`, !!btn?.hit && !!quiet?.hit && quiet.bottom <= height, JSON.stringify({ btn, quiet }))
      check(`${W}: the page does not scroll sideways`, (await ev('document.documentElement.scrollWidth <= innerWidth')) === true)
      await shot('start')

      // The door.
      check(`${W}: the main button takes a real press`, await press('[data-start-open]'))
      const opened = await until(`document.querySelector('.ca__form') ? 'door' : document.querySelector('[data-rk] [role="dialog"]') ? 'wallets' : null`, 10000)
      if (opened === 'door') {
        await sleep(700) // the sheet slides up
        const d = await ev(`(() => { const top = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? -1; const p = document.querySelector('.ca__panel').getBoundingClientRect(); return { title: document.querySelector('.ca__title').textContent, wallet: document.querySelector('.ca__wallet').textContent.trim(), text: document.querySelector('.ca__form').innerText, order: [top('.ca__title'), top('.ca__emailrow'), top('.ca__providers'), top('.ca__wallet'), top('.ca__consent')], top: p.top, bottom: p.bottom } })()`)
        check(`${W}: the door opens in its store wording`, d.title === 'Open your store' && d.wallet === 'I already have a wallet' && !/only signer/i.test(d.text), JSON.stringify(d))
        check(`${W}: email, then the providers, then the wallet, then the terms, all on screen`, d.order.every((y: number, i: number, a: number[]) => y > 0 && (i === 0 || a[i - 1] < y)) && d.top >= 0 && d.bottom <= height, JSON.stringify(d.order))
        await shot('door')
      } else {
        check(`${W}: this build has no email lane, so the button opens the wallet list`, opened === 'wallets', String(opened))
        await shot('wallets')
      }

      // Another dashboard page still goes home, and the home says why, in sight.
      await goto('/dashboard/keys')
      const home = await until(`location.pathname === '/dashboard/keys' ? null : location.pathname`)
      await until(`document.querySelector('[data-sent-home]')`)
      await sleep(800)
      const line = await box('[data-sent-home]')
      check(`${W}: signed out on /dashboard/keys still goes to /, and the line that says why is in sight`, home === '/' && !!line && line.top >= 0 && line.bottom <= height, `${home} ${JSON.stringify(line)}`)
      await shot('home-notice')
      check(`${W}: no page error`, errors.length === 0, errors.slice(0, 2).join(' | '))
      errors.length = 0

      // Signing in from /start with a wallet, on the same tab: the wallet appears now, connected to nothing.
      await ev('sessionStorage.clear()')
      signed = 0
      await send('Runtime.addBinding', { name: '__pinSign' }, sid)
      await send('Page.addScriptToEvaluateOnNewDocument', { source: signingWallet(account.address) }, sid)
      await goto(`${STORE_DASHBOARD_PATH}?order=co_pin`)
      await until(`location.pathname === '${STORE_START_PATH}' && document.querySelector('[data-start-wallet]')`)
      await sleep(1500)
      check(`${W}: "${START.haveWallet}" takes a real press`, await press('[data-start-wallet]'))
      const WALLET = '[data-testid="rk-wallet-option-dev.pin.wallet"]'
      await until(`document.querySelector('${WALLET}')`, 10000)
      await sleep(600)
      check(`${W}: the wallet list opens and the wallet takes a real press`, await press(WALLET))
      const landed = await until(`location.pathname === '${STORE_DASHBOARD_PATH}' && document.querySelector('[data-cko-page]') ? location.pathname + location.search : null`, 30000)
      check(`${W}: it lands on the store dashboard address it came for, on one signature`, landed === `${STORE_DASHBOARD_PATH}?order=co_pin` && signed === 1, `${landed ?? (await ev('location.href'))} signed=${signed}`)
      await sleep(1600)
      check(`${W}: and stays there`, (await ev('location.pathname + location.search')) === `${STORE_DASHBOARD_PATH}?order=co_pin`)
      await goto(STORE_START_PATH)
      const passed = await until(`location.pathname === '${STORE_DASHBOARD_PATH}' && document.querySelector('[data-cko-page]') ? 1 : null`, 30000)
      check(`${W}: signed in, ${STORE_START_PATH} passes straight on to the store dashboard`, passed === 1 && signed === 1, String(await ev('location.href')))
      check(`${W}: no page error signed in`, errors.length === 0, errors.slice(0, 2).join(' | '))
      errors.length = 0
      await send('Target.disposeBrowserContext', { browserContextId })
    }
    ws.close()
  } finally {
    chrome.kill()
  }
}

/** An injected wallet that connects when asked and signs one kind of thing: a message, through this script. */
function signingWallet(address: string) {
  return `(() => {
    const listeners = {}, waiting = {}; let on = false, n = 0;
    try { on = sessionStorage.getItem('pin.wallet') === '1' } catch {}
    window.__pinSigned = (id, sig) => { waiting[id](sig); delete waiting[id] };
    const provider = {
      request: async ({ method, params }) => {
        if (method === 'eth_requestAccounts' || method === 'wallet_requestPermissions') { on = true; try { sessionStorage.setItem('pin.wallet', '1') } catch {} }
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return on ? ['${address}'] : [];
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return on ? [{ parentCapability: 'eth_accounts' }] : [];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'net_version') return '8453';
        if (method === 'personal_sign') return new Promise((r) => { waiting[++n] = r; window.__pinSign(JSON.stringify({ id: n, hex: params[0] })) });
        const e = new Error('User rejected the request.'); e.code = 4001; throw e;
      },
      on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn) },
      removeListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn) },
    };
    const detail = Object.freeze({ info: { uuid: 'pin-0001-0000-0000-000000000048', name: 'Pin Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'dev.pin.wallet' }, provider });
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
    window.addEventListener('eip6963:requestProvider', announce); announce();
  })()`
}
