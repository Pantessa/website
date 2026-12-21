'use client'

// The try-it of "Make a pay link" (./FrontLink): type a title and an amount, watch the link and the buyer's page.
//
// IT CREATES NOTHING. There is no fetch in this file and no form is submitted: the fields are local state, and
// the two drawings are redrawn from it. The link's address is drawn with dots where an id would be, so it cannot be
// copied or opened as a real one.
//
// What it draws is what a real link has, and no more:
//   · the buyer's page is components/checkout/OpenPayLink's own states and WORDS, read from the same file that page
//     reads (components/checkout/link/words), so this drawing has no sentence of its own to drift: who is asking,
//     what the payment is for, the amount when the link has one ("$400.00" or "€400.00"), where the money goes, one
//     button, and the ways to pay (stocks only when the server lists them, handed down as `stocks`);
//   · with no amount a real link asks the shop's own server for the price, so the drawing switches to that state and
//     the form says plainly that this needs a server;
//   · the amount takes what lib/checkout/spec centsOf takes: digits, at most two decimals. The smallest and largest
//     order are handed down from the server (lib/checkout/spec), never typed here.
//
// The drawings are not controls (no button, no link inside them): each is one image to a screen reader, described
// by its `aria-label`, which follows the fields.

import { useId, useState } from 'react'
import { PantessaMark } from '@/components/Logo'
import { LINK_PAGE, fill, waysFor } from '@/components/checkout/link/words'
import type { LinkTryWords } from './copy-start'

type Currency = 'USD' | 'EUR'

/** Whitespace collapsed, like the server's own reading of a line (lib/checkout/link-spec plainLine). */
const line = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
/** What a field may hold while it is typed: up to eight digits and up to two decimals (lib/checkout/spec centsOf). */
const AMOUNT_TYPING = /^\d{0,8}(?:\.\d{0,2})?$/
const centsOf = (s: string): number | null => {
  const m = /^(\d{1,8})(?:\.(\d{0,2}))?$/.exec(s.trim())
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0') : null
}
/** lib/checkout/spec moneyText, and OpenPayLink's `money`. */
const moneyText = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

export default function LinkTry({ words: w, shop: shop0, range, minCents, maxCents, titleMax, nameMax, stocks = false }: { words: LinkTryWords; shop: string; range: string; minCents: number; maxCents: number; titleMax: number; nameMax: number; stocks?: boolean }) {
  const [shop, setShop] = useState(shop0)
  const [title, setTitle] = useState(w.titleExample)
  const [amount, setAmount] = useState(w.amountExample)
  const [currency, setCurrency] = useState<Currency>('USD')
  const [once, setOnce] = useState(true)
  const id = useId()

  const cents = centsOf(amount)
  const fixed = cents !== null
  const name = line(shop) || w.emptyShop
  const what = line(title) || w.emptyTitle
  const money = fixed ? `${currency === 'EUR' ? '€' : '$'}${moneyText(cents)}` : null
  const outOfRange = fixed && (cents < minCents || cents > maxCents)
  const note = !fixed ? w.noteQuote : outOfRange ? range : w.noteFixed
  // The dashboard's own row for a link: "USD 400.00, once" or "quoted".
  const meta = `${fixed ? `${currency} ${moneyText(cents)}` : w.cardQuoted}${once ? `, ${w.cardOnce}` : ''}`
  // The page's own words (components/checkout/link/words), as OpenPayLink draws them for a link that can be paid.
  const go = fixed ? LINK_PAGE.go : LINK_PAGE.goQuote
  const sub = !money ? fill(LINK_PAGE.quote, name) : currency === 'EUR' ? LINK_PAGE.euro : null
  const ways = waysFor(name, stocks, false)
  const alt = w.alt.replace('{merchant}', name).replace('{what}', what).replace('{amount}', money ?? fill(LINK_PAGE.quote, name)).replace('{go}', go)

  return (
    <div className="hfl-try" data-hfl-try data-priced={fixed ? 'fixed' : 'quote'}>
      <form className="hfl-form" onSubmit={(e) => e.preventDefault()} noValidate>
        <p className="hf-sub hfl-form__tag mono">{w.tag}</p>
        <label className="hfl-label mono" htmlFor={`${id}-shop`}>
          {w.shop}
        </label>
        <input id={`${id}-shop`} className="hfl-input" value={shop} onChange={(e) => setShop(e.target.value)} maxLength={nameMax} placeholder={w.emptyShop} autoComplete="off" enterKeyHint="done" aria-describedby={`${id}-shophint`} />
        <p className="hfl-hint" id={`${id}-shophint`}>
          {w.shopHint}
        </p>
        <label className="hfl-label mono" htmlFor={`${id}-title`}>
          {w.title}
        </label>
        <input id={`${id}-title`} className="hfl-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={titleMax} placeholder={w.titleExample} autoComplete="off" enterKeyHint="done" />
        <label className="hfl-label mono" htmlFor={`${id}-amount`}>
          {w.amount}
        </label>
        <div className="hfl-amount">
          <input
            id={`${id}-amount`}
            className="hfl-input mono"
            value={amount}
            onChange={(e) => {
              const v = e.target.value.replace(',', '.')
              if (AMOUNT_TYPING.test(v)) setAmount(v)
            }}
            placeholder={w.amountExample}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            aria-describedby={`${id}-note`}
          />
          {/* The market below walks its rows on j, k and the arrow keys from anywhere on the page: on these two buttons the keys stay here. */}
          <div className="sk-seg hfl-seg" role="group" aria-label={w.currency} onKeyDown={(e) => (['ArrowUp', 'ArrowDown', 'j', 'k'].includes(e.key) ? e.stopPropagation() : undefined)}>
            {(['USD', 'EUR'] as const).map((c) => (
              <button key={c} type="button" aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <p className="hfl-note" id={`${id}-note`} role="status" data-hfl-note={!fixed ? 'quote' : outOfRange ? 'range' : 'fixed'}>
          {note}
        </p>
        <label className="hfl-check">
          <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} />
          <span>{w.once}</span>
        </label>
      </form>

      <div className="hfl-out">
        {/* The link, as the dashboard lists it. */}
        <div className="hfl-card sk-card" role="img" aria-label={`${w.cardLabel}: ${what}, ${meta}. ${w.cardNot}.`}>
          <p className="hfl-card__head mono">
            <span className="hfl-card__label">{w.cardLabel}</span>
            <span>{w.cardNot}</span>
          </p>
          <p className="hfl-card__url mono">
            <span className="hfl-card__host">{w.cardHost}</span>pl_
            <span className="hfl-card__dots" aria-hidden>
              {'•'.repeat(16)}
            </span>
          </p>
          <p className="hfl-card__row">
            <span className="hfl-card__what">{what}</span>
            <span className="hfl-card__meta mono">{meta}</span>
          </p>
        </div>

        {/* The page a buyer opens. */}
        <div className="hfl-page sk-card sk-card--raised" role="img" aria-label={alt}>
          <p className="hfl-page__bar mono">
            <span className="hfl-page__label">{w.pageLabel}</span>
            <span>Preview</span>
          </p>
          <div className="hfl-page__top">
            <PantessaMark size={18} title="" />
            <span className="hfl-page__chip">{w.pageChip}</span>
          </div>
          <div className="hfl-page__col">
            <p className="hfl-page__to mono">{LINK_PAGE.from}</p>
            <p className="hfl-page__shop" data-empty={line(shop) ? undefined : ''}>
              {name}
            </p>
            <p className="hfl-page__what" data-empty={line(title) ? undefined : ''}>
              {what}
            </p>
            {money ? <p className="hfl-page__amount">{money}</p> : null}
            {sub ? <p className="hfl-page__sub">{sub}</p> : null}
            <p className="hfl-page__goes">{fill(LINK_PAGE.goes, name)}</p>
            <p className="hfl-page__go">{go}</p>
            <p className="hfl-page__fine">{LINK_PAGE.fine}</p>
            <p className="hfl-page__wayshead mono">{LINK_PAGE.waysHead}</p>
            <ul className="hfl-page__ways" data-hfl-ways={ways.length}>
              {ways.map((way) => (
                <li key={way.key}>
                  <span>{way.name}</span>
                  <span>{way.how}</span>
                </li>
              ))}
            </ul>
            <p className="hfl-page__foot mono">{LINK_PAGE.foot}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
