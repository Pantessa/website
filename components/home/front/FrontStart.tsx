// "Open an account": the second seat of the Checkout front (./CheckoutFront).
//
// A shop owner sees the real path to a first payment as four steps: sign in; name the shop and say where to be paid;
// the two secrets; then a developer or an AI, or a pay link with no code. Each step has a small drawing of that real
// screen (./StartShots), labelled a preview. ./StartSteps shows one at a time: it plays once, rests, and every step
// is a press away.
//
// A server component: the steps' words and all four drawings are in the HTML. The one door is the dashboard, through
// LandingLink (a signed-out visitor gets the unified sign-in door, aimed at Checkout settings).

import LandingLink from '@/components/home/LandingLink'
import type { FrontSeatProps } from './CheckoutFront'
import StartSteps from './StartSteps'
import { ShotDoor, ShotKeys, ShotPaths, ShotShop } from './StartShots'
import { START, START_STEPS } from './copy-start'
import './front-start.css'

export default function FrontStart({ stocks }: FrontSeatProps) {
  const steps = START_STEPS.map((s) => ({ key: s.key, title: s.title, body: stocks && s.bodyStocks ? `${s.body} ${s.bodyStocks}` : s.body }))
  return (
    <section className="hf-sec" id="front-start" data-front-seat="front-start" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap">
        <p className="hf-label mono">{START.label}</p>
        <h2 className="hf-h2">{START.h2}</h2>
        <p className="hf-lede">{START.lede}</p>
        <StartSteps steps={steps} label={START.stepsLabel} replay={START.replay} caption={START.caption} shots={[<ShotDoor key="signin" />, <ShotShop key="shop" />, <ShotKeys key="keys" />, <ShotPaths key="paid" stocks={stocks} />]} />
        <p className="hfs-go">
          <LandingLink href="/dashboard/checkout" prefetch={false} className="sk-btn" data-journey="Front: open the dashboard">
            {START.door} <span aria-hidden>→</span>
          </LandingLink>
          <span className="hfs-go__note">{START.doorNote}</span>
        </p>
      </div>
    </section>
  )
}
