'use client'

// THE DIAL · the owner's Coinbase account, shown to the owner only.
//
// The route behind it (/api/dial/coinbase) is the gate; this file only
// decides whether to ask. A visitor who is not an owner never sees the block
// and never sends the request. It reads; it has no control that places,
// changes or cancels an order.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '@/lib/session'
import { isAdminAddress } from '@/lib/admin'
import type { CbAccountAnswer, CbHolding } from '@/lib/coinbase-account'

const qty = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

type Shown = CbAccountAnswer | { state: 'failed'; why: string }

export default function DialCoinbase({ coins }: { coins: string }) {
  const { address } = useSession()
  const owner = isAdminAddress(address)
  const [shown, setShown] = useState<Shown | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const read = useCallback(async (basket: string) => {
    const mine = ++seq.current
    setBusy(true)
    try {
      const res = await fetch(`/api/dial/coinbase?coins=${encodeURIComponent(basket)}`, { cache: 'no-store' })
      const body = (await res.json()) as CbAccountAnswer | { error?: string }
      if (mine !== seq.current) return
      if ('state' in body) setShown(body)
      else setShown({ state: 'failed', why: body.error ?? 'The account could not be read.' })
    } catch {
      if (mine === seq.current) setShown({ state: 'failed', why: 'The account could not be read. Try again in a moment.' })
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (owner) void read(coins)
    // The basket is read when the block opens and when Read again is pressed,
    // not on every keystroke in the coins field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, read])

  if (!owner) return null

  return (
    <section className="pg__board dial-cb" aria-label="Coinbase account" data-dial="coinbase" data-state={shown?.state ?? 'waiting'}>
      <div className="dial-cb__head">
        <h2 className="dial-cb__h">Your Coinbase account</h2>
        <button type="button" className="dial-cb__again" onClick={() => void read(coins)} disabled={busy}>
          {busy ? 'Reading' : 'Read again'}
        </button>
      </div>
      {shown === null ? (
        <p className="dial-cb__p">Reading the account.</p>
      ) : shown.state === 'off' ? (
        <p className="dial-cb__p">
          No Coinbase key is set on this server. Make a key on Coinbase with View and Trade only, no Transfer, then set COINBASE_API_KEY_NAME and COINBASE_API_PRIVATE_KEY in the server&apos;s environment. A key
          that can transfer is refused.
        </p>
      ) : shown.state === 'malformed' || shown.state === 'failed' ? (
        <p className="dial-cb__p dial-cb__p--stop">{shown.why}</p>
      ) : shown.state === 'refused' || shown.state === 'unreachable' ? (
        <p className="dial-cb__p dial-cb__p--stop">
          Key ending {shown.keyTail}: {shown.why}
        </p>
      ) : (
        <>
          <p className="dial-cb__p">
            Key ending {shown.keyTail}. It can view the account, {shown.canTrade ? 'it can trade' : 'it cannot trade'}, and it cannot move money out. Read at {clock.format(new Date(shown.readAt))}.
          </p>
          <div className="dial-cb__grid">
            {[...shown.coins, ...shown.cash].map((h: CbHolding) => (
              <div key={h.coin} className="dial-cb__cell">
                <div className="dial-cb__k">{h.coin}</div>
                <div className="dial-cb__v">{qty.format(h.available)}</div>
                {h.onHold > 0 ? <div className="dial-cb__s">{qty.format(h.onHold)} on order</div> : null}
              </div>
            ))}
          </div>
          <p className="dial-cb__p dial-cb__p--quiet">Read only. This page sends no order to Coinbase.</p>
        </>
      )}
    </section>
  )
}
