// THE SIGN-IN METHODS BLOCK, SEEN (squad app-transact web-door, 2026-11-30).
// The block's states come from Coinbase's sign-in SDK, which does not start on
// localhost and needs a real account (decision 3: no agent signs in). So this
// renders the block's own view (MethodsPanel) for each state into one page,
// with the site's built CSS from a running `next start`, and screenshots it
// with headless Chrome. Nothing here talks to Coinbase.
//
//   BASE=http://localhost:4977 npx tsx scripts/sign-in-methods-shot.tsx --out=/abs/dir --w=390
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { MethodsPanel, type MethodsView } from '../components/sign-in-methods/MethodsPanel'
import { linkFailureWords, methodsOf, signedInAsLine } from '../components/sign-in-methods/words'

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const BASE = process.env.BASE ?? 'http://localhost:4977'
const OUT = arg('out', '')
const W = Number(arg('w', '390'))
const PREFIX = arg('prefix', 'web-door-methods')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
if (!OUT) throw new Error('--out=/abs/dir is required')

const rows = ['email', 'google', 'apple'] as const
const ready = (over: Partial<Extract<MethodsView, { state: 'ready' }>>): MethodsView => ({
  state: 'ready',
  rows: [...rows],
  has: methodsOf({ email: { email: 'nate@example.com' } }),
  busy: null,
  note: null,
  emailStep: 'closed',
  email: '',
  otp: '',
  ...over,
})
const STATES: Array<[string, MethodsView]> = [
  ['loading', { state: 'loading' }],
  ['email only', ready({})],
  ['all three', ready({ has: methodsOf({ email: { email: 'nate@example.com' }, google: { email: 'nate@gmail.com' }, apple: { email: '' } }) })],
  ['Add Apple pressed once: confirm step', ready({ confirm: 'apple' })],
  ['Add email pressed once: confirm step', ready({ has: methodsOf({ google: { email: 'nate@gmail.com' } }), confirm: 'email' })],
  ['adding Apple (leaving for Apple)', ready({ busy: 'apple' })],
  ['ACCOUNT_EXISTS on Apple', ready({ note: { kind: 'err', text: linkFailureWords('account_exists', 'apple') } })],
  ['METHOD_ALREADY_LINKED on Google', ready({ note: { kind: 'err', text: linkFailureWords('already_linked', 'google') } })],
  ['generic failure', ready({ note: { kind: 'err', text: linkFailureWords('failed', 'google') } })],
  ['Google-only account adds email: code step', ready({ has: methodsOf({ google: { email: 'nate@gmail.com' } }), emailStep: 'code', otp: '12' })],
  ['added', ready({ has: methodsOf({ email: { email: 'nate@example.com' }, apple: { email: '' } }), note: { kind: 'ok', text: 'Apple added. You can sign in with it now.' } })],
  ['external wallet', { state: 'external' }],
]

/** The /app/connect signed-in facts block with its who-line, as the card
 *  renders it (AppConnect.tsx), for each kind of account. CDP does not start
 *  on localhost, so the embedded lines cannot be seen on the live page. */
function connectCard(line: string | null) {
  return `<section class="sk-card appc-card" style="margin-top:8px"><div class="appc-stack"><h1 class="sk-display appc-title">Connect this iPhone</h1><dl class="appc-facts"><div><dt class="sk-label">Account</dt><dd>${line ? `<span class="appc-who">${line.replace(/</g, '&lt;')}</span>` : ''}<span class="sk-num">0x5eaa…55a0</span></dd></div><div><dt class="sk-label">Name the phone gave</dt><dd>Nate's iPhone</dd></div></dl><button type="button" class="appc-quiet">Not your account? Sign out</button></div></section>`
}
const CARDS: Array<[string, string | null]> = [
  ['Apple account', signedInAsLine(true, { apple: { email: 'nate@icloud.com' } })],
  ['Google account', signedInAsLine(true, { google: { email: 'nate@gmail.com' } })],
  ['email account', signedInAsLine(true, { email: { email: 'nate@example.com' } })],
  ['own wallet', signedInAsLine(false, null)],
]

async function main() {
const html = await (await fetch(`${BASE}/`, { headers: { 'x-yf-internal-run': '1' } })).text()
const sheets = [...html.matchAll(/href="(\/_next\/static\/[^"]+\.css)"/g)].map((m) => `<link rel="stylesheet" href="${BASE}${m[1]}">`).join('')
const own = fs.readFileSync('components/sign-in-methods/sign-in-methods.css', 'utf8') + fs.readFileSync('components/app-connect/app-connect.css', 'utf8')
fs.mkdirSync(OUT, { recursive: true })
for (const theme of ['dark', 'light']) {
  const cards = process.argv.includes('--cards')
  const body = cards
    ? CARDS.map(([label, line]) => `<p class="mono" style="margin:18px 0 0;font-size:11px;color:var(--muted-2);text-transform:uppercase;letter-spacing:.08em">${label}</p>${connectCard(line)}`).join('')
    : STATES.map(([label, view]) => `<p class="mono" style="margin:18px 0 0;font-size:11px;color:var(--muted-2);text-transform:uppercase;letter-spacing:.08em">${label}</p>${renderToStaticMarkup(<MethodsPanel view={view} />)}`).join('')
  const page = `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${sheets}<style>${own}</style></head><body style="background:var(--bg);color:var(--fg);padding:8px 16px 24px;margin:0;width:${W}px;box-sizing:border-box">${body.replaceAll('id="sign-in-methods"', '')}</body></html>`
  const file = path.join(os.tmpdir(), `sim-shot-${theme}-${W}.html`)
  fs.writeFileSync(file, page)
  const png = path.join(OUT, `${PREFIX}-${W}-${theme}.png`)
  execFileSync(CHROME, ['--headless=new', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${W},3000`, `--screenshot=${png}`, `file://${file}`], { stdio: 'ignore' })
  console.log(png)
}
}

void main()
