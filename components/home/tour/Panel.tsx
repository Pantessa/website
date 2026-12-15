'use client'

// THE TOUR's panel primitives (squad landing, 2026-11-10; lane STAGE owns
// this file and panel.css after the contract — the SIDES lanes USE them and
// ask STAGE for a change). Every side's panel is the same two columns: the
// words on the left (claim, body, facts, the sentences it can run, the
// doors) and a live miniature on the right (`children` — the side's own
// demo). One shape, so eight panels read as one product.
//
//   <TourPanel side={meta}> …the demo… </TourPanel>
//
// A lane that needs a different arrangement composes the smaller pieces
// (TourCopy, TourFacts, TourAsks, TourDoors, TourDemo) itself.

import type { ReactNode } from 'react'
import LandingLink from '@/components/home/LandingLink'
import { tourAnchor, tourBody, tourFacts, tourJourney, type TourAsk, type TourSideMeta } from '@/lib/home-tour'
import { useTour } from './context'
import './panel.css'

export function TourPanel({ side, children, demoLabel, after }: { side: TourSideMeta; children?: ReactNode; demoLabel?: string; after?: ReactNode }) {
  return (
    <div className="tpn-seat" data-tour-panel={side.id}>
      <article className={`tpn${after != null ? ' tpn--after' : ''}`} aria-labelledby={`${tourAnchor(side.id)}-claim`}>
        <TourCopy side={side} />
        {children != null && <TourDemo label={demoLabel ?? `${side.label}, live`}>{children}</TourDemo>}
        {/* A third part (its root wears `tpn__after`): a row of its own under the words and the miniature. */}
        {after}
      </article>
    </div>
  )
}

/** The words column: claim, body, facts, sentences, doors. */
export function TourCopy({ side, children }: { side: TourSideMeta; children?: ReactNode }) {
  const { data } = useTour()
  return (
    <div className="tpn__copy">
      <h3 className="tpn__claim" id={`${tourAnchor(side.id)}-claim`}>
        {side.claim}
      </h3>
      <p className="tpn__body">{tourBody(side, data)}</p>
      <TourFacts side={side} />
      {children}
      <TourAsks side={side} />
      <TourDoors side={side} />
    </div>
  )
}

export function TourFacts({ side }: { side: TourSideMeta }) {
  const { data } = useTour()
  const facts = tourFacts(side, data)
  if (!facts.length) return null
  return (
    <ul className="tpn__facts">
      {facts.map((f) => (
        <li key={f} className="tpn__fact">
          {f}
        </li>
      ))}
    </ul>
  )
}

/** One sentence as a chip. Not offered when its venue cannot run it. */
export function TourAskChip({ side, ask, tone = 'plain' }: { side: TourSideMeta; ask: TourAsk; tone?: 'plain' | 'accent' }) {
  const { act, canAct } = useTour()
  if (!canAct(ask.ask)) return null
  return (
    <button type="button" className={`tpn__chip tpn__chip--${tone}`} onClick={() => act(ask.ask)} title={ask.ask} data-ask={ask.ask} data-journey={tourJourney(side.id, ask.label)}>
      <span className="tpn__chiplabel">{ask.label}</span>
      <span className="tpn__chipvia mono">{ask.via}</span>
    </button>
  )
}

/** The side's sentences, as chips, with the line that says what a chip is. */
export function TourAsks({ side, asks = side.asks }: { side: TourSideMeta; asks?: TourAsk[] }) {
  const { canAct } = useTour()
  const live = asks.filter((a) => canAct(a.ask))
  if (!live.length) return null
  return (
    <div className="tpn__asks">
      <p className="tpn__askslab mono">Try one. Your wallet signs it.</p>
      <div className="tpn__chips">
        {live.map((a) => (
          <TourAskChip key={a.ask} side={side} ask={a} />
        ))}
      </div>
    </div>
  )
}

/** The side's doors: one primary, the rest quiet. An on-page anchor is a
 *  plain link; everything else is a LandingLink (a signed-in page opens the
 *  unified door aimed at itself; a public page is a plain link). */
export function TourDoors({ side }: { side: TourSideMeta }) {
  return (
    <div className="tpn__doors">
      {side.doors.map((d) => {
        const cls = `tpn__door tpn__door--${d.kind}`
        const inner = (
          <>
            {d.label} <span className="tpn__arrow" aria-hidden>→</span>
          </>
        )
        return d.href.startsWith('#') ? (
          <a key={d.href} href={d.href} className={cls} data-journey={tourJourney(side.id, d.label)}>
            {inner}
          </a>
        ) : (
          <LandingLink key={d.href} href={d.href} className={cls} prefetch={false} data-journey={tourJourney(side.id, d.label)}>
            {inner}
          </LandingLink>
        )
      })}
    </div>
  )
}

/** The miniature's frame. `label` names it for a screen reader. */
export function TourDemo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tpn__demo" role="group" aria-label={label}>
      {children}
    </div>
  )
}

/** The contract's placeholder demo: what a side shows until its lane lands. */
export function TourDemoStub({ side }: { side: TourSideMeta }) {
  return (
    <p className="tpn__stub mono" data-tour-stub={side.id}>
      {side.label}: the live miniature lands here.
    </p>
  )
}
