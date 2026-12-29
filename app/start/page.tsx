import type { Metadata } from 'next'
import Footer from '@/components/Footer'
import StartDoor from '@/components/checkout/start/StartDoor'
import { START, START_DESCRIPTION, START_TITLE } from '@/components/checkout/start/words'
import { STORE_START_PATH } from '@/lib/checkout/start-path'
import { stockSourcesOn } from '@/lib/checkout/spec'
import { CHECKOUT_START_CARD } from '@/lib/og-defaults'
import { pageMeta } from '@/lib/page-meta'
import '@/components/checkout/start/start.css'

// /start: where opening a store begins (2026-12-22). Every "open a store" button on the site leads here, and so does
// the store's dashboard for someone who is signed out (lib/app-entry dashboardExitFor). It says what they are about to
// do, what it takes, what happens next and where the money is, then opens the sign-in door. Someone who is signed in
// is passed on to the dashboard (StartDoor).
//
// Rendered on request because the stock words follow a server switch (lib/checkout/spec stockSourcesOn).

export const dynamic = 'force-dynamic'

export const metadata: Metadata = pageMeta({ path: STORE_START_PATH, title: START_TITLE, description: START_DESCRIPTION, images: CHECKOUT_START_CARD })

export default function StartPage() {
  const stocks = stockSourcesOn()
  return (
    <>
      <main className="x-main">
        <div className="osp" data-store-start data-stocks={stocks ? 'on' : 'off'}>
          <h1 className="osp__h1">{START.h1}</h1>
          <p className="osp__lede">{stocks ? START.ledeStocks : START.lede}</p>
          <dl className="osp__facts">
            <div className="osp__fact">
              <dt>{START.takesLabel}</dt>
              <dd>{START.takes}</dd>
            </div>
            <div className="osp__fact">
              <dt>{START.nextLabel}</dt>
              <dd>
                <ol className="osp__steps">
                  {START.next.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </dd>
            </div>
            <div className="osp__fact">
              <dt>{START.moneyLabel}</dt>
              <dd>{START.money}</dd>
            </div>
          </dl>
          <StartDoor />
        </div>
      </main>
      <Footer />
    </>
  )
}
