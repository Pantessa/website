'use client'

// THE TOUR · INTENT ACTIONS — what happens between a sentence and a
// signature (2026-12-17, Nate: "a new tab top, that says Intent Actions, and
// put the scanner in that tab and the charts can be next tab"). The first
// side of the tour. The claim is the product's own line, "You have an intent.
// We do the rest", so the miniature shows the rest: pick one of three
// intents and the scan plays for it. Every chain read, the one that can pay
// found, the route planned.
//
// What is real and what is a specimen:
//   • the three sentences are composed by the order ticket's own composer
//     (./a/mini-market over lib/order-ticket), one per kind of market the app
//     charts: a tokenized stock, a coin, a perp. Never by hand;
//   • the WALLET in the picture is made up (./a/sample-scan), because a
//     stranger has none connected, and the block says so. The picture is the
//     symbol page's own radar (./a/SampleScan);
//   • the only live number is the picked market's price. The first frame is
//     the server's (`data.quotes`), so the server HTML and the first paint
//     agree; the browser then refreshes the picked market once a minute while
//     the panel is on screen and the tab is in view (./a/useLive);
//   • the first client render equals the server HTML: its state is the
//     snapshot prop and nothing else (no clock, no window, no storage);
//   • the button runs the picked sentence through the tour's one
//     connect-to-act door, and is not offered when the venue gate says the
//     sentence cannot run.

import { useMemo, useState } from 'react'
import { meta } from '@/lib/home-tour/intents'
import { tourJourney } from '@/lib/home-tour'
import { fmtQuotePrice } from '@/lib/markets-quotes'
import { useTour } from '../context'
import { TourPanel } from '../Panel'
import SampleScan from './a/SampleScan'
import { sampleScan } from './a/sample-scan'
import { MINI_DEFAULT_USD, acceptMiniMarket, miniIntentSide, miniMarketUrl, miniMarkets, miniMarketsOfQuotes, miniTicket, miniUnits, splitAtAmount } from './a/mini-market'
import { useOnScreen, usePolled } from './a/useLive'
import './a/kit.css'
import './intents.css'

/** The words column without its chips: on this side the picker is the chip. */
const COPY = { ...meta, asks: [] }
const MARKETS = miniMarkets()
const USD = MINI_DEFAULT_USD
const REFRESH_MS = 60_000
const J = (what: string) => tourJourney(meta.id, what)

export default function IntentsSide() {
  const { data, read, act, canAct } = useTour()
  const [sym, setSym] = useState(MARKETS[0]?.symbol ?? '')
  const [root, active] = useOnScreen<HTMLDivElement>()
  const market = MARKETS.find((m) => m.symbol === sym) ?? MARKETS[0]
  const symbol = market?.symbol ?? 'AAPL'

  // The first frame is the server's (data.quotes); the picked market's price is then re-read.
  // An answer names its market, so a price read for one market is never shown on another.
  const first = useMemo(() => miniMarketsOfQuotes(data.quotes), [data.quotes])
  const fresh = usePolled(miniMarketUrl(symbol), REFRESH_MS, active && !!market, (body) => {
    const m = acceptMiniMarket(body)
    return m ? { symbol, last: m.last } : null
  })
  if (!market) return <TourPanel side={COPY} />

  // With no server frame, ether's price is still on the page (THE READ).
  const lastOf = (s: string): number | null => (fresh.data?.symbol === s ? fresh.data.last : null) ?? first[s]?.last ?? (s === 'ETH' ? (read.quotes.eth?.last ?? null) : null)
  const intents = MARKETS.map((m) => {
    const side = miniIntentSide(m)
    const ticket = miniTicket(m.pair, side, USD, lastOf(m.symbol))
    return { market: m, side, ask: ticket.ok ? ticket.ask : null }
  })
  const picked = intents.find((i) => i.market.symbol === market.symbol) ?? intents[0]
  const { side, ask } = picked
  const last = lastOf(market.symbol)
  const units = miniUnits(side, USD, last)
  const runnable = ask !== null && canAct(ask)
  // What happens after the sentence, on a made-up wallet. Only the price is live.
  const scan = sampleScan({ symbol: market.symbol, kind: market.kind, side, usd: USD, lastWord: last == null ? null : `$${fmtQuotePrice(last)}` })
  const out = units && `≈ ${units} ${market.symbol}`.length <= 20 ? `≈ ${units} ${market.symbol}` : null

  return (
    <TourPanel side={COPY} demoLabel="An intent, scanned on a sample wallet">
      <div className="ta ti" ref={root} data-tour-mini="intents" data-sym={market.symbol} data-side={side} data-usd={USD}>
        {/* Three intents, one picked. */}
        <div className="ti__pick">
          <p className="ta-eyebrow mono">Pick an intent</p>
          <div className="ti__asks" role="group" aria-label="Three intents: a stock, a coin and a perp">
            {intents.map((i) => {
              if (i.ask === null) return null
              const on = i.market.symbol === market.symbol
              const parts = splitAtAmount(i.ask, USD)
              return (
                <button key={i.market.symbol} type="button" className={`ti__ask${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => setSym(i.market.symbol)} data-intent={i.market.symbol} data-intent-ask={i.ask} data-journey={J(`intent ${i.market.symbol}`)}>
                  <span className="ti__say">
                    {parts ? (
                      <q>
                        {parts.before}
                        <b className="ti__amt">{parts.amount}</b>
                        {parts.after}
                      </q>
                    ) : (
                      <q>{i.ask}</q>
                    )}
                  </span>
                  <span className="ti__kind mono">{i.market.kind}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* We do the rest: the scan for the picked intent. */}
        <SampleScan symbol={market.symbol} scan={scan} out={scan.canPay ? out : null} playKey={`${market.symbol}|${side}|${USD}`}>
          {runnable && ask ? (
            <button type="button" className="ta-run ti__run" onClick={() => act(ask)} title={ask} data-ask={ask} data-journey={J('build the intent')}>
              Build this intent <span aria-hidden>→</span>
            </button>
          ) : (
            ask && <p className="ta-note">No venue is filling this one right now.</p>
          )}
        </SampleScan>
      </div>
    </TourPanel>
  )
}
