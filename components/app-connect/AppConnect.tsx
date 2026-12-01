'use client'

// /app/connect: "Sign in on this iPhone" (squad ios-connect, 2026-11-30).
//
// The iPhone app opens this page in iOS's sign-in sheet with a PKCE challenge,
// its own `state` and the phone's name. The person signs in with the normal
// door, presses one button, and the page goes back to the app at
// pantessa://connect?code=…&state=… . The app swaps the code for a read-only
// device token; this page never sees a token.
//
// Three things this page must hold:
//   · A sign-in lands back HERE with the query intact (the door passes no
//     redirectTo; AppcSignIn). The ask is also kept for this tab, so a
//     provider that returns to the bare path still finds it.
//   · The jump to the app runs in the press's own handler, right after the
//     one request, and the same address stays on the page as a real link
//     ("Return to the app") in case iOS swallows the first jump.
//   · Nothing here asks for a wallet, a key or a recovery phrase.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useSession } from '@/lib/session'
import { shortAddress } from '@/lib/progress'
import { useCurrentUser, useIsInitialized } from '@coinbase/cdp-hooks'
import { cdpEnabled } from '@/lib/cdp-embedded'
import { signedInAsLine } from '@/components/sign-in-methods/words'
import { AppcBusy, AppcFrame, AppcSignIn, READ_ONLY_PROMISE, useAppcAccount } from './AppcFrame'
import { appleSignInEnabled } from '@/components/CreateAccountButton'
import { connectReturnHref, expiryMs, failureWords, hrefWithoutStart, readConnectAsk, readDoorStart, wire, type ConnectAsk, type DoorStart, type WireFailure } from './wire'

const ASK_KEY = 'pantessa.appConnectAsk'
const ASK_TTL_MS = 15 * 60_000
const CODE_TTL_MS = 2 * 60_000

type Run =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'sent'; href: string; expiresAt: number }
  | { kind: 'ran-out' }
  | { kind: 'failed'; failure: WireFailure }

/** The ask from the query, else the one this tab arrived with (a sign-in
 *  round trip that came back to the bare path). */
function useConnectAsk(): { ask: ConnectAsk | null; settled: boolean } {
  const params = useSearchParams()
  const fromQuery = useMemo(() => readConnectAsk(params), [params])
  const [kept, setKept] = useState<ConnectAsk | null>(null)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    try {
      if (fromQuery) {
        window.sessionStorage.setItem(ASK_KEY, JSON.stringify({ ...fromQuery, at: Date.now() }))
      } else {
        const raw = window.sessionStorage.getItem(ASK_KEY)
        const rec = raw ? (JSON.parse(raw) as ConnectAsk & { at: number }) : null
        if (rec && Date.now() - rec.at < ASK_TTL_MS) {
          const again = readConnectAsk(new URLSearchParams({ challenge: rec.challenge, state: rec.state, name: rec.name }))
          setKept(again)
        }
      }
    } catch {
      // storage blocked: the query is the only copy
    }
    setSettled(true)
  }, [fromQuery])
  return { ask: fromQuery ?? kept, settled: settled || !!fromQuery }
}

/** Wire A: `start=apple|google|email` from the app, read once and taken off
 *  the address straight away. A sign-in that leaves for Apple or Google
 *  comes back to the address as it is when it leaves, so with `start` still
 *  on it the lane would start again on the way back. */
function useDoorStart(): DoorStart | null {
  const params = useSearchParams()
  const [start] = useState(() => readDoorStart(params, appleSignInEnabled))
  useEffect(() => {
    if (!params.has('start')) return
    try {
      const here = window.location.pathname + window.location.search + window.location.hash
      window.history.replaceState(window.history.state, '', hrefWithoutStart(here))
    } catch {
      // no history API: the return trip finds the person signed in, and
      // a signed-in page ignores start
    }
  }, [params])
  return start
}

export default function AppConnect() {
  const { ask, settled } = useConnectAsk()
  const account = useAppcAccount()
  // `start` counts only for the first answer to "who is here": signed in
  // already, it is ignored, and a later sign-out never starts a lane.
  const askedStart = useDoorStart()
  const [startDecided, setStartDecided] = useState<DoorStart | null | undefined>(undefined)
  useEffect(() => {
    if (startDecided !== undefined || account.phase === 'loading') return
    setStartDecided(account.phase === 'out' ? askedStart : null)
  }, [account.phase, askedStart, startDecided])
  useEffect(() => {
    if (account.phase === 'in' && startDecided) setStartDecided(null)
  }, [account.phase, startDecided])
  const start = startDecided ?? null
  const { refresh, signOut } = useSession()
  const [run, setRun] = useState<Run>({ kind: 'idle' })

  const connect = useCallback(async () => {
    if (!ask) return
    setRun({ kind: 'busy' })
    const res = await wire<{ code: string; expiresAt?: unknown }>('/api/app/authorize', {
      method: 'POST',
      body: { challenge: ask.challenge, ...(ask.name ? { deviceName: ask.name } : {}) },
    })
    if (!res.ok || typeof res.data.code !== 'string' || !res.data.code) {
      const failure: WireFailure = res.ok ? 'failed' : res.failure
      // The session went away under the page: the door comes back, and it
      // says what to do on its own.
      if (failure === 'signed_out') {
        await refresh()
        setRun({ kind: 'idle' })
      } else setRun({ kind: 'failed', failure })
      return
    }
    const href = connectReturnHref(res.data.code, ask.state)
    setRun({ kind: 'sent', href, expiresAt: expiryMs(res.data.expiresAt, CODE_TTL_MS, Date.now()) })
    // Straight from the press: no effect, no timer, no router in between.
    window.location.assign(href)
  }, [ask, refresh])

  // The code lives two minutes. Past that the link is dead: say so.
  useEffect(() => {
    if (run.kind !== 'sent') return
    const t = setTimeout(() => setRun({ kind: 'ran-out' }), Math.max(0, run.expiresAt - Date.now()))
    return () => clearTimeout(t)
  }, [run])

  // The name comes from the link that opened this page, so it is what the
  // phone says about itself, not something we checked.
  const phone = ask?.name || null

  let body
  if (!settled || account.phase === 'loading') {
    body = (
      <div className="appc-stack" data-appc-state="loading">
        <h1 className="sk-display appc-title">Connect this iPhone</h1>
        <AppcBusy>Checking your account…</AppcBusy>
      </div>
    )
  } else if (!ask) {
    body = (
      <div className="appc-stack" data-appc-state="not-from-app">
        <h1 className="sk-display appc-title">Open this from the iPhone app</h1>
        <p className="appc-text">
          This page finishes a sign-in that starts in the Pantessa iPhone app. In the app, tap{' '}
          <strong className="appc-strong">Sign in</strong> and you will come back here.
        </p>
        <p className="appc-text appc-text--quiet">
          On a computer? <a className="appc-link" href="/app/pair">Pair your iPhone with a code</a> instead.
        </p>
      </div>
    )
  } else if (account.phase !== 'in') {
    body = (
      <>
        <h1 className="sk-display appc-title">Connect this iPhone</h1>
        <AppcSignIn
          account={account}
          why="Sign in to your Pantessa account, then connect the app with one press."
          lanes
          autoStart={start}
        />
        <p className="appc-promise">{READ_ONLY_PROMISE}</p>
      </>
    )
  } else if (run.kind === 'sent') {
    body = (
      <div className="appc-stack" data-appc-state="sent">
        <h1 className="sk-display appc-title">Going back to the app</h1>
        <p className="appc-text">If the app did not open by itself, press the button.</p>
        <a className="sk-btn sk-btn--block appc-btn" href={run.href} data-appc-return="">
          Return to the app
        </a>
        <p className="appc-text appc-text--quiet">This works for two minutes.</p>
      </div>
    )
  } else {
    const busy = run.kind === 'busy'
    body = (
      <div className="appc-stack" data-appc-state={run.kind === 'idle' ? 'signed-in' : run.kind}>
        <h1 className="sk-display appc-title">Connect this iPhone</h1>
        <dl className="appc-facts">
          <div>
            <dt className="sk-label">Account</dt>
            <dd>
              <AppcWho address={account.address} />
              <span className="sk-num">{shortAddress(account.address)}</span>
            </dd>
          </div>
          {phone ? (
            <div>
              <dt className="sk-label">Name the phone gave</dt>
              <dd>{phone}</dd>
            </div>
          ) : null}
        </dl>
        <p className="appc-promise">{READ_ONLY_PROMISE}</p>
        {run.kind === 'failed' && (
          <p className="appc-alert" role="alert">{failureWords(run.failure, 'connect')}</p>
        )}
        {run.kind === 'ran-out' && (
          <p className="appc-alert" role="alert">That took longer than two minutes, so the link ran out. Connect again.</p>
        )}
        <button type="button" className="sk-btn sk-btn--block appc-btn" disabled={busy} aria-busy={busy} onClick={() => void connect()} data-appc-connect="">
          {busy ? <Loader2 className="appc-spin" width={16} height={16} aria-hidden /> : null}
          {busy ? 'Connecting…' : run.kind === 'failed' || run.kind === 'ran-out' ? 'Try again' : 'Connect this iPhone'}
        </button>
        <button type="button" className="appc-quiet" onClick={() => void signOut()} disabled={busy}>
          Not your account? Sign out
        </button>
      </div>
    )
  }

  return (
    <AppcFrame>
      <section className="sk-card appc-card">{body}</section>
    </AppcFrame>
  )
}

/** How the signed-in account signs in, above its short address: the CDP
 *  user's sign-in methods when this browser's Coinbase sign-in owns the
 *  account, else "Your own wallet". Nothing while CDP is still starting. */
function AppcWho({ address }: { address: string }) {
  if (!cdpEnabled) return <span className="appc-who" data-appc-who="external">{signedInAsLine(false, null)}</span>
  return <AppcWhoCdp address={address} />
}

function AppcWhoCdp({ address }: { address: string }) {
  const { isInitialized } = useIsInitialized()
  const { currentUser } = useCurrentUser()
  if (!isInitialized) return null
  const mine = [...(currentUser?.evmAccounts ?? []), ...(currentUser?.evmSmartAccounts ?? [])].some((a) => a.toLowerCase() === address.toLowerCase())
  const line = signedInAsLine(mine, mine ? currentUser?.authenticationMethods : null)
  return line ? <span className="appc-who" data-appc-who={mine ? 'embedded' : 'external'}>{line}</span> : null
}
