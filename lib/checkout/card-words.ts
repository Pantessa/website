// The words of the Checkout share card (app/api/og/checkout), read from the pages' own copy so a link's card cannot
// say something its page does not. Pure: no renderer, no request. The card's route, lib/og-defaults (the alt) and
// scripts/spread-card-pins.ts all read this file.
//
// Honesty rules (the same ones app/checkout/copy.ts keeps):
//   · stocks are named only when `stocks` is true, and the caller reads that from lib/checkout/spec stockSourcesOn
//     at request time;
//   · no price or fee, no count of stores or payments, no promise of speed;
//   · no other company is named, and no mark but Pantessa's own is drawn.

import { CHECKOUT_HERO, CHECKOUT_STORY } from '@/app/checkout/copy'
import { START } from '@/components/checkout/start/words'

/** Which page the card is for. `/` and `/checkout` open on the same headline, so they share `checkout`. */
export type CheckoutCardPage = 'checkout' | 'start'

/** The address of the card. A route under /api/og/, which robots.txt lets a card crawler fetch. */
export const CHECKOUT_CARD_PATH = '/api/og/checkout'
export const checkoutCardUrl = (page: CheckoutCardPage): string => (page === 'start' ? `${CHECKOUT_CARD_PATH}?page=start` : CHECKOUT_CARD_PATH)
export const checkoutCardPage = (raw: string | null | undefined): CheckoutCardPage => (raw === 'start' ? 'start' : 'checkout')

/** A piece of a display line. `hot` is the word the headline is about (the page colours the same word). */
export interface CardPiece {
  text: string
  hot?: boolean
}

export interface CheckoutCardWords {
  /** The word beside the wordmark. */
  tag: string
  /** The display line, already broken into the lines the card draws. */
  lines: CardPiece[][]
  /** One sentence under the display line, or none. */
  under: string | null
  /** The boxes under it: a short label and a line each. */
  boxes: { tag: string; title: string }[]
  /** The line at the foot: where the money is. */
  foot: string
}

const firstSentence = (s: string) => `${s.split('. ')[0].replace(/\.$/, '')}.`

/**
 * Break a headline in two at the space that keeps the longer line shortest (the later one on a tie, so the first line
 * carries the weight), and mark the pieces of `lead` on whichever line they fall.
 */
export function breakHeadline(h: { before: string; lead: string; after: string }): CardPiece[][] {
  const full = `${h.before}${h.lead}${h.after}`
  const from = h.before.length
  const to = from + h.lead.length
  let at = -1
  let best = full.length
  for (let i = full.indexOf(' '); i >= 0; i = full.indexOf(' ', i + 1)) {
    const longer = Math.max(i, full.length - i - 1)
    if (longer <= best) {
      best = longer
      at = i
    }
  }
  const spans: [number, number][] = at < 0 ? [[0, full.length]] : [[0, at], [at + 1, full.length]]
  return spans.map(([a, b]) => {
    const pieces: CardPiece[] = []
    const cuts = [a, Math.min(Math.max(from, a), b), Math.min(Math.max(to, a), b), b]
    for (let k = 0; k < 3; k++) {
      const text = full.slice(cuts[k], cuts[k + 1])
      if (text) pieces.push(k === 1 ? { text, hot: true } : { text })
    }
    return pieces
  })
}

/** The card's words for a page, with or without the stock words. */
export function checkoutCardWords(page: CheckoutCardPage, stocks: boolean): CheckoutCardWords {
  const tag = CHECKOUT_HERO.eyebrow.replace(/^PANTESSA\s+/, '')
  if (page === 'start') {
    return {
      tag,
      lines: [[{ text: START.h1 }]],
      under: stocks ? START.ledeStocks : START.lede,
      boxes: START.next.map((title, i) => ({ tag: String(i + 1), title: title.replace(/\.$/, '') })),
      foot: START.money,
    }
  }
  return {
    tag,
    lines: breakHeadline(stocks ? CHECKOUT_STORY.h1Stocks : CHECKOUT_STORY.h1),
    under: null,
    boxes: [CHECKOUT_STORY.link, CHECKOUT_STORY.site].map(({ tag: t, title }) => ({ tag: t, title })),
    foot: `${CHECKOUT_STORY.holds[0]}. ${firstSentence(CHECKOUT_STORY.holds[1])}`,
  }
}

/**
 * What the card says, for someone who cannot see it. It names no stock, so it is true with the switch on or off
 * (the card only ever adds the stock words to this).
 */
export function checkoutCardAlt(page: CheckoutCardPage): string {
  const w = checkoutCardWords(page, false)
  const line = w.lines.map((l) => l.map((p) => p.text).join('')).join(' ')
  const head = /[.!?]$/.test(line) ? line : `${line}.`
  const boxes = page === 'start' ? '' : ` ${w.boxes.map((b) => b.title).join(', or ').replace(/, or A/, ', or a')}.`
  return `Pantessa Checkout. ${head}${w.under ? ` ${w.under}` : ''}${boxes} ${w.foot}`
}
