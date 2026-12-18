'use client'

// Pay with anything you hold (Pantessa Checkout step 3, lib/checkout/funding, 2026-12-18).
//
// The pay page draws this for a wallet that holds less USDC than the order needs. It asks the SERVER what the wallet
// holds and what plan covers the order (POST /api/checkout/orders/<id>/fund): this component sends only the wallet's
// address and which holdings are ticked, and draws what comes back. It computes no amount and writes no sentence.
//
// "Convert and pay" asks the server to start (the order's hold is extended once) and hands the server's own sentence
// to Pantessa's chat, which runs it as one job: each conversion signed in the wallet and delivered to the same wallet,
// then the order's payment as the last step. Nothing is built or sent from here.
import { useCallback, useEffect, useRef, useState } from 'react'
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

export default function FundOrder({ orderId, payer, merchant, onStarted }: { orderId: string; payer: `0x${string}`; merchant: string; onStarted?: () => void }) {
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

  if (state === 'reading') {
    return (
      <p className="cko__fine" data-cko-fund="reading" role="status">
        Reading what this wallet holds...
      </p>
    )
  }
  if (state === 'failed' || !answer) {
    return (
      <p className="cko__note mono" data-cko-fund="failed" role="status">
        {note ?? 'This wallet could not be read just now. Nothing was charged.'}{' '}
        <button type="button" className="cko__link" onClick={() => void read()}>
          Read it again
        </button>
      </p>
    )
  }
  if (answer.available === false) return null

  const plan = answer.plan
  const sources = (answer.sources ?? []).filter((s) => s.kind !== 'direct')
  const ticked = new Set(answer.selected ?? [])
  const usable = sources.filter((s) => !s.unavailable)
  const legs = plan?.kind === 'legs' ? (plan.legs ?? []) : []
  const buffer = answer.buffer ? `${Math.round(answer.buffer.pct * 100)}% (at least ${usd(answer.buffer.minUsd)})` : 'a little'

  const toggle = (id: string) => {
    const next = new Set(ticked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setState('reading')
    void read([...next])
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

  // The wallet holds the USDC: the Pay button above is the whole page.
  if (plan?.kind === 'direct') return <span hidden data-cko-fund="direct" />

  return (
    <div className="cko__fund" data-cko-fund={usable.length === 0 || answer.coverable === false ? 'none' : (plan?.kind ?? 'none')}>
      <p className="cko__fundhead">
        This wallet holds {usd(plan?.heldUsd)} of USDC on Base, less than this order needs. Pay with something else it holds: it is converted into USDC on Base in your own wallet first, then you pay.
      </p>
      {usable.length === 0 || answer.coverable === false ? (
        <p className="cko__fine" data-cko-fund-none>
          Nothing else in this wallet can cover it{usable.length > 0 ? `: what could be converted comes to about ${usd(answer.mostUsd)}, and ${usd(answer.neededUsd)} is needed` : ''}. Nothing was charged. Add USDC on Base to this wallet, or connect another, then press Pay again.
        </p>
      ) : (
        <ul className="cko__sources">
          {sources.map((s) => (
            <li key={s.id} className="cko__source" data-cko-source={s.id} data-cko-source-state={s.unavailable ? 'unavailable' : ticked.has(s.id) ? 'on' : 'off'}>
              <label>
                <input type="checkbox" checked={ticked.has(s.id)} disabled={!!s.unavailable || state === 'starting'} onChange={() => toggle(s.id)} />
                <span className="cko__sourcename">
                  {units(s.balance)} {s.symbol} <em>on {s.chain}</em>
                </span>
                <span className="cko__sourceusd mono">{s.unavailable ? 'not usable' : usd(s.valueUsd)}</span>
              </label>
              {s.unavailable && <p className="cko__sourcewhy">{s.unavailable}</p>}
            </li>
          ))}
        </ul>
      )}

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
            Converts about {usd(plan.coveredUsd)} to cover the {usd(plan.shortUsd)} missing plus {buffer} for fees and price moves. What is left over stays in your wallet as USDC. About {plan.signatures} signatures and {plan.minutes} minutes. Starting holds this price for up to 45 minutes from when the order was made.
          </p>
          {answer.notice && (
            <label className="cko__notice" data-cko-stock-notice>
              <input type="checkbox" checked={noticeSeen} onChange={(e) => setNoticeSeen(e.target.checked)} />
              <span>{answer.notice}</span>
            </label>
          )}
          <button type="button" className="btn btn--solid cko__pay" data-cko-fund-start disabled={state === 'starting' || (!!answer.notice && !noticeSeen)} onClick={() => void start()}>
            {state === 'starting' ? 'Starting...' : 'Convert and pay'}
          </button>
        </>
      )}
      {plan?.kind === 'short' && usable.length > 0 && answer.coverable !== false && (
        <p className="cko__note mono" data-cko-fund-short role="status">
          {ticked.size === 0 ? 'Tick what you want to pay with.' : `What is ticked covers ${usd(plan.coveredUsd)} of the ${usd(plan.targetUsd)} needed (the amount missing plus ${buffer}). Tick more, or add USDC on Base. Nothing was charged.`}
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
