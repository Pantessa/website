// THE PICTURE OF ONE PAYMENT (the hero's animation), from a shop's own button to PAID.
//
// Seven beats, each on the screen of whoever acts in it, and under them a board of who does what (the shop, the
// buyer, Pantessa) that ticks as the payment moves. Pantessa's column is the longest on purpose: the hard part is
// ours, and the board shows it without a paragraph.
//
// A server component: every beat's words are in the HTML. ./FlowPlayer (client) only says which beat is showing.
// The still it rests on, and the one a crawler, a no-script browser and reduced motion get, is the last beat: the
// shop's page with the booking confirmed and the whole board ticked.
//
// It is OUR drawing of a checkout, labelled an example, with made-up figures (./copy-hero). `stocks` picks the
// script: with it off, no row, mark or sentence here names a stock.

import type { CSSProperties } from 'react'
import { PantessaMark } from '@/components/Logo'
import type { FrontSeatProps } from './CheckoutFront'
import FlowPlayer from './FlowPlayer'
import { FLOW_ACTORS, FLOW_BEATS, FLOW_COPY, FLOW_PLAIN, FLOW_STOCKS } from './copy-hero'
import './front-flow.css'

function Tick() {
  return (
    <svg className="hff-tick" viewBox="0 0 12 12" width="12" height="12" aria-hidden>
      <path d="M2 6.4 4.8 9.2 10 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
    </svg>
  )
}

/** The pointer that presses a button in the picture. Decoration: hidden from a screen reader. */
function Pointer() {
  return (
    <svg className="hff-ptr" viewBox="0 0 20 24" width="20" height="24" aria-hidden>
      <path d="M2 1.5v17.2l4.6-4.1 3.1 7.2 3-1.3-3.1-7.1h6.3z" />
    </svg>
  )
}

/** The strip at the top of each beat that says whose screen this is, and which beat. */
function Bar({ who, n, mark }: { who: string; n: string; mark?: boolean }) {
  return (
    <div className="hff-bar mono">
      <span className="hff-bar__who">
        {mark ? <PantessaMark size={14} /> : <i className="hff-bar__dot" aria-hidden />}
        {who}
      </span>
      <span className="hff-bar__n">
        {n} / {FLOW_BEATS}
      </span>
    </div>
  )
}

export default function FrontFlow({ stocks }: FrontSeatProps) {
  const s = stocks ? FLOW_STOCKS : FLOW_PLAIN
  const c = FLOW_COPY
  return (
    <FlowPlayer className="hff" stocks={stocks} title={c.title} replayLabel={c.replay} pauseLabel={c.pause} ariaLabel={c.aria}>
      <div className="hff-stage sk-card">
        {/* How far along the payment is: one line that grows a seventh with each beat. */}
        <i className="hff-prog" aria-hidden />
        {/* 1 · THE SHOP: its own checkout, with a second button. */}
        <div className="hff-frame hff-a" data-beats="1">
          <Bar who={c.screens.shop} n="1" />
          <div className="hff-body">
            <p className="hff-shop__name">{c.shop}</p>
            <p className="hff-shop__line">
              <span>{c.what}</span>
              <span className="mono">{c.amount}</span>
            </p>
            <p className="hff-shop__total">
              <span>{c.total}</span>
              <span className="mono">{c.amount}</span>
            </p>
            <p className="hff-kicker mono">{c.payWith}</p>
            <div className="hff-shop__btns">
              <span className="hff-btn hff-btn--card">{c.cardButton}</span>
              <span className="hff-btn hff-btn--ours">
                <span className="hff-btn__marks" aria-hidden>
                  {s.payMarks.map((src) => (
                    <img key={src} src={src} alt="" width={20} height={20} loading="lazy" decoding="async" />
                  ))}
                </span>
                {s.payButton}
                <Pointer />
              </span>
            </div>
          </div>
        </div>

        {/* 2 and 3 · PANTESSA lists what the wallet can do; THE BUYER picks one. */}
        <div className="hff-frame hff-b" data-beats="2 3">
          <div className="hff-bars">
            <Bar who={c.screens.pay} n="2" mark />
            <Bar who={c.screens.pay} n="3" mark />
          </div>
          <div className="hff-body hff-body--list">
            <div className="hff-pay__head">
              <p>
                <span className="hff-pay__shop">{c.shop}</span>
                <span className="hff-pay__what">{c.what}</span>
              </p>
              <p className="hff-pay__amount">{c.amount}</p>
            </div>
            <p className="hff-pay__ways">{s.ways}</p>
            <ul className="hff-rows">
              {s.rows.map((r) => (
                <li key={r.name} className="hff-row" data-pick={r.pick ? '1' : undefined} data-stock={r.stock ? '1' : undefined}>
                  <img src={r.logo} alt="" width={30} height={30} loading="lazy" decoding="async" />
                  <span className="hff-row__txt">
                    <span className="hff-row__name">{r.name}</span>
                    <span className="hff-row__meta">{r.meta}</span>
                  </span>
                  <span className="hff-row__box" aria-hidden>
                    <Tick />
                  </span>
                  {r.pick ? <Pointer /> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 4 · PANTESSA converts just enough, in the buyer's own wallet. */}
        <div className="hff-frame hff-c" data-beats="4">
          <Bar who={c.screens.pay} n="4" mark />
          <div className="hff-body">
            <p className="hff-kicker mono">{c.converting}</p>
            <div className="hff-conv">
              <p className="hff-conv__side" data-stock={s.from.stock ? '1' : undefined}>
                <img src={s.from.logo} alt="" width={32} height={32} loading="lazy" decoding="async" />
                <b className="mono">{s.from.amount}</b>
                <span>on {s.from.where}</span>
              </p>
              <span className="hff-conv__track" aria-hidden>
                <i />
              </span>
              <p className="hff-conv__side">
                <img src={s.to.logo} alt="" width={32} height={32} loading="lazy" decoding="async" />
                <b className="mono">{s.to.amount}</b>
                <span>on {s.to.where}</span>
              </p>
            </div>
            <p className="hff-hold mono">
              <span>{s.holding}</span>
              <b>{s.used}</b>
            </p>
            <div className="hff-tiles" aria-hidden>
              {Array.from({ length: 10 }, (_, i) => {
                const used = s.tiles[i] ?? 0
                return (
                  <span key={i} className="hff-tile" data-used={used > 0 ? '1' : undefined}>
                    {used > 0 ? <i style={{ '--u': used, animationDelay: `${500 + i * 260}ms` } as CSSProperties} /> : null}
                  </span>
                )
              })}
            </div>
            <p className="hff-say">{s.convertSay}</p>
          </div>
        </div>

        {/* 5 · THE BUYER signs once. */}
        <div className="hff-frame hff-d" data-beats="5">
          <Bar who={c.screens.wallet} n="5" />
          <div className="hff-body">
            <p className="hff-kicker mono">{c.sign.kicker}</p>
            <dl className="hff-sign__rows">
              {c.sign.rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <span className="hff-btn hff-btn--sign">
              {c.sign.button}
              <Pointer />
            </span>
          </div>
        </div>

        {/* 6 · PANTESSA checks the chain, then says paid. */}
        <div className="hff-frame hff-e" data-beats="6">
          <Bar who={c.screens.pay} n="6" mark />
          <div className="hff-body">
            <p className="hff-kicker mono">{c.checking}</p>
            <ul className="hff-checks">
              {c.checks.map((t) => (
                <li key={t}>
                  <Tick />
                  {t}
                </li>
              ))}
            </ul>
            <p className="hff-paid sk-cut">
              <Tick />
              <span className="hff-paid__word">{c.paid}</span>
              <span className="hff-paid__amt mono">{c.amount}</span>
            </p>
          </div>
        </div>

        {/* 7 · THE SHOP gets the signed webhook and confirms. The still the picture rests on. */}
        <div className="hff-frame hff-f" data-beats="7">
          <Bar who={c.screens.shop} n="7" />
          <div className="hff-body">
            <p className="hff-kicker mono">{c.hook.to}</p>
            <p className="hff-hook mono">
              <span className="hff-hook__ev">{c.hook.event}</span>
              <span className="hff-hook__ok">
                <Tick />
                {c.hook.ok}
              </span>
            </p>
            <div className="hff-done">
              <p className="hff-done__chip mono">
                <Tick />
                {c.paid}
              </p>
              <p className="hff-done__title">{c.confirmed}</p>
              <p className="hff-shop__line">
                <span>
                  {c.shop} · {c.what}
                </span>
                <span className="mono">{c.amount}</span>
              </p>
            </div>
            <p className="hff-say">{c.confirmedSay}</p>
          </div>
        </div>
      </div>

      {/* Who does what. Each line is a button that shows its beat. */}
      <div className="hff-board">
        {FLOW_ACTORS.map((a) => (
          <div key={a.id} className="hff-col" data-actor={a.id}>
            <p className="hff-col__who mono">{a.name}</p>
            <ol className="hff-col__does">
              {a.does.map((d) => (
                <li key={d.n}>
                  <button type="button" className="hff-do" data-flow-go={d.n} data-n={d.n} aria-label={c.stepAria(d.n, d.text)}>
                    <span className="hff-do__n mono" aria-hidden>
                      <span>{d.n}</span>
                      <Tick />
                    </span>
                    <span className="hff-do__t">{d.text}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <figcaption className="hff__cap">{c.caption}</figcaption>
    </FlowPlayer>
  )
}
