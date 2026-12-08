'use client'

// "Buy $20 of <SYM>" as an intent link the visitor can make theirs and pass on
// (squad asset-page, lane `share`). One display line, the link as an object,
// one sentence on what its maker gets (the rule, read from lib/fees), and one
// button. After the press the same card holds the visitor's own link, with
// Copy and Post on X.
//
// Offered only where it can run: a market a SWAP can buy. A perp-only market
// and a look-only index render nothing (link-mint-rules linkAskFor).

import type { ChartPair } from '@/lib/charts'
import { LinkActions, LinkObject, useLinkMint } from './link-mint-object'
import { LINK_EARN_LINE, LINK_FREE_LINE, LINK_OPEN_LINE } from './link-mint-rules'

export type LinkMintProps = {
  symbol: string
  pair: ChartPair
  /** The chart's last close. */
  last?: number | null
}

export default function LinkMint({ symbol, pair }: LinkMintProps) {
  const link = useLinkMint(symbol, pair)
  if (!link.ask) return null
  const mine = !!link.slug
  return (
    <section className="lmt" aria-label={`${link.ask} as a link to share`} data-link-mint-section="">
      <div className="lmt__in">
        <div className="lmt__words">
          <h2 className="asp-h sk-display lmt__title">{mine ? 'This link is yours. Pass it on.' : 'Make this trade your link.'}</h2>
          <p className="lmt__lead">Send it to a friend or post it. {LINK_OPEN_LINE}</p>
        </div>
        <div className="lmt__card">
          <LinkObject link={link} />
        </div>
        <div className="lmt__foot">
          <p className="lmt__earn">
            {LINK_EARN_LINE} {LINK_FREE_LINE}
          </p>
          <LinkActions link={link} />
        </div>
      </div>
    </section>
  )
}
