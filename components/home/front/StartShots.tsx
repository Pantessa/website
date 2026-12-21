// The four drawings of "Open an account" (./FrontStart): our own small pictures of the real screens a shop owner
// meets, in order. Server components: every word is in the HTML.
//
// They are DRAWINGS, and say so (the frame's "Preview" tag, the caption under them). Nothing in the first three is a
// control: no input, no button, no link, so nothing here can be mistaken for the real form or typed into. Each of
// those is one image to a screen reader, described in words (`role="img"`). The fourth is not a screen: it is the
// two ways on, as real links to their sections of this page.
//
// Every label and note is the real screen's own wording (./copy-start reads them from the dashboard's own words
// file). The store and the address are examples; a secret is drawn as dots.

import type { ReactNode } from 'react'
import { PantessaMark } from '@/components/Logo'
import { EXAMPLE_SHOP, SHOT_DOOR, SHOT_KEYS, SHOT_PATHS, SHOT_SHOP } from './copy-start'

/** The frame every drawing wears: the cut corner, a slim top line saying what it is and where it lives. */
function Frame({ where, tag = 'Preview', alt, children }: { where: string; tag?: string; alt?: string; children: ReactNode }) {
  return (
    <div className="hfs-shot sk-card sk-card--raised">
      <p className="hfs-shot__top mono">
        <span className="hfs-shot__tag">{tag}</span>
        <span className="hfs-shot__where">{where}</span>
      </p>
      {alt ? (
        <div className="hfs-shot__body" role="img" aria-label={alt}>
          {children}
        </div>
      ) : (
        <div className="hfs-shot__body">{children}</div>
      )}
    </div>
  )
}

/** A secret, drawn: its real prefix, then dots. */
function Dots({ prefix }: { prefix: string }) {
  return (
    <span className="hfs-secret mono">
      {prefix}
      <span className="hfs-secret__dots" aria-hidden>
        {'•'.repeat(16)}
      </span>
    </span>
  )
}

/** 1. The sign-in door. */
export function ShotDoor() {
  const d = SHOT_DOOR
  return (
    <Frame where={d.where} alt={d.alt}>
      <div className="hfs-door">
        <PantessaMark size={36} title="" />
        <p className="hfs-door__title">{d.title}</p>
        <p className="hfs-door__promise">
          <strong>{d.promiseLead}</strong> {d.promise}
        </p>
        <p className="hfs-door__wallet">
          <span>{d.wallet}</span>
          <span aria-hidden>→</span>
        </p>
        <p className="hfs-door__lanes">
          {d.lanes.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </p>
        <p className="hfs-door__email">
          <span>{d.email}</span>
          <i aria-hidden>→</i>
        </p>
      </div>
    </Frame>
  )
}

/** 2. Opening the store. Two fields, both filled in: the two it needs. */
export function ShotShop() {
  const f = SHOT_SHOP
  return (
    <Frame where={f.where} alt={f.alt}>
      <div className="hfs-form">
        <p className="hfs-form__h1">{f.h1}</p>
        <p className="hfs-form__label mono">{f.name}</p>
        <p className="hfs-form__field hfs-form__field--set">
          {/* While the steps play by themselves the name is typed once (./front-start.css); at rest it is simply there. */}
          <span className="hfs-form__typed" style={{ ['--hfs-chars' as string]: EXAMPLE_SHOP.length }}>
            {EXAMPLE_SHOP}
          </span>
          <i className="hfs-form__caret" aria-hidden />
        </p>
        <p className="hfs-form__label mono">{f.payout}</p>
        <p className="hfs-form__field mono hfs-form__field--set">{f.payoutExample}</p>
        <p className="hfs-form__note">{f.payoutNote}</p>
        <p className="hfs-form__submit">{f.submit}</p>
      </div>
    </Frame>
  )
}

/** 3. The two secrets, together on the one page, with the two lines a server reads. */
export function ShotKeys() {
  const k = SHOT_KEYS
  return (
    <Frame where={k.where} alt={k.alt}>
      <div className="hfs-keys">
        <div className="hfs-keys__block">
          <p className="hfs-keys__title">{k.title}</p>
          <p className="hfs-keys__once">{k.once}</p>
        </div>
        {(
          [
            [k.keyLabel, k.keyPrefix],
            [k.hookLabel, k.hookPrefix],
          ] as const
        ).map(([label, prefix]) => (
          <div className="hfs-keys__box" key={label}>
            <p className="hfs-form__label mono">{label}</p>
            <p className="hfs-keys__row">
              <Dots prefix={prefix} />
              <span className="hfs-keys__copy">{k.copy}</span>
            </p>
          </div>
        ))}
        <div className="hfs-keys__box hfs-keys__box--env">
          <p className="hfs-form__label mono">{k.envTitle}</p>
          <p className="hfs-keys__env mono">
            <span>{k.keyEnv}=</span>
            <Dots prefix={k.keyPrefix} />
          </p>
          <p className="hfs-keys__env mono">
            <span>{k.hookEnv}=</span>
            <Dots prefix={k.hookPrefix} />
          </p>
        </div>
      </div>
    </Frame>
  )
}

/** 4. The two ways on. Real links: each goes to its own section of this page. */
export function ShotPaths({ stocks }: { stocks: boolean }) {
  const p = SHOT_PATHS
  return (
    <Frame where={p.where} tag="Next">
      <div className="hfs-paths">
        {[p.ai, p.link].map((w) => (
          <a key={w.href} className="hfs-path" href={w.href}>
            <span className="hfs-path__tag mono">{w.tag}</span>
            <span className="hfs-path__title">{w.title}</span>
            <span className="hfs-path__body">{w.body}</span>
            <span className="hfs-path__go">
              {w.go} <span aria-hidden>↓</span>
            </span>
          </a>
        ))}
        {stocks ? <p className="hfs-paths__stocks">{p.stocks}</p> : null}
      </div>
    </Frame>
  )
}
