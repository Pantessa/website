'use client'

// Every way to act on this symbol, as ONE picture and ONE decision (squad
// asset-page, lane `ways`, 2026-12-08). Nate, looking at the ten-row table on
// /t/BTC: "the many routes to buy on other chains is overwhelming, can we make
// a nice animation showing the different options the user has to purchase,
// maybe something like the scan we have ... but make sure the numbers are real
// for the user's options like in the video we just did."
//
//   · the picture: the asset in the centre, the places the money could come
//     from around it (ways-radar). A connected wallet sees its own chains and
//     balances and which one can pay; nobody connected sees only what is true
//     for anyone: where it trades and the live quote each place gave;
//   · the decision: the best way in for this visitor at this size, in words,
//     with one button, and a quiet choice of the other ways (ways-plan);
//   · the other places in the picture are buttons (Nate, 2026-12-08: "make the
//     other options clickable, so if they click Ethereum, it works from that
//     point"): press a chain that can pay and the sentence, the numbers and
//     the button are that chain's own. The choice is remembered per way in;
//   · everything else: "All routes" opens the full route table, unchanged.
//
// Every number comes from GET /api/markets/routes or /routes/funding
// (ways-data). Every button sends a row's own sentence through `onAsk`, the
// page's act door (the chip-send contract): nothing here opens a wallet or
// builds a transaction. A sell shows only for a holder (lib/sell-gate) and a
// venue only where it can fill (lib/trade-venue-gate), the route table's rules.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import RouteTable from '@/components/markets/slots/RouteTable'
import type { ChartPair } from '@/lib/charts'
import { followOrderSize, orderSizeOf, ROUTE_USD_PRESETS, routeSizeView, useOrderSize } from '@/lib/order-size'
import { canSellAsk } from '@/lib/sell-gate'
import { DEFAULT_ROUTE_USD } from '@/lib/symbol-venues'
import { canFill, noVenueNote } from '@/lib/tradability'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useHeld } from '@/lib/use-held'
import { useTradable } from '@/lib/use-tradable'
import { useWaysData } from './ways-data'
import { CARD_NODE_KEY, WAY_MODE_LABEL, wayModes, wayPlan, type WayAct, type WayMode } from './ways-plan'
import WaysRadar from './ways-radar'
import '@/components/sleek/sleek.css'
import './ways-to-act.css'

export type WaysToActProps = {
  symbol: string
  pair: ChartPair
  /** The page's act door: a sentence a native parser reads. */
  onAsk: (ask: string) => void
  /** The chart's last close. */
  last?: number | null
}

/** The picture's own line under the asset: the plan's first fact when it is an amount out, short enough to sit there. */
function radarOut(fact: { k: string; v: string } | undefined): string | null {
  if (!fact || fact.k !== 'You get') return null
  const v = fact.v.replace(/^about /, '≈ ').replace(/ on [A-Z][A-Za-z ]+$/, '').replace(/ \(at-or-better\)$/, '')
  return /\d/.test(v) && v.length <= 20 ? v : null
}

/** What holds the rows' places before the first quotes land (no number is shown until one is real). */
const WAITING_FACTS = [
  { k: 'You get', v: '…' },
  { k: 'Pantessa fee', v: '…' },
  { k: 'Fills on', v: '…' },
]
const WAITING_STEPS = [
  { label: 'Scan', done: false },
  { label: 'Route', done: false },
  { label: 'Swap', done: false },
]

/** The sweep's length, seconds (the film's arm meets a chain every second beat; the page is quicker). */
const SWEEP_S = 1.5

export default function WaysToAct({ symbol, pair, onAsk, last }: WaysToActProps) {
  const sym = pair.symbol
  // ── One size for the page (lib/order-size): follow the ticket, publish our own ──
  const sizeId = useId()
  const setSize = useOrderSize((s) => s.setSize)
  const sharedSize = useOrderSize((s) => s.size)
  const followed = followOrderSize(sharedSize, sym, sizeId)
  const [amount, setAmount] = useState<number>(() => (followed ? (routeSizeView(followed.usd).preset ?? DEFAULT_ROUTE_USD) : DEFAULT_ROUTE_USD))
  const [custom, setCustom] = useState(() => (followed ? routeSizeView(followed.usd).custom : ''))
  useEffect(() => {
    if (!followed) return
    const live = followOrderSize(useOrderSize.getState().size, sym, sizeId) ?? followed
    const view = routeSizeView(live.usd)
    setCustom(view.custom)
    if (view.preset != null) setAmount(view.preset)
  }, [followed, sym, sizeId])
  const publishSize = (usd: number) => {
    const next = orderSizeOf(sym, usd, null, sizeId)
    if (next) setSize(next)
  }
  const usd = custom.trim() ? Math.max(1, Math.floor(Number(custom) || 0)) : amount

  const { data, state, wallet, address, preview } = useWaysData(sym, usd, last ?? null, custom.trim() ? 450 : 0)

  // ── The rows this wallet can act on (the route table's own gates) ──
  const held = useHeld()
  const tradable = useTradable()
  const buyShut = !canFill(tradable[sym.toUpperCase()], 'buy')
  const shutSides = useMemo(() => (['buy', 'sell'] as const).filter((side) => !canFill(tradable[sym.toUpperCase()], side)), [tradable, sym])
  const routes = useMemo(
    () => (data?.routes ?? []).filter((r) => canSellAsk(r.ask, held) && canTradeAsk(r.ask, tradable) && !(buyShut && r.kind === 'fund')),
    [data, held, tradable, buyShut],
  )
  const modes = useMemo(() => wayModes(routes), [routes])
  const [picked, setPicked] = useState<WayMode | null>(null)
  const mode = picked && modes.includes(picked) ? picked : (modes[0] ?? null)
  // ── The place the visitor pressed in the picture, per way in, for this symbol only ──
  const [picks, setPicks] = useState<{ sym: string; by: Partial<Record<WayMode, string>> }>({ sym, by: {} })
  const pick = mode && picks.sym === sym ? (picks.by[mode] ?? null) : null
  // A buy nothing can fill has no funding story either: the wallet's side is left out.
  const plan = useMemo(() => (mode ? wayPlan(mode, sym, usd, routes, buyShut ? { kind: 'none' } : wallet, pick) : null), [mode, sym, usd, routes, wallet, buyShut, pick])
  const notes = shutSides.length > 0 ? [noVenueNote(sym, shutSides)] : []

  // ── Motion: the sweep plays once when the section is seen, and again when the story changes ──
  const ref = useRef<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    setMounted(true)
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { threshold: 0.3 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  // The story's identity: the way in, and the answer it was drawn from (the wallet's read for this size, else
  // the quotes for this size). A 30s re-quote or the best chain trading places redraws without replaying.
  const playKey = `${mode}|${wallet.kind === 'read' ? `w:${address}:${wallet.body.amountUsd}` : `q:${wallet.kind}:${data?.amountUsd ?? ''}`}|${plan ? 1 : 0}`
  // A press in the picture is the same story from another place: nothing replays. The line is drawn again
  // from the pressed node at once (`wta--quick`), until the story itself changes and the sweep runs again.
  const [pickedIn, setPickedIn] = useState<string | null>(null)
  const quick = pickedIn === playKey
  const pickNode = (key: string) => {
    if (!mode) return
    // The card is a way in of its own, not a chain to start from: its press opens the Card picture.
    if (key === CARD_NODE_KEY) {
      if (modes.includes('card')) setPicked('card')
      return
    }
    setPicks((p) => ({ sym, by: { ...(p.sym === sym ? p.by : {}), [mode]: key } }))
    setPickedIn(playKey)
  }

  const [all, setAll] = useState(false)
  const perpOnly = pair.source === 'hyperliquid'
  const oneWay = perpOnly || pair.source === 'robinhood'
  const headline = plan?.headline ?? (perpOnly ? `Long or short $${usd} of ${sym}` : `Buy $${usd} of ${sym}`)
  const send = (a: WayAct) => onAsk(a.ask)
  const actButton = (a: WayAct, cls: string) => (
    <button key={a.route} type="button" className={`sk-btn ${cls}`} title={a.ask} data-ask={a.ask} data-route={a.route} data-side={a.side} onClick={() => send(a)}>
      {a.label}
    </button>
  )
  const twoSided = plan?.mode === 'perp' && !!plan.primary && !!plan.secondary

  return (
    <section
      ref={ref}
      className={`wta ${mounted ? (seen ? 'wta--play' : 'wta--wait') : ''} ${quick ? 'wta--quick' : ''}`}
      aria-label={`Ways to act on ${symbol}`}
      data-state={state}
      data-mode={mode ?? undefined}
      data-lead={plan?.path[0]}
      data-wallet={wallet.kind}
      data-fund-state={wallet.kind === 'read' ? wallet.body.state : undefined}
      style={{ ['--wta-sweep' as string]: `${SWEEP_S}s` }}
    >
      <div className="wta__grid">
        <div className="wta__head">
          <h2 className="wta__headline asp-h sk-display">{headline}</h2>

          <div className="wta__sizes" role="group" aria-label="Order size">
            {ROUTE_USD_PRESETS.map((a) => (
              <button
                key={a}
                type="button"
                className="wta-size sk-num"
                aria-pressed={!custom.trim() && amount === a}
                onClick={() => {
                  setCustom('')
                  setAmount(a)
                  publishSize(a)
                }}
              >
                ${a}
              </button>
            ))}
            <label className="wta-size wta-size--custom sk-num">
              <span aria-hidden="true">$</span>
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="other"
                value={custom}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9]/g, '')
                  setCustom(v)
                  if (v) publishSize(Math.floor(Number(v)))
                }}
                aria-label="Another order size in dollars"
              />
            </label>
          </div>
        </div>

        <div className="wta__picture">
          <WaysRadar symbol={sym} nodes={plan?.nodes ?? []} path={plan?.path ?? []} canPay={plan?.canPay ?? false} out={radarOut(plan?.facts[0])} playKey={playKey} sweep={SWEEP_S} onPick={pickNode} quick={quick} />
          <p className="wta__status sk-label" aria-live="polite">
            {plan?.status ?? (state === 'error' ? 'THE QUOTES DID NOT ANSWER' : 'READING THE LIVE QUOTES')}
            {preview && address ? ` · DEV PREVIEW ${address.slice(0, 6)}…${address.slice(-4)}` : ''}
          </p>
        </div>

        <div className="wta__decide">
          <p className="wta__sentence">
            {plan
              ? plan.sentence
              : state === 'error'
                ? 'The venue quotes did not answer. All routes still lists every way, and every build is quoted again before you sign.'
                : data && modes.length === 0
                  ? (notes[0] ?? 'No venue can fill this market right now.')
                  : 'Reading the live quotes for this size.'}
          </p>

          <dl className="wta__facts" aria-busy={plan ? undefined : true}>
            {(plan?.facts ?? WAITING_FACTS).map((f) => (
              <div key={f.k}>
                <dt className="sk-label">{f.k}</dt>
                <dd className="sk-num">{f.v}</dd>
              </div>
            ))}
          </dl>

          <div className={`wta__acts ${twoSided ? 'wta__acts--two' : ''}`}>
            {plan?.primary ? (
              actButton(plan.primary, plan.primaryQuiet ? 'sk-btn--quiet wta__go' : 'sk-btn--buy wta__go')
            ) : (
              // The button's place, held until the first quotes land.
              !data && state !== 'error' && <span className="sk-btn sk-btn--quiet wta__go wta__go--ghost" aria-hidden="true" />
            )}
            {plan?.secondary && actButton(plan.secondary, twoSided ? 'sk-btn--sell wta__go' : 'wta__sell')}
          </div>

          {modes.length > 1 ? (
            <div className="sk-seg wta__modes" role="group" aria-label="Way in">
              {modes.map((m) => (
                <button key={m} type="button" aria-pressed={m === mode} onClick={() => setPicked(m)}>
                  {WAY_MODE_LABEL[m]}
                </button>
              ))}
            </div>
          ) : (
            // A coin usually has more than one way in: hold the row until the quotes say.
            !data && !oneWay && <div className="wta__modes wta__modes--hold" aria-hidden="true" />
          )}

          <div className="wta__rest">
            <span className="sk-label wta__rest-label">We do the rest</span>
            <ol className="wta__steps" key={playKey}>
              {(plan?.steps ?? WAITING_STEPS).map((s, i) => (
                <li key={s.label} className="wta-step" data-done={s.done ? '1' : undefined} style={{ ['--wta-i' as string]: i }}>
                  <span className="wta-step__bar" aria-hidden="true">
                    <span className="wta-step__fill" />
                  </span>
                  <span className="wta-step__label sk-num">
                    {s.label}
                    {s.done ? ' ✓' : ''}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      {notes.length > 0 && plan && (
        <ul className="wta__notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <div className="wta__more">
        <button type="button" className="wta__all" aria-expanded={all} aria-controls={`${sizeId}-all`} onClick={() => setAll((v) => !v)} data-routes-all="">
          {all ? 'Hide all routes' : routes.length > 1 ? `All ${routes.length} routes` : 'All routes'}
          <span aria-hidden="true" className="wta__all-mark">
            {all ? '−' : '+'}
          </span>
        </button>
        <p className="wta__foot">Estimates from live quotes. Every build is quoted again and checked before your wallet signs. Not advice.</p>
      </div>
      {all && (
        <div className="wta__table" id={`${sizeId}-all`}>
          <RouteTable symbol={symbol} pair={pair} onAsk={onAsk} last={last ?? null} />
        </div>
      )}
    </section>
  )
}
