// The words of the "Add it with AI" seat of the Checkout front (./FrontAi). Pure and client-safe.
//
// Honesty rules this file keeps:
//   · the line, the install path and the four ways in are app/checkout/copy.ts's own vetted words, imported, never
//     retyped, so the home and /checkout cannot drift;
//   · the terminal's log is an ILLUSTRATION of a typical run and says so. Each row is a thing the install file
//     (app/checkout/install.md/route.ts) tells an assistant to do, in the order it tells it;
//   · the code is plain HTTP and node:crypto. It names no npm package: the published `pantessa` package has no
//     `pantessa/checkout` entry yet, and the install file tells an assistant to check before using it;
//   · tools are named in plain text. No logo of theirs, and nothing here says partner;
//   · nothing here follows the stocks switch: the section reads the same with stocks on or off.

import { CHECKOUT_AI_PROMPT, CHECKOUT_BUILDERS, CHECKOUT_INSTALL_PATH, CHECKOUT_ONE_LINE } from '@/app/checkout/copy'

export const AI_HEAD = {
  label: 'ADD IT WITH AI',
  h2: 'One line installs it.',
  lede: 'Hand this line to the AI that writes your code. It sends the assistant to the install file and the reference, so it works from the real API and not from memory.',
}

/** The one line, cut where the address starts and ends so the page can let it break at a slash, never mid-word. */
const INSTALL_URL = 'https://www.pantessa.com/checkout/install.md'
const [LINE_BEFORE, LINE_AFTER] = CHECKOUT_ONE_LINE.split(INSTALL_URL)
export const AI_LINE = {
  label: 'THE LINE',
  text: CHECKOUT_ONE_LINE,
  before: LINE_BEFORE,
  url: INSTALL_URL,
  after: LINE_AFTER ?? '',
  copy: 'Copy the line',
  fine: 'The install file is plain text. Read what your assistant will read:',
  path: CHECKOUT_INSTALL_PATH,
}

/** The command the terminal types: the terminal builder's own (app/checkout/copy CHECKOUT_BUILDERS[0].code). */
export const AI_COMMAND = CHECKOUT_BUILDERS[0].code ?? `claude "${CHECKOUT_ONE_LINE}"`

/** One row of the terminal's log. `verb` is what the assistant does, `what` the file or thing, `note` why. */
export interface AiLogRow {
  verb: 'read' | 'write' | 'edit' | 'ask' | 'done'
  what: string
  note: string
}

/** A typical run, in the install file's own order. The file names are examples: an assistant uses the project's own. */
export const AI_LOG: readonly AiLogRow[] = [
  { verb: 'read', what: 'pantessa.com/checkout/install.md', note: 'the instruction' },
  { verb: 'read', what: 'pantessa.com/docs/checkout', note: 'the API reference' },
  { verb: 'write', what: 'app/api/checkout/order/route.ts', note: 'makes an order, sends the buyer to the pay page' },
  { verb: 'write', what: 'app/api/checkout/webhook/route.ts', note: 'checks the signature, fulfils on checkout.order.paid' },
  { verb: 'edit', what: 'app/thanks/page.tsx', note: 'reads the order, never trusts the redirect alone' },
  { verb: 'ask', what: 'PANTESSA_API_KEY, PANTESSA_WEBHOOK_SECRET', note: 'two environment variables, on your server only' },
  { verb: 'done', what: 'Two routes written.', note: 'Review the diff, then set the two secrets.' },
]

export const AI_TERM = {
  title: 'TERMINAL',
  folder: '~/your-shop',
  tag: 'ILLUSTRATION',
  caption: 'An illustration of a typical run, not a recording. The file names are examples; your assistant uses your project’s own.',
  replay: 'Replay',
  playing: 'Playing',
}

export type AiWayId = 'terminal' | 'editor' | 'builder' | 'chat'

export interface AiWay {
  id: AiWayId
  /** The control's word. */
  tab: string
  /** app/checkout/copy CHECKOUT_BUILDERS, as written there. */
  where: string
  tools: string
  how: string
  /** What to paste or run, and the copy button's word. */
  code: string
  copy: string
  /** The chat way hands over the whole prompt: shown folded, copied whole. */
  long?: boolean
}

const [TERMINAL, EDITOR, BUILDER, CHAT] = CHECKOUT_BUILDERS

export const AI_WAYS_LABEL = 'WHERE THE LINE GOES'

export const AI_WAYS: readonly AiWay[] = [
  { id: 'terminal', tab: 'Terminal', ...pick(TERMINAL), code: AI_COMMAND, copy: 'Copy command' },
  { id: 'editor', tab: 'Editor', ...pick(EDITOR), code: CHECKOUT_ONE_LINE, copy: 'Copy line' },
  { id: 'builder', tab: 'App builder', ...pick(BUILDER), code: CHECKOUT_ONE_LINE, copy: 'Copy line' },
  { id: 'chat', tab: 'Chat', ...pick(CHAT), code: CHECKOUT_AI_PROMPT, copy: 'Copy full prompt', long: true },
]

export const AI_PROMPT_SUMMARY = 'The full prompt'

function pick(b: { where: string; tools: string; how: string }) {
  return { where: b.where, tools: b.tools, how: b.how }
}

/** What is still the shop owner's to do, as the install file's last lines say it. The anchor is the "Open an account" seat of this page. */
export const AI_LEFT = {
  label: 'LEFT FOR YOU',
  items: [
    'Open your account, name your shop and set where you are paid.',
    'Put the two secrets on your server, and point your webhook at the new route.',
    'Review the diff like any other change.',
  ],
  link: 'How to open an account',
  href: '#front-start',
}

/** For a developer who reads first: the order call and the webhook check, as /docs/checkout states them. The check
 *  was run against a real lib/checkout/webhook buildDelivery (good, wrong secret, changed body, stale) before it shipped. */
export const AI_READ = {
  label: 'READ IT FIRST',
  h3: 'One call and one webhook. No code of ours on your page.',
  body: 'Your server makes an order and sends the buyer to the pay page. Your webhook route checks the signature on the raw body, then fulfils. That is the whole integration.',
  fine: 'Plain HTTP. Nothing to install.',
  door: 'Read the reference',
  href: '/docs/checkout',
  /** The code is folded until asked for: the press that opens it, and its copy button. */
  show: 'Show the two calls',
  copy: 'Copy the code',
}

export const AI_CODE = `import { createHmac, timingSafeEqual } from 'node:crypto'
const { PANTESSA_API_KEY: KEY, PANTESSA_WEBHOOK_SECRET: SECRET } = process.env

// 1. Your server makes an order, then sends the buyer to order.url
const order = await fetch('https://www.pantessa.com/api/checkout/orders', {
  method: 'POST',
  headers: { authorization: \`Bearer \${KEY}\`, 'content-type': 'application/json' },
  body: JSON.stringify({ amount: '120.00', currency: 'EUR', reference: 'booking-481',
    successUrl: 'https://shop.example/thanks', cancelUrl: 'https://shop.example/cart' }),
}).then((r) => r.json())

// 2. Your webhook route checks the x-pantessa-signature header on the RAW body
const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')))
const want = createHmac('sha256', SECRET).update(\`\${t}.\${rawBody}\`).digest('hex')
const signed = v1?.length === want.length &&
  timingSafeEqual(Buffer.from(v1), Buffer.from(want))
const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300
if (signed && fresh && JSON.parse(rawBody).type === 'checkout.order.paid') fulfil()`
