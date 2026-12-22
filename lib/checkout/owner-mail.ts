// lib/checkout/owner-mail.ts — the email addresses on a store owner's sign-in (2026-12-21).
//
// The email a person signs up with lives at Privy and nowhere in Pantessa's database (lib/privy-users). So a notice
// about a change to a store (./changes) asks Privy, at the moment of the change, which account holds the owner's
// wallet and which email addresses that account has: the email it signed in with, and the address on its Google or
// Apple sign-in. EVERY one of them is written to, so adding a second address to the account hides nothing from the
// first.
//
// An owner who signed in with a plain wallet has no account at Privy and no email: the answer is empty, no email is
// sent, and the wallet's own signature prompt is the guard, as before. With PRIVY_APP_SECRET unset, or Privy not
// answering, the answer is empty too: the caller says "no email was sent", and nothing else about the change differs.
import { getAddress, isAddress } from 'viem'

const PRIVY_BY_WALLET = 'https://api.privy.io/v1/users/wallet/address'
const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z0-9-]{2,}$/i
/** Addresses written to for one change. */
export const OWNER_EMAILS_MAX = 3

type Linked = { type?: unknown; address?: unknown; email?: unknown }

/**
 * The email addresses of one Privy user, and only when that user holds `owner` as a wallet. Pure, so it is pinned.
 * An `email` account carries its address in `address`; a Google or Apple account carries it in `email`.
 */
export function emailsOfPrivyUser(user: unknown, owner: string): string[] {
  const linked = (user as { linked_accounts?: unknown } | null)?.linked_accounts
  if (!Array.isArray(linked)) return []
  const accounts = linked as Linked[]
  const w = owner.toLowerCase()
  if (!accounts.some((a) => a.type === 'wallet' && typeof a.address === 'string' && a.address.toLowerCase() === w)) return []
  const out: string[] = []
  for (const a of accounts) {
    const raw = a.type === 'email' ? a.address : a.type === 'google_oauth' || a.type === 'apple_oauth' ? a.email : null
    const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
    if (email && EMAIL_RE.test(email) && !out.includes(email)) out.push(email)
  }
  return out.slice(0, OWNER_EMAILS_MAX)
}

/** The owner's email addresses, or none. Never throws, never logs an address. */
export async function ownerEmails(owner: string, env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Promise<string[]> {
  const appId = env.PRIVY_APP_ID || env.NEXT_PUBLIC_PRIVY_APP_ID || ''
  const secret = env.PRIVY_APP_SECRET || ''
  if (!appId || !secret || !isAddress(owner)) return []
  try {
    const res = await fetcher(PRIVY_BY_WALLET, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${appId}:${secret}`).toString('base64')}`, 'privy-app-id': appId, 'content-type': 'application/json' },
      body: JSON.stringify({ address: getAddress(owner) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) return []
    return emailsOfPrivyUser(await res.json(), owner)
  } catch {
    return []
  }
}
