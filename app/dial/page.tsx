import type { Metadata } from 'next'
import Footer from '@/components/Footer'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import MarketsSide from '@/components/markets/shell/MarketsSide'
import WatchlistSlot from '@/components/markets/shell/WatchlistSlot'
import DialDesk, { type DialFormState } from '@/components/dial/DialDesk'
import { DIAL_DEFAULT_LIMITS, DIAL_HREF, clampDays, isDialPhase, parseBasket } from '@/lib/dial'
import { pageMeta } from '@/lib/page-meta'
import '@/components/progress/progress.css'
import '@/components/dial/dial.css'

// /dial — THE DIAL, a paper run (2026-12-08, prototype; Nate: "asks the users
// what coins to trade, what limit and what type of phase we are in"). A
// person names a basket, a phase and limits; fixed rules (lib/dial) turn that
// into resting limit orders, and this page replays those rules on past daily
// prices. It places no order and asks for no wallet. Public (lib/app-entry
// isPublicAppPath via lib/dial isDialPath), reachable by URL only, and kept
// out of search while it is a prototype.

const TITLE = 'The dial: a paper run'
const DESCRIPTION = 'Name the coins, say which phase of the cycle you think this is, set your limits. See what fixed rules would have done with that on past prices. Paper only.'

export const metadata: Metadata = pageMeta({ path: DIAL_HREF, title: TITLE, description: DESCRIPTION, index: false })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)
/** A percent as a person typed it in the address, kept only if it is a number. */
const pctText = (v: string | undefined, d: number): string => (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) ? v.trim().slice(0, 8) : String(d))

export default async function DialPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams
  const d = DIAL_DEFAULT_LIMITS
  const coins = parseBasket(one(q.coins) ?? '')
  const phase = one(q.phase)
  const initial: DialFormState = {
    coins: (coins.length ? coins : ['BTC', 'ETH', 'SOL']).join(', '),
    phase: isDialPhase(phase) ? phase : 'accumulation',
    usd: pctText(one(q.usd), d.startUsd),
    start: one(q.start) === 'basket' ? 'basket' : 'cash',
    maxCoin: pctText(one(q.maxCoin), d.maxCoin * 100),
    turnover: pctText(one(q.turnover), d.maxTurnover * 100),
    fee: pctText(one(q.fee), d.fee * 100),
    brake: pctText(one(q.brake), d.brake * 100),
    days: clampDays(Number(one(q.days) ?? 90)),
  }
  return (
    <MarketsShell>
      <main className="mkt-frame__main pg dial" data-dial="page">
        <header className="pg__head">
          <div>
            <div className="pg__eyebrow">Paper run</div>
            <h1 className="pg__title">The dial</h1>
            <p className="pg__sub">
              You name the coins, say which phase of the cycle you think this is, and set your limits. Fixed rules do the rest, the same way every day. This page replays those rules on past prices.
            </p>
          </div>
        </header>
        <DialDesk initial={initial} />
      </main>
      <MarketsSide label="Your watchlist">
        <WatchlistSlot />
      </MarketsSide>
      <div className="mkt-frame__foot">
        <Footer />
      </div>
    </MarketsShell>
  )
}
