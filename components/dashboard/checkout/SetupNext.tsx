'use client'

// What a store has so far, and its next action. The top of the settled view, and the last step of the first run.
//
// Every line is a fact the server said (GET /api/checkout/merchant: the store, the key's prefix and dates, the
// webhook address, the counts of links and paid orders). A line whose fact the server did not send is not drawn.
// The first line that is not done, and is not optional, wears "Next" and its one door.
//
// A store with no secret key and no webhook address is a LINKS store: its lines are the store, its first link and its
// first paid order, then one optional line for a site of its own. It is never led to a key or a webhook.

import type { CheckoutState, Merchant } from './types'
import { NEXT, SETTINGS_STOCKS, shortAddress, takesStocks } from './SetupWords'
import { stockExplorerAddress } from './StocksChoice'

const day = (iso: string | null | undefined) => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString()
}
const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

interface Fact {
  id: string
  title: string
  done: boolean
  what?: string | null
  optional?: boolean
  go?: { label: string; href: string }
}

export default function SetupNext({ state, merchant, justOpened }: { state: CheckoutState; merchant: Merchant; justOpened?: boolean }) {
  const facts: Fact[] = []
  const made = day(merchant.createdAt)
  const linksOnly = !state.key && !merchant.webhookUrl
  facts.push({ id: 'store', title: NEXT.store, done: true, what: made ? `Opened ${made}.` : null })
  if (!linksOnly && state.key !== undefined) {
    const k = state.key
    facts.push({ id: 'key', title: NEXT.key, done: !!k, optional: true, what: k ? `${k.prefix}… ${k.lastUsedAt ? `Last used ${day(k.lastUsedAt)}.` : 'Your server has not used it yet.'}` : 'Only if your own site will make orders. A pay link needs no key.', go: k ? undefined : { label: NEXT.goKey, href: '#cko-keys' } })
  }
  if (!linksOnly) facts.push({ id: 'hook', title: NEXT.hook, done: !!merchant.webhookUrl, optional: true, what: merchant.webhookUrl ? `Messages go to ${hostOf(merchant.webhookUrl)}.` : NEXT.hookWhat, go: merchant.webhookUrl ? undefined : { label: NEXT.goHook, href: '#cko-set-hook' } })
  if (!linksOnly && state.testEvent !== undefined) {
    const t = state.testEvent
    facts.push({ id: 'test', title: NEXT.test1, done: !!t?.ok, optional: true, what: t ? (t.ok ? `Your server answered on ${day(t.at)}.` : `The last one did not get through (${day(t.at)}).`) : NEXT.test1What, go: t?.ok ? undefined : { label: NEXT.goTest, href: '#cko-signals' } })
  }
  if (state.counts) {
    const n = state.counts.links
    facts.push({ id: 'link', title: NEXT.link, done: n > 0, what: n > 0 ? `${n} made.` : 'No server needed. Say what it is for and how much, and send the link to your buyer.', go: n > 0 ? undefined : { label: NEXT.goLink, href: '#cko-links' } })
  }
  if (state.counts) {
    const p = state.counts.paidOrders
    // A links store with an open link needs one thing: to send it.
    const toSend = linksOnly && state.counts.openLinks > 0
    facts.push({ id: 'paid', title: NEXT.paid, done: p > 0, what: p > 0 ? `${p} paid.` : toSend ? NEXT.paidSend : NEXT.paidNone, go: p > 0 ? { label: NEXT.goOrders, href: '#cko-orders' } : toSend ? { label: NEXT.goSend, href: '#cko-links' } : undefined })
  }
  if (linksOnly) facts.push({ id: 'key', title: NEXT.site, done: false, optional: true, what: NEXT.siteWhat, go: { label: NEXT.goKey, href: '#cko-keys' } })
  // The next action: the first thing not done that has a door and is not optional. With a server in play (a key
  // exists) the optional server lines count too, so a developer is led to the webhook address.
  const serverPath = !!state.key
  const next = facts.find((f) => !f.done && f.go && (!f.optional || serverPath))

  const tone = merchant.paused ? 'bad' : state.test ? 'test' : state.on ? 'ok' : 'bad'
  // What the store takes from holders of tokenized stocks, said only where the server offers them at all.
  const accepts = takesStocks(state)
  const chip = merchant.paused ? NEXT.paused : !state.on ? 'Off' : state.test ? NEXT.test : NEXT.live

  return (
    <div className="ckd-card ckd-card--raised" data-cko-store={merchant.paused ? 'paused' : 'open'} data-checkout-merchant="exists">
      {justOpened ? <p className="ckd-says" data-tone="ok" style={{ margin: '0 0 14px' }} data-cko-opened>{NEXT.justOpened}</p> : null}
      <div className="ckd-store__head">
        <h2 className="ckd-store__name" data-cko-store-name>{merchant.name}</h2>
        <span className="ckd-chip" data-tone={tone} data-cko-chip>{chip}</span>
      </div>
      <p className="ckd-store__to">
        {NEXT.paidTo} <b title={merchant.payoutAddress}>{shortAddress(merchant.payoutAddress)}</b> {takesStocks(state) ? SETTINGS_STOCKS.paidIn : NEXT.paidIn}. <a href="#cko-set-payout" className="underline">Change</a>
      </p>
      {state.stocksOffered === true ? (
        <p className="ckd-store__more" data-cko-store-line={accepts ? 'on' : 'off'}>
          {accepts ? SETTINGS_STOCKS.lineOn : SETTINGS_STOCKS.lineOff} <a href={SETTINGS_STOCKS.anchor} data-cko-store-line-go>{accepts ? SETTINGS_STOCKS.lineGoOn : SETTINGS_STOCKS.lineGoOff}</a>
          {accepts ? (
            <>
              {' · '}
              <a href={stockExplorerAddress(merchant.payoutAddress)} target="_blank" rel="noreferrer" data-cko-store-line-see>{SETTINGS_STOCKS.lineSee}</a>
            </>
          ) : null}
        </p>
      ) : null}
      <ul className="ckd-facts" data-cko-facts>
        {facts.map((f) => (
          <li key={f.id} className="ckd-fact" data-fact={f.id} data-done={f.done ? '' : undefined} data-next={next?.id === f.id ? '' : undefined}>
            <i className="ckd-fact__mark" aria-hidden />
            <p className="ckd-fact__title">
              {f.title}
              <span className="ckd-fact__tag">{next?.id === f.id ? NEXT.nextLabel : f.done ? NEXT.done : f.optional ? NEXT.optional : NEXT.todo}</span>
            </p>
            {f.what ? <p className="ckd-fact__what">{f.what}</p> : null}
            {f.go ? (
              <p className="ckd-fact__go">
                <a href={f.go.href} className={next?.id === f.id ? 'ckd-btn ckd-btn--sm' : 'ckd-btn ckd-btn--sm ckd-btn--quiet'} data-cko-go={f.id}>{f.go.label}</a>
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
