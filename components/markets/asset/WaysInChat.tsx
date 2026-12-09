'use client'

// The Ways picture inside a chat turn (2026-12-09). Nate, looking at an
// intent link (/i/<slug>) whose buy needed money from another chain: "is it
// possible to add this animation and actions in the links", then "can we also
// add the credit card option as a part of the options for both paths".
//
// The funding layer's question ("Fund it from another chain?") is the same
// choice the asset page's picture draws. When the clarify carries `ways`
// (lib/clarify: the symbol and the size, set by the funding layer alone) the
// chat draws that picture here, for the connected wallet, above one button:
//
//   · the chains and balances are the wallet's own read (ways-data, the same
//     two GETs the asset page makes), the plan is ways-plan's;
//   · the SIZE IS THE TURN'S: no presets, no box. A link's reader signs what
//     the link says;
//   · a press in the picture only chooses; the one button sends. It sends the
//     clarify's OWN option for that chain when it has one (the server's fresh
//     answer for this turn), else the plan row's own sentence. Both are the
//     chip-send contract: a sentence the funding layer reads;
//   · the card is one more place on the ring and its own way in;
//   · on a link the fee line is the link's tier, the one the builders charge.
//
// It never stands between the visitor and the answer: until the wallet's read
// lands, or when no chain can pay as read, the plain option list (`fallback`)
// is what shows.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ClarifyOption } from '@/lib/clarify'
import { canSellAsk } from '@/lib/sell-gate'
import { canFill } from '@/lib/tradability'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useHeld } from '@/lib/use-held'
import { useTradable } from '@/lib/use-tradable'
import { useWaysData } from './ways-data'
import { CARD_NODE_KEY, WAY_MODE_LABEL, wayModes, wayPlan, type WayMode } from './ways-plan'
import { optionForPlan, optionsBesidePicture } from './ways-chat-rules'
import WaysRadar from './ways-radar'
import '@/components/sleek/sleek.css'
import './ways-to-act.css'

/** How long the option list is held back for the wallet's read, ms. */
export const WAYS_IN_CHAT_WAIT_MS = 6000
const SWEEP_S = 1.5
export default function WaysInChat({
  symbol,
  usd,
  options,
  onPick,
  disabled,
  linkFeePct,
  fallback,
}: {
  symbol: string
  usd: number
  options: readonly ClarifyOption[]
  onPick: (resume: string) => void
  disabled?: boolean
  /** On an intent link: the link tier's fee, as copy ("0.50%"). */
  linkFeePct?: string
  /** The plain option list. */
  fallback: ReactNode
}) {
  const sym = symbol.toUpperCase()
  const { data, wallet, address } = useWaysData(sym, usd, null, 0)
  const held = useHeld()
  const tradable = useTradable()
  const buyShut = !canFill(tradable[sym], 'buy')
  const routes = useMemo(
    () => (data?.routes ?? []).filter((r) => canSellAsk(r.ask, held) && canTradeAsk(r.ask, tradable) && !(buyShut && r.kind === 'fund')),
    [data, held, tradable, buyShut],
  )
  const modes = useMemo(() => wayModes(routes).filter((m): m is WayMode => m === 'market' || m === 'card'), [routes])
  const [mode, setMode] = useState<WayMode>('market')
  const [pick, setPick] = useState<string | null>(null)
  const market = useMemo(() => wayPlan('market', sym, usd, routes, buyShut ? { kind: 'none' } : wallet, pick), [sym, usd, routes, wallet, buyShut, pick])
  const card = useMemo(() => (modes.includes('card') ? wayPlan('card', sym, usd, routes, wallet) : null), [modes, sym, usd, routes, wallet])
  const plan = mode === 'card' && card ? card : market

  // The list is held back only while the read is on its way, and never for long.
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), WAYS_IN_CHAT_WAIT_MS)
    return () => clearTimeout(t)
  }, [])
  const reading = !waited && !!address && (!data || wallet.kind === 'pending')
  // The picture answers the question only when one of this wallet's chains can pay as read.
  const usable = !!market && market.canPay && wallet.kind === 'read'

  const [pickedIn, setPickedIn] = useState<string | null>(null)
  const playKey = `${mode}|${address ?? ''}|${usd}|${usable ? 1 : 0}`
  const quick = pickedIn === playKey
  const pickNode = (key: string) => {
    if (key === CARD_NODE_KEY) {
      if (card) setMode('card')
      return
    }
    setPick(key)
    setPickedIn(playKey)
  }

  if (!usable || !plan) {
    if (!reading) return <>{fallback}</>
    return (
      <div data-clarify data-ways-chat="reading" className="mt-3 pt-3 border-t border-[var(--line)]">
        <section className="wta wta--chat wta--wait" aria-busy="true" aria-label={`Ways to buy ${sym}`}>
          <div className="wta__picture">
            <WaysRadar symbol={sym} nodes={[]} path={[]} canPay={false} playKey="reading" sweep={SWEEP_S} />
            <p className="wta__status sk-label" aria-live="polite">
              READING YOUR WALLET
            </p>
          </div>
        </section>
      </div>
    )
  }

  const own = optionForPlan(plan, options)
  const ask = own?.resume ?? plan.primary?.ask ?? null
  const facts = plan.facts.map((f) => (linkFeePct && f.k === 'Pantessa fee' && /\d/.test(f.v) ? { k: 'Fee on this link', v: linkFeePct } : f))
  const beside = optionsBesidePicture(options)
  const out = plan.facts[0]?.k === 'You get' ? plan.facts[0].v.replace(/^about /, '≈ ').replace(/ on [A-Z][A-Za-z ]+$/, '') : null

  return (
    <div data-clarify data-ways-chat={plan.mode} className="mt-3 pt-3 border-t border-[var(--line)]">
      <section
        className={`wta wta--chat wta--play ${quick ? 'wta--quick' : ''}`}
        aria-label={`Ways to buy ${sym}`}
        data-mode={plan.mode}
        data-lead={plan.path[0]}
        style={{ ['--wta-sweep' as string]: `${SWEEP_S}s` }}
      >
        <div className="wta__grid">
          <div className="wta__head">
            <h3 className="wta__headline sk-display">{plan.headline}</h3>
          </div>

          <div className="wta__picture">
            <WaysRadar symbol={sym} nodes={plan.nodes} path={plan.path} canPay={plan.canPay} out={out && /\d/.test(out) && out.length <= 20 ? out : null} playKey={playKey} sweep={SWEEP_S} onPick={disabled ? undefined : pickNode} quick={quick} />
            <p className="wta__status sk-label" aria-live="polite">
              {plan.status}
            </p>
          </div>

          <div className="wta__decide">
            <p className="wta__sentence">{plan.sentence}</p>

            <dl className="wta__facts">
              {facts.map((f) => (
                <div key={f.k}>
                  <dt className="sk-label">{f.k}</dt>
                  <dd className="sk-num">{f.v}</dd>
                </div>
              ))}
            </dl>

            {ask && plan.primary && (
              <div className="wta__acts">
                <button type="button" data-clarify-option data-ask={ask} className="sk-btn sk-btn--buy wta__go" title={ask} disabled={disabled} onClick={() => onPick(ask)}>
                  {plan.primary.label}
                </button>
              </div>
            )}

            {modes.length > 1 && (
              <div className="sk-seg wta__modes" role="group" aria-label="Way to pay">
                {modes.map((m) => (
                  <button key={m} type="button" aria-pressed={m === plan.mode} onClick={() => setMode(m)}>
                    {m === 'market' ? 'My wallet' : WAY_MODE_LABEL[m]}
                  </button>
                ))}
              </div>
            )}

            <div className="wta__rest">
              <span className="sk-label wta__rest-label">We do the rest</span>
              <ol className="wta__steps" key={playKey}>
                {plan.steps.map((s, i) => (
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

        {beside.length > 0 && (
          <div className="wta-chat__beside">
            {beside.map((o) => (
              <button key={o.resume} type="button" data-clarify-option className="wta__sell wta-chat__other" disabled={disabled} onClick={() => onPick(o.resume)}>
                {o.label}
              </button>
            ))}
          </div>
        )}
        <p className="wta__foot">Estimates from live quotes. Every build is quoted again and checked before your wallet signs. Not advice.</p>
      </section>
    </div>
  )
}
