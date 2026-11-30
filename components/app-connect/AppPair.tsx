'use client'

// /app/pair: "Pair with your computer" (squad ios-connect, 2026-11-30).
//
// A person signed in on a computer sees a QR code and an 8-character code.
// The iPhone app scans or types it and gets a read-only device token. This
// page watches for that (every 2 seconds), says "Connected", and lists the
// phones on the account with a Remove on each.
//
// A code lives 5 minutes. A fresh one replaces it while the tab is in view,
// a few times; after that the page stops and says the code expired, with a
// button, so a forgotten tab does not mint codes all night.

import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Check, Loader2, Smartphone } from 'lucide-react'
import { useSession } from '@/lib/session'
import { shortAddress } from '@/lib/progress'
import { AppcBusy, AppcFrame, AppcSignIn, READ_ONLY_PROMISE, useAppcAccount } from './AppcFrame'
import { agoWords, clock, dayWords, expiryMs, failureWords, groupPairCode, pairQrValue, wire, type WireFailure } from './wire'

const PAIR_TTL_MS = 5 * 60_000
const POLL_MS = 2000
/** Fresh codes made without a press before the page stops and asks. */
const AUTO_RENEWS = 2

type Pair =
  | { kind: 'making' }
  | { kind: 'waiting'; pairId: string; code: string; expiresAt: number }
  | { kind: 'expired' }
  | { kind: 'paired'; deviceName: string }
  | { kind: 'failed'; failure: WireFailure }

type Device = { id: string; name: string; createdAt: string; lastUsedAt: string | null }

type Devices =
  | { kind: 'loading' }
  | { kind: 'ready'; list: Device[] }
  | { kind: 'failed'; failure: WireFailure }

export default function AppPair() {
  const account = useAppcAccount()
  return (
    <AppcFrame wide homeLink>
      {account.phase === 'loading' ? (
        <section className="sk-card appc-card" data-appc-state="loading">
          <h1 className="sk-display appc-title">Pair your iPhone</h1>
          <AppcBusy>Checking your account…</AppcBusy>
        </section>
      ) : account.phase !== 'in' ? (
        <section className="sk-card appc-card appc-card--narrow">
          <h1 className="sk-display appc-title">Pair your iPhone</h1>
          <AppcSignIn account={account} why="Sign in to your Pantessa account to get a code for the iPhone app." />
          <p className="appc-promise">{READ_ONLY_PROMISE}</p>
        </section>
      ) : (
        <Paired address={account.address} />
      )}
    </AppcFrame>
  )
}

function Paired({ address }: { address: string }) {
  const { refresh } = useSession()
  const [pair, setPair] = useState<Pair>({ kind: 'making' })
  const [devices, setDevices] = useState<Devices>({ kind: 'loading' })
  const [now, setNow] = useState(() => Date.now())
  const renews = useRef(0)

  const signedOut = useCallback(
    (f: WireFailure) => {
      // The session went away under the page: the door comes back.
      if (f === 'signed_out') void refresh()
    },
    [refresh],
  )

  const loadDevices = useCallback(async () => {
    const res = await wire<{ devices: Device[] }>('/api/app/devices')
    if (res.ok && Array.isArray(res.data.devices)) setDevices({ kind: 'ready', list: res.data.devices })
    else {
      const failure = res.ok ? 'failed' : res.failure
      setDevices({ kind: 'failed', failure })
      signedOut(failure)
    }
  }, [signedOut])

  useEffect(() => {
    void loadDevices()
  }, [loadDevices])

  // Make a code whenever the page says it needs one.
  const making = pair.kind === 'making'
  useEffect(() => {
    if (!making) return
    let live = true
    void (async () => {
      const res = await wire<{ pairId: string; code: string; expiresAt?: unknown }>('/api/app/pair', { method: 'POST', body: {} })
      if (!live) return
      if (res.ok && typeof res.data.code === 'string' && typeof res.data.pairId === 'string') {
        const at = Date.now()
        setNow(at)
        setPair({ kind: 'waiting', pairId: res.data.pairId, code: res.data.code, expiresAt: expiryMs(res.data.expiresAt, PAIR_TTL_MS, at) })
      } else {
        const failure = res.ok ? 'failed' : res.failure
        setPair({ kind: 'failed', failure })
        signedOut(failure)
      }
    })()
    return () => {
      live = false
    }
  }, [making, signedOut])

  /** The code ran out: a fresh one if someone is looking, else stop and say so. */
  const ranOut = useCallback(() => {
    if (renews.current < AUTO_RENEWS && document.visibilityState === 'visible') {
      renews.current += 1
      setPair({ kind: 'making' })
    } else setPair({ kind: 'expired' })
  }, [])

  // The countdown, and the poll for the phone. Both rest while the tab is hidden.
  const waitingId = pair.kind === 'waiting' ? pair.pairId : null
  const waitingUntil = pair.kind === 'waiting' ? pair.expiresAt : 0
  useEffect(() => {
    if (!waitingId) return
    let live = true
    const tick = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= waitingUntil) ranOut()
    }, 500)
    const poll = setInterval(async () => {
      if (document.visibilityState !== 'visible') return
      const res = await wire<{ status: 'waiting' | 'paired' | 'expired'; deviceName?: string }>(`/api/app/pair?id=${encodeURIComponent(waitingId)}`)
      if (!live) return
      if (!res.ok) {
        // One missed poll is nothing; a lost session is the door's business;
        // a code the server no longer knows (404) is an expired one.
        if (res.failure === 'gone') ranOut()
        else signedOut(res.failure)
        return
      }
      if (res.data.status === 'paired') {
        setPair({ kind: 'paired', deviceName: res.data.deviceName?.trim() || 'iPhone' })
        void loadDevices()
      } else if (res.data.status === 'expired') ranOut()
    }, POLL_MS)
    return () => {
      live = false
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [waitingId, waitingUntil, ranOut, signedOut, loadDevices])

  const newCode = () => {
    renews.current = 0
    setPair({ kind: 'making' })
  }

  return (
    <>
      <section className="sk-card appc-card" data-appc-state={pair.kind}>
        <h1 className="sk-display appc-title">Pair your iPhone</h1>
        <p className="appc-text">
          Signed in as <span className="sk-num appc-strong">{shortAddress(address)}</span>. {READ_ONLY_PROMISE}
        </p>

        {pair.kind === 'paired' ? (
          <div className="appc-done" role="status">
            <span className="appc-done__tick" aria-hidden>
              <Check width={22} height={22} strokeWidth={3} />
            </span>
            <div>
              <p className="appc-done__line">Connected: {pair.deviceName}</p>
              <p className="appc-text appc-text--quiet">The app is ready. You can close this page.</p>
            </div>
            <button type="button" className="sk-btn sk-btn--quiet appc-btn" onClick={newCode}>
              Pair another iPhone
            </button>
          </div>
        ) : (
          <div className="appc-pair">
            <div className="appc-qr" data-appc-qr="">
              {pair.kind === 'waiting' ? (
                // Always dark modules on a white field, in both themes: a
                // phone camera cannot read a light-on-dark code reliably.
                <QRCodeSVG
                  value={pairQrValue(pair.code)}
                  size={240}
                  level="M"
                  marginSize={4}
                  bgColor="#ffffff"
                  fgColor="#000000"
                  title="Pairing code for the Pantessa iPhone app"
                />
              ) : (
                <div className="appc-qr__blank">
                  {pair.kind === 'making' ? <Loader2 className="appc-spin" width={22} height={22} aria-hidden /> : null}
                </div>
              )}
            </div>

            <div className="appc-pair__side">
              {pair.kind === 'waiting' && (
                <>
                  <p className="sk-label">Or type this code</p>
                  <p className="appc-code" aria-label={`Pair code ${groupPairCode(pair.code).replace('-', ' ').split('').join(' ')}`} data-appc-code="">
                    {groupPairCode(pair.code)}
                  </p>
                  <p className="appc-count">
                    <span className="appc-pulse" aria-hidden />
                    Waiting for your iPhone. New code in <span className="sk-num">{clock((pair.expiresAt - now) / 1000)}</span>
                  </p>
                </>
              )}
              {pair.kind === 'making' && <AppcBusy>Making a code…</AppcBusy>}
              {pair.kind === 'expired' && (
                <>
                  <p className="appc-alert" role="status">That code expired. Codes last five minutes.</p>
                  <button type="button" className="sk-btn appc-btn" onClick={newCode}>
                    Show a new code
                  </button>
                </>
              )}
              {pair.kind === 'failed' && (
                <>
                  <p className="appc-alert" role="alert">{failureWords(pair.failure, 'make a code')}</p>
                  <button type="button" className="sk-btn appc-btn" onClick={newCode}>
                    Try again
                  </button>
                </>
              )}
              <ol className="appc-steps">
                <li>Open Pantessa on your iPhone.</li>
                <li>Tap <strong className="appc-strong">Pair with your computer</strong>.</li>
                <li>Point the camera at the square, or type the code.</li>
              </ol>
            </div>
          </div>
        )}
      </section>

      <DeviceList devices={devices} now={now} reload={loadDevices} onFailure={signedOut} />
    </>
  )
}

function DeviceList({
  devices,
  now,
  reload,
  onFailure,
}: {
  devices: Devices
  now: number
  reload: () => Promise<void>
  onFailure: (f: WireFailure) => void
}) {
  // One row at a time asks "sure?"; one row at a time is being removed.
  const [asking, setAsking] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; failure: WireFailure } | null>(null)

  const remove = async (id: string) => {
    setRemoving(id)
    setFailed(null)
    const res = await wire<{ ok: boolean }>(`/api/app/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
    // A phone that is already gone (404) is removed: show the list as it is now.
    if (res.ok || res.failure === 'gone') await reload()
    else {
      setFailed({ id, failure: res.failure })
      onFailure(res.failure)
    }
    setRemoving(null)
    setAsking(null)
  }

  return (
    <section className="appc-devices" aria-labelledby="appc-devices-h" data-appc-devices={devices.kind}>
      <h2 id="appc-devices-h" className="sk-label">Connected phones</h2>
      {devices.kind === 'loading' && <AppcBusy>Loading your phones…</AppcBusy>}
      {devices.kind === 'failed' && (
        <div className="appc-row appc-row--note">
          <p className="appc-alert" role="alert">{failureWords(devices.failure, 'load your phones')}</p>
          <button type="button" className="sk-btn sk-btn--quiet appc-btn appc-btn--small" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}
      {devices.kind === 'ready' && devices.list.length === 0 && (
        <p className="appc-row appc-row--note appc-text appc-text--quiet">No phone is connected yet.</p>
      )}
      {devices.kind === 'ready' && devices.list.length > 0 && (
        <ul className="appc-list">
          {devices.list.map((d) => {
            const added = dayWords(d.createdAt)
            const used = agoWords(d.lastUsedAt, now)
            return (
              <li key={d.id} className="appc-row">
                <Smartphone className="appc-row__icon" width={18} height={18} aria-hidden />
                <div className="appc-row__main">
                  <p className="appc-row__name">{d.name || 'iPhone'}</p>
                  <p className="appc-row__meta">
                    {added ? `Connected ${added}` : 'Connected'} · {used ? `last used ${used}` : 'not used yet'}
                  </p>
                  {failed?.id === d.id && (
                    <p className="appc-alert" role="alert">{failureWords(failed.failure, 'remove this phone')}</p>
                  )}
                </div>
                {asking === d.id ? (
                  <div className="appc-row__acts">
                    <button type="button" className="sk-btn sk-btn--sell appc-btn appc-btn--small" disabled={removing === d.id} onClick={() => void remove(d.id)}>
                      {removing === d.id ? 'Removing…' : 'Remove it'}
                    </button>
                    <button type="button" className="sk-btn sk-btn--quiet appc-btn appc-btn--small" disabled={removing === d.id} onClick={() => setAsking(null)}>
                      Keep
                    </button>
                  </div>
                ) : (
                  <button type="button" className="sk-btn sk-btn--quiet appc-btn appc-btn--small" onClick={() => setAsking(d.id)} aria-label={`Remove ${d.name || 'iPhone'}`}>
                    Remove
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {devices.kind === 'ready' && devices.list.length > 0 && (
        <p className="appc-text appc-text--quiet appc-devices__foot">Removing a phone signs the app out on it at once.</p>
      )}
    </section>
  )
}
