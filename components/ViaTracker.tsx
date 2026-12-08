'use client'

// Silent share-loop tracer. Any page can be landed on with ?via=<short-id>
// (share pages append it everywhere) — this cookies the id for 30 days so
// the visitor's FIRST sign-in can stamp wallet_arrivals, wherever in the
// funnel that happens. No UI, no fetch, nothing on repeat visits without a
// fresh ?via=. The id is a one-way hash of the sharer's wallet — nothing
// about the visitor is recorded until they sign in themselves.
//
// The cookie is optional, so it waits for the privacy choice (lib/consent):
// it is written once the visitor is known to be outside the asked region or
// has agreed (this effect re-runs on the answer, with ?via= still in the
// address), never on a "no", and a "no" given later removes it.

import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { useConsent } from '@/lib/consent'

const VIA_RE = /^[a-z0-9]{4,16}$/
const MAX_AGE = 60 * 60 * 24 * 30 // 30 days — first touch wins server-side anyway

export default function ViaTracker() {
  const params = useSearchParams()
  const pathname = usePathname()
  const via = params.get('via')
  const consent = useConsent()

  useEffect(() => {
    if (consent === 'denied') {
      for (const name of ['yf_via', 'yf_via_landing']) {
        if (document.cookie.split('; ').some((c) => c.startsWith(`${name}=`))) document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`
      }
      return
    }
    if (consent !== 'granted') return
    if (!via || !VIA_RE.test(via)) return
    // A ROOM's invite link (/g/<slug>?via=<invite code>) spells its code the
    // same way, and it is a different thing: it credits a member inside one
    // room (community_invites), never a sharer in wallet_arrivals.
    if (pathname === '/g' || pathname.startsWith('/g/') || pathname === '/tg') return
    // First touch wins: an existing cookie is never overwritten, so a later
    // click on someone else's link can't steal an earlier referral.
    if (document.cookie.split('; ').some((c) => c.startsWith('yf_via='))) return
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `yf_via=${via}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`
    document.cookie = `yf_via_landing=${encodeURIComponent(pathname).slice(0, 80)}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`
  }, [via, pathname, consent])

  return null
}
