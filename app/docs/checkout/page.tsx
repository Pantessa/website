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

// /docs/checkout (squad simplify, lane docs, 2026-12-18): Pantessa Checkout,
// the first page in BUILD. EVERY number, header, event and path on this page
// is read from lib/checkout/* (imported above, or pinned against the source by
// scripts/simplify-docs-pins.ts), so the page cannot drift from the code. The
// sample webhook body is built by spec paidEvent itself from a sample row.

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
  asset: '',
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
  "livemode": true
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
    if (event.type === '${WEBHOOK_EVENT}') {
      // event.id is the same on every retry: handle it once.
      // event.data.reference and event.data.metadata are what you sent.
      console.log('paid', event.data.id, event.data.amountUsdc, event.data.reference)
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
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: docsJsonLd(PAGE) }} />
      <DocsCrumbs slug="checkout" />
      <h1 className="docs__h1">Take a payment</h1>
      <p className="docs__lead">
        Pantessa Checkout takes a payment in USDC on Base for you. Your server makes an order with your secret API key,
        the buyer pays on Pantessa&rsquo;s pay page from whatever they hold, and the money goes straight to your own
        address. You learn it was paid from a signed webhook.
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
        <li>The buyer signs one USDC payment on Base. No gas, and it pays your address directly.</li>
        <li>
          A buyer with no USDC on Base can pay from ETH, USDC or USDT they hold on Base, Arbitrum, Optimism or Ethereum.
        </li>
        <li>
          You hear about it from the <code>{WEBHOOK_EVENT}</code> webhook, signed with your webhook secret, or by reading
          the order.
        </li>
        <li>Pay links take payments with no code: a fixed price, or a price your own server sets each time.</li>
      </DocsSummary>

      <div className="docs__prose">
        <h2>Set up</h2>
        <DocsSteps>
          <DocsStep title="Create your merchant">
            <p>
              Sign in and open <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink>. Give the merchant
              a name (buyers see it on the pay page), the address on Base you want to be paid at, and, if you want one, a
              webhook URL. The webhook secret is shown once, when the merchant is made: keep it.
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
          The key makes and reads orders and pay links for the merchant its wallet owns. It cannot create a merchant,
          and it can never change where the merchant is paid: that takes your signed-in session on Pantessa and a
          signature from your wallet. A call with no key, or a key that does not act for its owner, answers{' '}
          <strong>401</strong>. A key whose wallet has no merchant yet answers <strong>403</strong>.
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
          There is no field for the address to be paid. Every order is paid to your merchant&rsquo;s payout address,
          copied onto the order when it is made. One key makes at most {ORDERS_PER_KEY_HOURLY} orders an hour.
        </p>

        <h3>Read an order</h3>
        <pre>{CURL_READ}</pre>
        <p>
          <code>GET /api/checkout/orders/:id</code> is the record when a webhook is lost.{' '}
          <code>GET /api/checkout/orders</code> lists your orders, newest first, and takes <code>status</code>,{' '}
          <code>since</code> (a date) and <code>limit</code>{' '}(up to 500, default 100). Another merchant&rsquo;s order
          answers 404, like one that does not exist.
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
          below). Its status stays <code>open</code>: keep holding the stock for it.
        </p>

        <h2>The pay page and the ways to pay</h2>
        <p>
          The order&rsquo;s <code>url</code> is <code>/pay/&lt;id&gt;</code>. It shows your merchant&rsquo;s name, the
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
          <li>
            <strong>Tokenized stocks.</strong>{' '}Paying by selling a tokenized stock is built and switched off for now.
          </li>
        </ul>

        <h2 id="shares">Receive shares as they are (opt-in)</h2>
        <p>
          Off by default. A merchant who turns on <strong>Accept stock tokens as they are</strong>{' '}in the dashboard can
          be paid with tokenized stocks on Robinhood Chain: the buyer sends the shares themselves to the same payout
          address, one holding or several together in a single transaction, and nothing is converted. The number of
          shares comes from the last price Pantessa read when the buyer pressed, and it stands for the order&rsquo;s
          hold. An order is marked paid only when the chain shows every quoted transfer, from the listed token
          contracts, to your address.
        </p>
        <p>
          A paid order and its webhook carry <code>paidWith</code>{' '}(<code>usdc</code> or <code>stock</code>) and{' '}
          <code>received</code>: a list of what arrived, each with <code>symbol</code>, <code>token</code>,{' '}
          <code>amount</code>, <code>amountAtomic</code>, <code>chain</code>, <code>chainId</code> and <code>txHash</code>,
          and for shares the <code>priceUsd</code>, <code>priceAsOf</code> and <code>valueUsd</code> they were valued
          at. <code>amountUsdc</code> is still the order&rsquo;s price in dollars; when <code>paidWith</code> is{' '}
          <code>stock</code> no USDC moved. A merchant who has not opted in is always paid in USDC on Base, and{' '}
          <code>received</code> then lists that one transfer.
        </p>

        <h2>The webhook</h2>
        <p>
          When an order is paid, Pantessa POSTs this to your webhook URL (the sample is built by the code that builds the
          real one):
        </p>
        <pre>{SAMPLE_EVENT}</pre>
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
          once, when your merchant is made: store it with your other server secrets.
        </p>

        <h2>Pay links</h2>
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
            <code>true</code> opens it again. A merchant keeps at most {LINKS_PER_MERCHANT} links.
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
            {QUOTE_CLOCK_MIN} minutes of Pantessa&rsquo;s clock.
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
          on Base: try the whole flow with a {MIN_USD} order, the smallest there is.
        </p>

        <h2>What Pantessa never does</h2>
        <ul>
          <li>
            <strong>Hold the money.</strong>{' '}The buyer&rsquo;s one signature pays your address. Nothing passes through a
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
