'use client'

// The real answer to lib/app-user-posture, once the session is known: a
// visitor who is not signed out (lib/session `signedOut`: a session or a
// connected wallet) gets the markets layout, a guest the home's top bar.
// Nothing changes while the session is still loading, so a remembered user
// keeps the rail through hydration. The session is remembered the way the
// home remembers it (lib/home-mode HOME_USER_KEY), so the next first paint is
// right too. A soft navigation runs no inline script, so this also sets the
// attribute before the browser paints the new page.

import { useLayoutEffect } from 'react'
import { useSession } from '@/lib/session'
import { HOME_USER_KEY, HOME_USER_MARK } from '@/lib/home-mode'
import { APP_USER_ATTR } from '@/lib/app-user-posture'

export default function AppUserSync() {
  const { status, signedOut } = useSession()
  useLayoutEffect(() => {
    if (status === 'loading') return
    const root = document.documentElement
    if (signedOut) root.removeAttribute(APP_USER_ATTR)
    else root.setAttribute(APP_USER_ATTR, '')
    try {
      if (status === 'authed') window.localStorage.setItem(HOME_USER_KEY, HOME_USER_MARK)
      else if (signedOut) window.localStorage.removeItem(HOME_USER_KEY)
    } catch {
      /* storage refused: this page is still right */
    }
  }, [status, signedOut])
  return null
}
