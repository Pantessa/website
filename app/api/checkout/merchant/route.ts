// /api/checkout/merchant  →  the signed-in owner's Checkout merchant (lib/checkout). SESSION ONLY (SIWE cookie): an
// API key can make orders, and it can never create a merchant or change where one is paid.
//   GET    the merchant (never its webhook secret) and its recent orders
//   POST   create it: { name, payoutAddress, webhookUrl? }. The webhook secret is in THIS answer and never again.
//   PATCH  change name, payoutAddress, webhookUrl or paused; { rotateSecret: true } mints a new secret, shown once.
//          A new payout address needs a fresh signature from the owner's wallet over spec payoutChangeMessage, and
//          applies to orders made from now on. Existing orders keep the address they snapshotted.
import type { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { getSessionAddress, publicClient } from '@/lib/auth'
import { mintSlug } from '@/lib/intent-links'
import { SITE_URL } from '@/lib/site-url'
import { bodyOf, json } from '@/lib/crypto-pay/http'
import { checkoutChoice } from '@/lib/checkout/door'
import { merchantOf, type MerchantRow } from '@/lib/checkout/pay'
import { NOT_ON, PAYOUT_CHANGE_WINDOW_SECONDS, checkoutOn, isOwnerWallet, mayCreateMerchant, merchantNameOf, merchantOrder, payoutAddressOf, payoutChangeMessage, suggestedPayoutFor, usdcOn, type OrderRow } from '@/lib/checkout/spec'
import { mintWebhookSecret, webhookUrlOf } from '@/lib/checkout/webhook'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const view = (m: MerchantRow) => ({ id: m.id, name: m.name, payoutAddress: m.payoutAddress, webhookUrl: m.webhookUrl, paused: m.paused, createdAt: m.createdAt.toISOString() })

/** A browser request from another site is refused: the cookie alone is not enough to change where money goes. */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return req.headers.get('sec-fetch-site') === 'same-origin' || req.headers.get('sec-fetch-site') === null
  try {
    return new URL(origin).host === (req.headers.get('host') ?? new URL(SITE_URL).host)
  } catch {
    return false
  }
}

export async function GET() {
  const owner = await getSessionAddress()
  if (!owner) return json({ error: 'Not signed in.' }, 401)
  const choice = checkoutChoice()
  const on = checkoutOn() && choice.kind !== 'none'
  const merchant = await merchantOf(owner)
  const orders = merchant ? ((await prisma.checkoutOrder.findMany({ where: { merchantId: merchant.id }, orderBy: { createdAt: 'desc' }, take: 25 })) as OrderRow[]) : []
  return json({ on, reason: on ? null : choice.kind === 'none' ? choice.reason : NOT_ON, chain: choice.kind === 'none' ? null : (usdcOn(choice.network)?.chainName ?? null), test: choice.kind === 'fake' || (choice.kind !== 'none' && choice.network !== 'eip155:8453'), mayCreate: mayCreateMerchant(owner, choice.kind === 'cdp'), suggestedPayout: !merchant && mayCreateMerchant(owner, choice.kind === 'cdp') ? suggestedPayoutFor(owner) : null, merchant: merchant ? view(merchant) : null, orders: orders.map((o) => merchantOrder(o, SITE_URL)) }, 200)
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
  if (await merchantOf(owner)) return json({ error: 'This wallet already has a merchant.' }, 409)
  const webhookSecret = mintWebhookSecret()
  try {
    const m = (await prisma.checkoutMerchant.create({ data: { id: `cm_${mintSlug(16)}`, owner: owner.toLowerCase(), name, payoutAddress: payout.address, webhookUrl: hook.url, webhookSecret } })) as MerchantRow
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
  const data: { name?: string; payoutAddress?: string; webhookUrl?: string | null; paused?: boolean; webhookSecret?: string; changedAt: Date } = { changedAt: new Date() }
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
  if (typeof body.paused === 'boolean') data.paused = body.paused
  let webhookSecret: string | undefined
  if (body.rotateSecret === true) {
    webhookSecret = mintWebhookSecret()
    data.webhookSecret = webhookSecret
  }
  // By owner, always: the row a session may change is its own wallet's and no other.
  const m = (await prisma.checkoutMerchant.update({ where: { owner: owner.toLowerCase() }, data })) as MerchantRow
  return json({ merchant: view(m), ...(webhookSecret ? { webhookSecret } : {}) }, 200)
}
