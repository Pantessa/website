import type { ReactElement } from 'react'
import type { CheckoutCardWords } from '@/lib/checkout/card-words'
import { OG, OgFrame, OgLockup, OgSquare, ogDisplay, ogLabel } from '@/lib/og-brand'
import { cutPMarkSvg } from '@/lib/og-marks'

// THE CHECKOUT SHARE CARD, drawn (app/api/og/checkout serves it). What a link to `/`, /checkout or /start shows in
// a chat or a post: the lockup, the page's own headline as the one display line, the two ways to use it (or, for
// /start, the three steps), and where the money is.
//
// The look is the house card's (lib/og-brand): the ground edge to edge, flat fills, hard corners, hairlines, the
// display face for the one headline. The Cut P comes from lib/og-marks and wears its own two colours. The headline's
// one word in magenta is the word the page colours too. No other mark is drawn.
//
// It is sized to be read small. A phone chat draws a card about 300 px wide, a quarter of this canvas, so the
// headline is set as large as its longest line allows and everything under it is support.

/** The brand's hot magenta on a dark ground: emphasis, the one word the headline is about. */
const HOT = '#FF48C4'
const MARK = cutPMarkSvg()
const PAD_X = 64
const INNER = 1200 - PAD_X * 2

/** The display size that keeps the longest line inside the card. The display face runs about 0.5em a letter at 600; 0.51 leaves the last letter clear of the edge. */
function displaySize(lines: CheckoutCardWords['lines']): number {
  const longest = Math.max(...lines.map((l) => l.reduce((n, p) => n + p.text.length, 0)))
  return Math.min(lines.length > 1 ? 136 : 150, Math.floor(INNER / (longest * 0.51)))
}

export function CheckoutCard({ words }: { words: CheckoutCardWords }): ReactElement {
  const size = displaySize(words.lines)
  const three = words.boxes.length > 2
  return (
    <OgFrame>
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: `52px ${PAD_X}px 46px` }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <OgLockup mark={MARK} size={54} tag={words.tag} />
          <span style={{ fontSize: 24, fontWeight: 600, color: OG.violet }}>pantessa.com</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', ...ogDisplay(size) }}>
            {words.lines.map((line, i) => (
              <div key={i} style={{ display: 'flex', whiteSpace: 'pre' }}>
                {line.map((piece, k) => (
                  <span key={k} style={{ color: piece.hot ? HOT : OG.ink }}>
                    {piece.text}
                  </span>
                ))}
              </div>
            ))}
          </div>
          {words.under ? <span style={{ marginTop: 20, fontSize: 40, lineHeight: 1.2, color: OG.soft }}>{words.under}</span> : null}
        </div>

        <div style={{ display: 'flex' }}>
          {words.boxes.map((box, i) => (
            <div key={box.title} style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: three ? '16px 22px 18px' : '18px 26px 20px', marginLeft: i === 0 ? 0 : -1.5, border: `1.5px solid ${OG.line}`, background: OG.panel }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, ...ogLabel(three ? 17 : 16, OG.muted) }}>
                <OgSquare size={8} />
                <span>{box.tag}</span>
              </div>
              <span style={{ marginTop: 8, fontSize: three ? 25 : 36, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.4, color: OG.ink }}>{box.title}</span>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', marginTop: 20, fontSize: 23, color: OG.soft }}>
          <span>{words.foot}</span>
        </div>
      </div>
    </OgFrame>
  )
}
