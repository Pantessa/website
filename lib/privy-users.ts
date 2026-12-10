// The Privy boundary for LISTING embedded-wallet accounts (admin pages only).
//
// The embedded wallet's sign-in moved from Coinbase's CDP kit to Privy on
// 2026-12-10. Nothing about a visitor's session needs a Privy secret (the
// session is the wallet's own signature), so this file is the only server
// code that talks to Privy, and only the admin "who signed up" tables read it.
// The email a person signs up with lives at Privy and nowhere in our
// database, so this is the only place a new account's email and its wallet
// address meet. Accounts made before the move stay listed by lib/cdp.ts.
//
// Needs PRIVY_APP_SECRET (Privy dashboard, app settings; a read-only secret
// is enough) beside the public app id. Absent, the admin tables say so and
// show the Coinbase-era accounts alone.
import type { CdpEndUser } from './cdp'

const PRIVY_API = 'https://api.privy.io/v1/users'
const TTL_MS = 60_000
const USER_CAP = 2_000

function appId(): string {
  return process.env.PRIVY_APP_ID || process.env.NEXT_PUBLIC_PRIVY_APP_ID || ''
}

export function isPrivyListingConfigured(): boolean {
  return Boolean(appId() && process.env.PRIVY_APP_SECRET)
}

type PrivyLinked = {
  type?: string
  address?: string
  email?: string | null
  name?: string | null
  chain_type?: string
  wallet_client_type?: string
  latest_verified_at?: number | null
}
type PrivyUser = { id: string; created_at: number; linked_accounts?: PrivyLinked[] }

const iso = (seconds: number | null | undefined) =>
  typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null

/** One Privy user in the shape the admin tables already read (lib/cdp
 *  CdpEndUser). Pure, so the harness pins it. Only the embedded Ethereum
 *  wallet counts as the account's wallet. */
export function privyUserToAccount(u: PrivyUser): CdpEndUser {
  const linked = u.linked_accounts ?? []
  const email = linked.find((a) => a.type === 'email' && a.address)
  const social = linked.find((a) => (a.type === 'google_oauth' || a.type === 'apple_oauth') && a.email)
  const first = linked.find((a) => a.type === 'email' || a.type === 'google_oauth' || a.type === 'apple_oauth' || a.type === 'twitter_oauth')
  const method = first?.type === 'google_oauth' ? 'google' : first?.type === 'apple_oauth' ? 'apple' : first?.type === 'twitter_oauth' ? 'x' : first?.type === 'email' ? 'email' : 'unknown'
  const last = linked.reduce<number | null>((m, a) => (typeof a.latest_verified_at === 'number' && (m === null || a.latest_verified_at > m) ? a.latest_verified_at : m), null)
  return {
    userId: u.id,
    email: (email?.address ?? social?.email ?? null)?.toLowerCase() ?? null,
    method,
    name: linked.find((a) => a.name)?.name ?? null,
    wallets: linked
      .filter((a) => a.type === 'wallet' && a.wallet_client_type === 'privy' && (a.chain_type ?? 'ethereum') === 'ethereum' && a.address)
      .map((a) => a.address!.toLowerCase()),
    createdAt: iso(u.created_at) ?? new Date(0).toISOString(),
    lastAuthenticatedAt: iso(last),
  }
}

let _users: { at: number; users: CdpEndUser[] } | null = null

/** Every Privy account, newest first. Cached for a minute; throws when
 *  Privy is unreachable so the caller can say so instead of an empty list. */
export async function listPrivyUsers(): Promise<CdpEndUser[]> {
  if (!isPrivyListingConfigured()) throw new Error('Privy listing not configured: set PRIVY_APP_SECRET.')
  if (_users && Date.now() - _users.at < TTL_MS) return _users.users
  const id = appId()
  const auth = `Basic ${Buffer.from(`${id}:${process.env.PRIVY_APP_SECRET}`).toString('base64')}`
  const users: CdpEndUser[] = []
  let cursor: string | undefined
  do {
    const url = `${PRIVY_API}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const res = await fetch(url, { headers: { authorization: auth, 'privy-app-id': id }, cache: 'no-store' })
    if (!res.ok) throw new Error(`Privy answered ${res.status} listing users.`)
    const page = (await res.json()) as { data?: PrivyUser[]; next_cursor?: string | null }
    for (const u of page.data ?? []) users.push(privyUserToAccount(u))
    cursor = page.next_cursor || undefined
  } while (cursor && users.length < USER_CAP)
  users.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  _users = { at: Date.now(), users }
  return users
}
