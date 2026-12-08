'use client'

// THE DIAL — the paper run's desk (2026-12-08, prototype). A form (the coins,
// the phase, the limits) and what fixed rules would have done with it on past
// prices. It asks /api/dial/replay and draws the answer. It never asks for a
// wallet: nothing here can place an order.

import { useCallback, useEffect, useRef, useState } from 'react'
import DialCoinbase from '@/components/dial/DialCoinbase'
import { DIAL_PHASES, DIAL_PRESETS, fmtPx, type DialDay, type DialFill, type DialLimits, type DialOrder, type DialPhase, type DialPreset, type DialStart } from '@/lib/dial'

export interface DialFormState {
  coins: string
  phase: DialPhase
  usd: string
  start: DialStart
  maxCoin: string
  turnover: string
  fee: string
  brake: string
  days: number
}

interface ReplayOk {
  ok: true
  phase: DialPhase
  preset: DialPreset
  coins: string[]
  feeds: Record<string, string>
  limits: DialLimits
  days: number
  share: number
  last: Record<string, number>
  replay: {
    days: DialDay[]
    fills: DialFill[]
    resting: DialOrder[]
    stats: {
      startUsd: number
      dialUsd: number
      aloneUsd: number
      basketUsd: number
      feesUsd: number
      tradedUsd: number
      buys: number
      sells: number
      lapsed: number
      dialDrawdown: number
      aloneDrawdown: number
      basketDrawdown: number
      brakedAt: number | null
    }
  }
}
interface ReplayRefused {
  ok: false
  refusal: string
  retry?: boolean
}
type ReplayAnswer = ReplayOk | ReplayRefused

const WINDOWS = [30, 90, 180, 365]

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dayYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`
const signedPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

function queryOf(f: DialFormState): string {
  const q = new URLSearchParams({ coins: f.coins, phase: f.phase, usd: f.usd, start: f.start, maxCoin: f.maxCoin, turnover: f.turnover, fee: f.fee, brake: f.brake, days: String(f.days) })
  return q.toString()
}

export default function DialDesk({ initial }: { initial: DialFormState }) {
  const [form, setForm] = useState<DialFormState>(initial)
  const [answer, setAnswer] = useState<ReplayAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const run = useCallback(async (f: DialFormState) => {
    const mine = ++seq.current
    setBusy(true)
    try {
      const res = await fetch(`/api/dial/replay?${queryOf(f)}`, { cache: 'no-store' })
      const body = (await res.json()) as ReplayAnswer
      if (mine === seq.current) setAnswer(body)
    } catch {
      if (mine === seq.current) setAnswer({ ok: false, refusal: 'The paper run did not answer. Try again in a moment.', retry: true })
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }, [])

  // The page opens on an answer, not on an empty desk.
  useEffect(() => {
    void run(initial)
  }, [run, initial])

  const set = <K extends keyof DialFormState>(k: K, v: DialFormState[K]) => setForm((f) => ({ ...f, [k]: v }))
  // A phase or a window is a whole answer on its own: pressing one runs it.
  const setAndRun = <K extends keyof DialFormState>(k: K, v: DialFormState[K]) => {
    const next = { ...form, [k]: v }
    setForm(next)
    void run(next)
  }
  const preset = DIAL_PRESETS[form.phase]

  return (
    <>
      <form
        className="dial-form"
        data-dial="form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(form)
        }}
      >
        <div className="dial-field">
          <label className="dial-label" htmlFor="dial-coins">Coins to move between</label>
          <input id="dial-coins" className="dial-input dial-input--coins" value={form.coins} onChange={(e) => set('coins', e.target.value)} placeholder="NEAR, UNI, ETH" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          <span className="dial-hint">Two to five, separated by commas. Pick coins you think move together.</span>
        </div>

        <div className="dial-field">
          <span className="dial-label" id="dial-phase-label">Which phase do you think this is?</span>
          <div className="dial-phases" role="group" aria-labelledby="dial-phase-label">
            {DIAL_PHASES.map((p) => (
              <button key={p} type="button" className="dial-phase" aria-pressed={form.phase === p} data-phase={p} onClick={() => setAndRun('phase', p)}>
                {DIAL_PRESETS[p].label}
                <small>{Math.round(DIAL_PRESETS[p].cash * 100)}% cash</small>
              </button>
            ))}
          </div>
          <p className="dial-does" data-dial="does">{preset.does}</p>
        </div>

        <div className="dial-row dial-row--2">
          <div className="dial-field">
            <label className="dial-label" htmlFor="dial-usd">Wallet</label>
            <div className="dial-unit dial-unit--lead">
              <input id="dial-usd" className="dial-input" inputMode="decimal" value={form.usd} onChange={(e) => set('usd', e.target.value)} />
              <span>$</span>
            </div>
          </div>
          <div className="dial-field">
            <span className="dial-label" id="dial-start-label">It starts as</span>
            <div className="dial-seg" role="group" aria-labelledby="dial-start-label">
              <button type="button" aria-pressed={form.start === 'cash'} onClick={() => setAndRun('start', 'cash')}>All cash</button>
              <button type="button" aria-pressed={form.start === 'basket'} onClick={() => setAndRun('start', 'basket')}>Already in the coins</button>
            </div>
          </div>
        </div>

        <div className="dial-row dial-row--4">
          <div className="dial-field">
            <label className="dial-label" htmlFor="dial-maxcoin">Most in one coin</label>
            <div className="dial-unit">
              <input id="dial-maxcoin" className="dial-input" inputMode="decimal" value={form.maxCoin} onChange={(e) => set('maxCoin', e.target.value)} />
              <span>%</span>
            </div>
          </div>
          <div className="dial-field">
            <label className="dial-label" htmlFor="dial-turnover">Most on order in a day</label>
            <div className="dial-unit">
              <input id="dial-turnover" className="dial-input" inputMode="decimal" value={form.turnover} onChange={(e) => set('turnover', e.target.value)} />
              <span>%</span>
            </div>
          </div>
          <div className="dial-field">
            <label className="dial-label" htmlFor="dial-fee">Your venue&apos;s fee per fill</label>
            <div className="dial-unit">
              <input id="dial-fee" className="dial-input" inputMode="decimal" value={form.fee} onChange={(e) => set('fee', e.target.value)} />
              <span>%</span>
            </div>
          </div>
          <div className="dial-field">
            <label className="dial-label" htmlFor="dial-brake">Stop if down from the peak</label>
            <div className="dial-unit">
              <input id="dial-brake" className="dial-input" inputMode="decimal" value={form.brake} onChange={(e) => set('brake', e.target.value)} />
              <span>%</span>
            </div>
          </div>
        </div>

        <div className="dial-field">
          <span className="dial-label" id="dial-days-label">Replay the last</span>
          <div className="dial-seg" role="group" aria-labelledby="dial-days-label">
            {WINDOWS.map((d) => (
              <button key={d} type="button" aria-pressed={form.days === d} onClick={() => setAndRun('days', d)}>
                {d} days
              </button>
            ))}
          </div>
        </div>

        <div className="dial-foot">
          <button type="submit" className="dial-run" disabled={busy} data-dial="run">
            {busy ? 'Running the rules' : 'Run the rules'}
          </button>
          <p className="dial-paper">Paper only. This replays fixed rules on past prices. It places no orders and needs no wallet.</p>
        </div>
      </form>

      <DialCoinbase form={{ coins: form.coins, phase: form.phase, maxCoin: form.maxCoin, turnover: form.turnover, fee: form.fee }} />

      <div aria-live="polite" data-dial="answer" data-state={answer === null ? 'waiting' : answer.ok ? 'ok' : 'refused'}>
        {answer === null ? <div className="pg__board dial-wait">Running the rules on past prices.</div> : answer.ok ? <Answer a={answer} /> : <p className="dial-refusal" data-dial="refusal">{answer.refusal}</p>}
      </div>
    </>
  )
}

function Answer({ a }: { a: ReplayOk }) {
  const s = a.replay.stats
  const label = a.preset.label
  const aloneName = a.limits.start === 'cash' ? 'Left in cash' : 'Held as it was'
  const vsStart = (v: number) => v / s.startUsd - 1
  const sameAsBasket = a.limits.start === 'basket'
  const recent = [...a.replay.fills].reverse().slice(0, 40)
  const nothingWhy = !a.preset.buys && a.limits.start === 'cash' ? `${label} does not buy, and a wallet that is all cash has nothing to sell.` : `Every coin is within two points of its share, or ${label} does not place that side.`

  return (
    <>
      <p className="dial-say" data-dial="say">
        Over the last {a.days} days, with the dial held on {label}, the rules ended at <strong>{usd0.format(s.dialUsd)}</strong> from <strong>{usd0.format(s.startUsd)}</strong>.{' '}
        {sameAsBasket ? (
          <>The same coins held and never traded ended at <strong>{usd0.format(s.basketUsd)}</strong>.</>
        ) : (
          <>
            The same dollars left in cash are still <strong>{usd0.format(s.aloneUsd)}</strong>. Split evenly across {list(a.coins)} on day one and never traded, they ended at <strong>{usd0.format(s.basketUsd)}</strong>.
          </>
        )}
      </p>
      {s.brakedAt !== null && (
        <p className="dial-brake" data-dial="brake">
          The stop tripped on {dayYear.format(new Date(s.brakedAt * 1000))}: the wallet was {pct1(a.limits.brake)} under its peak. The rules placed nothing after that day.
        </p>
      )}

      <div className="pg__tiles">
        <Tile k="The dial" v={usd0.format(s.dialUsd)} delta={vsStart(s.dialUsd)} />
        <Tile k="Even split, held" v={usd0.format(s.basketUsd)} delta={vsStart(s.basketUsd)} />
        {!sameAsBasket && <Tile k={aloneName} v={usd0.format(s.aloneUsd)} delta={vsStart(s.aloneUsd)} />}
        <Tile k="Fees paid" v={usd2.format(s.feesUsd)} note={`on ${usd0.format(s.tradedUsd)} traded`} />
        <Tile k="Orders filled" v={String(s.buys + s.sells)} note={`${s.buys} buys, ${s.sells} sells, ${s.lapsed} never reached`} />
        <Tile k="Deepest drop" v={pct1(s.dialDrawdown)} note={`even split: ${pct1(s.basketDrawdown)}`} />
      </div>

      <section className="pg__sec" style={{ marginBottom: 18 }}>
        <div className="pg__sec-head">
          <h2 className="pg__sec-title">The wallet, day by day</h2>
          <span className="pg__sec-note">Daily closes, {a.days} days</span>
        </div>
        <div className="pg__chart dial-chart">
          <Lines days={a.replay.days} showAlone={!sameAsBasket} />
          <div className="dial-key">
            <span><i data-line="dial" />The dial on {label}</span>
            <span><i data-line="basket" />Even split, held</span>
            {!sameAsBasket && <span><i data-line="alone" />{aloneName}</span>}
          </div>
        </div>
      </section>

      <div className="pg__grid pg__grid--2">
        <section className="pg__sec">
          <div className="pg__sec-head">
            <h2 className="pg__sec-title">What it would rest tonight</h2>
            <span className="pg__sec-note">From where the replay ends</span>
          </div>
          <div className="pg__board" data-dial="resting">
            {a.replay.resting.length === 0 ? (
              <div className="pg__empty">{s.brakedAt !== null ? 'Nothing. The stop tripped, so the rules wait for you.' : `Nothing. ${nothingWhy}`}</div>
            ) : (
              a.replay.resting.map((o) => (
                <div className="dial-orow" key={`${o.side}-${o.coin}`}>
                  <span className="dial-side" data-side={o.side}>{o.side}</span>
                  <div>
                    <div className="dial-omain">{o.coin} <span>at ${fmtPx(o.limit)}</span></div>
                    <div className="dial-owhy">{o.why}</div>
                  </div>
                  <div className="dial-onum">{usd0.format(o.usd)}<small>last ${fmtPx(a.last[o.coin] ?? 0)}</small></div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="pg__sec">
          <div className="pg__sec-head">
            <h2 className="pg__sec-title">What filled</h2>
            <span className="pg__sec-note">{a.replay.fills.length === 0 ? 'No fills' : `Newest first${a.replay.fills.length > recent.length ? `, ${recent.length} of ${a.replay.fills.length}` : ''}`}</span>
          </div>
          <div className="pg__board" data-dial="fills">
            {recent.length === 0 ? (
              <div className="pg__empty">No order filled in this window. {nothingWhy}</div>
            ) : (
              recent.map((f, i) => (
                <div className="dial-orow" key={`${f.t}-${f.coin}-${f.side}-${i}`}>
                  <span className="dial-side" data-side={f.side}>{f.side}</span>
                  <div>
                    <div className="dial-omain">{f.coin} <span>at ${fmtPx(f.price)}</span></div>
                    <div className="dial-owhy">{day.format(new Date(f.t * 1000))}</div>
                  </div>
                  <div className="dial-onum">{usd0.format(f.usd)}<small>fee {usd2.format(f.feeUsd)}</small></div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <ul className="dial-notes" data-dial="notes">
        <li>An order placed after a day&apos;s close can fill only the next day, and only if that day traded through its price. An order that is not reached lapses that night.</li>
        <li>One phase is held for the whole window. A person would turn the dial as the market changes, so read this as how a setting behaves, not as a record.</li>
        <li>Each coin aims at {pct1(a.share)} of the wallet in {label}. The fee is the one you typed; Pantessa&apos;s own fee is not counted.</li>
        <li>Past prices say nothing about the next ones. This is not advice to buy or sell anything.</li>
        <li>Daily bars: {a.coins.map((c) => `${c} from ${a.feeds[c]}`).join(', ')}.</li>
      </ul>
    </>
  )
}

function Tile({ k, v, delta, note }: { k: string; v: string; delta?: number; note?: string }) {
  return (
    <div className="pg__tile">
      <div className="pg__tile-k">{k}</div>
      <div className="pg__tile-v">{v}</div>
      <div className="pg__tile-n">
        {delta !== undefined && <span className={`pg__delta ${delta > 0.00005 ? 'pg__delta--up' : delta < -0.00005 ? 'pg__delta--down' : ''}`}>{signedPct(delta)}</span>}
        {delta !== undefined && <span>from the start</span>}
        {note && <span>{note}</span>}
      </div>
    </div>
  )
}

function Lines({ days, showAlone }: { days: DialDay[]; showAlone: boolean }) {
  const W = 720
  const H = 230
  const pad = { l: 8, r: 8, t: 14, b: 22 }
  if (days.length < 2) return null
  const series = [days.map((d) => d.basket), ...(showAlone ? [days.map((d) => d.alone)] : []), days.map((d) => d.dial)]
  let lo = Math.min(...series.flat())
  let hi = Math.max(...series.flat())
  if (hi - lo < 1) {
    lo -= 1
    hi += 1
  }
  const span = hi - lo
  lo -= span * 0.06
  hi += span * 0.06
  const x = (i: number) => pad.l + (i / (days.length - 1)) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const path = (vals: number[]) => vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const start = days[0].dial
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The wallet's value each day: run by the dial, split evenly and held, and left alone.">
      <line x1={pad.l} x2={W - pad.r} y1={y(start)} y2={y(start)} stroke="var(--line)" strokeWidth="1" />
      <path d={path(days.map((d) => d.basket))} fill="none" stroke="var(--muted-2)" strokeWidth="1.5" />
      {showAlone && <path d={path(days.map((d) => d.alone))} fill="none" stroke="var(--muted-2)" strokeWidth="1.5" strokeDasharray="5 5" />}
      <path d={path(days.map((d) => d.dial))} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" />
      <text x={pad.l} y={H - 6}>{dayYear.format(new Date(days[0].t * 1000))}</text>
      <text x={W - pad.r} y={H - 6} textAnchor="end">{dayYear.format(new Date(days[days.length - 1].t * 1000))}</text>
      <text x={pad.l} y={10}>top of chart {usd0.format(hi)}</text>
      <text x={W - pad.r} y={10} textAnchor="end">bottom {usd0.format(lo)}</text>
    </svg>
  )
}
