import type { Metadata } from 'next'
import Link from 'next/link'
import SpineLink from '@/components/SpineLink'
import { DocsCallout, DocsFacts, DocsNext, DocsStep, DocsSteps, DocsSummary } from '@/components/docs'
import { docsJsonLd, docsUrl, type DocsPage } from '@/lib/docs'
import { SITE_CARD } from '@/lib/og-defaults'
import { robinhoodChain } from '@/lib/chains'
import { DEFAULT_LIFETIME_SECONDS, FUNDING_CEILING_SECONDS, MAX_ORDER_CENTS, MIN_ORDER_CENTS, WEBHOOK_EVENT, stockSourcesOn } from '@/lib/checkout/spec'
import { MIN_LEG_USD, STOCK_NOTICE } from '@/lib/checkout/funding'
import { DIRECT_NOTICE, LATE_SCAN_MS, MAX_DIRECT_LEGS, MAX_QUOTES, MIN_DIRECT_USD, STOCK_CHAIN_ID, STOCK_CHAIN_LABEL } from '@/lib/checkout/stock-direct'
import { TEST_EVENT } from '@/lib/checkout/deliveries'
import { NEXT as STORE_NEXT, SETTINGS_STOCKS } from '@/components/dashboard/checkout/SetupWords'
import { CHECKOUT_INSTALL_PATH } from '@/app/checkout/copy'
import { STOCKS_GUIDE, STOCKS_GUIDE_OFF, STOCKS_HELPERS_FROM } from './words'
import { GUIDE_SAMPLES } from './samples'
import {
  STOCKS_SNIPPET_BALANCE,
  STOCKS_SNIPPET_PAID_HTTP,
  STOCKS_SNIPPET_PAID_SDK,
  STOCKS_SNIPPET_ROUTE_HTTP,
  STOCKS_SNIPPET_STORE_CURL,
  STOCKS_SNIPPET_STORE_HTTP,
  STOCKS_SNIPPET_STORE_SDK,
  STOCKS_SNIPPET_TEST_HTTP,
  STOCKS_SNIPPET_TEST_SDK,
} from './snippets'

// /docs/checkout/stocks: the one page a developer or a store owner is sent to take a payment from someone who holds
// tokenized stocks. It adds to /docs/checkout and repeats none of it.
//
// TWO THINGS, NEVER BLURRED. "Sold for USDC in the buyer's own wallet" (every store, the store receives USDC) and
// "shares as they are" (a store opts in, the store receives the shares). Every section says which one it is about.
//
// THE SWITCH. The whole page follows lib/checkout/spec stockSourcesOn, read on each request: with it off the page is
// one screen that says so and shows no code. Every number is a constant of lib/checkout, every notice is the pay
// page's own string, every code sample is ./snippets and every JSON example is ./samples (built by the code that
// builds the real answers). scripts/stocks-docs-pins.ts holds the page to all of that.
export const dynamic = 'force-dynamic'

const PAGE: DocsPage = { slug: STOCKS_GUIDE.slug, title: STOCKS_GUIDE.title, seoTitle: STOCKS_GUIDE.seoTitle, description: STOCKS_GUIDE.description, ready: true, group: 'build' }

export function generateMetadata(): Metadata {
  const on = stockSourcesOn()
  const title = on ? STOCKS_GUIDE.seoTitle : STOCKS_GUIDE_OFF.seoTitle
  const description = on ? STOCKS_GUIDE.description : STOCKS_GUIDE_OFF.description
  return {
    title,
    description,
    alternates: { canonical: docsUrl(PAGE.slug) },
    // Switched off, the page is one screen that says so: nothing a search engine should keep.
    ...(on ? {} : { robots: { index: false, follow: true } }),
    openGraph: { images: SITE_CARD, title, description, url: docsUrl(PAGE.slug), type: 'article' },
    twitter: { card: 'summary_large_image', title, description, images: SITE_CARD },
  }
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`
const FUND_MINUTES = FUNDING_CEILING_SECONDS / 60
const ORDER_MINUTES = DEFAULT_LIFETIME_SECONDS / 60
const LATE_MINUTES = LATE_SCAN_MS / 60_000
const EXPLORER = robinhoodChain.blockExplorers.default.url

function Crumbs() {
  return (
    <p className="docs__crumbs mono">
      <Link href="/docs">DOCS</Link> <span>/</span> BUILD <span>/</span> <Link href="/docs/checkout">TAKE A PAYMENT</Link> <span>/</span> {STOCKS_GUIDE.crumb}
    </p>
  )
}

/** The switch is off: one honest screen, no code. */
function SwitchedOff() {
  return (
    <div data-stocks-guide="off">
      <Crumbs />
      <h1 className="docs__h1">{STOCKS_GUIDE.h1}</h1>
      <p className="docs__lead">{STOCKS_GUIDE_OFF.lead}</p>
      <div className="docs__prose">
        <p>{STOCKS_GUIDE_OFF.now}</p>
        <p>
          {STOCKS_GUIDE_OFF.next} <Link href="/docs/checkout">Take a payment</Link> is the page to build from today.
        </p>
      </div>
      <p className="docs__crumbs mono">
        <Link href="/docs/checkout">Back to Take a payment</Link>
      </p>
    </div>
  )
}

export default function CheckoutStocksGuide() {
  if (!stockSourcesOn()) return <SwitchedOff />
  return (
    <div data-stocks-guide="on">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: docsJsonLd(PAGE) }} />
      <Crumbs />
      <h1 className="docs__h1">{STOCKS_GUIDE.h1}</h1>
      <p className="docs__lead">
        A buyer who holds tokenized stocks on {STOCK_CHAIN_LABEL} can pay your store with them. There are two ways, and
        they end differently: in one you receive USDC, in the other you receive the shares. This page tells the two
        apart, says what each one needs, and gives the code for both.
      </p>

      <DocsCallout kind="note" title="This page adds to Take a payment">
        <p>
          Making an order, sending the buyer to the pay page and checking the webhook are the same whatever the buyer
          pays with. If you have not built those yet, start at <Link href="/docs/checkout">Take a payment</Link> and
          come back.
        </p>
      </DocsCallout>

      <DocsSummary>
        <li>
          Every store already takes tokenized stocks: the shares are <strong>sold for USDC in the buyer&rsquo;s own
          wallet</strong>, and you receive USDC on Base. There is nothing to switch on.
        </li>
        <li>
          A store can choose to receive <strong>shares as they are</strong>. The buyer sends the shares to your same
          payout address, on {STOCK_CHAIN_LABEL}. Nothing is sold.
        </li>
        <li>
          A paid order says which happened: <code>paidWith</code> is <code>usdc</code> or <code>stock</code>, and{' '}
          <code>received</code> lists what arrived.
        </li>
        <li>
          Fulfil the same way in both cases. Keep your records from <code>received</code>: when <code>paidWith</code> is{' '}
          <code>stock</code>, <code>amountUsdc</code>{' '}is the order&rsquo;s price, and no USDC moved.
        </li>
        <li>
          Every example is shown first with no package at all. The helpers named here come with version{' '}
          {STOCKS_HELPERS_FROM} of the <code>pantessa</code> package: check that <code>npm view pantessa version</code>{' '}
          answers that or later before you use them.
        </li>
      </DocsSummary>

      <div className="docs__prose">
        <h2 id="the-two-ways-side-by-side">The two ways, side by side</h2>
        <table data-stocks-two-ways>
          <thead>
            <tr>
              <th></th>
              <th>Sold for USDC</th>
              <th>Shares as they are</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Who switches it on</strong>
              </td>
              <td>Nobody. Every store has it.</td>
              <td>You, in your store&rsquo;s settings. It is off until you do.</td>
            </tr>
            <tr>
              <td>
                <strong>What the buyer does</strong>
              </td>
              <td>Picks a stock they hold. Just enough is sold for USDC in the buyer&rsquo;s own wallet, then the buyer signs the usual payment.</td>
              <td>
                Picks one holding, or up to {MAX_DIRECT_LEGS} together, and sends the shares in one transaction.
              </td>
            </tr>
            <tr>
              <td>
                <strong>What arrives</strong>
              </td>
              <td>USDC, exactly the order&rsquo;s amount.</td>
              <td>The shares themselves. Nothing is sold.</td>
            </tr>
            <tr>
              <td>
                <strong>Where</strong>
              </td>
              <td>Your payout address, on Base.</td>
              <td>The same payout address, on {STOCK_CHAIN_LABEL}.</td>
            </tr>
            <tr>
              <td>
                <code style={{ whiteSpace: 'nowrap' }}>paidWith</code>
              </td>
              <td>
                <code>usdc</code>
              </td>
              <td>
                <code>stock</code>
              </td>
            </tr>
            <tr>
              <td>
                <code style={{ whiteSpace: 'nowrap' }}>received</code>
              </td>
              <td>One entry: the USDC transfer.</td>
              <td>
                One entry for each holding, with <code>priceUsd</code>, <code>priceAsOf</code> and <code>valueUsd</code>.
              </td>
            </tr>
            <tr>
              <td>
                <strong>While the buyer pays</strong>
              </td>
              <td>
                The order reads <code>funding: true</code> and is held for up to {FUND_MINUTES} minutes from when it was made.
              </td>
              <td>
                The order stays <code>open</code>. Its time is not extended.
              </td>
            </tr>
            <tr>
              <td>
                <strong>What your records say</strong>
              </td>
              <td>
                USDC received: <code>amountUsdc</code>.
              </td>
              <td>
                Shares received: each entry of <code>received</code>. No USDC.
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          One order is paid one way: all of it in USDC, or all of it in shares. A buyer can always pay with USDC, at
          every store. At a store that receives shares as they are, a stock on the pay page is sent, and selling it for
          USDC is no longer offered there.
        </p>
        <p>
          <code>amountUsdc</code>{' '}is on every order and means one thing: the order&rsquo;s price in dollars. It is what
          arrived only when <code>paidWith</code> is <code>usdc</code>.
        </p>

        <h2 id="what-the-buyer-sees-and-needs">What the buyer sees and needs</h2>
        <p>
          The buyer needs the tokens in a crypto wallet of their own, on {STOCK_CHAIN_LABEL}. Shares in a brokerage
          account are not in a wallet and cannot pay. The pay page reads the wallet and lists what it can pay with; a
          tokenized stock is one of the rows, such as AAPL, TSLA, NVDA or SPY, with what the holding is worth. A token
          that only carries a stock&rsquo;s name is not listed: the contract must be one Pantessa lists.
        </p>
        <p>Before anything is signed, the page shows a notice the buyer has to tick. These are the pay page&rsquo;s own words, where it calls your store the shop:</p>
        <DocsFacts
          rows={[
            ['Sold for USDC', <span key="s" data-stocks-notice="sold">{STOCK_NOTICE}</span>],
            ['Shares as they are', <span key="d" data-stocks-notice="shares">{DIRECT_NOTICE}</span>],
          ]}
        />
        <h3 id="when-the-shares-are-sold-for-usdc">When the shares are sold for USDC</h3>
        <ul>
          <li>
            The page sells just enough of the stock to cover the order, plus a small margin shown on the page in case the
            price moves. The smallest sale is ${MIN_LEG_USD.stock}. What is left over stays with the buyer.
          </li>
          <li>
            The USDC lands in the buyer&rsquo;s own wallet on Base. Then the buyer signs the same one payment every
            order ends with, for exactly the order&rsquo;s amount, to your address.
          </li>
          <li>
            It takes a few signatures and some minutes. The page says how many before the buyer starts. What the sale
            costs is the buyer&rsquo;s, never your store&rsquo;s: you receive exactly the order&rsquo;s amount.
          </li>
          <li>
            <strong>The buyer needs a little ETH on {STOCK_CHAIN_LABEL} for this way too</strong>, to pay for the
            sale&rsquo;s transactions: a few cents, and under a dollar is plenty. A wallet without it is told so, and
            nothing is sold.
          </li>
          <li>If a step stops halfway, the buyer still holds their money, and your order is simply not paid.</li>
        </ul>
        <h3 id="when-the-shares-are-sent-as-they-are">When the shares are sent as they are</h3>
        <ul>
          <li>
            <strong>The buyer needs a little ETH on {STOCK_CHAIN_LABEL}</strong>{' '}to pay for the transaction: a few
            cents, and under a dollar is plenty. A wallet without it is told so, and nothing is sent.
          </li>
          <li>
            One holding is one transaction. Several together, up to {MAX_DIRECT_LEGS}, take an approval for each, then
            one signature and one transaction that moves them all or none. You never receive a part.
          </li>
          <li>
            The number of shares is set by Pantessa&rsquo;s server, from the last price it read when the buyer pressed.
            It is rounded up, so at that price the shares are worth at least the order&rsquo;s price. The price given
            stands for the rest of the order&rsquo;s time.
          </li>
          <li>
            A holding worth less than ${MIN_DIRECT_USD}{' '}is listed as too little to send and cannot be picked, and at least 90 seconds must be left on the
            order. An order&rsquo;s time is {ORDER_MINUTES} minutes unless you set <code>expiresInSeconds</code>.
          </li>
        </ul>

        <h2 id="receiving-shares-as-they-are-what-your-store-needs">Receiving shares as they are: what your store needs</h2>
        <p>Everything in this section is about the second way only. If you receive USDC, skip to the code.</p>
        <DocsSteps>
          <DocsStep title="A plain wallet you control">
            <p>
              Shares arrive at your payout address, the same one that receives USDC, but on {STOCK_CHAIN_LABEL}. So the
              address must be a plain wallet whose key you hold: the same key then controls that address on every
              network. A contract wallet, such as a multi-signature wallet or a smart wallet made on Base, can be a
              different thing, or nothing at all, at the same address on another network.
            </p>
            <p>
              Pantessa checks this when you switch it on, and again before each share payment. It refuses when the
              address has contract code on Base and none on {STOCK_CHAIN_LABEL}.
            </p>
          </DocsStep>
          <DocsStep title="Switch it on">
            <p>
              Open <SpineLink href="/dashboard/checkout">/dashboard/checkout</SpineLink>. In your store&rsquo;s
              settings it is called <strong data-stocks-setting>{SETTINGS_STOCKS.title}</strong>. It changes what may
              arrive, never where. You can switch it off again at any time; orders already paid stay as they are.
            </p>
          </DocsStep>
          <DocsStep title="Look at what arrived">
            <p>
              Each entry of <code>received</code> names the token&rsquo;s contract (<code>token</code>) and the
              transaction (<code>txHash</code>). Open either in a block explorer of {STOCK_CHAIN_LABEL}:
            </p>
            <pre>{`${EXPLORER}/address/<your payout address>\n${EXPLORER}/tx/<txHash>`}</pre>
            <p>
              A wallet app may show the shares only after you add the network (chain id {STOCK_CHAIN_ID}), and
              sometimes the token&rsquo;s contract too. To read the balance from your own code, see{' '}
              <a href="#4-look-at-what-arrived-from-your-own-code">below</a>.
            </p>
          </DocsStep>
          <DocsStep title="Know what you now hold">
            <p>
              At the price read when the buyer pressed (<code>priceUsd</code>, at the time <code>priceAsOf</code>), the
              shares were worth at least the order&rsquo;s price. From then on their worth moves with the market, up
              or down, and that is yours. Pantessa does not hold them, convert them or sell them for you. Keeping,
              moving or selling them is your own business, done from your own wallet with tools you choose.
            </p>
          </DocsStep>
        </DocsSteps>
        <DocsCallout kind="warn" title="What Pantessa cannot check">
          <p>
            Pantessa can see whether an address has contract code. It cannot see whether you hold its key. An address
            somebody else gave you to deposit into, at an exchange for example, is not a wallet you control on{' '}
            {STOCK_CHAIN_LABEL}: shares sent there could be out of your reach.
          </p>
        </DocsCallout>
        <p data-stocks-tax>
          Giving up shares to pay for something can be a taxable event for the buyer. How to record shares your store
          receives is a question for your own accountant.
        </p>

        <h2 id="the-code">The code</h2>
        <p>
          <strong>Making the order does not change.</strong>{' '}There is no field on an order that asks for stocks or
          refuses them. What a buyer can pay with is decided by the server and by your store&rsquo;s setting, never by
          a request. Three things are worth adding to an integration that already works.
        </p>

        <h3 id="1-ask-your-store-what-it-takes">1. Ask your store what it takes</h3>
        <p>
          So your own pay button can say the truth. <code>GET /api/checkout/store</code>, with the same secret key as
          every other call:
        </p>
        <pre>{STOCKS_SNIPPET_STORE_CURL}</pre>
        <p>The answer, here for a sample store that receives shares as they are:</p>
        <pre data-stocks-sample="store">{GUIDE_SAMPLES.store}</pre>
        <DocsFacts
          rows={[
            [<code key="o">stocks.offered</code>, 'This server lets a buyer pay from tokenized stocks at all. Sold for USDC, unless the next one is true.'],
            [<code key="s">stocks.shares</code>, 'Your store receives shares as they are: you switched it on, and the server offers stocks.'],
            [<code key="p">paused</code>, 'Your store is not taking payments just now. A paused store keeps its two stock answers.'],
            [<code key="l">livemode</code>, <span key="lv">False on a test server. On an order it marks one made in a test run or on a test server, and no more: it does not say whether a payment arrived.</span>],
          ]}
        />
        <p>
          The answer never carries your payout address, a key or a secret. Keep it for about a minute on your side
          rather than asking on every page view. With no package:
        </p>
        <pre data-snippet="STOCKS_SNIPPET_STORE_HTTP">{STOCKS_SNIPPET_STORE_HTTP}</pre>
        <p>
          With <code>pantessa</code> {STOCKS_HELPERS_FROM} or later:
        </p>
        <pre data-snippet="STOCKS_SNIPPET_STORE_SDK">{STOCKS_SNIPPET_STORE_SDK}</pre>

        <h3 id="2-handle-a-paid-order">2. Handle a paid order</h3>
        <p>
          Paid is paid: fulfil the same way whatever arrived. The one thing to branch on is your records. With no
          package, this file has everything:
        </p>
        <pre data-snippet="STOCKS_SNIPPET_PAID_HTTP">{STOCKS_SNIPPET_PAID_HTTP}</pre>
        <p>Call it from the webhook you already have:</p>
        <pre data-snippet="STOCKS_SNIPPET_ROUTE_HTTP">{STOCKS_SNIPPET_ROUTE_HTTP}</pre>
        <p>
          With <code>pantessa</code> {STOCKS_HELPERS_FROM} or later the helpers have the same names, and{' '}
          <code>describeReceived</code> writes the log line:
        </p>
        <pre data-snippet="STOCKS_SNIPPET_PAID_SDK">{STOCKS_SNIPPET_PAID_SDK}</pre>
        <DocsCallout kind="tip" title="Which version has the helpers">
          <p>
            <code>store.retrieve</code>, <code>paidInShares</code>, <code>sharesReceived</code>,{' '}
            <code>usdcReceived</code>, <code>describeReceived</code>, <code>samplePaidEvent</code> and{' '}
            <code>sampleSharesPaidEvent</code> are in <code>pantessa</code> {STOCKS_HELPERS_FROM} and later. Check what you would get with{' '}
            <code>npm view pantessa version</code>. If it answers anything older, use the examples with no package:
            they do the same thing.
          </p>
        </DocsCallout>
        <p>Four rules that hold for both ways:</p>
        <ul data-stocks-rules>
          <li>
            <strong>Fulfil only on a verified paid event, or on an order you read that says</strong>{' '}
            <code>status: &quot;paid&quot;</code>. Never on the return page alone.
          </li>
          <li>
            <strong>
              <code>funding: true</code> is not paid.
            </strong>{' '}
            It means a buyer is selling or converting something to pay. The order is still <code>open</code>: keep
            holding what you hold for it, and fulfil nothing.
          </li>
          <li>
            <strong>Never book USDC for an order paid in shares.</strong>{' '}Read <code>paidWith</code> first.
          </li>
          <li>
            <strong>Do sums on exact fields only.</strong>{' '}<code>amountAtomic</code> with <code>decimals</code> is the
            exact number of shares. <code>amount</code> is rounded for people to read. <code>valueUsd</code> is rounded
            to the cent for each holding, so the values of several holdings may differ from <code>amountUsdc</code> by a
            cent.
          </li>
        </ul>

        <h3 id="3-while-the-buyer-is-paying">3. While the buyer is paying</h3>
        <p>
          A sale for USDC takes minutes, so the order is held once, until {FUND_MINUTES} minutes after it was made, and
          reads <code>funding: true</code> meanwhile. If you release stock or dates when an order expires, read{' '}
          <code>expiresAt</code> again after you see <code>funding</code>: it moved.
        </p>
        <p>
          Shares as they are do not extend the order. But a transfer can be mined a little after the time ran out, or
          never reported by the buyer&rsquo;s browser. Pantessa goes on looking on the chain after an order priced in
          shares ran out: its own scan covers the {LATE_MINUTES} minutes after, and that is not a limit on when a
          payment can be found. So such an order can read <code>expired</code> and then become <code>paid</code>, and
          the webhook goes out then. Its <code>received</code> entries carry <code>late: true</code>{' '}only when the
          transfer&rsquo;s block was mined after the order&rsquo;s time ran out; a transfer mined in time and found
          afterwards carries no <code>late</code>. Decide what your store does with a payment for an order it had
          given up on before it happens: fulfil anyway, or send the shares back yourself.
        </p>

        <h3 id="4-look-at-what-arrived-from-your-own-code">4. Look at what arrived, from your own code</h3>
        <p>
          Pantessa marks an order paid only after reading the transfers on the chain. You can read the same thing
          without Pantessa:
        </p>
        <pre data-snippet="STOCKS_SNIPPET_BALANCE">{STOCKS_SNIPPET_BALANCE}</pre>

        <h2 id="the-payloads">The payloads</h2>
        <p>
          The <code>{WEBHOOK_EVENT}</code> event of an order paid in shares. These examples are built by the code that
          builds the real ones, from a row that is plainly not real: the token contracts are made up, and the prices
          are round numbers nobody read from a market.
        </p>
        <pre data-stocks-sample="sharesEvent">{GUIDE_SAMPLES.sharesEvent}</pre>
        <p>
          Reading the order with your key (<code>GET /api/checkout/orders/:id</code>) gives the same{' '}
          <code>paidWith</code> and <code>received</code>. For the contrast, the three fields that matter on an order
          paid in USDC:
        </p>
        <pre data-stocks-sample="usdcPaid">{GUIDE_SAMPLES.usdcPaid}</pre>
        <p>What each entry of <code>received</code> carries:</p>
        <DocsFacts
          rows={[
            [<code key="a">symbol</code>, 'The token, like AAPL or USDC.'],
            [<code key="b">token</code>, 'The token’s contract.'],
            [<span key="c"><code>amountAtomic</code>, <code>decimals</code></span>, 'The exact amount, in the token’s smallest unit. Do sums on this.'],
            [<code key="d">amount</code>, 'The same amount as people read it, rounded. Not for sums.'],
            [<span key="e"><code>chain</code>, <code>chainId</code></span>, `Where it arrived: Base for USDC, ${STOCK_CHAIN_LABEL} (${STOCK_CHAIN_ID}) for shares.`],
            [<code key="f">txHash</code>, 'The transaction that carried it. One transaction carries every share of an order.'],
            [<span key="g"><code>priceUsd</code>, <code>priceAsOf</code></span>, 'Shares only. The price of one share that Pantessa read, and when that price was printed.'],
            [<code key="h">valueUsd</code>, 'Shares only. What these shares were worth at that price, to the cent.'],
            [<code key="i">minedAt</code>, 'Shares only. When the block that holds the transfer was mined.'],
            [<code key="j">late</code>, 'Shares only, and only when true: the transfer was mined after the order’s time ran out.'],
          ]}
        />
        <p>
          On an order paid in shares, <code>txHash</code> and <code>payer</code> are the {STOCK_CHAIN_LABEL} transaction
          and the wallet that sent it. <code>network</code> stays the order&rsquo;s own network, Base: read{' '}
          <code>chainId</code> on each entry of <code>received</code> for where something arrived.
        </p>

        <h2 id="try-it">Try it</h2>
        <p data-stocks-try>
          There is no sandbox for share payments, and there are no test shares. On pantessa.com every order is real,
          and an order is marked paid in shares only when {STOCK_CHAIN_LABEL} shows the transfer, so nothing can stand
          in for one. Three things work today.
        </p>
        <DocsSteps>
          <DocsStep title="Ask your store what it takes">
            <p>
              <code>GET /api/checkout/store</code> with your secret key (<code>checkout.store.retrieve()</code> in{' '}
              <code>pantessa</code> {STOCKS_HELPERS_FROM} or later) answers whether tokenized stocks are offered and
              whether your store receives shares as they are. It reads, and moves nothing. The code is{' '}
              <a href="#1-ask-your-store-what-it-takes">above</a>.
            </p>
          </DocsStep>
          <DocsStep title="Test your own code with a sample">
            <p>
              Save the share-paid event above as <code>share-paid.json</code>, sign it with your own webhook secret,
              and post it at your own handler:
            </p>
            <pre data-snippet="STOCKS_SNIPPET_TEST_HTTP">{STOCKS_SNIPPET_TEST_HTTP}</pre>
            <p>
              With <code>pantessa</code> {STOCKS_HELPERS_FROM} or later the package makes both sample events for you (
              <code>signWebhookPayload</code> is already in 1.3.0). Its samples have the same keys as the one on this
              page, with other ids and numbers, so test for the shape and not for a figure:
            </p>
            <pre data-snippet="STOCKS_SNIPPET_TEST_SDK">{STOCKS_SNIPPET_TEST_SDK}</pre>
            <p>
              Tell a sample by its id: it starts <code>co_sample</code>, and reading that order back from Pantessa
              answers 404, because it does not exist. The handlers on this page skip a sample before they ship or
              record anything, so a signed sample posted at a deployed handler answers 200 and does nothing. To test
              your records, call <code>recordArrived</code> with the sample&rsquo;s <code>data</code> in your own
              tests. Fulfil only an order your own system made: look its id up in your own records before you ship.
              Do not use <code>livemode</code>{' '}for either check. It marks an order made in a test run or on a test
              server, and no more. The dashboard&rsquo;s &ldquo;
              {STORE_NEXT.goTest}&rdquo; is a different thing: it sends a <code>{TEST_EVENT}</code> event, which proves
              your webhook address and your signature check, and carries no order.
            </p>
          </DocsStep>
          <DocsStep title="See a real one, small">
            <p>
              Switch on &ldquo;{SETTINGS_STOCKS.title}&rdquo; in your store, make the smallest order there is (
              {dollars(MIN_ORDER_CENTS)}), and pay it yourself from a wallet that holds a tokenized stock on{' '}
              {STOCK_CHAIN_LABEL} and a little ETH there for gas. The shares should then arrive at your own payout
              address, and the order should read <code>paidWith: &quot;stock&quot;</code>: that is what the code is
              built to do. It is a real transfer of real shares, not a test, which is why the smallest order is the
              one to start with.
            </p>
          </DocsStep>
        </DocsSteps>

        <h2 id="what-is-not-there">What is not there</h2>
        <ul data-stocks-not-there>
          <li>
            <strong>No refunds through Pantessa.</strong>{' '}Checkout has no refund call. To give a buyer their shares
            or their USDC back, your store sends them from its own wallet.
          </li>
          <li>
            <strong>No way to try a share payment without shares.</strong>{' '}The sample events test your handler. They do
            not move anything.
          </li>
          <li>
            <strong>No price announced.</strong>{' '}The price of Checkout is not set yet, so this page quotes none.
          </li>
          <li>
            <strong>No charging a buyer again later.</strong>{' '}Each order is one payment the buyer signs.
          </li>
          <li>
            <strong>No conversion on your side.</strong>{' '}Pantessa does not sell shares your store received, and does
            not move them.
          </li>
          <li>
            <strong>No choice per order.</strong>{' '}Whether shares arrive as they are is your store&rsquo;s setting. An
            order cannot ask for one way or the other.
          </li>
          <li>
            <strong>No mixing in one payment.</strong>{' '}An order is paid in USDC or in shares, not part in each. At most{' '}
            {MAX_DIRECT_LEGS} holdings can be combined, and an order can be priced in shares at most {MAX_QUOTES} times.
          </li>
          <li>
            <strong>No shares without gas.</strong>{' '}A buyer with no ETH on {STOCK_CHAIN_LABEL} cannot send shares,
            and cannot sell them for USDC there either. They can still pay with USDC.
          </li>
          <li>
            <strong>No other network for shares.</strong>{' '}Tokenized stocks are read on {STOCK_CHAIN_LABEL} only, and
            only the ones Pantessa lists.
          </li>
          <li>
            <strong>No check of who a store is.</strong>{' '}Pantessa does not check who is behind a store. The pay page
            shows the name the store gave itself.
          </li>
        </ul>

        <h2 id="questions">Questions</h2>
        <h3>Do I have to change my code for buyers to pay with tokenized stocks?</h3>
        <p>
          No. Sold for USDC needs nothing from you: you receive USDC as on any order. If you switch on shares as they
          are, change how you keep records, as shown above. Fulfilment stays the same.
        </p>
        <h3>My store receives shares. Can a buyer still pay in USDC?</h3>
        <p>
          Yes. USDC on Base, and converting ETH or dollar tokens, work at every store. Read <code>paidWith</code> on
          each paid order.
        </p>
        <h3>How do I know how many shares I was sent?</h3>
        <p>
          <code>amountAtomic</code> divided by ten to the power of <code>decimals</code>, for each entry of{' '}
          <code>received</code>. Pantessa marks the order paid only when the chain shows a transfer of exactly that
          amount, from the listed token&rsquo;s contract, to your address.
        </p>
        <h3>What if the price moves between the buyer pressing and the shares arriving?</h3>
        <p>
          The number of shares was fixed when the buyer pressed, and it stands for the rest of the order&rsquo;s time.
          If the price moved meanwhile, up or down, the difference is yours. <code>priceAsOf</code> says when the price
          was read.
        </p>
        <h3>What limits apply to an order?</h3>
        <p>
          The same as any order: between {dollars(MIN_ORDER_CENTS)} and {dollars(MAX_ORDER_CENTS)}, priced in dollars
          or euros. The shares are valued in dollars.
        </p>
        <h3>I switched shares off. Can an order still be paid in shares?</h3>
        <p>
          A buyer who was already given a number of shares for an open order can still send them, and the order is
          then paid in shares. No new order is priced in shares once it is off.
        </p>
        <h3>What is {STOCK_CHAIN_LABEL} to Pantessa?</h3>
        <p>
          A network, and nothing more: it is where the tokens are. Pantessa reads it and builds what the
          buyer&rsquo;s own wallet signs.
        </p>
        <h3>Where does an AI coding tool read this?</h3>
        <p>
          <a href={CHECKOUT_INSTALL_PATH}>{CHECKOUT_INSTALL_PATH}</a> carries a short section on tokenized stocks, with
          what to branch on and what never to do.
        </p>
      </div>

      <DocsNext
        links={[
          { href: '/docs/checkout', desc: 'Orders, the webhook, pay links and every limit.' },
          { href: '/docs/trust', desc: 'How Pantessa builds and checks what a wallet signs.' },
          { href: '/checkout', title: 'Pantessa Checkout', desc: 'What Checkout is, in one page.' },
        ]}
      />
      <p className="docs__crumbs mono">
        <Link href="/docs/checkout">Back to Take a payment</Link>
      </p>
    </div>
  )
}
