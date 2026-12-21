// THE CHECKOUT FRONT: the top of `/` (2026-12-21). Pantessa Checkout leads the home: a business takes a payment in
// USDC or in stocks, and the live market the page has always been sits right under it, unchanged.
//
// A server component, so every word is in the HTML and none of it rides in the markets bundle. It is the frame's
// own row (`.mkt-frame__front`, ./front.css), full width beside the spine, above the main column and the rail.
//
// TWO POSTURES, ONE HTML (lib/home-mode): a stranger reads the whole front; someone who uses the app
// (`<html data-home="return">`) gets one slim line and the app. CSS folds it before first paint, never React state.
//
// `stocks` is lib/checkout/spec stockSourcesOn(), read once by app/page.tsx. Every sentence, row and mark about
// paying with stocks is drawn only while it is true, so the home cannot say more than the pay page does.
//
// Each seat below is one file with one owner. A seat keeps its exported props.

import LandingLink from '@/components/home/LandingLink'
// The shared sheet first: a seat's own sheet loads after it and tunes a shared class with one class of its own.
import './front.css'
import FrontHero from './FrontHero'
import FrontStart from './FrontStart'
import FrontAi from './FrontAi'
import FrontLink from './FrontLink'
import FrontFits from './FrontFits'
import FrontTrust from './FrontTrust'
import FrontBridge from './FrontBridge'

export interface FrontSeatProps {
  /** lib/checkout/spec stockSourcesOn(): tokenized stocks are a way to pay on this server. */
  stocks: boolean
}

/** The anchor on the market's own hero, right under the front (components/home/SplashClaim). */
export const MARKET_ANCHOR = 'market'

export default function CheckoutFront({ stocks }: FrontSeatProps) {
  return (
    <section className="hf" data-home-front data-stocks={stocks ? 'on' : 'off'} aria-label="Pantessa Checkout">
      {/* The returning visitor's whole front: one line and a door. Hidden for a stranger (./front.css). */}
      <p className="hf__slim">
        <span>{stocks ? 'Take payments in USDC or stocks on your own site.' : 'Take payments in USDC on your own site.'}</span>{' '}
        <LandingLink href="/checkout" prefetch={false} data-journey="Front: slim door">
          Pantessa Checkout <span aria-hidden>→</span>
        </LandingLink>
      </p>
      <div className="hf__full">
        <FrontHero stocks={stocks} />
        <FrontStart stocks={stocks} />
        <FrontAi stocks={stocks} />
        <FrontLink stocks={stocks} />
        <FrontFits stocks={stocks} />
        <FrontTrust stocks={stocks} />
        <FrontBridge stocks={stocks} />
      </div>
    </section>
  )
}
