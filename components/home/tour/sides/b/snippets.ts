// THE TOUR · BUILD — the code the panel shows (squad simplify, lane scan, 2026-12-18; was the embed, the agent
// desk and the desk SDK). The developer side is Pantessa Checkout: one order call, the pay page, the paid webhook.
// Nothing here is invented: every field, path, header and answer key is read from the code that serves it, and
// scripts/simplify-scan-pins.ts reads this file and that code and fails when they drift.
//
//   order   — app/api/checkout/orders/route.ts POST (Bearer yf_… via lib/checkout/auth merchantCaller); the body's
//             fields are the ones lib/checkout/pay createOrder reads (amount, currency, reference, successUrl,
//             cancelUrl); the answer's keys are the ones that route returns.
//   pay     — the answer's `url` is lib/checkout/spec merchantOrder's `${origin}/pay/${id}`; the success address gets
//             `order=<id>` (successRedirect).
//   webhook — lib/checkout/webhook buildDelivery: `x-pantessa-signature: t=<unix seconds>,v1=<hex>`, v1 =
//             HMAC-SHA256(secret, "<t>.<raw body>"); the event is spec's WEBHOOK_EVENT, its id `evt_<order id>`.
//             The pins run VERIFY_SNIPPET against a real buildDelivery.
//
// Pure and client-safe.

export type BuildTabId = 'order' | 'pay' | 'webhook'

export interface BuildBlock {
  /** What the block is, above it ("your server", "answer"). */
  where: string
  code: string
}

export interface BuildTab {
  id: BuildTabId
  label: string
  /** One line: what you get. */
  says: string
  blocks: BuildBlock[]
  /** Short true lines under the code. */
  points: string[]
}

export const ORDER_SNIPPET = `curl https://www.pantessa.com/api/checkout/orders \\
  -H "Authorization: Bearer $PANTESSA_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "amount": "120.50",
    "currency": "USD",
    "reference": "order-1042",
    "successUrl": "https://shop.example/thanks",
    "cancelUrl": "https://shop.example/cart"
  }'`

export const ORDER_ANSWER_SNIPPET = `{
  "id": "co_…",
  "url": "https://www.pantessa.com/pay/co_…",
  "amountUsdc": "120.50",
  "expiresAt": "…",
  "status": "open",
  "livemode": true,
  "description": null
}`

export const VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from 'node:crypto'

// x-pantessa-signature: t=<unix seconds>,v1=<hex>
export function verify(rawBody, header, secret) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')))
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false
  const want = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex')
  return v1.length === want.length && timingSafeEqual(Buffer.from(v1), Buffer.from(want))
}`

/** The keys of the order call's answer, in the order the route returns them. */
export const ORDER_ANSWER_KEYS = ['id', 'url', 'amountUsdc', 'expiresAt', 'status', 'livemode', 'description'] as const

/** The body fields the order snippet sends. Each is one createOrder reads. */
export const ORDER_FIELDS = ['amount', 'currency', 'reference', 'successUrl', 'cancelUrl'] as const

export const BUILD_TABS: readonly BuildTab[] = [
  {
    id: 'order',
    label: 'Order',
    says: 'Your server makes an order with your secret API key.',
    blocks: [{ where: 'your server', code: ORDER_SNIPPET }],
    points: ['One secret key per account, made on your dashboard.', 'Price it in USD or EUR. The buyer always pays in USDC on Base.', 'There is no field for where the money goes: every order pays your own payout address.'],
  },
  {
    id: 'pay',
    label: 'Pay page',
    says: 'Send the buyer to the url in the answer.',
    blocks: [{ where: 'answer', code: ORDER_ANSWER_SNIPPET }],
    points: ['The buyer pays from their own wallet: USDC, or other things they hold, converted for them first.', 'The money goes straight to you. Pantessa never holds it.', 'A paid buyer lands on your successUrl with the order id added.'],
  },
  {
    id: 'webhook',
    label: 'Webhook',
    says: 'Hear checkout.order.paid, signed with your webhook secret.',
    blocks: [{ where: 'your server', code: VERIFY_SNIPPET }],
    points: ['The event id is the same on every retry, so handle it once.', 'Missed one? Reading the order is the record.'],
  },
]
