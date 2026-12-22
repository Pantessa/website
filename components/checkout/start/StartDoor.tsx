'use client'

// The two ways in on /start: the main button opens the site's one sign-in door in its store wording, and the quiet
// line under it goes straight to that door's wallet lane. Both land on the store's dashboard (lib/session
// storeLandingHere, read on press), and a visitor who is signed in already is passed on to it.

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CreateAccountModal } from '@/components/CreateAccountButton'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { storeLandingHere, useSession } from '@/lib/session'
import { START } from './words'

/** A sign-in made on this page navigates by itself. This is how long the page waits for that before it moves on. */
const LAND_GRACE_MS = 1200

export default function StartDoor() {
  const router = useRouter()
  const { address, status, needsSignIn, signingIn, error, connectAndSignIn } = useSession()
  const [door, setDoor] = useState<{ to: string; wallet: boolean } | null>(null)

  // Signed in: this page has nothing to ask. Someone who arrives signed in goes straight on. Someone who was a guest
  // here just signed in, and that sign-in is already on its way to the dashboard: a second navigation at the same
  // moment would leave the dashboard twice in the history, so this one waits, and runs only if nothing else moved.
  const wasGuest = useRef(false)
  useEffect(() => {
    if (status === 'guest') wasGuest.current = true
    if (!address) return
    const go = () => router.replace(storeLandingHere())
    if (!wasGuest.current) {
      go()
      return
    }
    const t = setTimeout(go, LAND_GRACE_MS)
    return () => clearTimeout(t)
  }, [address, status, router])

  // A wallet that is connected but not signed in needs its one signature, not a door. So does a build with no email
  // lane: connectAndSignIn opens the wallet list there.
  const enter = (wallet: boolean) => {
    const to = storeLandingHere()
    if (needsSignIn || !embeddedEnabled) connectAndSignIn(to)
    else setDoor({ to, wallet })
  }

  return (
    <div className="osp__go">
      <button type="button" className="sk-btn osp__btn" data-start-open data-sheet-open="door" data-journey="Start: open my store" disabled={signingIn} onClick={() => enter(false)}>
        {signingIn ? START.signing : START.open}
      </button>
      <button type="button" className="osp__quiet" data-start-wallet data-journey="Start: I have a wallet" disabled={signingIn} onClick={() => enter(true)}>
        {START.haveWallet}
      </button>
      {error && <p className="osp__error" role="alert">{error}</p>}
      {door && <CreateAccountModal variant="store" redirectTo={door.to} start={door.wallet ? 'wallet' : undefined} onClose={() => setDoor(null)} />}
    </div>
  )
}
