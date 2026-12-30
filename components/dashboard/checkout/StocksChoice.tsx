'use client'

// "Receive the shares themselves": the store's one choice about tokenized stocks, explained before it is made.
//
// THE ONE PLACE THAT FLIPS IT. The store settings draw this under their own heading, and the first run draws it once,
// after the payout address is saved. Both send the same request (PATCH /api/checkout/merchant { acceptStocks }), and
// every check is the server's: this file only says in words what the server answered.
//
// What it says, in order: what every store already has (a buyer's stock is sold for USDC in the buyer's own wallet,
// nothing to switch on), then the choice with what arrives, where, what it is worth, what the owner needs, that USDC
// still works, how to turn it off. It says what happens and never whether to do it.
//
// Drawn only where the server offers stocks, or where this store already has the choice on.

import { useState } from 'react'
import { useAccount } from 'wagmi'
import { robinhoodChain } from '@/lib/chains'
import { EMBEDDED_CONNECTOR_ID } from '@/lib/embedded-wallet'
import { DIRECT_NOTICE, MAX_DIRECT_LEGS } from '@/lib/checkout/stock-direct'
import { WALLET_PAGE_HREF } from '@/lib/wallet-page'
import type { CheckoutState, Merchant } from './types'
import { SETTINGS, SETTINGS_STOCKS as W, payoutWalletKind, shortAddress } from './SetupWords'

/** The payout address on the chain's own explorer: where anyone can see what it holds. */
export const stockExplorerAddress = (address: string) => `${robinhoodChain.blockExplorers.default.url}/address/${address}`

type Said = { tone: 'ok' | 'bad'; text: string } | 'refused' | null

/** What a buyer meets once the choice is on. A drawing in words and boxes: nothing here can be pressed. */
function BuyerSees() {
  return (
    <div className="ckd-buyer" data-cko-buyer-sees>
      <h4 className="ckd-h3">{W.buyerTitle}</h4>
      <p className="ckd-fine" style={{ marginTop: 0 }}>{W.buyerLede}</p>
      <div className="ckd-buyer__page" aria-hidden>
        <span className="ckd-label">{W.buyerWays}</span>
        {W.buyerRows.map(([symbol, covers, does]) => (
          <p key={symbol} className="ckd-buyer__row" data-picked={does ? '' : undefined}>
            <i />
            <b>{symbol}</b>
            <span>{does ? `${covers} · ${does}` : covers}</span>
          </p>
        ))}
        <p className="ckd-buyer__sum">{W.buyerSum}</p>
      </div>
      <p className="ckd-fine">{W.buyerNoticeLead}</p>
      <blockquote className="ckd-buyer__notice" data-cko-buyer-notice>{DIRECT_NOTICE}</blockquote>
      <p className="ckd-fine">{W.buyerNeeds}</p>
    </div>
  )
}

export default function StocksChoice({
  state,
  merchant: m,
  onSaved,
  firstRun,
  onDone,
}: {
  state: CheckoutState
  merchant: Merchant
  onSaved: () => Promise<void> | void
  /** The first run's screen: its own heading, and a way on that leaves the choice as it is. */
  firstRun?: boolean
  onDone?: () => void
}) {
  const { address: wallet, connector } = useAccount()
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Said>(null)
  const on = m.acceptStocks === true
  const offered = state.stocksOffered === true
  const short = shortAddress(m.payoutAddress)
  const kind = payoutWalletKind(m.payoutAddress, wallet, connector?.id === EMBEDDED_CONNECTOR_ID)

  const flip = async () => {
    const to = !on
    setBusy(true)
    setSaid(null)
    try {
      const res = await fetch('/api/checkout/merchant', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acceptStocks: to }) })
      if (res.ok) {
        await onSaved()
        setSaid({ tone: 'ok', text: to ? W.nowOn : W.nowOff })
      } else if (to && res.status === 400) {
        // The one thing the server refuses about this request: the payout address did not pass its check.
        setSaid('refused')
      } else setSaid({ tone: 'bad', text: SETTINGS.failed })
    } catch {
      setSaid({ tone: 'bad', text: SETTINGS.offline })
    }
    setBusy(false)
  }

  const F = W.facts
  const facts: [string, string][] = [
    [F.arrives[0], F.arrives[1](MAX_DIRECT_LEGS)],
    [F.where[0], F.where[1](short)],
    [F.worth[0], F.worth[1]],
    [F.need[0], F.need[1]],
    [F.usdc[0], F.usdc[1]],
    [F.off[0], F.off[1]],
    [F.books[0], F.books[1]],
  ]

  return (
    <div data-cko-stocks-choice={firstRun ? 'first-run' : 'settings'}>
      {offered ? (
        <div className="ckd-get" data-cko-stocks-have>
          <h3 className="ckd-h3">{W.haveTitle}</h3>
          <p className="ckd-fine">{W.have}</p>
        </div>
      ) : null}

      {firstRun ? (
        <>
          <h3 className="ckd-h3" style={{ marginTop: 20 }}>{W.choiceTitle}</h3>
          <p className="ckd-fine" style={{ marginTop: 0 }}>{W.what} {W.choiceName}</p>
        </>
      ) : null}

      <dl className="ckd-terms" data-cko-stocks-facts>
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="ckd-note" data-cko-stocks-wallet={kind}>
        <p>{W.wallet[kind]}</p>
        <div className="ckd-row ckd-note__act">
          {kind === 'made' ? <a className="ckd-link" href={WALLET_PAGE_HREF} data-cko-stocks-wallet-page>{W.walletPage}</a> : null}
          <a className="ckd-link" href={stockExplorerAddress(m.payoutAddress)} target="_blank" rel="noreferrer" data-cko-stocks-see>{W.see}</a>
        </div>
      </div>

      <div className="ckd-actions" data-cko-accept-stocks={on ? 'on' : 'off'}>
        <span className="ckd-chip" data-tone={on ? 'ok' : undefined} data-cko-stocks-state>{on ? W.stateOn : W.stateOff}</span>
        <button type="button" className="ckd-btn ckd-btn--sm ckd-btn--quiet" disabled={busy} onClick={() => void flip()} data-cko-stocks-toggle>
          {on ? W.off : W.on}
        </button>
      </div>
      {!offered ? <p className="ckd-fine">{W.notHere}</p> : null}

      {said === 'refused' ? (
        <div className="ckd-note ckd-note--bad" role="alert" style={{ marginTop: 14 }} data-cko-stocks-refused>
          <p>{W.refusedTitle}</p>
          <p>{W.refused(short)}</p>
          <ul className="ckd-do">
            {W.refusedDo.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          {firstRun ? null : (
            <div className="ckd-note__act">
              <a className="ckd-btn ckd-btn--sm ckd-btn--quiet" href="#cko-set-payout" data-cko-stocks-refused-change>{W.refusedChange}</a>
            </div>
          )}
        </div>
      ) : said ? (
        <p className="ckd-says" data-tone={said.tone} role="status" data-checkout-note>{said.text}</p>
      ) : null}

      {on && offered ? <BuyerSees /> : null}

      {firstRun ? (
        <div className="ckd-actions">
          <button type="button" className="ckd-btn ckd-btn--wide" disabled={busy} onClick={onDone} data-cko-stocks-skip={on ? 'go' : 'skip'}>
            {on ? W.go : W.skip}
          </button>
        </div>
      ) : null}
    </div>
  )
}
