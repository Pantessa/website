// lib/checkout/auth.ts — who is calling the merchant side of Checkout (2026-12-18).
//
// `Authorization: Bearer yf_…` (lib/api-key). The key's OWNER must own the merchant: a paused key and an org key act
// as nobody (keyActsAsOwner). A key can make and read orders. It can never change where the merchant is paid: that
// takes a signed-in session (app/api/checkout/merchant).
import type { NextRequest } from 'next/server'
import { getBearerKey, keyActsAsOwner } from '@/lib/api-key'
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
