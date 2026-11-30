import Link from 'next/link'
import { REGIONAL_NOTE } from '@/lib/markets-copy'
import { PERPS_HUB_PATH, ROBINHOOD_STOCK_TOKEN_DOCS, STOCKS_HUB_PATH } from '@/lib/hub-seo'

// "A stock token and a stock perp are different things": the short, plain
// section both hubs carry. Facts only from what the site already says (the
// equities blurb in lib/markets, the perp-twin note in lib/charts, the risk
// paragraph of /docs/terms, REGIONAL_NOTE in lib/markets-copy). It describes;
// it never recommends one over the other. The issuer's legal description is
// not restated here: the link goes to Robinhood's own page.

export default function TokenVsPerp({ here }: { here: 'stocks' | 'perps' }) {
  return (
    <section className="hub__explain" aria-labelledby="hub-explain">
      <h2 id="hub-explain" className="hub__h2">A stock token and a stock perp are different things</h2>
      <div className="hub__cards">
        <div className="hub__card" data-kind="token">
          <div className="hub__card-k">Stock token · Robinhood Chain</div>
          <p>A token on Robinhood Chain that tracks a share’s price. You buy it, it sits in your own wallet, and there is no leverage.</p>
          <p>The token trades around the clock. The US stock market it tracks keeps regular hours (9:30 to 16:00 ET on weekdays), so outside them the token’s price may differ from the share’s.</p>
          <p>
            It is not the share. Tokens like it are issued by third parties and may not carry the rights of holding the stock.{' '}
            <a href={ROBINHOOD_STOCK_TOKEN_DOCS} rel="noopener" target="_blank">Robinhood’s page on stock tokens</a> says what they are.
          </p>
          <p className="hub__note">{REGIONAL_NOTE}</p>
        </div>
        <div className="hub__card" data-kind="perp">
          <div className="hub__card-k">Stock perp · Hyperliquid</div>
          <p>A perpetual contract on Hyperliquid that follows a share’s price. You go long or short with USDC as margin. You never hold the share or a token of it.</p>
          <p>It has no expiry and trades 24/7. Longs and shorts pay each other funding every hour.</p>
          <p>A leveraged position can be liquidated, and losses can exceed the amount you put in.</p>
        </div>
      </div>
      <p className="hub__how">
        Every chart is free to look at. To act, press a price or a chip on the chart: Pantessa builds the trade and your own wallet signs it. Nothing here is advice.
      </p>
      <nav className="hub__more" aria-label="Read more">
        {here === 'stocks' ? <Link href={PERPS_HUB_PATH} prefetch={false}>Perps on Hyperliquid</Link> : <Link href={STOCKS_HUB_PATH} prefetch={false}>Tokenized stocks on Robinhood Chain</Link>}
        <Link href="/docs/markets" prefetch={false}>How the markets work</Link>
        <Link href="/docs/venues" prefetch={false}>Venues and checks</Link>
      </nav>
    </section>
  )
}
