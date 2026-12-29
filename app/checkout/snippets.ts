// app/checkout/snippets.ts: the code a developer copies to add Pantessa Checkout, in one file so /checkout,
// /checkout/install.md and /docs/checkout show the same code. Plain HTTP and node:crypto, nothing to install.
//
// Each snippet was run or type-checked against this branch when it was written (2026-12-21, lane sdk-docs): the
// signature check against lib/checkout/webhook buildDelivery, the Next.js files with tsc, the Express file with node.
// The webhook check matches lib/checkout/webhook.ts: X-Pantessa-Signature is `t=<unix seconds>,v1=<hex>`, where v1 is
// HMAC-SHA256 of "<t>.<raw body>" under the store's webhook secret.

/** The one function every receiver needs. TypeScript; drop the types for plain JavaScript. */
export const SNIPPET_VERIFY = `import { createHmac, timingSafeEqual } from 'node:crypto'

// X-Pantessa-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
export function signedByPantessa(header: string | null | undefined, rawBody: string, secret: string): boolean {
  const parts = Object.fromEntries(String(header ?? '').split(',').map((kv) => kv.trim().split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false // refuse a delivery older than five minutes
  const want = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex')
  return typeof parts.v1 === 'string' && parts.v1.length === want.length &&
    timingSafeEqual(Buffer.from(parts.v1), Buffer.from(want))
}`

/** Any server: make an order with curl. */
export const SNIPPET_CURL_ORDER = `curl -s https://www.pantessa.com/api/checkout/orders \\
  -H "authorization: Bearer $PANTESSA_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{ "amount": "120.00", "currency": "EUR", "reference": "booking-481",
        "successUrl": "https://shop.example/thanks", "cancelUrl": "https://shop.example/cart" }'
# 201: { "id": "co_...", "url": "https://www.pantessa.com/pay/co_...", "amountUsdc": "...", "expiresAt": "...", "status": "open", "livemode": true, "description": null }
# Send the buyer to "url".`

/** Any server: read one order. The record when a webhook is lost, and what a thank-you page checks. */
export const SNIPPET_CURL_READ = `curl -s https://www.pantessa.com/api/checkout/orders/co_... \\
  -H "authorization: Bearer $PANTESSA_API_KEY"
# { "id": "co_...", "status": "paid", "reference": "booking-481", "paidWith": "usdc", "received": [ ... ], ... }`

/** Next.js (App Router): make the order and redirect. */
export const SNIPPET_NEXT_PAY = `// app/api/pay/route.ts: a form posts here; the buyer is sent to the Pantessa pay page.
export async function POST() {
  // Price the cart on YOUR server. Never take the amount from the browser.
  const res = await fetch('https://www.pantessa.com/api/checkout/orders', {
    method: 'POST',
    headers: { authorization: \`Bearer \${process.env.PANTESSA_API_KEY}\`, 'content-type': 'application/json' },
    body: JSON.stringify({
      amount: '120.00',
      currency: 'EUR',
      reference: 'booking-481', // your own id: it comes back on the order and the webhook
      successUrl: 'https://shop.example/thanks',
      cancelUrl: 'https://shop.example/cart',
    }),
    cache: 'no-store',
  })
  const order = await res.json()
  if (!res.ok) return Response.json({ error: order.error }, { status: 502 })
  return Response.redirect(order.url, 303)
}`

/** Next.js (App Router): the webhook, from the raw body. */
export const SNIPPET_NEXT_WEBHOOK = `// app/api/pantessa/webhook/route.ts: set this address as the store's webhook URL.
import { signedByPantessa } from '@/lib/pantessa' // the function above

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const raw = await request.text() // the RAW body. Never request.json() before the check.
  if (!signedByPantessa(request.headers.get('x-pantessa-signature'), raw, process.env.PANTESSA_WEBHOOK_SECRET!)) {
    return new Response('signature not verified', { status: 400 })
  }
  const event = JSON.parse(raw)
  // A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.
  if (event.type === 'checkout.order.paid' && !event.data.id.startsWith('co_sample')) {
    // event.id is the same on every retry: fulfil each id once.
    // event.data.reference and event.data.metadata are what your server sent.
    await fulfilOnce(event.id, event.data.reference) // your own code: record event.id, then fulfil
  }
  return new Response('ok') // any 2xx ends the retries. Answer 2xx to event types you do not handle.
}`

/** Next.js (App Router): the thank-you page reads the order; the redirect alone proves nothing. */
export const SNIPPET_NEXT_THANKS = `// app/thanks/page.tsx: the buyer lands here with ?order=<id> after paying.
export default async function Thanks({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { order: id = '' } = await searchParams
  const res = await fetch(\`https://www.pantessa.com/api/checkout/orders/\${encodeURIComponent(id)}\`, {
    headers: { authorization: \`Bearer \${process.env.PANTESSA_API_KEY}\` },
    cache: 'no-store',
  })
  const order = res.ok ? await res.json() : null
  return <p>{order?.status === 'paid' ? 'Paid. Thank you.' : 'We are confirming your payment. This page will not charge you again.'}</p>
}`

/** Express: all three routes in one file. Plain JavaScript (ES modules). */
export const SNIPPET_EXPRESS = `// server.mjs: node server.mjs, with PANTESSA_API_KEY and PANTESSA_WEBHOOK_SECRET set.
import express from 'express'
import { createHmac, timingSafeEqual } from 'node:crypto'

const API = 'https://www.pantessa.com/api/checkout/orders'
const auth = { authorization: \`Bearer \${process.env.PANTESSA_API_KEY}\` }

function signedByPantessa(header, rawBody, secret) {
  const parts = Object.fromEntries(String(header ?? '').split(',').map((kv) => kv.trim().split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false
  const want = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex')
  return typeof parts.v1 === 'string' && parts.v1.length === want.length &&
    timingSafeEqual(Buffer.from(parts.v1), Buffer.from(want))
}

const app = express()

// The webhook reads the RAW body, so it is mounted BEFORE express.json().
app.post('/pantessa/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const raw = req.body.toString('utf8')
  if (!signedByPantessa(req.get('x-pantessa-signature'), raw, process.env.PANTESSA_WEBHOOK_SECRET)) return res.status(400).end()
  const event = JSON.parse(raw)
  // A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.
  if (event.type === 'checkout.order.paid' && !event.data.id.startsWith('co_sample')) {
    // event.id is the same on every retry: fulfil each id once.
    console.log('paid', event.data.id, event.data.reference)
  }
  res.status(200).end()
})

app.use(express.json())

app.post('/pay', async (req, res) => {
  const r = await fetch(API, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ amount: '120.00', currency: 'EUR', reference: 'booking-481', successUrl: 'https://shop.example/thanks', cancelUrl: 'https://shop.example/cart' }),
  })
  const order = await r.json()
  if (!r.ok) return res.status(502).json({ error: order.error })
  res.redirect(303, order.url)
})

app.get('/thanks', async (req, res) => {
  const r = await fetch(\`\${API}/\${encodeURIComponent(String(req.query.order ?? ''))}\`, { headers: auth })
  const order = r.ok ? await r.json() : null
  res.send(order?.status === 'paid' ? 'Paid. Thank you.' : 'We are confirming your payment.')
})

app.listen(3000)`
