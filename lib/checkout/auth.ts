// lib/checkout/auth.ts — who is calling the merchant side of Checkout (2026-12-18).
//
// `Authorization: Bearer yf_…` (lib/api-key). The key's OWNER must own the merchant: a paused key and an org key act
// as nobody (keyActsAsOwner). A key can make and read orders. It can never change where the merchant is paid: that
// takes a signed-in session (app/api/checkout/merchant).
import type { NextRequest } from 'next/server'
import { getBearerKey, keyActsAsOwner } from '@/lib/api-key'
import { getSessionAddress } from '@/lib/auth'
import { SITE_URL } from '@/lib/site-url'
import { merchantOf, type MerchantRow } from './pay'
import { NOT_ON, checkoutOn } from './spec'

export type Caller = { ok: true; merchant: MerchantRow; keyId: string } | { ok: false; http: number; error: string }

export async function merchantCaller(req: NextRequest): Promise<Caller> {
  if (!checkoutOn()) return { ok: false, http: 503, error: NOT_ON }
  const key = await getBearerKey(req)
  const owner = keyActsAsOwner(key)
  if (!key || !owner) return { ok: false, http: 401, error: 'Send your secret API key: Authorization: Bearer yf_… (make one on /dashboard/keys).' }
  const merchant = await merchantOf(owner)
  if (!merchant) return { ok: false, http: 403, error: 'This key\'s wallet has no Checkout merchant yet. Create one on /dashboard/checkout.' }
  return { ok: true, merchant, keyId: key.id }
}

/** A browser request from another site is refused: the cookie alone is not enough to change where money goes. */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return req.headers.get('sec-fetch-site') === 'same-origin' || req.headers.get('sec-fetch-site') === null
  try {
    return new URL(origin).host === (req.headers.get('host') ?? new URL(SITE_URL).host)
  } catch {
    return false
  }
}

/**
 * Who may make and read PAY LINKS: the merchant's secret key (a server, an agent), or the owner's signed-in session
 * from Pantessa's own pages. Neither can say where money goes: a link has no such field.
 */
export async function linkCaller(req: NextRequest, write: boolean): Promise<Caller> {
  if (req.headers.get('authorization')) return merchantCaller(req)
  if (!checkoutOn()) return { ok: false, http: 503, error: NOT_ON }
  const owner = await getSessionAddress()
  if (!owner) return { ok: false, http: 401, error: 'Send your secret API key (Authorization: Bearer yf_…), or sign in on /dashboard/checkout.' }
  if (write && !sameOrigin(req)) return { ok: false, http: 403, error: 'This request did not come from Pantessa.' }
  const merchant = await merchantOf(owner)
  if (!merchant) return { ok: false, http: 403, error: 'This wallet has no Checkout merchant yet. Create one on /dashboard/checkout.' }
  return { ok: true, merchant, keyId: `session:${merchant.id}` }
}
