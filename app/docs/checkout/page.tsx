import type { Metadata } from 'next'
import Link from 'next/link'
import SpineLink from '@/components/SpineLink'
import { DocsCallout, DocsCrumbs, DocsFacts, DocsNext, DocsStep, DocsSteps, DocsSummary } from '@/components/docs'
import { DOCS_PAGES, docsJsonLd, docsUrl } from '@/lib/docs'
import { SITE_CARD } from '@/lib/og-defaults'
import {
  DEFAULT_LIFETIME_SECONDS,
  FUNDING_CEILING_SECONDS,
  MAX_LIFETIME_SECONDS,
  MAX_ORDER_CENTS,
  METADATA_MAX_CHARS,
  METADATA_MAX_KEYS,
  MIN_LIFETIME_SECONDS,
  MIN_ORDER_CENTS,
  NOT_ON,
  ORDERS_PER_KEY_HOURLY,
  REFERENCE_MAX,
  WEBHOOK_EVENT,
  WEBHOOK_ROUND_GAPS_MIN,
  paidEvent,
  stockSourcesOn,
  usdcOn,
  type OrderRow,
} from '@/lib/checkout/spec'
import {
  LINKS_PER_MERCHANT,
  LINK_OPENS_IP_HOURLY,
  LINK_OPENS_LINK_HOURLY,
  QUOTE_CLOCK_SECONDS,
  QUOTE_EVENT,
  QUOTE_MAX_CHARS,
  QUOTE_TIMEOUT_MS,
  REFUSAL_MAX,
  TITLE_MAX,
} from '@/lib/checkout/link-spec'
import { MAX_DIRECT_LEGS, STOCK_CHAIN_LABEL } from '@/lib/checkout/stock-direct'
import { STOCKS_GUIDE } from './stocks/words'
import { ORDER_DESCRIPTION_MAX } from '@/lib/checkout/description'
import { CHECKOUT_INSTALL_PATH } from '@/app/checkout/copy'
import { SNIPPET_CURL_ORDER, SNIPPET_CURL_READ, SNIPPET_EXPRESS, SNIPPET_NEXT_PAY, SNIPPET_NEXT_THANKS, SNIPPET_NEXT_WEBHOOK, SNIPPET_VERIFY } from '@/app/checkout/snippets'

// /docs/checkout (squad simplify, lane docs, 2026-12-18): Pantessa Checkout,
// the first page in BUILD. EVERY number, header, event and path on this page
// is read from lib/checkout/* (imported above, or pinned against the source by
// scripts/simplify-docs-pins.ts), so the page cannot drift from the code. The
// sample webhook body is built by spec paidEvent itself from a sample row.
//
// Stock words follow the server's switch (spec stockSourcesOn), read when the page is rendered. The quickstarts are
// app/checkout/snippets.ts, the same code /checkout and /checkout/install.md show (lane sdk-docs, 2026-12-21).
// Tokenized stocks have a guide of their own, ./stocks (/docs/checkout/stocks): this page says in a few lines what
// the two ways are and links there, and only while the switch is on.

const PAGE = DOCS_PAGES.find((p) => p.slug === 'checkout')!

export const metadata: Metadata = {
  title: PAGE.seoTitle,
  description: PAGE.description,
  alternates: { canonical: docsUrl(PAGE.slug) },
  openGraph: { images: SITE_CARD, title: PAGE.seoTitle, description: PAGE.description, url: docsUrl(PAGE.slug), type: 'article' },
  twitter: { card: 'summary_large_image', title: PAGE.seoTitle, description: PAGE.description, images: SITE_CARD },
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`
const MIN_USD = dollars(MIN_ORDER_CENTS)
const MAX_USD = dollars(MAX_ORDER_CENTS)
const ROUNDS = WEBHOOK_ROUND_GAPS_MIN.length
const ROUND_GAPS = WEBHOOK_ROUND_GAPS_MIN.slice(1).join(', ')
const FUND_MINUTES = FUNDING_CEILING_SECONDS / 60
const QUOTE_TIMEOUT_S = QUOTE_TIMEOUT_MS / 1000
const QUOTE_CLOCK_MIN = QUOTE_CLOCK_SECONDS / 60

// The sample event is the real builder's output for a sample row (no I/O).
const SAMPLE_ROW: OrderRow = {
  id: 'co_7k2m9q4x8w1r5t3y6u0p2s4d',
  merchantId: 'cm_sample',
  payoutAddress: '0x0000000000000000000000000000000000000000',
  network: 'eip155:8453',
  // The USDC contract, as on a real row: the event's received[0].token is read from it.
  asset: (usdcOn('eip155:8453')?.address ?? '').toLowerCase(),
  amountAtomic: '120500000',
  displayCurrency: 'USD',
  displayAmount: '120.50',
  fxRate: null,
  reference: 'order-1042',
  metadata: { cart: 'c_88' },
  successUrl: 'https://shop.example/thanks',
  cancelUrl: 'https://shop.example/cart',
  status: 'paid',
  expiresAt: new Date('2026-12-18T12:15:00.000Z'),
  payer: '0x4b2a…91c0',
  payKey: null,
  validBefore: null,
  txHash: '0x9f3e…c21a',
  paidAt: new Date('2026-12-18T12:03:41.000Z'),
  settlingAt: null,
  checkedAt: null,
  note: null,
  webhookAttempts: 0,
  webhookLastAt: null,
  webhookDeliveredAt: null,
  isInternal: false,
  createdAt: new Date('2026-12-18T12:00:00.000Z'),
}
const SAMPLE_EVENT = JSON.stringify(paidEvent(SAMPLE_ROW), null, 2)

const CURL_ORDER = `curl -s https://www.pantessa.com/api/checkout/orders \\
  -H "authorization: Bearer $PANTESSA_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "amount": "120.50",
    "currency": "USD",
    "reference": "order-1042",
    "description": "Order 1042",
    "metadata": { "cart": "c_88" },
    "successUrl": "https://shop.example/thanks",
    "cancelUrl": "https://shop.example/cart"
  }'`

const ORDER_ANSWER = `{
  "id": "co_7k2m9q4x8w1r5t3y6u0p2s4d",
  "url": "https://www.pantessa.com/pay/co_7k2m9q4x8w1r5t3y6u0p2s4d",
  "amountUsdc": "120.50",
  "expiresAt": "2026-12-18T12:15:00.000Z",
  "status": "open",
  "livemode": true,
  "description": "Order 1042"
}`

const CURL_READ = `curl -s https://www.pantessa.com/api/checkout/orders/co_7k2m9q4x8w1r5t3y6u0p2s4d \\
  -H "authorization: Bearer $PANTESSA_API_KEY"`

const NODE_WEBHOOK = `// webhook.mjs: node webhook.mjs, with PANTESSA_WEBHOOK_SECRET set.
import { createHmac, timingSafeEqual } from 'node:crypto'
import http from 'node:http'

const SECRET = process.env.PANTESSA_WEBHOOK_SECRET // whsec_..., shown once on /dashboard/checkout

// X-Pantessa-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
function signedByPantessa(header, rawBody) {
  const parts = Object.fromEntries(String(header ?? '').split(',').map((kv) => kv.trim().split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false // reject old deliveries
  const want = createHmac('sha256', SECRET).update(\`\${t}.\${rawBody}\`).digest('hex')
  return typeof parts.v1 === 'string' && parts.v1.length === want.length &&
    timingSafeEqual(Buffer.from(parts.v1), Buffer.from(want))
}

http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    if (!signedByPantessa(req.headers['x-pantessa-signature'], raw)) return void res.writeHead(400).end()
    const event = JSON.parse(raw)
    // A sample event is not a payment: its order id starts co_sample. Answer 200; ship nothing, record nothing.
    if (event.type === '${WEBHOOK_EVENT}' && !event.data.id.startsWith('co_sample')) {
      // event.id is the same on every retry: handle it once.
      // event.data.reference and event.data.metadata are what you sent.
      // event.data.amountUsdc is the order's price. event.data.received is what arrived.
      console.log('paid', event.data.id, event.data.reference, event.data.paidWith, event.data.received)
    }
    res.writeHead(200).end() // any 2xx ends the retries
  })
}).listen(8080)`

const NODE_QUOTE = `// Inside your quote URL's handler, after checking the request's
// X-Pantessa-Signature exactly as the webhook does (same secret).
const ask = JSON.parse(raw) // { id: "cq_...", type: "${QUOTE_EVENT}", data: { link, params } }
const body = JSON.stringify({
  amount: '400.00',
  currency: 'USD',
  reference: 'stay-1042',
  description: 'Stay 12 to 15 March',
})
const t = Math.floor(Date.now() / 1000)
// The answer is signed over "<t>.<the request's id>.<body>", so an old answer cannot be replayed.
const v1 = createHmac('sha256', SECRET).update(\`\${t}.\${ask.id}.\${body}\`).digest('hex')
res.writeHead(200, { 'content-type': 'application/json', 'x-pantessa-signature': \`t=\${t},v1=\${v1}\` }).end(body)
// To say no: any status that is not 2xx, signed the same way, with { "error": "Those dates were just taken." }`

const CURL_LINK = `curl -s https://www.pantessa.com/api/checkout/links \\
  -H "authorization: Bearer $PANTESSA_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "title": "Workshop ticket, 14 January",
    "amount": "45",
    "currency": "USD",
    "successUrl": "https://shop.example/thanks",
    "once": false
  }'`

export default function CheckoutDocsPage() {
  const stocks = stockSourcesOn()
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: docsJsonLd(PAGE) }} />
      <DocsCrumbs slug="checkout" />
      <h1 className="docs__h1">Take a payment</h1>
      <p className="docs__lead">
        Pantessa Checkout takes a payment from a buyer&rsquo;s crypto wallet for you. Your server makes an order with
        your secret API key, the buyer pays on Pantessa&rsquo;s pay page from what they hold, and the money goes
        straight to your own address{stocks ? ': USDC on Base, or the shares themselves if you opt in' : ', in USDC on Base'}. You learn it was paid from a signed webhook:
        a request Pantessa&rsquo;s server sends to yours.
      </p>

      <DocsCallout kind="note" title="Early access">
        <p>
          Checkout is switched on server by server. Where it is off, the Checkout API answers <strong>503</strong>{' '}
          with <code>{NOT_ON}</code> Write to <a href="mailto:hello@pantessa.com">hello@pantessa.com</a> to take part.
        </p>
      </DocsCallout>

      <DocsSummary>
        <li>
          One call makes an order: <code>POST /api/checkout/orders</code> with your secret key. Send the buyer to the{' '}
          <code>url</code> it returns.
        </li>
        <li>From USDC on Base the buyer signs one payment, with no gas, and it pays your address directly.</li>
        <li>
          A buyer with no USDC on Base can pay from ETH, USDC or USDT they hold on Base, Arbitrum, Optimism or Ethereum.
        </li>
        <li>
          You hear about it from the <code>{WEBHOOK_EVENT}</code> webhook, signed with your webhook secret, or by reading
          the order.
        </li>
        {stocks ? (
          <li>
            A buyer who holds tokenized stocks can pay with them too. By default they are sold for USDC in the
            buyer&rsquo;s own wallet; a store can choose to receive the shares as they are. The guide:{' '}
            <Link href={STOCKS_GUIDE.path}>{STOCKS_GUIDE.link}</Link>.
          </li>
        ) : null}
        <li>Pay links take payments with no code: a fixed price, or a price your own server sets each time.</li>
        <li>
          Quickstarts below for a pay link, curl, Next.js and Express. An AI coding tool can read{' '}
          <a href={CHECKOUT_INSTALL_PATH}>{CHECKOUT_INSTALL_PATH}</a>, the whole instruction in one file.
        </li>
      </DocsSummary>

      <div className="docs__prose">
        <h2>Set up</h2>
        <DocsSteps>
          <DocsStep title="Create your store">
            <p>
              Sign in and open <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink>. Give the store
              a name (buyers see it on the pay page), the address on Base you want to be paid at, and, if you want one, a
              webhook URL. The webhook secret is shown once, when the store is made: keep it.
            </p>
          </DocsStep>
          <DocsStep title="Make your secret API key">
            <p>
              Your account has one secret key, starting <code>yf_</code>. Make it, or roll it if it is lost, on{' '}
              <SpineLink href="/dashboard/keys">/dashboard/keys</SpineLink>. Keep it on your server and send it as{' '}
              <code>Authorization: Bearer yf_…</code>.
            </p>
          </DocsStep>
          <DocsStep title="Make an order, send the buyer">
            <p>
              Your server makes an order for the cart and redirects the buyer to its <code>url</code>. See{' '}
              <a href="#make-an-order">make an order</a>.
            </p>
          </DocsStep>
          <DocsStep title="Fulfil when it is paid">
            <p>
              The webhook says <code>{WEBHOOK_EVENT}</code>, and the buyer comes back to your <code>successUrl</code>{' '}
              with <code>?order=&lt;id&gt;</code> added. Fulfil on the webhook or on a read of the order, never on the
              redirect alone.
            </p>
          </DocsStep>
        </DocsSteps>

        <h2>The one secret key</h2>
        <p>
          The key makes and reads orders and pay links for the store its wallet owns. It cannot create a store,
          and it can never change where the store is paid: that takes your signed-in session on Pantessa and a
          signature from your wallet. A call with no key, or a key that does not act for its owner, answers{' '}
          <strong>401</strong>. A key whose wallet has no store yet answers <strong>403</strong>.
        </p>

        <h2 id="make-an-order">Make an order</h2>
        <pre>{CURL_ORDER}</pre>
        <p>
          The answer is <strong>201</strong>:
        </p>
        <pre>{ORDER_ANSWER}</pre>
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>What it takes</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>amount</code>
              </td>
              <td>
                A number with at most two decimals, like <code>120</code> or <code>&quot;120.50&quot;</code>. An order is
                between {MIN_USD} and {MAX_USD} of USDC.
              </td>
            </tr>
            <tr>
              <td>
                <code>currency</code>
              </td>
              <td>
                <code>&quot;USD&quot;</code> or <code>&quot;EUR&quot;</code>. A dollar is a USDC. A euro amount is
                converted at the ECB&rsquo;s daily reference rate and rounded up to the cent.
              </td>
            </tr>
            <tr>
              <td>
                <code>successUrl</code>
              </td>
              <td>Where a paid buyer goes. https, a public hostname, at most 600 characters.</td>
            </tr>
            <tr>
              <td>
                <code>cancelUrl</code>
              </td>
              <td>Optional. The way back for a buyer who does not pay. Same rules.</td>
            </tr>
            <tr>
              <td>
                <code>reference</code>
              </td>
              <td>Optional. Your own id for the order, text of at most {REFERENCE_MAX} characters.</td>
            </tr>
            <tr>
              <td>
                <code>description</code>
              </td>
              <td>
                Optional. One line of plain text the buyer reads on the pay page: what the payment is for. At most{' '}
                {ORDER_DESCRIPTION_MAX} characters.
              </td>
            </tr>
            <tr>
              <td>
                <code>metadata</code>
              </td>
              <td>
                Optional. A flat object of up to {METADATA_MAX_KEYS} keys (text, numbers, booleans or null),{' '}
                {METADATA_MAX_CHARS.toLocaleString('en-US')} characters in all. It comes back on the order and the
                webhook, and the buyer never sees it.
              </td>
            </tr>
            <tr>
              <td>
                <code>expiresInSeconds</code>
              </td>
              <td>
                Optional. How long the order can be paid: {MIN_LIFETIME_SECONDS} to {MAX_LIFETIME_SECONDS}, default{' '}
                {DEFAULT_LIFETIME_SECONDS}.
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          There is no field for the address to be paid. Every order is paid to your store&rsquo;s payout address,
          copied onto the order when it is made. One key makes at most {ORDERS_PER_KEY_HOURLY} orders an hour.
        </p>

        <h3>Read an order</h3>
        <pre>{CURL_READ}</pre>
        <p>
          <code>GET /api/checkout/orders/:id</code> is the record when a webhook is lost.{' '}
          <code>GET /api/checkout/orders</code> lists your orders, newest first, and takes <code>status</code>,{' '}
          <code>since</code> (a date) and <code>limit</code>{' '}(up to 500, default 100). The list answers{' '}
          <code>{`{ "orders": [ ... ] }`}</code>. Another store&rsquo;s order answers 404, like one that does not exist.
        </p>
        <DocsFacts
          rows={[
            [<code key="o">open</code>, 'Waiting to be paid.'],
            [<code key="p">processing</code>, 'A payment took the order and is being confirmed on chain. Nothing more can be charged.'],
            [<code key="d">paid</code>, <span key="dv">The chain shows the transfer to your address. <code>txHash</code> and <code>payer</code> are set.</span>],
            [<code key="e">expired</code>, 'Not paid in time. Nothing was charged.'],
            [<code key="f">failed</code>, 'The payment could not be confirmed. The buyer is asked to write to hello@pantessa.com with the order id.'],
          ]}
        />
        <p>
          An order also carries <code>funding: true</code> while its buyer is converting what they hold into USDC (see
          below). Its status stays <code>open</code>: it is not paid yet, so keep the goods or the dates held for it and fulfil
          nothing.
        </p>

        <h2>The pay page and the ways to pay</h2>
        <p>
          The order&rsquo;s <code>url</code> is <code>/pay/&lt;id&gt;</code>. It shows your store&rsquo;s name, the
          amount and the time left, and nothing else: never your metadata, your reference or your payout address.
        </p>
        <ul>
          <li>
            <strong>USDC on Base.</strong>{' '}The buyer signs one authorization for exactly the order&rsquo;s amount, to
            your address. There is no gas to pay. Pantessa marks the order paid only once the chain shows the transfer.
          </li>
          <li>
            <strong>Whatever they hold.</strong>{' '}A buyer short of USDC on Base ticks what they hold (ETH, USDC or USDT on
            Base, Arbitrum, Optimism or Ethereum). The page plans just enough swaps or bridges into USDC on Base in the
            buyer&rsquo;s own wallet, then asks for the same one payment. When they start, the order is held once, until{' '}
            {FUND_MINUTES} minutes after it was made.
          </li>
          {stocks ? (
            <li>
              <strong>Tokenized stocks.</strong>{' '}A buyer who holds a tokenized stock on {STOCK_CHAIN_LABEL} can sell
              just enough of it for USDC, in their own wallet, and you receive USDC as usual. The page says first that a
              sale can be a taxable event. If you opt in, the buyer sends the shares themselves instead: see{' '}
              <a href="#tokenized-stocks-two-ways-two-outcomes">tokenized stocks</a>.
            </li>
          ) : (
            <li>
              <strong>Tokenized stocks.</strong>{' '}Paying with tokenized stocks is built and switched off for now.
            </li>
          )}
        </ul>

        {stocks ? (
          <>
            <h2 id="tokenized-stocks-two-ways-two-outcomes">Tokenized stocks: two ways, two outcomes</h2>
            <p>
              A buyer who holds tokenized stocks on {STOCK_CHAIN_LABEL} can pay your store in one of two ways, and what
              you receive is different in each.
            </p>
            <ul>
              <li>
                <strong>Sold for USDC in the buyer&rsquo;s own wallet.</strong>{' '}Every store has this, with nothing to
                switch on. You receive USDC on Base, and <code>paidWith</code> is <code>usdc</code>.
              </li>
              <li>
                <strong>Shares as they are.</strong>{' '}Off until you switch it on in your store&rsquo;s settings. The
                buyer sends the shares themselves, one holding or up to {MAX_DIRECT_LEGS} together in one transaction,
                to your same payout address on {STOCK_CHAIN_LABEL}. Nothing is sold, and <code>paidWith</code> is{' '}
                <code>stock</code>. <code>amountUsdc</code>{' '}is still the order&rsquo;s price in dollars, and no USDC
                moved.
              </li>
            </ul>
            <p>
              What the buyer needs, what your store needs to receive shares, the code that keeps your records right and
              the full payloads are in one guide: <Link href={STOCKS_GUIDE.path}>{STOCKS_GUIDE.link}</Link>.
            </p>
          </>
        ) : null}

        <h2>The webhook</h2>
        <p>
          When an order is paid, Pantessa POSTs this to your webhook URL (the sample is built by the code that builds the
          real one):
        </p>
        <pre>{SAMPLE_EVENT}</pre>
        <p>
          <code>received</code> lists what arrived at your address: each entry has <code>symbol</code>,{' '}
          <code>token</code>, <code>decimals</code>, <code>amountAtomic</code>, <code>amount</code>, <code>chain</code>,{' '}
          <code>chainId</code> and <code>txHash</code>. <code>paidWith</code> says how the order was paid
          {stocks ? (
            <>
              : <code>usdc</code>, or <code>stock</code> when shares arrived as they are (see{' '}
              <Link href={STOCKS_GUIDE.path}>{STOCKS_GUIDE.link}</Link>)
            </>
          ) : null}
          . A paid order read with your key carries the same two fields.
        </p>
        <DocsFacts
          rows={[
            [<code key="s">X-Pantessa-Signature</code>, <span key="sv"><code>t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</code>, where v1 is HMAC-SHA256 of <code>&lt;t&gt;.&lt;raw body&gt;</code> under your webhook secret.</span>],
            [<code key="e">X-Pantessa-Event</code>, <code key="ev">{WEBHOOK_EVENT}</code>],
            [<code key="d">X-Pantessa-Delivery</code>, <span key="dv">The event id, <code>evt_&lt;order id&gt;</code>. The same on every retry.</span>],
            ['Retries', `Answer with any 2xx. Each round is up to three tries of five seconds. A 4xx other than 429 ends the round. There are ${ROUNDS} rounds, the next ones ${ROUND_GAPS} minutes apart. After the last, read the order.`],
            ['Where it goes', 'An https address on a public hostname, with no credentials or port. Set it on /dashboard/checkout.'],
          ]}
        />
        <p>A webhook receiver in Node, with nothing to install:</p>
        <pre>{NODE_WEBHOOK}</pre>
        <p>
          The timestamp is inside the signature, so a captured delivery cannot be sent again later. The secret is shown
          once, when your store is made: keep it with your other server secrets. New event types may be added: answer
          2xx to every verified event, and act only on the ones you handle.
        </p>

        <h2 id="quickstarts">Quickstarts</h2>
        <p>
          Each one does the same three things: make the order and send the buyer to its <code>url</code>, check the
          webhook on the RAW body before parsing it, and read the order on your thank-you page. Never fulfil on the
          redirect alone, and keep both secrets on your server. The same code, with the mistakes to avoid, is in{' '}
          <a href={CHECKOUT_INSTALL_PATH}>{CHECKOUT_INSTALL_PATH}</a>.
        </p>
        <h3 id="quickstart-link">No code: a pay link</h3>
        <p>
          Make a link on <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink> and send its address to
          anyone. It needs no server. See <a href="#pay-links">pay links</a>.
        </p>
        <h3 id="quickstart-curl">Any server: curl and an HMAC</h3>
        <pre>{SNIPPET_CURL_ORDER}</pre>
        <pre>{SNIPPET_CURL_READ}</pre>
        <p>The webhook check, in TypeScript with node:crypto (drop the types for JavaScript):</p>
        <pre>{SNIPPET_VERIFY}</pre>
        <h3 id="quickstart-next">Next.js (App Router)</h3>
        <pre>{SNIPPET_NEXT_PAY}</pre>
        <pre>{SNIPPET_NEXT_WEBHOOK}</pre>
        <pre>{SNIPPET_NEXT_THANKS}</pre>
        <h3 id="quickstart-express">Express</h3>
        <pre>{SNIPPET_EXPRESS}</pre>
        <p>
          The <code>pantessa</code> npm package wraps the same calls, with route handlers that read the raw body for you.
          It needs version 1.3.0 or later: check with <code>npm view pantessa version</code>, and use the plain HTTP
          above if it answers anything older.
        </p>

        <h2 id="pay-links">Pay links</h2>
        <p>
          A pay link is an address you can hand to anyone: <code>/pay/l/&lt;id&gt;</code>. The visitor presses continue,
          Pantessa makes an ordinary order, and from there it is the same pay page, the same ways to pay and the same
          webhook. Make links on <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink>, or with your key
          through <code>POST /api/checkout/links</code>:
        </p>
        <pre>{CURL_LINK}</pre>
        <ul>
          <li>
            <code>title</code> is what the visitor reads (2 to {TITLE_MAX} characters). <code>params</code>{' '}are your own
            details, kept on the link and copied onto each order&rsquo;s metadata (on a link your server prices, the
            answer&rsquo;s own metadata takes their place when it has some). <code>successUrl</code> and{' '}
            <code>cancelUrl</code> are as on an order.
          </li>
          <li>
            <code>once</code> defaults to true: one payment and the link is done. With <code>false</code> it can be paid
            again and again.
          </li>
          <li>
            <code>PATCH /api/checkout/links/:id</code> with <code>{`{ "active": false }`}</code> closes a link, and{' '}
            <code>true</code> opens it again. A store keeps at most {LINKS_PER_MERCHANT} links.
          </li>
          <li>
            A link opens at most {LINK_OPENS_IP_HOURLY} times an hour from one connection and {LINK_OPENS_LINK_HOURLY}{' '}
            times an hour in all. Opening a once-link again hands back the order it already has.
          </li>
        </ul>

        <h3>A price your server sets</h3>
        <p>
          Leave out <code>amount</code> and <code>currency</code> and the link is priced by your quote URL, set on{' '}
          <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink> (changing the quote URL asks your wallet
          for a signature). Each time a visitor presses continue, Pantessa asks it for the price, server to server:
        </p>
        <ol>
          <li>
            <strong>The signed request.</strong>{' '}A POST of{' '}
            <code>{`{ "id": "cq_…", "type": "${QUOTE_EVENT}", "created", "livemode", "data": { "link", "params" } }`}</code>
            , signed exactly like the webhook (<code>X-Pantessa-Signature</code>, your webhook secret).
          </li>
          <li>
            <strong>The signed answer.</strong>{' '}JSON with <code>amount</code> and <code>currency</code>, and if you
            like <code>reference</code>, <code>description</code> (one line the visitor reads), <code>metadata</code>,{' '}
            <code>successUrl</code>, <code>cancelUrl</code> and <code>expiresInSeconds</code>. Sign it with an{' '}
            <code>X-Pantessa-Signature</code> header whose v1 is HMAC-SHA256 of{' '}
            <code>&lt;t&gt;.&lt;the request&rsquo;s id&gt;.&lt;body&gt;</code>, with <code>t</code> within{' '}
            {QUOTE_CLOCK_MIN}{' '}minutes of Pantessa&rsquo;s clock.
          </li>
        </ol>
        <pre>{NODE_QUOTE}</pre>
        <p>
          The answer must come within {QUOTE_TIMEOUT_S} seconds and weigh at most{' '}
          {QUOTE_MAX_CHARS.toLocaleString('en-US')} characters. An unsigned answer counts for nothing: no order is made.
          Any status that is not 2xx is you saying no; its <code>error</code> is shown to the visitor as one line of at
          most {REFUSAL_MAX} characters. Nothing the visitor sends reaches the price, and there is no field in the answer
          for an address to be paid.
        </p>

        <h2>Test mode</h2>
        <p>
          Test mode belongs to a server, not to a call. On a server in test mode (Base Sepolia, which runs only on a copy
          of Pantessa on your own machine, never on pantessa.com) orders are not real payments, and every order reads{' '}
          <code>livemode: false</code>. The dashboard says so at the top. On pantessa.com every order is real USDC
          on Base{stocks ? ', or real shares at a store that receives them' : ''}: try the whole flow with a {MIN_USD} order, the smallest there is.
        </p>

        <h2>What Pantessa never does</h2>
        <ul>
          <li>
            <strong>Hold the money.</strong>{' '}The buyer&rsquo;s own wallet pays your address. Nothing passes through a
            Pantessa account on the way.
          </li>
          <li>
            <strong>Take the payee from a request.</strong>{' '}No order body, link or quote answer has a field for the
            address to be paid. The payout address is set from your signed-in session, changed only with a fresh
            signature from your wallet, and copied onto each order when it is made.
          </li>
          <li>
            <strong>Call an order paid on someone&rsquo;s word.</strong>{' '}An order is paid when the chain shows the
            transfer, and only then does your webhook go out.
          </li>
          <li>
            <strong>Show the buyer your details.</strong>{' '}The pay page never shows metadata, references, params or your
            payout address.
          </li>
        </ul>
      </div>

      <DocsNext
        links={[
          { href: '/docs/trust', desc: 'How Pantessa builds and checks what a wallet signs.' },
          { href: '/docs/jobs', desc: 'Send a compound ask with the same secret key.' },
          { href: '/docs/embed', desc: 'Put the Pantessa chat on your own site.' },
        ]}
      />
      <p className="docs__crumbs mono">
        <Link href="/docs">Back to the docs</Link>
      </p>
    </>
  )
}
