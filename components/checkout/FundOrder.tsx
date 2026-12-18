'use client'

// Pay with anything you hold (Pantessa Checkout step 3, lib/checkout/funding, 2026-12-18).
//
// The pay page draws this for a connected wallet as THE LIST OF WAYS TO PAY (Nate, 2026-12-18: "here are the 6 ways
// you can do it... USDC on Base, USDC on Ethereum, AAPL on Robinhood"): one row per holding that can pay, the USDC on
// Base first, and the buyer picks. A row that covers the order alone is picked alone; rows that cover part combine.
// It asks the SERVER what the wallet holds and what plan covers the order (POST /api/checkout/orders/<id>/fund): this
// component sends only the wallet's address and which rows are picked, and draws what comes back. It computes no
// amount and writes no sentence. `children` is the order's own Pay button, drawn when USDC on Base is the way picked
// (and whenever the wallet could not be read, so paying never waits on this list).
//
// "Convert and pay" asks the server to start (the order's hold is extended once) and hands the server's own sentence
// to Pantessa's chat, which runs it as one job: each conversion signed in the wallet and delivered to the same wallet,
// then the order's payment as the last step. Nothing is built or sent from here.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ARRIVAL_APP_HREF, writeArrivalIntent } from '@/lib/arrival-intent'
import { askAppSlugs } from '@/lib/ask-apps'

interface Source {
  id: string
  chain: string
  symbol: string
  kind: 'direct' | 'swap' | 'bridge' | 'stock'
  balance: number
  valueUsd: number
  spendableUsd: number
  unavailable?: string
  /** Covers the order by itself (the server's reading). */
  alone?: boolean
  signatures?: number
  minutes?: number
}
interface Leg {
  sourceId: string
  kind: string
  symbol: string
  chain: string
  amount: string
  usd: number
  sentence: string
}
interface Answer {
  status?: string
  available?: boolean
  reason?: string
  amountUsdc?: string
  buffer?: { pct: number; minUsd: number }
  sources?: Source[]
  selected?: string[]
  plan?: { kind: 'direct' | 'legs' | 'short'; heldUsd: number; shortUsd?: number; targetUsd?: number; coveredUsd?: number; missingUsd?: number; signatures?: number; minutes?: number; legs?: Leg[] }
  coverable?: boolean
  mostUsd?: number
  neededUsd?: number
  stocks?: boolean
  notice?: string
  ask?: string
}

const usd = (v: number | undefined) => `$${(v ?? 0).toFixed(2)}`
const units = (v: number) => (v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toPrecision(4))

export default function FundOrder({ orderId, payer, merchant, onStarted, children }: { orderId: string; payer: `0x${string}`; merchant: string; onStarted?: () => void; children?: ReactNode }) {
  const router = useRouter()
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [state, setState] = useState<'reading' | 'ready' | 'failed' | 'starting'>('reading')
  const [note, setNote] = useState<string | null>(null)
  const [noticeSeen, setNoticeSeen] = useState(false)
  const turn = useRef(0)

  const ask = useCallback(
    async (body: Record<string, unknown>): Promise<Answer | null> => {
      try {
        const res = await fetch(`/api/checkout/orders/${orderId}/fund`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payer, ...body }) })
        return (await res.json().catch(() => null)) as Answer | null
      } catch {
        return null
      }
    },
    [orderId, payer],
  )

  const read = useCallback(
    async (select?: string[]) => {
      const mine = ++turn.current
      setNote(null)
      const data = await ask(select ? { select } : {})
      if (mine !== turn.current) return
      if (!data || !data.sources) {
        setState('failed')
        setNote(data?.reason ?? null)
        return
      }
      setAnswer(data)
      setState('ready')
    },
    [ask],
  )

  useEffect(() => {
    setState('reading')
    setAnswer(null)
    setNoticeSeen(false)
    void read()
  }, [read])

  // Before the first answer the order's own button stands alone: paying never waits on this list.
  if (!answer && state === 'reading') {
    return (
      <>
        {children}
        <p className="cko__fine" data-cko-fund="reading" role="status">
          Reading what else this wallet can pay with...
        </p>
      </>
    )
  }
  if (state === 'failed' || !answer) {
    return (
      <>
        {children}
        <p className="cko__note mono" data-cko-fund="failed" role="status">
          {note ?? 'The other ways to pay could not be read just now. Nothing was charged.'}{' '}
          <button type="button" className="cko__link" onClick={() => void read()}>
            Read it again
          </button>
        </p>
      </>
    )
  }
  if (answer.available === false) return <>{children}</>

  const plan = answer.plan
  const all = answer.sources ?? []
  const direct = all.filter((s) => s.kind === 'direct' && s.balance > 0)
  const sources = all.filter((s) => s.kind !== 'direct')
  const ticked = new Set(answer.selected ?? [])
  const usable = sources.filter((s) => !s.unavailable)
  const legs = plan?.kind === 'legs' ? (plan.legs ?? []) : []
  const buffer = answer.buffer ? `${Math.round(answer.buffer.pct * 100)}% (at least ${usd(answer.buffer.minUsd)})` : 'a little'
  const heldCovers = (plan?.heldUsd ?? 0) >= Number(answer.amountUsdc ?? Infinity)
  const reading = state === 'reading'
  const frozen = reading || state === 'starting'
  const nothing = !heldCovers && (usable.length === 0 || answer.coverable === false)
  const ways = usable.length + (heldCovers ? 1 : 0)

  const pick = (next: string[]) => {
    setState('reading')
    void read(next)
  }
  // A way that covers the order alone is picked alone; ways that cover part combine.
  const toggle = (s: Source) => {
    if (ticked.has(s.id)) return pick([...ticked].filter((id) => id !== s.id))
    const combining = [...ticked].every((id) => !sources.find((x) => x.id === id)?.alone)
    pick(s.alone || !combining ? [s.id] : [...ticked, s.id])
  }

  const start = async () => {
    setState('starting')
    setNote(null)
    const data = await ask({ select: [...ticked], start: true, ...(answer.notice ? { stockNoticeSeen: noticeSeen } : {}) })
    if (!data?.ask) {
      setNote(data?.reason ?? 'The conversion could not be started. Nothing was charged and nothing was sold.')
      if (data?.sources) setAnswer(data)
      setState('ready')
      return
    }
    onStarted?.()
    const handed = writeArrivalIntent({ text: data.ask, from: `/pay/${orderId}`, mcps: askAppSlugs(data.ask) })
    router.push(handed ? ARRIVAL_APP_HREF : `${ARRIVAL_APP_HREF}?prompt=${encodeURIComponent(data.ask)}`)
  }

  const meta = (s: Source) =>
    s.unavailable
      ? 'not usable'
      : `${usd(s.valueUsd)} · ${s.alone ? `covers it · ${s.signatures} signatures, about ${s.minutes} min` : 'covers part'}${s.kind === 'stock' ? ' · sells shares' : ''}`

  return (
    <div className="cko__fund" data-cko-fund={reading ? 'reading' : nothing ? 'none' : (plan?.kind ?? 'none')} data-cko-ways={ways}>
      <p className="cko__fundhead" data-cko-fund-head>
        {nothing
          ? `This wallet holds ${usd(plan?.heldUsd)} of USDC on Base, less than this order needs.`
          : ways === 1
            ? 'One way to pay from this wallet.'
            : `${ways} ways to pay from this wallet. Pick one, or combine the ones that cover part.`}
      </p>
      {nothing ? (
        <p className="cko__fine" data-cko-fund-none>
          Nothing else in this wallet can cover it{usable.length > 0 ? `: what could be converted comes to about ${usd(answer.mostUsd)}, and ${usd(answer.neededUsd)} is needed` : ''}. Nothing was charged. Add USDC on Base to this wallet, or connect another, then press Pay again.
        </p>
      ) : (
        <ul className="cko__sources">
          {direct.map((s) => (
            <li key={s.id} className="cko__source" data-cko-source={s.id} data-cko-source-state={heldCovers ? (ticked.size === 0 ? 'on' : 'off') : 'first'}>
              <label>
                <input type="checkbox" checked={heldCovers ? ticked.size === 0 : true} disabled={!heldCovers || frozen || ticked.size === 0} onChange={() => pick([])} />
                <span className="cko__sourcename">
                  {s.symbol} <em>on {s.chain}</em>
                </span>
                <span className="cko__sourceusd mono">{heldCovers ? `${usd(s.valueUsd)} · covers it · 1 signature, no gas` : `${usd(s.valueUsd)} · used first`}</span>
              </label>
            </li>
          ))}
          {sources.map((s) => (
            <li key={s.id} className="cko__source" data-cko-source={s.id} data-cko-source-state={s.unavailable ? 'unavailable' : ticked.has(s.id) ? 'on' : 'off'}>
              <label>
                <input type="checkbox" checked={ticked.has(s.id)} disabled={!!s.unavailable || frozen} onChange={() => toggle(s)} />
                <span className="cko__sourcename">
                  {s.symbol} <em>on {s.chain}</em>
                </span>
                <span className="cko__sourceheld mono">
                  {units(s.balance)} {s.symbol}
                </span>
                <span className="cko__sourceusd mono">{meta(s)}</span>
              </label>
              {s.unavailable && <p className="cko__sourcewhy">{s.unavailable}</p>}
            </li>
          ))}
        </ul>
      )}

      {/* USDC on Base is the way picked (or nothing else can pay, and a wallet topped up since can still press). */}
      {(plan?.kind === 'direct' || nothing) && children}

      {plan?.kind === 'legs' && (
        <>
          <ol className="cko__legs" data-cko-legs={legs.length}>
            {legs.map((l) => (
              <li key={l.sourceId}>
                {l.kind === 'stock' ? 'Sell' : 'Convert'} {l.amount} {l.symbol} on {l.chain} (about {usd(l.usd)}) into USDC on Base, in your own wallet
              </li>
            ))}
            <li>
              Pay {answer.amountUsdc} USDC to {merchant}
            </li>
          </ol>
          <p className="cko__fine" data-cko-fund-sum>
            Converts about {usd(plan.coveredUsd)} to cover {heldCovers ? 'this order' : `the ${usd(plan.shortUsd)} missing`} plus {buffer} for fees and price moves. What is left over stays in your wallet as USDC. About {plan.signatures} signatures and {plan.minutes} minutes. Starting holds this price for up to 45 minutes from when the order was made.
          </p>
          {answer.notice && (
            <label className="cko__notice" data-cko-stock-notice>
              <input type="checkbox" checked={noticeSeen} onChange={(e) => setNoticeSeen(e.target.checked)} />
              <span>{answer.notice}</span>
            </label>
          )}
          <button type="button" className="btn btn--solid cko__pay" data-cko-fund-start disabled={frozen || (!!answer.notice && !noticeSeen)} onClick={() => void start()}>
            {state === 'starting' ? 'Starting...' : 'Convert and pay'}
          </button>
        </>
      )}
      {plan?.kind === 'short' && !nothing && (
        <p className="cko__note mono" data-cko-fund-short role="status">
          {ticked.size === 0 ? 'Pick a way to pay above.' : `What is picked covers ${usd(plan.coveredUsd)} of the ${usd(plan.targetUsd)} needed (the amount missing plus ${buffer}). Pick more, or add USDC on Base. Nothing was charged.`}
        </p>
      )}
      {note && (
        <p className="cko__note mono" role="status" data-cko-fund-note>
          {note}
        </p>
      )}
    </div>
  )
}
