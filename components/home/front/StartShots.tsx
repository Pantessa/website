// The four drawings of "Opening a store" (./FrontStart): our own small pictures of the real screens a store owner
// meets, in the order the first run asks them: sign in, name the store, say where the money goes, the first link.
// Server components: every word is in the HTML.
//
// They are DRAWINGS, and say so (the frame's "Preview" tag, the caption under them). Nothing in them is a control:
// no input, no button, no link, so nothing here can be mistaken for the real form or typed into. Each is one image
// to a screen reader, described in words (`role="img"`).
//
// The words are ./copy-start's, one line each. The store, the address and the amount are examples, and the link is
// drawn with dots where a real one has its id.

import type { ReactNode } from 'react'
import { PantessaMark } from '@/components/Logo'
import { EXAMPLE_SHOP, SHOT_DOOR, SHOT_LINK, SHOT_NAME, SHOT_PAYOUT } from './copy-start'

/** The frame every drawing wears: the cut corner, a slim top line saying what it is and where it lives. */
function Frame({ where, tag = 'Preview', alt, children }: { where: string; tag?: string; alt: string; children: ReactNode }) {
  return (
    <div className="hfs-shot sk-card sk-card--raised">
      <p className="hfs-shot__top mono">
        <span className="hfs-shot__tag">{tag}</span>
        <span className="hfs-shot__where">{where}</span>
      </p>
      <div className="hfs-shot__body" role="img" aria-label={alt}>
        {children}
      </div>
    </div>
  )
}

/** 1. The sign-in door, as a store owner meets it: an email address first, a wallet second. */
export function ShotDoor() {
  const d = SHOT_DOOR
  return (
    <Frame where={d.where} alt={d.alt}>
      <div className="hfs-door">
        <PantessaMark size={36} title="" />
        <p className="hfs-door__title">{d.title}</p>
        <p className="hfs-door__promise">{d.promise}</p>
        <p className="hfs-door__email">
          <span>{d.email}</span>
          <i aria-hidden>→</i>
        </p>
        <p className="hfs-door__lanes">
          {d.lanes.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </p>
        <p className="hfs-door__wallet">{d.wallet}</p>
      </div>
    </Frame>
  )
}

/** 2. Naming the store, and the one question after it. */
export function ShotName() {
  const f = SHOT_NAME
  return (
    <Frame where={f.where} alt={f.alt}>
      <div className="hfs-form">
        <p className="hfs-form__h1">{f.title}</p>
        <p className="hfs-form__label mono">{f.label}</p>
        <p className="hfs-form__field hfs-form__field--set">
          {/* While the steps play by themselves the name is typed once (./front-start.css); at rest it is simply there. */}
          <span className="hfs-form__typed" style={{ ['--hfs-chars' as string]: EXAMPLE_SHOP.length }}>
            {EXAMPLE_SHOP}
          </span>
          <i className="hfs-form__caret" aria-hidden />
        </p>
        <p className="hfs-form__label mono">{f.ask}</p>
        <div className="hfs-pick">
          <p className="hfs-pick__one" data-on="">
            <b>{f.links}</b>
            <span>{f.linksNote}</span>
          </p>
          <p className="hfs-pick__one">
            <b>{f.site}</b>
            <span>{f.siteNote}</span>
          </p>
        </div>
      </div>
    </Frame>
  )
}

/** 3. Where the money goes. */
export function ShotPayout() {
  const f = SHOT_PAYOUT
  return (
    <Frame where={f.where} alt={f.alt}>
      <div className="hfs-form">
        <p className="hfs-form__h1">{f.title}</p>
        <p className="hfs-form__label mono">{f.label}</p>
        <p className="hfs-form__field mono hfs-form__field--set">{f.example}</p>
        <p className="hfs-form__note">{f.note}</p>
        <p className="hfs-form__submit">{f.submit}</p>
      </div>
    </Frame>
  )
}

/** A QR code, drawn: a fixed pattern of flat squares that encodes nothing, so no camera can read it as a link. */
const QR = ['1110111', '1010101', '1110010', '0001011', '1011101', '0100110', '1110101']
function Qr({ label }: { label: string }) {
  return (
    <span className="hfs-qr" aria-hidden>
      <svg viewBox="0 0 7 7" width="84" height="84" shapeRendering="crispEdges">
        {QR.flatMap((row, y) => [...row].map((c, x) => (c === '1' ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" /> : null)))}
      </svg>
      <span className="mono">{label}</span>
    </span>
  )
}

/** 4. The first link: what it is for, the link with Copy and Open, and its QR code. */
export function ShotLink() {
  const l = SHOT_LINK
  return (
    <Frame where={l.where} alt={l.alt}>
      <div className="hfs-form hfs-link">
        <p className="hfs-form__h1">{l.title}</p>
        <p className="hfs-link__row">
          <span>{l.what}</span>
          <b className="mono">{l.amount}</b>
        </p>
        <div className="hfs-link__box">
          <div className="hfs-link__main">
            <p className="hfs-link__url mono">
              {l.host}pl_
              <span aria-hidden>{'•'.repeat(8)}</span>
            </p>
            <p className="hfs-link__btns">
              <span className="hfs-link__btn hfs-link__btn--solid">{l.copy}</span>
              <span className="hfs-link__btn">{l.open}</span>
            </p>
          </div>
          <Qr label={l.qr} />
        </div>
        <p className="hfs-form__note">{l.note}</p>
      </div>
    </Frame>
  )
}
