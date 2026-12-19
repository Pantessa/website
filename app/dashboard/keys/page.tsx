'use client'

// Dashboard · API key: the account's ONE secret key (`yf_`), squad simplify
// 2026-12-18. One card (components/ApiKeysPanel). Embed keys (`yfe_`) live on
// /dashboard/embeds now; the old `#embed-keys` anchor here is sent there.
// In org scope the card is the org's key (create and roll are admin only).

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import ApiKeysPanel from '@/components/ApiKeysPanel'
import { useOrgStore } from '@/lib/org-store'

/** Where an old `/dashboard/keys#embed-keys` link now goes. */
const EMBED_KEYS_HOME = '/dashboard/embeds#embed-keys'

export default function DashboardKeysPage() {
  const { activeOrgId } = useOrgStore()
  const router = useRouter()

  // Old links (and bookmarks) point at /dashboard/keys#embed-keys. A hash
  // never reaches the server, so the hand-off happens here.
  useEffect(() => {
    if (window.location.hash === '#embed-keys') router.replace(EMBED_KEYS_HOME)
  }, [router])

  return (
    <>
      <h1 className="dash__h1">API key</h1>
      <p className="dash__sub">
        Your account has one secret key (<code>yf_…</code>). Use it from your server to make{' '}
        <a href="/dashboard/checkout" className="underline">Checkout</a> orders and pay links, read your
        account, and let your agents record what they spend. Never put it in a browser.
        {activeOrgId ? ' This is the organization’s key; only admins can create or roll it.' : ''}{' '}
        Looking for embed keys? They are on <a href="/dashboard/embeds" className="underline">Embeds</a>.
      </p>
      <ApiKeysPanel orgId={activeOrgId} />
    </>
  )
}
