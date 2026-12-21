// /api/checkout/merchant  →  the signed-in owner's Checkout merchant (lib/checkout). SESSION ONLY (SIWE cookie): an
// API key can make orders, and it can never create a merchant or change where one is paid.
//   GET    the merchant (never its webhook secret) and its recent orders
//   POST   create it: { name, payoutAddress, webhookUrl?, quoteUrl? }. The webhook secret is in THIS answer and never again.
//   PATCH  change name, payoutAddress, webhookUrl, quoteUrl (where a pay link's price is asked) or paused; { rotateSecret: true } mints a new secret, shown once.
//          A new payout address needs a fresh signature from the owner's wallet over spec payoutChangeMessage, and
//          applies to orders made from now on. Existing orders keep the address they snapshotted.
//          A new quote URL needs one too (quoteSignature + quoteIssuedAt over spec quoteUrlChangeMessage): whoever
//          answers there prices this merchant's links. The 403 names the normalized URL to sign (sign.quoteUrl).
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { getSessionAddress, publicClient } from '@/lib/auth'
import { mintSlug } from '@/lib/intent-links'
import { SITE_URL } from '@/lib/site-url'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { checkoutChoice } from '@/lib/checkout/door'
import { sameOrigin } from '@/lib/checkout/auth'
import { merchantOf, type MerchantRow } from '@/lib/checkout/pay'
import { NOT_ON, PAYOUT_CHANGE_WINDOW_SECONDS, checkoutOn, isOwnerWallet, mayCreateMerchant, merchantNameOf, merchantOrder, payoutAddressOf, payoutChangeMessage, quoteUrlChangeMessage, stockSourcesOn, suggestedPayoutFor, usdcOn, type OrderRow } from '@/lib/checkout/spec'
import { mintWebhookSecret, webhookUrlOf } from '@/lib/checkout/webhook'
import { payeeCanHold } from '@/lib/checkout/stock-direct-server'
import { STOCK_CHAIN_LABEL } from '@/lib/checkout/stock-direct'
import { listDeliveries, TEST_EVENT } from '@/lib/checkout/deliveries'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const view = (m: MerchantRow) => ({ id: m.id, name: m.name, payoutAddress: m.payoutAddress, webhookUrl: m.webhookUrl, quoteUrl: m.quoteUrl ?? null, paused: m.paused, acceptStocks: m.acceptStocks === true, createdAt: m.createdAt.toISOString() })

export async function GET() {
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  const choice = checkoutChoice()
  const on = checkoutOn() && choice.kind !== 'none'
  const merchant = await merchantOf(owner)
  const orders = merchant ? ((await prisma.checkoutOrder.findMany({ where: { merchantId: merchant.id }, orderBy: { createdAt: 'desc' }, take: 25 })) as OrderRow[]) : []
  // READ ONLY, for the dashboard's own "what you have so far": the account's one secret key as /api/keys lists it
  // (its prefix and dates, never the secret or its hash) and four counts. Nothing here is a check of any kind.
  const key = await prisma.apiKey.findFirst({ where: { ownerAddress: owner, orgId: null }, orderBy: { createdAt: 'desc' }, select: { prefix: true, createdAt: true, lastUsedAt: true } }).catch(() => null)
  const counts = merchant
    ? await Promise.all([
        prisma.checkoutPayLink.count({ where: { merchantId: merchant.id } }),
        prisma.checkoutPayLink.count({ where: { merchantId: merchant.id, active: true } }),
        prisma.checkoutOrder.count({ where: { merchantId: merchant.id } }),
        prisma.checkoutOrder.count({ where: { merchantId: merchant.id, status: 'paid' } }),
      ])
        .then(([links, openLinks, all, paidOrders]) => ({ links, openLinks, orders: all, paidOrders }))
        .catch(() => undefined)
    : undefined
  // READ ONLY: the newest test event of this store (lib/checkout/deliveries), for the dashboard's "first test event"
  // line. null = none sent yet; left out when the store does not exist. A missing table reads as none.
  const lastTest = merchant ? (await listDeliveries(merchant.id, 50)).find((d) => d.eventType === TEST_EVENT) : undefined
  const testEvent = merchant ? (lastTest ? { at: lastTest.at, ok: lastTest.status !== null && lastTest.status >= 200 && lastTest.status < 300 } : null) : undefined
  return json({ ...(testEvent !== undefined ? { testEvent } : {}), key: key ? { prefix: key.prefix, createdAt: key.createdAt.toISOString(), lastUsedAt: key.lastUsedAt ? key.lastUsedAt.toISOString() : null } : null, ...(counts ? { counts } : {}), stocksOffered: stockSourcesOn(), on, reason: on ? null : choice.kind === 'none' ? choice.reason : NOT_ON, chain: choice.kind === 'none' ? null : (usdcOn(choice.network)?.chainName ?? null), test: choice.kind === 'fake' || (choice.kind !== 'none' && choice.network !== 'eip155:8453'), mayCreate: mayCreateMerchant(owner, choice.kind === 'cdp'), suggestedPayout: !merchant && mayCreateMerchant(owner, choice.kind === 'cdp') ? suggestedPayoutFor(owner) : null, merchant: merchant ? view(merchant) : null, orders: orders.map((o) => merchantOrder(o, SITE_URL)) }, 200)
}

export async function POST(req: NextRequest) {
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  if (!sameOrigin(req)) return json({ error: 'This request did not come from Pantessa.' }, 403)
  if (!checkoutOn()) return json({ error: NOT_ON }, 503)
  if (!mayCreateMerchant(owner, checkoutChoice().kind === 'cdp')) return json({ error: 'Checkout is limited to invited wallets on this server. Write to hello@pantessa.com to be added.' }, 403)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object.' }, 400)
  const name = merchantNameOf(body.name)
  if (!name) return json({ error: 'Give the merchant its own name of 2 to 60 characters (not a payment brand). Buyers see it on the pay page.' }, 400)
  const payout = payoutAddressOf(body.payoutAddress, process.env, { treasuryOk: isOwnerWallet(owner) })
  if (!payout.ok) return json({ error: payout.reason }, 400)
  const hook = webhookUrlOf(body.webhookUrl)
  if (!hook.ok) return json({ error: hook.reason }, 400)
  const quote = webhookUrlOf(body.quoteUrl)
  if (!quote.ok) return json({ error: quote.reason.replace('webhook URL', 'quote URL') }, 400)
  if (await merchantOf(owner)) return json({ error: 'This wallet already has a merchant.' }, 409)
  const webhookSecret = mintWebhookSecret()
  try {
    const m = (await prisma.checkoutMerchant.create({ data: { id: `cm_${mintSlug(16)}`, owner: owner.toLowerCase(), name, payoutAddress: payout.address, webhookUrl: hook.url, quoteUrl: quote.url, webhookSecret } })) as MerchantRow
    return json({ merchant: view(m), webhookSecret }, 201)
  } catch {
    return json({ error: 'This wallet already has a merchant.' }, 409)
  }
}

export async function PATCH(req: NextRequest) {
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  if (!sameOrigin(req)) return json({ error: 'This request did not come from Pantessa.' }, 403)
  const merchant = await merchantOf(owner)
  if (!merchant) return json({ error: 'This wallet has no merchant yet.' }, 404)
  const body = await bodyOf(req)
  if (!body) return json({ error: 'Send a JSON object.' }, 400)
  const data: { name?: string; payoutAddress?: string; webhookUrl?: string | null; quoteUrl?: string | null; paused?: boolean; acceptStocks?: boolean; webhookSecret?: string; changedAt: Date } = { changedAt: new Date() }
  if (body.name !== undefined) {
    const name = merchantNameOf(body.name)
    if (!name) return json({ error: 'Give the merchant a name of 2 to 60 characters.' }, 400)
    data.name = name
  }
  if (body.payoutAddress !== undefined) {
    const payout = payoutAddressOf(body.payoutAddress, process.env, { treasuryOk: isOwnerWallet(owner) })
    if (!payout.ok) return json({ error: payout.reason }, 400)
    if (payout.address !== merchant.payoutAddress.toLowerCase()) {
      // WHERE THE MONEY GOES changes only with a fresh signature from the owner's wallet: the cookie is not enough.
      const issuedAt = Number(body.issuedAt)
      const signature = typeof body.signature === 'string' && /^0x[0-9a-fA-F]+$/.test(body.signature) ? (body.signature as `0x${string}`) : null
      if (!signature || !Number.isInteger(issuedAt) || Math.abs(Date.now() / 1000 - issuedAt) > PAYOUT_CHANGE_WINDOW_SECONDS) return json({ error: 'Changing the payout address needs a fresh signature from the wallet that owns this merchant.', needsSignature: true }, 403)
      const signed = await publicClient.verifyMessage({ address: owner as `0x${string}`, message: payoutChangeMessage(merchant.id, payout.address, issuedAt), signature }).catch(() => false)
      if (!signed) return json({ error: 'That signature is not from the wallet that owns this merchant. The payout address was not changed.', needsSignature: true }, 403)
      data.payoutAddress = payout.address
    }
  }
  if (body.webhookUrl !== undefined) {
    const hook = webhookUrlOf(body.webhookUrl)
    if (!hook.ok) return json({ error: hook.reason }, 400)
    data.webhookUrl = hook.url
  }
  if (body.quoteUrl !== undefined) {
    const quote = webhookUrlOf(body.quoteUrl)
    if (!quote.ok) return json({ error: quote.reason.replace('webhook URL', 'quote URL') }, 400)
    if (quote.url !== (merchant.quoteUrl ?? null)) {
      if (quote.url !== null) {
        // WHO SETS THE PRICE of this merchant's links changes only with a fresh signature from the owner's wallet,
        // like the payout address. Taking the address away needs none: links with no amount then refuse to open.
        const issuedAt = Number(body.quoteIssuedAt)
        const signature = typeof body.quoteSignature === 'string' && /^0x[0-9a-fA-F]+$/.test(body.quoteSignature) ? (body.quoteSignature as `0x${string}`) : null
        const message = quoteUrlChangeMessage(merchant.id, quote.url, issuedAt)
        if (!message) return json({ error: 'The quote URL must be written in plain ASCII characters.' }, 400)
        if (!signature || !Number.isInteger(issuedAt) || Math.abs(Date.now() / 1000 - issuedAt) > PAYOUT_CHANGE_WINDOW_SECONDS) return json({ error: 'Changing the quote URL needs a fresh signature from the wallet that owns this merchant.', needsSignature: true, sign: { quoteUrl: quote.url } }, 403)
        const signed = await publicClient.verifyMessage({ address: owner as `0x${string}`, message, signature }).catch(() => false)
        if (!signed) return json({ error: 'That signature is not from the wallet that owns this merchant. The quote URL was not changed.', needsSignature: true, sign: { quoteUrl: quote.url } }, 403)
      }
      data.quoteUrl = quote.url
    }
  }
  if (typeof body.paused === 'boolean') data.paused = body.paused
  // The opt-in to receive Robinhood Chain stock tokens as they are (lib/checkout/stock-direct). Off unless the owner
  // turns it on. It changes WHAT may arrive, never where: shares go to the same payout address, on Robinhood Chain.
  if (typeof body.acceptStocks === 'boolean') {
    if (body.acceptStocks && !(await payeeCanHold(data.payoutAddress ?? merchant.payoutAddress))) return json({ error: `The payout address is a contract wallet on Base that is not on ${STOCK_CHAIN_LABEL}, so shares sent there could be out of your reach. Use a plain wallet address to receive shares. Nothing was changed.` }, 400)
    data.acceptStocks = body.acceptStocks
  }
  let webhookSecret: string | undefined
  if (body.rotateSecret === true) {
    webhookSecret = mintWebhookSecret()
    data.webhookSecret = webhookSecret
  }
  // By owner, always: the row a session may change is its own wallet's and no other.
  const m = (await prisma.checkoutMerchant.update({ where: { owner: owner.toLowerCase() }, data })) as MerchantRow
  return json({ merchant: view(m), ...(webhookSecret ? { webhookSecret } : {}) }, 200)
}
