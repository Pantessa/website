// Pantessa Checkout's part of `npm run test:api` (lib/checkout, 2026-12-18).
//
//   checkoutPins        pure: the fences, the amounts, the address rules, the chain proof, the webhook.
//   checkoutMoneyPins   the money path, in this process, against the TEST database and the payment double (no money,
//                       no network): the payee comes only from the order's row, the amount is exact, an order is paid
//                       once, an expired order refuses, the public view hides the metadata. Every row it makes is
//                       internal and removed at the end.
//   checkoutServedPins  the served routes, written to hold whether this server has Checkout on or off.
// The pay page pressed in a real browser, with the webhook received, is scripts/checkout-drive.mjs.
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { encodeAbiParameters, encodeEventTopics, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { facilitatorChoice } from '../lib/crypto-pay/facilitator'
import { USDC_EVENTS, fateOfNonce, receiptProves } from '../lib/checkout/chain'
import { checkoutChoice } from '../lib/checkout/door'
import * as spec from '../lib/checkout/spec'
import { buildDelivery, privateAddress, webhookUrlOf } from '../lib/checkout/webhook'
import { signWebhook } from '../lib/broker-webhook'

type Check = (name: string, ok: boolean, extra?: string) => void

const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const CDP = { CDP_API_KEY_ID: 'a', CDP_API_KEY_SECRET: 'b' }
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as `0x${string}`

/** What became of an authorization nobody confirmed, read from a chain this pin plays. */
export async function checkoutFatePins(check: Check): Promise<void> {
  const e = { network: 'eip155:8453', asset: USDC_BASE, payer: addr(), payee: addr(), amountAtomic: '1000000', nonce: toHex(randomBytes(32)) }
  const TX = `0x${'ab'.repeat(32)}`
  const chain = (spent: boolean, logs: { used?: boolean; cancelled?: boolean }, wideFails = false) => {
    const asked: { name: string; span: bigint }[] = []
    const client = {
      getBlock: async () => ({ number: BigInt(1_000_000), timestamp: BigInt(1_800_000_000) }),
      readContract: async (a: { blockNumber?: bigint }) => (a.blockNumber === BigInt(1_000_000) ? spent : !spent),
      getLogs: async (a: { event: { name: string }; fromBlock: bigint; toBlock: bigint }) => {
        asked.push({ name: a.event.name, span: a.toBlock - a.fromBlock })
        if (wideFails && a.toBlock - a.fromBlock > BigInt(9)) throw new Error('block range too wide')
        const hit = (a.event.name === 'AuthorizationUsed' && logs.used) || (a.event.name === 'AuthorizationCanceled' && logs.cancelled)
        return hit && a.fromBlock <= BigInt(999_900) && a.toBlock >= BigInt(999_900) ? [{ transactionHash: TX.toUpperCase().replace('0X', '0x') }] : []
      },
    }
    return { client: client as never, asked }
  }
  const t = 1_800_000_000 - 300
  const run = async (c: ReturnType<typeof chain>) => fateOfNonce(e, t, t + 600, c.client)
  const used = await run(chain(true, { used: true }))
  const narrow = chain(true, { used: true }, true)
  const usedNarrow = await run(narrow)
  check(
    'checkout (chain): a spent authorization is followed to its AuthorizationUsed log and its transaction, read as of one block, in ten-block windows where the node refuses a wide search',
    used.kind === 'used' && used.txHash === TX && usedNarrow.kind === 'used' && usedNarrow.txHash === TX && narrow.asked.length > 1 && narrow.asked.slice(1).every((a) => a.span <= BigInt(9)),
    JSON.stringify([used, usedNarrow]),
  )
  check(
    'checkout (chain): an unspent nonce is unused; a spent one is cancelled ONLY with its AuthorizationCanceled log; spent with neither log is unknown (a lagging node), never a cancel; no client is unknown',
    (await run(chain(false, { used: true }))).kind === 'unused' && (await run(chain(true, { cancelled: true }))).kind === 'cancelled' && (await run(chain(true, {}))).kind === 'unknown' && (await run(chain(true, {}, true))).kind === 'unknown' && (await fateOfNonce(e, t, t + 600, null)).kind === 'unknown',
  )
}

export function checkoutPins(check: Check): void {
  // ── The fences ──
  check(
    'checkout: off unless CHECKOUT_ENABLED=1; on Base mainnet it opens only with Coinbase\'s facilitator; it never reads CREDITS_PAY_TO',
    checkoutChoice({}).kind === 'none' && checkoutChoice(CDP).kind === 'none' && checkoutChoice({ CHECKOUT_ENABLED: '1' }).kind === 'none' && checkoutChoice({ CHECKOUT_ENABLED: '1', ...CDP }).kind === 'cdp' && checkoutChoice({ CREDITS_PAY_TO: `0x${'11'.repeat(20)}`, ...CDP }).kind === 'none',
  )
  check(
    'checkout: the credits door does not open from Checkout\'s switch (its own pins hold: no pay-to address, no door)',
    facilitatorChoice({ CHECKOUT_ENABLED: '1', ...CDP }).kind === 'none',
  )
  const sepolia = checkoutChoice({ CHECKOUT_ENABLED: '1', CHECKOUT_X402_NETWORK: 'base-sepolia' })
  const sepoliaOnVercel = checkoutChoice({ CHECKOUT_ENABLED: '1', CHECKOUT_X402_NETWORK: 'base-sepolia', VERCEL: '1', ...CDP })
  check(
    'checkout: Base Sepolia is a local drill (the public facilitator); on a Vercel deployment the same env reads as Base mainnet; the double and local URLs are off on Vercel',
    sepolia.kind === 'public' && sepolia.network === 'eip155:84532' && sepoliaOnVercel.kind === 'cdp' && sepoliaOnVercel.network === 'eip155:8453' &&
      checkoutChoice({ CREDITS_X402_FAKE: '1' }).kind === 'fake' && checkoutChoice({ CREDITS_X402_FAKE: '1', VERCEL: '1' }).kind === 'none' &&
      spec.localUrlsOk({ CHECKOUT_LOCAL_URLS: '1' }) && !spec.localUrlsOk({ CHECKOUT_LOCAL_URLS: '1', VERCEL: '1' }) && !spec.localUrlsOk({ CHECKOUT_LOCAL_URLS: '1', VERCEL_ENV: 'production' }),
  )
  check(
    'checkout: an order on a testnet, from the double, or from an internal run is internal; only a plain mainnet order is live',
    spec.orderIsInternal({ internalRun: false, fake: false, network: 'eip155:84532' }) && spec.orderIsInternal({ internalRun: false, fake: true, network: 'eip155:8453' }) && spec.orderIsInternal({ internalRun: true, fake: false, network: 'eip155:8453' }) && !spec.orderIsInternal({ internalRun: false, fake: false, network: 'eip155:8453' }),
  )

  // ── Amounts ──
  check(
    'checkout (amount): whole cents only, never a third decimal, a sign, an exponent or a word',
    spec.centsOf('120') === 12000 && spec.centsOf('120.5') === 12050 && spec.centsOf(120.5) === 12050 && spec.centsOf('0.07') === 7 && spec.centsOf(19.99) === 1999 &&
      spec.centsOf('1.234') === null && spec.centsOf('-5') === null && spec.centsOf('1e3') === null && spec.centsOf('') === null && spec.centsOf(NaN) === null && spec.centsOf(null) === null && spec.centsOf('12,50') === null,
  )
  check(
    'checkout (amount): a dollar is a USDC; a euro amount converts at the rate and rounds UP to the cent; a rate outside the fence prices nothing; cents become six-decimal atomic units exactly',
    spec.usdcCentsFor(12345, 'USD', null) === 12345 && spec.usdcCentsFor(10000, 'EUR', 1.1622) === 11622 && spec.usdcCentsFor(9999, 'EUR', 1.16225) === 11622 && spec.usdcCentsFor(1, 'EUR', 1.0001) === 2 && spec.usdcCentsFor(100, 'EUR', 1) === 100 &&
      spec.usdcCentsFor(100, 'EUR', null) === null && spec.usdcCentsFor(100, 'EUR', 0.01) === null && spec.usdcCentsFor(100, 'EUR', 100) === null &&
      spec.atomicOfCents(1234) === '12340000' && spec.usdOfAtomic('12340000') === 12.34 && spec.usdOfAtomic(spec.atomicOfCents(spec.MAX_ORDER_CENTS)) === 50000 && spec.moneyText(12005) === '120.05',
  )

  // ── The payout address ──
  const good = '0x9Cc0B7A0DdB091E17647d689206e730131E9892A'
  const p = spec.payoutAddressOf(good)
  check(
    'checkout (payout): a checksummed or all-lowercase address is taken; a broken checksum, the zero address, the burn address and the USDC contract itself are refused',
    p.ok && p.address === good.toLowerCase() && spec.payoutAddressOf(good.toLowerCase()).ok &&
      !spec.payoutAddressOf(good.replace('9Cc', '9cC')).ok && !spec.payoutAddressOf(`0x${'00'.repeat(20)}`).ok && !spec.payoutAddressOf('0x000000000000000000000000000000000000dEaD').ok && !spec.payoutAddressOf(USDC_BASE).ok && !spec.payoutAddressOf('0x1234').ok && !spec.payoutAddressOf(undefined).ok,
  )

  check(
    'checkout (merchant): open by default: with the list unset any wallet may create a merchant, with real money or in a drill; a list that is set admits only its wallets; a name may not be invisible characters or a payment brand',
    spec.mayCreateMerchant(good, true, {}) && spec.mayCreateMerchant(good, true, { CHECKOUT_MERCHANT_WALLETS: ` ${good.toLowerCase()} ,0x1` }) && !spec.mayCreateMerchant(good, true, { CHECKOUT_MERCHANT_WALLETS: '0x1' }) && spec.mayCreateMerchant(good, false, {}) &&
      spec.merchantNameOf('  Casa  da\nPraia ') === 'Casa da Praia' && spec.merchantNameOf('Caf\u00e9 Ericeira') === 'Caf\u00e9 Ericeira' && ['Pantessa', 'P a n t e s s a Pay', 'Coinbase', 'coin\u200bbase', 'Stripe Checkout', 'USDC', 'x', 'a'.repeat(61), '\u202e\u200b'].every((n) => spec.merchantNameOf(n) === null) && spec.merchantNameOf('A\u202eB') === 'A B' && spec.merchantNameOf(7) === null,
  )
  // Open (Nate, 2026-12-18): with the list unset any signed-in wallet may create a merchant. The treasury stays an owner's alone (below).
  const OWNER = '0x5eaabd731d2bc0490c2d47e41858e9b0629455a0'
  const stranger = '0x1111111111111111111111111111111111111111'
  const TREASURY = '0x2222222222222222222222222222222222222222'
  check(
    'checkout (merchant): with the list unset an owner and a stranger may both create a merchant with real money, and no wallet at all may not; a list that is set is the whole answer, even against an owner; a list of only commas is no list',
    spec.mayCreateMerchant(OWNER, true, {}) && spec.mayCreateMerchant(stranger, true, {}) && spec.mayCreateMerchant(stranger.toUpperCase().replace('0X', '0x'), true, { CHECKOUT_MERCHANT_WALLETS: stranger }) && !spec.mayCreateMerchant('', true, {}) && !spec.mayCreateMerchant('  ', false, {}) &&
      spec.mayCreateMerchant(good, true, { ADMIN_WALLETS: stranger }) &&
      !spec.mayCreateMerchant(OWNER, true, { CHECKOUT_MERCHANT_WALLETS: stranger }) && spec.mayCreateMerchant(stranger, true, { CHECKOUT_MERCHANT_WALLETS: stranger }) && spec.mayCreateMerchant(stranger, true, { CHECKOUT_MERCHANT_WALLETS: ' , ' }),
  )
  const routeSrc = fs.readFileSync('app/api/checkout/merchant/route.ts', 'utf8')
  const payNow = fs.readFileSync('lib/checkout/pay.ts', 'utf8')
  const doorSrc = fs.readFileSync('lib/checkout/door.ts', 'utf8')
  check(
    'checkout (payout default): the form\'s default is CREDITS_PAY_TO for an owner wallet only, null for a stranger, when unset, mistyped or the double\'s burn address; the treasury is a payout address for an owner\'s merchant and nobody else\'s; nothing at order or pay time reads it',
    spec.suggestedPayoutFor(OWNER, { CREDITS_PAY_TO: TREASURY }) === TREASURY && spec.suggestedPayoutFor(stranger, { CREDITS_PAY_TO: TREASURY }) === null && spec.suggestedPayoutFor(OWNER, {}) === null &&
      spec.suggestedPayoutFor(OWNER, { CREDITS_PAY_TO: '0x1234' }) === null && spec.suggestedPayoutFor(OWNER, { CREDITS_X402_FAKE: '1' }) === null && spec.suggestedPayoutFor(stranger, { CREDITS_PAY_TO: TREASURY, ADMIN_WALLETS: stranger }) === TREASURY &&
      spec.payoutAddressOf(TREASURY, { CREDITS_PAY_TO: TREASURY }, { treasuryOk: true }).ok && !spec.payoutAddressOf(TREASURY, { CREDITS_PAY_TO: TREASURY }).ok && !spec.payoutAddressOf(`0x${'00'.repeat(20)}`, {}, { treasuryOk: true }).ok &&
      (routeSrc.match(/treasuryOk: isOwnerWallet\(owner\)/g) ?? []).length === 2 && !/treasuryOk: true/.test(routeSrc) && /suggestedPayout: !merchant && mayCreateMerchant\(/.test(routeSrc) &&
      !/CREDITS_PAY_TO|payToOf|suggestedPayoutFor|process\.env\.CREDITS/.test(payNow) && !/payToOf|suggestedPayoutFor|process\.env\.CREDITS|env\.CREDITS_PAY_TO/.test(doorSrc),
  )
  check(
    'checkout (one door): an authorization the credits door holds is refused before the order is taken, and is read again before an order is marked paid on both paths (the pay call and the sweep); a failed read decides nothing',
    /creditsDoorHolds\(v\.payKey\)\) !== 'free'\) return answer\(409/.test(payNow) && payNow.indexOf("creditsDoorHolds(v.payKey)) !== 'free'") < payNow.indexOf('// TAKE THE ORDER') &&
      (payNow.match(/await creditsDoorHolds\(/g) ?? []).length === 3 && /if \(held === 'theirs'\) await markFailed\(o\.id, CREDITS_TOOK_IT\)\s+else if \(held === 'free'\) await markPaid\(o\.id\)/.test(payNow) && /catch \{\s+return 'busy'/.test(payNow),
  )
  const msg = spec.payoutChangeMessage('cm_abc', good, 1_800_000_000)
  check(
    'checkout (payout): a payout change is signed over the merchant, the new address in lower case and the time, in pure ASCII; Pantessa\'s own treasury is not a payout address by default',
    // eslint-disable-next-line no-control-regex
    /^[\x00-\x7f]+$/.test(msg) && msg.includes('merchant cm_abc') && msg.includes(good.toLowerCase()) && msg.endsWith('Issued at: 1800000000') && msg !== spec.payoutChangeMessage('cm_abd', good, 1_800_000_000) && msg !== spec.payoutChangeMessage('cm_abc', good, 1_800_000_001) &&
      !spec.payoutAddressOf(good, { CREDITS_PAY_TO: good }).ok && !spec.payoutAddressOf(good, { CREDITS_PAY_TO_ARBITRUM: good.toLowerCase() }).ok && spec.payoutAddressOf(good, {}).ok,
  )
  check(
    'checkout (settle): only a refusal named before anything is submitted gives an order back; a pending broadcast, a timeout or an unnamed failure never does',
    ['invalid_exact_evm_payload_signature', 'invalid_payload', 'insufficient_funds', 'kyt_risk_detected'].every(spec.definiteRefusal) && ['settlement_pending', 'unexpected_settle_error', 'transaction_failed', '', undefined, null, 'timeout'].every((r) => !spec.definiteRefusal(r)),
  )

  // ── What rides on an order ──
  check(
    'checkout (order): metadata is small and flat; a nested value, too many keys, too many characters or a prototype key is refused; lifetimes run 60 to 1800 seconds, 900 by default',
    spec.metadataOf({ kind: 'stay', guests: 2, ok: true, note: null }).ok && spec.metadataOf(undefined).ok &&
      !spec.metadataOf({ a: { b: 1 } }).ok && !spec.metadataOf([1]).ok && !spec.metadataOf(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 1]))).ok && !spec.metadataOf({ a: 'x'.repeat(2001) }).ok && !spec.metadataOf(JSON.parse('{"__proto__":1}')).ok &&
      spec.lifetimeOf(undefined) === 900 && spec.lifetimeOf(1800) === 1800 && spec.lifetimeOf(1801) === null && spec.lifetimeOf(59) === null && spec.lifetimeOf('900') === null,
  )
  check(
    'checkout (order): a return address is https on a public hostname; http, credentials, localhost and IP literals are refused, and localhost is taken only in a local drill',
    spec.returnUrlOf('https://www.ericeira.space/book/success', {}).ok && !spec.returnUrlOf('http://www.ericeira.space/x', {}).ok && !spec.returnUrlOf('https://u:p@ericeira.space/', {}).ok && !spec.returnUrlOf('https://127.0.0.1/', {}).ok && !spec.returnUrlOf('https://localhost/', {}).ok && !spec.returnUrlOf('javascript:alert(1)', {}).ok &&
      !spec.returnUrlOf('http://localhost:3000/ok', {}).ok && spec.returnUrlOf('http://localhost:3000/ok', { CHECKOUT_LOCAL_URLS: '1' }).ok && !spec.returnUrlOf('http://localhost:3000/ok', { CHECKOUT_LOCAL_URLS: '1', VERCEL: '1' }).ok &&
      spec.successRedirect('https://a.example/done?x=1', 'co_abc') === 'https://a.example/done?x=1&order=co_abc',
  )
  const now = Date.UTC(2026, 11, 18)
  check(
    'checkout (order): an open order past its time reads expired whatever the row says; a taken order reads processing',
    spec.statusOf({ status: 'open', expiresAt: new Date(now + 1) }, now) === 'open' && spec.statusOf({ status: 'open', expiresAt: new Date(now) }, now) === 'expired' && spec.statusOf({ status: 'settling', expiresAt: new Date(now - 1) }, now) === 'processing' && spec.statusOf({ status: 'paid', expiresAt: new Date(now - 1) }, now) === 'paid',
  )

  // ── The chain proof ──
  const payer = addr()
  const payee = addr()
  const nonce = toHex(randomBytes(32))
  const e = { network: 'eip155:8453', asset: USDC_BASE, payer, payee, amountAtomic: '12340000', nonce }
  const transfer = (from: string, to: string, value: bigint, at = USDC_BASE) => ({ address: at as `0x${string}`, topics: encodeEventTopics({ abi: USDC_EVENTS, eventName: 'Transfer', args: { from: from as `0x${string}`, to: to as `0x${string}` } }) as [`0x${string}`, ...`0x${string}`[]], data: encodeAbiParameters([{ type: 'uint256' }], [value]) })
  const used = (who: string, n: string, at = USDC_BASE) => ({ address: at as `0x${string}`, topics: encodeEventTopics({ abi: USDC_EVENTS, eventName: 'AuthorizationUsed', args: { authorizer: who as `0x${string}`, nonce: n as `0x${string}` } }) as [`0x${string}`, ...`0x${string}`[]], data: '0x' as `0x${string}` })
  const full = BigInt(12_340_000)
  check(
    'checkout (chain): paid means the transaction spent THIS authorization and moved the full amount from the payer to the order\'s payee in USDC',
    receiptProves({ status: 'success', logs: [used(payer, nonce), transfer(payer, payee, full)] }, e),
  )
  check(
    'checkout (chain): a reverted transaction, a short amount, another payee, another payer, another nonce, a transfer with no authorization log, and the same logs from another token all prove nothing',
    !receiptProves({ status: 'reverted', logs: [used(payer, nonce), transfer(payer, payee, full)] }, e) &&
      !receiptProves({ status: 'success', logs: [used(payer, nonce), transfer(payer, payee, full - BigInt(1))] }, e) &&
      !receiptProves({ status: 'success', logs: [used(payer, nonce), transfer(payer, addr(), full)] }, e) &&
      !receiptProves({ status: 'success', logs: [used(payer, nonce), transfer(addr(), payee, full)] }, e) &&
      !receiptProves({ status: 'success', logs: [used(payer, toHex(randomBytes(32))), transfer(payer, payee, full)] }, e) &&
      !receiptProves({ status: 'success', logs: [transfer(payer, payee, full)] }, e) &&
      !receiptProves({ status: 'success', logs: [used(payer, nonce, addr()), transfer(payer, payee, full, addr())] }, e) &&
      !receiptProves({ status: 'success', logs: [] }, e),
  )

  // ── The webhook ──
  const secret = 'whsec_test'
  const d = buildDelivery(secret, { id: 'evt_co_x', type: spec.WEBHOOK_EVENT }, 1_800_000_000)
  check(
    'checkout (webhook): a delivery is signed t=<seconds>,v1=HMAC-SHA256(secret, "<t>.<body>"), names its event and carries the same delivery id on every retry',
    d.headers['x-pantessa-signature'] === `t=1800000000,v1=${signWebhook(secret, `1800000000.${d.body}`)}` && d.headers['x-pantessa-event'] === 'checkout.order.paid' && d.headers['x-pantessa-delivery'] === 'evt_co_x' && JSON.parse(d.body).type === 'checkout.order.paid',
  )
  check(
    'checkout (webhook): the URL must be https on a public hostname; an IP literal, localhost, an internal name, a port, credentials and http are refused, on Vercel whatever the env says',
    webhookUrlOf('https://www.ericeira.space/api/pantessa/webhook', {}).ok && webhookUrlOf('', {}).ok &&
      ['http://www.ericeira.space/h', 'https://127.0.0.1/h', 'https://10.0.0.8/h', 'https://[::1]/h', 'https://localhost/h', 'https://db.internal/h', 'https://intranet/h', 'https://u:p@a.example/h', 'https://a.example:8443/h', 'http://localhost:4000/h', 'ftp://a.example/h', 'https://169.254.169.254/latest/meta-data'].every((u) => !webhookUrlOf(u, {}).ok) &&
      webhookUrlOf('http://localhost:4000/h', { CHECKOUT_LOCAL_URLS: '1' }).ok && !webhookUrlOf('http://localhost:4000/h', { CHECKOUT_LOCAL_URLS: '1', VERCEL: '1' }).ok && !webhookUrlOf('http://10.0.0.8:4000/h', { CHECKOUT_LOCAL_URLS: '1' }).ok,
  )
  check(
    'checkout (webhook): a name that resolves to a loopback, private, link-local, carrier-NAT, metadata or IPv6-local address is never delivered to',
    ['127.0.0.1', '::10.0.0.1', 'fec0::1', '2002:0a00:0001::1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip'].every(privateAddress) && ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111'].every((ip) => !privateAddress(ip)),
  )
  const waiting = { status: 'paid', webhookAttempts: 1, webhookLastAt: new Date(now - 30_000), webhookDeliveredAt: null }
  check(
    'checkout (webhook): rounds are spaced (now, 1, 5, 15, 60, 360 minutes), stop after six, and never run for an order that is not paid or already delivered',
    spec.webhookDue({ status: 'paid', webhookAttempts: 0, webhookLastAt: null, webhookDeliveredAt: null }, now) && !spec.webhookDue(waiting, now) && spec.webhookDue({ ...waiting, webhookLastAt: new Date(now - 61_000) }, now) && !spec.webhookDue({ ...waiting, webhookAttempts: 6, webhookLastAt: new Date(0) }, now) && !spec.webhookDue({ ...waiting, webhookDeliveredAt: new Date(now) }, now) && !spec.webhookDue({ status: 'settling', webhookAttempts: 0, webhookLastAt: null, webhookDeliveredAt: null }, now),
  )

  // ── Source fences ──
  const read = (f: string) => fs.readFileSync(f, 'utf8')
  const payRoute = read('app/api/checkout/orders/[id]/pay/route.ts')
  const paySrc = read('lib/checkout/pay.ts')
  check(
    'checkout (source): the pay route reads no request body and no query; the payee handed to the door is the order row\'s payout address',
    !/req\.(json|text|formData)\(|bodyOf\(|searchParams/.test(payRoute) && /payDoorFor\(server, order\.payoutAddress as/.test(paySrc) && /payoutAddress: merchant\.payoutAddress\.toLowerCase\(\)/.test(paySrc) && !/body\.(payTo|payoutAddress|payout)/.test(paySrc),
  )
  check(
    'checkout (source): the order is taken by one conditional write BEFORE the settle, and marked paid only after the chain proof',
    paySrc.indexOf("where: { id: order.id, status: 'open', expiresAt: { gt: new Date() } }") > 0 && paySrc.indexOf("where: { id: order.id, status: 'open', expiresAt: { gt: new Date() } }") < paySrc.indexOf('settlePayment(') && paySrc.indexOf('settlePayment(') < paySrc.indexOf('await confirmOnChain(txHash') && paySrc.indexOf('await confirmOnChain(txHash') < paySrc.indexOf('await markPaid(order.id)'),
  )
  const merchantRoute = read('app/api/checkout/merchant/route.ts')
  check(
    'checkout (source): an unclear settle keeps the order taken (never reopened by guesswork), a missing log is never read as a cancel, and a new payout address is written only after the owner\'s signature verifies',
    /if \(!err\.transaction && definiteRefusal\(err\.errorReason\)\)/.test(paySrc) && /if \(!settle\.success && !settle\.transaction && definiteRefusal\(settle\.errorReason\)\)/.test(paySrc) && (paySrc.match(/await reopen\(/g) ?? []).length === 4 &&
      /\(await find\(USDC_EVENTS\[2\]\)\) \? \{ kind: 'cancelled' \} : \{ kind: 'unknown' \}/.test(read('lib/checkout/chain.ts')) &&
      merchantRoute.indexOf('publicClient.verifyMessage({ address: owner') > 0 && merchantRoute.indexOf('publicClient.verifyMessage({ address: owner') < merchantRoute.indexOf('payoutTo = payout.address') &&
      // The signed address is held in `payoutTo`; the row gets it on one line only, and only for a store never paid (lib/checkout/changes payoutChangeFor).
      merchantRoute.indexOf('payoutTo = payout.address') < merchantRoute.indexOf("if (change.kind === 'now') data.payoutAddress = payoutTo") && (merchantRoute.match(/data\.payoutAddress = /g) ?? []).length === 1 && (merchantRoute.match(/payoutTo = /g) ?? []).length === 1,
  )
  check(
    'checkout (source): the public checkout calls count against their own hourly buckets, never the credits door\'s, and an already-paid answer names no transaction',
    !/bumpAndCheckCryptoPay/.test(payRoute + read('app/api/checkout/orders/[id]/public/route.ts')) && /overPublicRate\(/.test(payRoute) && /body: \{ status: 'paid', id: o\.id, redirect:/.test(paySrc),
  )
  check(
    'checkout (source): the merchant route takes a session only (never a Bearer key), and the credits door\'s files know nothing of Checkout',
    !/getBearer|getAuthAddress/.test(read('app/api/checkout/merchant/route.ts')) && /getSessionAddress\(\)/.test(read('app/api/checkout/merchant/route.ts')) &&
      ['lib/crypto-pay/accept.ts', 'lib/crypto-pay/facilitator.ts', 'lib/crypto-pay/http.ts', 'lib/crypto-pay/browser.ts', 'lib/crypto-pay/spec.ts', 'lib/crypto-pay/doors.ts'].every((f) => !/checkout/i.test(read(f).replace(/\/api\/billing\/checkout|Stripe.?s? checkout|checkout\.tsx/gi, ''))),
  )
  check(
    'checkout (source): the pay page signs nothing but the typed payment and is not indexed; every string a wallet signs comes from the token table',
    /robots: \{ index: false, follow: false \}/.test(read('app/pay/[id]/page.tsx')) && !/signMessage|personal_sign|createSiweMessage/.test(read('components/checkout/PayOrder.tsx')) && /domain: prepared\.domain/.test(read('components/checkout/PayOrder.tsx')),
  )
}

// ── The money path, against the payment double ──────────────────────────

const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

type Accepted = { scheme: string; network: string; asset: string; amount: string; payTo: string; extra: { name: string; version: string } }
type Required = { x402Version: number; accepts: Accepted[]; resource: unknown; error?: string }

/** A signed x402 payment for a challenge. `over` changes what is SIGNED; `claim` changes the copy of the offer sent along. */
export async function signedPayment(account: PrivateKeyAccount, required: Required, over: { to?: string; value?: string } = {}, claim: Partial<Accepted> = {}) {
  const accepted = required.accepts[0]
  const now = Math.floor(Date.now() / 1000)
  const authorization = { from: account.address, to: (over.to ?? accepted.payTo) as `0x${string}`, value: over.value ?? accepted.amount, validAfter: String(now - 600), validBefore: String(now + 600), nonce: toHex(randomBytes(32)) }
  const signature = await account.signTypedData({
    domain: { name: accepted.extra.name, version: accepted.extra.version, chainId: Number(accepted.network.split(':')[1]), verifyingContract: accepted.asset as `0x${string}` },
    types: TYPES,
    primaryType: 'TransferWithAuthorization',
    message: { from: authorization.from, to: authorization.to, value: BigInt(authorization.value), validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore), nonce: authorization.nonce },
  })
  return { x402Version: 2, resource: required.resource, accepted: { ...accepted, ...claim }, payload: { signature, authorization }, extensions: {} }
}

export async function checkoutMoneyPins(check: Check): Promise<void> {
  if (!process.env.DATABASE_URL) {
    check('checkout (money): the harness process has DATABASE_URL (the TEST database), so the money path can be walked', false, 'DATABASE_URL is not set for the harness process')
    return
  }
  // The double, in THIS process only, for these pins only: the env is put back at the end.
  const before = { fake: process.env.CREDITS_X402_FAKE, payTo: process.env.CREDITS_PAY_TO, payToArb: process.env.CREDITS_PAY_TO_ARBITRUM, net: process.env.CHECKOUT_X402_NETWORK }
  process.env.CREDITS_X402_FAKE = '1'
  delete process.env.CREDITS_PAY_TO
  delete process.env.CREDITS_PAY_TO_ARBITRUM
  delete process.env.CHECKOUT_X402_NETWORK
  const { default: prisma } = await import('../lib/db')
  const pay = await import('../lib/checkout/pay')
  const P1 = addr()
  const P2 = addr()
  const EVIL = addr()
  const merchantId = `cm_harness${randomBytes(6).toString('hex')}`
  const orderIds: string[] = []
  try {
    const merchant = (await prisma.checkoutMerchant.create({ data: { id: merchantId, owner: addr(), name: 'Harness Stays', payoutAddress: P1, webhookUrl: null, webhookSecret: 'whsec_harness' } })) as unknown as import('../lib/checkout/pay').MerchantRow
    const make = async (body: Record<string, unknown> = {}, m = merchant) => {
      const made = await pay.createOrder(m, { amount: '12.34', currency: 'USD', successUrl: 'https://shop.example/done', cancelUrl: 'https://shop.example/back', reference: 'ref-secret-777', metadata: { email: 'guest-secret@example.com' }, ...body }, true)
      if (!made.ok) throw new Error(`order not made: ${made.error}`)
      orderIds.push(made.order.id)
      return made.order
    }
    const challengeOf = async (id: string) => (await pay.payOrder(id, null)).required as unknown as Required | undefined

    // ── The payee comes only from the order's row ──
    const a = await make({ payTo: EVIL, payoutAddress: EVIL, payout_address: EVIL, merchantId: 'cm_other' })
    const ca = await challengeOf(a.id)
    check(
      'checkout (payee): an order is paid to the merchant\'s stored address whatever the request body names, and the 402 challenge names that address, the exact amount, USDC on Base',
      a.payoutAddress === P1 && a.isInternal && a.status === 'open' && !!ca && ca.accepts.length === 1 && ca.accepts[0].payTo.toLowerCase() === P1 && ca.accepts[0].amount === '12340000' && ca.accepts[0].asset.toLowerCase() === USDC_BASE && ca.accepts[0].network === 'eip155:8453' && ca.accepts[0].scheme === 'exact',
      JSON.stringify(ca?.accepts?.[0] ?? null).slice(0, 200),
    )
    await prisma.checkoutMerchant.update({ where: { id: merchantId }, data: { payoutAddress: P2 } })
    const merchant2 = (await pay.findMerchant(merchantId))!
    const b = await make({}, merchant2)
    const ca2 = await challengeOf(a.id)
    const cb = await challengeOf(b.id)
    check(
      'checkout (payee): changing the merchant\'s payout address never touches an order already made (it still pays the snapshot); an order made afterwards pays the new one',
      !!ca2 && ca2.accepts[0].payTo.toLowerCase() === P1 && !!cb && cb.accepts[0].payTo.toLowerCase() === P2 && b.payoutAddress === P2,
    )

    // ── The exact amount, to the order's payee ──
    const buyer = privateKeyToAccount(generatePrivateKey())
    const refused = async (id: string, payment: unknown) => {
      const r = await pay.payOrder(id, payment)
      const row = await pay.findOrder(id)
      return r.http !== 200 && r.body.status !== 'paid' && row?.status === 'open' && row.payer === null
    }
    check(
      'checkout (amount): a payment signed for one unit less, for more, to another payee, or sent with a tampered copy of the offer (payee, amount) is refused, and the order stays open and untaken',
      (await refused(a.id, await signedPayment(buyer, ca!, { value: '12339999' }))) &&
        (await refused(a.id, await signedPayment(buyer, ca!, { value: '99000000' }))) &&
        (await refused(a.id, await signedPayment(buyer, ca!, { to: EVIL }))) &&
        (await refused(a.id, await signedPayment(buyer, ca!, { to: EVIL }, { payTo: EVIL }))) &&
        (await refused(a.id, await signedPayment(buyer, ca!, { value: '1000000' }, { amount: '1000000' }))) &&
        (await refused(a.id, await signedPayment(buyer, ca!, {}, { asset: `0x${'12'.repeat(20)}` }))) &&
        (await refused(a.id, await signedPayment(buyer, cb!))),
    )

    // ── Paid once ──
    const goodA = await signedPayment(buyer, ca!)
    const paid = await pay.payOrder(a.id, goodA)
    const rowA = await pay.findOrder(a.id)
    check(
      'checkout (paid once): a good payment marks the order paid to its payer, with a transaction, and hands back the success address with order=<id>',
      paid.http === 200 && paid.body.status === 'paid' && paid.followUp === true && paid.body.redirect === `https://shop.example/done?order=${a.id}` && rowA?.status === 'paid' && rowA.payer === buyer.address.toLowerCase() && !!rowA.txHash && !!rowA.paidAt && rowA.payKey === `${buyer.address.toLowerCase()}:${goodA.payload.authorization.nonce.toLowerCase()}`,
      JSON.stringify(paid.body).slice(0, 200),
    )
    const other = privateKeyToAccount(generatePrivateKey())
    const again = await pay.payOrder(a.id, goodA)
    const second = await pay.payOrder(a.id, await signedPayment(other, ca!))
    const rowA2 = await pay.findOrder(a.id)
    check(
      'checkout (paid once): the same payment sent again and a second payer\'s payment settle nothing more: the order keeps its one payer and one transaction, and no second webhook is queued',
      again.followUp !== true && second.followUp !== true && rowA2?.payer === rowA?.payer && rowA2?.txHash === rowA?.txHash && rowA2?.payKey === rowA?.payKey,
    )
    // One authorization pays one order: the payment that paid A, sent at a twin order (same merchant address, same amount).
    await prisma.checkoutMerchant.update({ where: { id: merchantId }, data: { payoutAddress: P1 } })
    const twin = await make({}, (await pay.findMerchant(merchantId))!)
    const cross = await pay.payOrder(twin.id, goodA)
    const twinRow = await pay.findOrder(twin.id)
    check(
      'checkout (paid once): the authorization that paid one order cannot pay its twin (same payee, same amount): refused, and the twin stays open',
      cross.http === 409 && cross.body.status === 'refused' && twinRow?.status === 'open' && twinRow.payer === null,
      `${cross.http} ${JSON.stringify(cross.body).slice(0, 120)}`,
    )
    // Two payers at once.
    const race = await make({}, (await pay.findMerchant(merchantId))!)
    const cr = (await challengeOf(race.id))!
    const r1 = privateKeyToAccount(generatePrivateKey())
    const r2 = privateKeyToAccount(generatePrivateKey())
    const both = await Promise.all([pay.payOrder(race.id, await signedPayment(r1, cr)), pay.payOrder(race.id, await signedPayment(r2, cr))])
    const raceRow = await pay.findOrder(race.id)
    check(
      'checkout (paid once): two payers racing for one order settle exactly one payment',
      both.filter((x) => x.followUp === true).length === 1 && both.filter((x) => !!x.settle).length === 1 && raceRow?.status === 'paid' && [r1.address.toLowerCase(), r2.address.toLowerCase()].includes(raceRow.payer ?? ''),
      both.map((x) => `${x.http}:${x.body.status}`).join(' '),
    )

    // ── One payment, one door: the credits door's row for the same authorization ──
    const shared = await make({}, (await pay.findMerchant(merchantId))!)
    const cs = (await challengeOf(shared.id))!
    const sharedPay = await signedPayment(buyer, cs)
    const sharedKey = `${buyer.address.toLowerCase()}:${String((sharedPay as { payload: { authorization: { nonce: string } } }).payload.authorization.nonce).toLowerCase()}`
    const creditsRowId = `hx${randomBytes(6).toString('hex')}`
    await prisma.cryptoPayment.create({ data: { id: creditsRowId, kind: 'x402-fake', product: 'pack', payer: buyer.address.toLowerCase(), network: shared.network, asset: shared.asset, amountAtomic: shared.amountAtomic, answers: 0, status: 'verified', payKey: sharedKey, isInternal: true } })
    let heldPay, freedPay
    try {
      heldPay = await pay.payOrder(shared.id, sharedPay)
      await prisma.cryptoPayment.update({ where: { id: creditsRowId }, data: { status: 'failed' } })
      freedPay = await pay.payOrder(shared.id, sharedPay)
    } finally {
      await prisma.cryptoPayment.deleteMany({ where: { id: creditsRowId } }).catch(() => undefined)
    }
    const heldKeyOk = (await pay.findOrder(shared.id))?.payKey === sharedKey
    check(
      'checkout (one door): a payment the credits door holds takes no order (409, nothing settled, the order stays open); once that door has refused it, the same payment pays the order',
      heldPay.http === 409 && heldPay.body.status === 'refused' && !heldPay.settle && freedPay.http === 200 && freedPay.body.status === 'paid' && heldKeyOk,
      `${heldPay.http}:${heldPay.body.status} ${freedPay.http}:${freedPay.body.status} key ${heldKeyOk}`,
    )

    // ── Expired ──
    const late = await make({}, (await pay.findMerchant(merchantId))!)
    const cl = (await challengeOf(late.id))!
    await prisma.checkoutOrder.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    const lateAsk = await pay.payOrder(late.id, null)
    const latePay = await pay.payOrder(late.id, await signedPayment(buyer, cl))
    const lateRow = await pay.findOrder(late.id)
    check(
      'checkout (expired): an expired order gives no challenge and takes no payment, even one signed while it was open',
      lateAsk.http === 410 && !lateAsk.required && latePay.http === 410 && !latePay.settle && lateRow?.status === 'open' && lateRow.payer === null && spec.statusOf(lateRow) === 'expired',
    )

    // ── A paused merchant, an unknown order ──
    await prisma.checkoutMerchant.update({ where: { id: merchantId }, data: { paused: true } })
    const pausedPay = await pay.payOrder(twin.id, await signedPayment(buyer, (ca as Required)))
    const pausedMake = await pay.createOrder((await pay.findMerchant(merchantId))!, { amount: 5, currency: 'USD', successUrl: 'https://shop.example/done' }, true)
    await prisma.checkoutMerchant.update({ where: { id: merchantId }, data: { paused: false } })
    const nobody = await pay.payOrder('co_aaaaaaaaaaaaaaaaaaaaaaaa', null)
    check(
      'checkout (order): a paused merchant makes no orders and its open orders take no payment; an order that does not exist is a plain 404',
      pausedPay.http === 403 && !pausedPay.settle && !pausedMake.ok && pausedMake.http === 403 && nobody.http === 404 && (await pay.findOrder("co_x' OR 1=1")) === null,
    )

    // ── What an order refuses to be ──
    const m = (await pay.findMerchant(merchantId))!
    const no = async (body: Record<string, unknown>) => !(await pay.createOrder(m, { amount: 10, currency: 'USD', successUrl: 'https://shop.example/done', ...body }, true)).ok
    check(
      'checkout (order): no order without a currency, with a fraction of a cent, under $1, over $50,000, with a non-https return address, nested metadata or a lifetime past 30 minutes',
      (await no({ currency: 'GBP' })) && (await no({ amount: '10.001' })) && (await no({ amount: '0.99' })) && (await no({ amount: '50000.01' })) && (await no({ successUrl: 'http://shop.example/done' })) && (await no({ successUrl: undefined })) && (await no({ cancelUrl: 'javascript:alert(1)' })) && (await no({ metadata: { a: { b: 1 } } })) && (await no({ expiresInSeconds: 3600 })),
    )

    // ── The public view ──
    const pub = JSON.stringify(spec.publicOrder(rowA2!, merchant.name))
    const pubOpen = JSON.stringify(spec.publicOrder(twinRow!, merchant.name))
    check(
      'checkout (public): the pay page\'s view of an order carries the merchant\'s name, the amounts, the expiry, the status and the way back, and never the metadata, the reference, the payer, the transaction or the payout address',
      [pub, pubOpen].every((s) => !s.includes('guest-secret') && !s.includes('ref-secret') && !s.includes(P1) && !s.includes(P2) && !s.includes(buyer.address.toLowerCase()) && !/metadata|reference|payer|payout|txHash/i.test(s)) && pub.includes('"status":"paid"') && pub.includes(`https://shop.example/done?order=${a.id}`) && pubOpen.includes('"returnUrl":"https://shop.example/back"') && pubOpen.includes('"amountUsdc":"12.34"') && pubOpen.includes('Harness Stays'),
    )
    const mo = spec.merchantOrder(rowA2!, 'https://www.pantessa.com')
    const ev = spec.paidEvent(rowA2!)
    check(
      'checkout (merchant): the merchant reads its own order whole (reference, metadata, payer, transaction, the pay page\'s address, livemode false for a drill), and the paid event carries the same',
      mo.reference === 'ref-secret-777' && (mo.metadata as { email?: string }).email === 'guest-secret@example.com' && mo.payer === buyer.address.toLowerCase() && mo.txHash === rowA2!.txHash && mo.url === `https://www.pantessa.com/pay/${a.id}` && mo.livemode === false && mo.status === 'paid' &&
        ev.id === `evt_${a.id}` && ev.type === 'checkout.order.paid' && ev.data.id === a.id && ev.data.reference === 'ref-secret-777' && ev.data.amountUsdc === '12.34' && ev.data.payer === mo.payer && ev.data.txHash === mo.txHash && ev.data.livemode === false,
    )
  } catch (err) {
    check('checkout (money): the money path ran to its end', false, err instanceof Error ? err.message.slice(0, 300) : 'threw')
  } finally {
    // Its own rows, by id.
    await prisma.checkoutOrder.deleteMany({ where: { merchantId } }).catch(() => undefined)
    await prisma.checkoutMerchant.deleteMany({ where: { id: merchantId } }).catch(() => undefined)
    const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v))
    put('CREDITS_X402_FAKE', before.fake)
    put('CREDITS_PAY_TO', before.payTo)
    put('CREDITS_PAY_TO_ARBITRUM', before.payToArb)
    put('CHECKOUT_X402_NETWORK', before.net)
  }
}

// ── The served routes ───────────────────────────────────────────────────

export async function checkoutServedPins(check: Check, BASE: string): Promise<void> {
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${BASE}${path}`, { headers, redirect: 'manual' })
  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const fakeKey = `yf_${'0'.repeat(64)}`
  const [noKey, badKey, list, one, merchantGet, merchantPost, merchantPatch] = await Promise.all([
    post('/api/checkout/orders', { amount: 10, currency: 'USD', successUrl: 'https://shop.example/done' }),
    post('/api/checkout/orders', { amount: 10, currency: 'USD', successUrl: 'https://shop.example/done' }, { authorization: `Bearer ${fakeKey}` }),
    get('/api/checkout/orders', { authorization: `Bearer ${fakeKey}` }),
    get('/api/checkout/orders/co_aaaaaaaaaaaaaaaaaaaaaaaa', { authorization: `Bearer ${fakeKey}` }),
    get('/api/checkout/merchant'),
    post('/api/checkout/merchant', { name: 'X', payoutAddress: `0x${'11'.repeat(20)}` }),
    fetch(`${BASE}/api/checkout/merchant`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${fakeKey}` }, body: JSON.stringify({ payoutAddress: `0x${'11'.repeat(20)}` }) }),
  ])
  check(
    'checkout (served): the merchant side answers nobody without a key that owns a merchant (401, or 503 where Checkout is off), and never makes an order',
    [noKey, badKey, list, one].every((r) => r.status === 401 || r.status === 503),
    [noKey, badKey, list, one].map((r) => r.status).join(' '),
  )
  check(
    'checkout (served): the merchant settings take a signed-in session only: no cookie is 401, and a Bearer key cannot change the payout address',
    merchantGet.status === 401 && merchantPost.status === 401 && merchantPatch.status === 401,
    `${merchantGet.status} ${merchantPost.status} ${merchantPatch.status}`,
  )
  const [pub, payAsk, page, pagePad] = await Promise.all([get('/api/checkout/orders/co_aaaaaaaaaaaaaaaaaaaaaaaa/public'), post('/api/checkout/orders/co_aaaaaaaaaaaaaaaaaaaaaaaa/pay'), get('/pay/co_aaaaaaaaaaaaaaaaaaaaaaaa'), get('/pay/not-an-order')])
  const html = await page.text()
  const html2 = await pagePad.text()
  check(
    'checkout (served): an order that does not exist is a plain 404 on the public read and the pay call, and the pay page says so on its own screen, unindexed',
    pub.status === 404 && payAsk.status === 404 && page.status === 200 && html.includes('There is no order at this address') && html2.includes('There is no order at this address') && /<meta name="robots" content="noindex/.test(html) && html.includes('data-cko-status="unknown"'),
    `${pub.status} ${payAsk.status} ${page.status}`,
  )
  const framing = `${page.headers.get('x-frame-options') ?? ''} ${page.headers.get('content-security-policy') ?? ''}`
  check('checkout (served): the pay page is not framable (the site-wide framing denial holds on /pay)', /DENY|SAMEORIGIN|frame-ancestors/i.test(framing), framing.slice(0, 120))
}
