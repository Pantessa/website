'use client'

// HYPERLIQUID on the apps page. Perps. (squad apps-page TRADE lane, 2026-11-17;
// rebuilt by squad hyper, lane `account`, 2026-12-14.)
//   full: the place a trader checks the account. Top to bottom: the account
//         band (value, unrealized P&L, P&L by period with its line, available
//         to trade, margin in use), every position with entry, mark,
//         liquidation price and funding and its own asks, the resting orders,
//         the auto trades seat, the fills, the funding, the markets. A wallet
//         with no account gets the venue itself: four live marks, what one
//         sentence can do here, and the markets.
//   side: the account line, P&L by period, the top positions, or the markets.
//   line: one sentence and one button.
//
// The account is read in the browser from Hyperliquid's keyless info API
// (lib/hl-account, components/apps/hl/use-hl-account) and refreshes while the
// tab is visible. Until that read lands the section draws from the scan's
// tile, as before, so a funded wallet never flashes "no account".
//
// The markets come from the same keyless API, read exactly as /live reads it
// (lib/battle-feed readArmyContexts): no key, no route of ours, no wallet
// address in the request. One read per tab per 45 seconds, shared by every
// section that asks (CoW prices its "place one" asks from the same marks).

import { useEffect, useState } from 'react'
import TokenIcon from '@/components/TokenIcon'
import AutoTrades from '@/components/apps/hl/AutoTrades'
import { AccountBand, CanDoStrip, FillsBlock, FundingBlock, OrdersBlock, PositionsBlock, signedUsd2 } from '@/components/apps/hl/account'
import { useHlAccount } from '@/components/apps/hl/use-hl-account'
import { HL_PERIOD_LABEL, hlCanDo, type HlAccount, type HlPos } from '@/lib/hl-account'
import { AppLineRow, AskButton, Fact, FactRow, ListBlock, ListRow, SectionFrame, SectionPending } from '@/components/apps/parts'
import { readArmyContexts } from '@/lib/battle-feed'
import type { ArmyContext } from '@/lib/battle'
import { followAsk } from '@/lib/tape'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useTradable } from '@/lib/use-tradable'
import {
  fmtCompactUsd,
  fmtFundingYearly,
  fmtPrice,
  fmtSignedPct,
  fmtUsdPlain,
  HL_MARKET_SORTS,
  hlHeadline,
  hlLine,
  hlProtectAsk,
  hlTotalPnl,
  hlVenueToday,
  hlView,
  sortHlMarkets,
  type HlMarketRow,
  type HlMarketSort,
  type HlView,
} from '@/lib/apps-trade'
import type { SplashTile } from '@/lib/splash/types'
import type { AppSectionProps, SectionModule } from './types'
import '@/components/apps/trade.css'

// ── The venue's marks, shared per tab ────────────────────────────────────────

const MARKS_TTL_MS = 45_000
let marksCache: { at: number; map: Map<string, ArmyContext> } | null = null
let marksInflight: Promise<Map<string, ArmyContext> | null> | null = null

function readMarks(): Promise<Map<string, ArmyContext> | null> {
  if (marksCache && Date.now() - marksCache.at < MARKS_TTL_MS) return Promise.resolve(marksCache.map)
  if (marksInflight) return marksInflight
  marksInflight = readArmyContexts()
    .then((map) => {
      if (map.size > 0) marksCache = { at: Date.now(), map }
      return map.size > 0 ? map : marksCache?.map ?? null
    })
    .catch(() => marksCache?.map ?? null)
    .finally(() => {
      marksInflight = null
    })
  return marksInflight
}

/** Hyperliquid's context row per market (mark, prev-day, funding, volume),
 *  or null while reading; `failed` once a read came back empty. */
export function useHlMarks(): { marks: Map<string, ArmyContext> | null; failed: boolean } {
  const [marks, setMarks] = useState<Map<string, ArmyContext> | null>(() => marksCache?.map ?? null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    const pull = () =>
      void readMarks().then((m) => {
        if (!live) return
        if (m) setMarks(m)
        else setFailed(true)
      })
    pull()
    const tick = setInterval(() => {
      if (!document.hidden) pull()
    }, MARKS_TTL_MS)
    return () => {
      live = false
      clearInterval(tick)
    }
  }, [])
  return { marks, failed }
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function prompts(tiles: SplashTile[]) {
  return tiles.flatMap((t) => t.prompts).filter((p, i, all) => all.findIndex((q) => q.prompt === p.prompt) === i)
}

/** Green up, red down, plain when it rounds to nothing. */
function toneOf(pct: number | null): string {
  if (pct == null || Math.abs(pct) < 0.05) return ''
  return pct > 0 ? 'apgt-pos' : 'apgt-neg'
}

function signedUsd(n: number): string {
  return `${n >= 0 ? '+' : '-'}${fmtUsdPlain(Math.abs(n))}`
}

/** The Long / Short asks a market row offers, in the grammar the perp layer
 *  builds (lib/tape followAsk), only where the venue gate allows. */
function useMarketAsks() {
  const tradable = useTradable()
  return (coin: string) => {
    const long = followAsk({ market: coin, side: 'buy' })
    const short = followAsk({ market: coin, side: 'sell' })
    return {
      long: long && long.venue === 'hyperliquid' && canTradeAsk(long.ask, tradable) ? long.ask : null,
      short: short && short.venue === 'hyperliquid' && canTradeAsk(short.ask, tradable) ? short.ask : null,
    }
  }
}

function MarketsTable({ rows, sort, onAsk }: { rows: HlMarketRow[]; sort: HlMarketSort; onAsk: AppSectionProps['onAsk'] }) {
  const asksFor = useMarketAsks()
  return (
    <div className="apgt-tbl apgt-tbl--mkt hlx-mkt" role="table" aria-label="Markets">
      <div className="apgt-tbl__row apgt-tbl__head" role="row">
        <span className="apg-eyebrow hlx-mkt__mkt" role="columnheader">Market</span>
        <span className="apg-eyebrow apgt-r hlx-mkt__px" role="columnheader">Price</span>
        <span className="apg-eyebrow apgt-r hlx-mkt__chg" role="columnheader">Today</span>
        <span className="apg-eyebrow apgt-r apgt-hide-n" role="columnheader">Funding</span>
        <span className="hlx-mkt__acts" role="columnheader" />
      </div>
      {rows.map((m) => {
        const a = asksFor(m.coin)
        return (
          <div key={m.coin} className="apgt-tbl__row" role="row">
            <span className="apgt-mkt hlx-mkt__mkt" role="cell">
              <TokenIcon symbol={m.coin} size={28} />
              <span className="apgt-mkt__text">
                <span className="apgt-mkt__name">{m.coin}</span>
                <span className="apgt-small">
                  {sort === 'funding' ? (
                    `funding ${fmtFundingYearly(m.fundingPerHour)}`
                  ) : (
                    <>
                      {fmtCompactUsd(m.volumeUsd)}
                      <span className="hlx-hide-n"> traded</span> today
                    </>
                  )}
                </span>
              </span>
            </span>
            <span className="apgt-num apgt-r hlx-mkt__px" role="cell">{fmtPrice(m.mark)}</span>
            <span className={`apgt-num apgt-r hlx-mkt__chg ${toneOf(m.changePct)}`} role="cell">
              {fmtSignedPct(m.changePct)}
            </span>
            <span className="apgt-num apgt-r apgt-hide-n" role="cell" title={m.fundingPerHour >= 0 ? 'paid by longs to shorts' : 'paid by shorts to longs'}>
              {fmtFundingYearly(m.fundingPerHour)}
            </span>
            <span className="apgt-acts apgt-acts--row hlx-mkt__acts" role="cell">
              {a.long && (
                <AskButton className="apgt-btn-sm" onClick={() => onAsk(a.long!)} title={a.long}>
                  Long
                </AskButton>
              )}
              {a.short && (
                <AskButton className="apgt-btn-sm" onClick={() => onAsk(a.short!)} title={a.short}>
                  Short
                </AskButton>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function MarketsBlock({ n, compact, onAsk }: { n: number; compact?: boolean; onAsk: AppSectionProps['onAsk'] }) {
  const { marks, failed } = useHlMarks()
  const asksFor = useMarketAsks()
  const [sort, setSort] = useState<HlMarketSort>('volume')
  if (!marks) {
    if (failed) return <p className="apgt-small">The markets list could not be read just now. Ask the chat for any market by name.</p>
    return <div className="apg-skel apg-skel--block" aria-label="Reading the markets" />
  }
  if (compact) {
    const rows = sortHlMarkets(marks, 'volume', n)
    if (rows.length === 0) return null
    return (
      <ListBlock title="Busiest markets" note="Hyperliquid, live">
        {rows.map((m) => {
          const a = asksFor(m.coin)
          return (
            <ListRow
              key={m.coin}
              lead={<TokenIcon symbol={m.coin} size={24} />}
              main={m.coin}
              sub={
                <span className="apgt-num">
                  {fmtPrice(m.mark)}{' '}
                  <span className={toneOf(m.changePct)}>{fmtSignedPct(m.changePct)}</span>
                </span>
              }
              actions={
                a.long ? (
                  <AskButton className="apgt-btn-sm" onClick={() => onAsk(a.long!)} title={a.long}>
                    Long
                  </AskButton>
                ) : undefined
              }
            />
          )
        })}
      </ListBlock>
    )
  }
  const rows = sortHlMarkets(marks, sort, n)
  const picked = HL_MARKET_SORTS.find((s) => s.id === sort) ?? HL_MARKET_SORTS[0]
  return (
    <div className="apg-list" data-hl-markets={sort}>
      <div className="hlx-mkthead">
        <span className="hlx-mkthead__left">
          <span className="apg-eyebrow">Markets</span>
          <span className="apg-list__note">{rows.length > 0 ? `${rows.length} ${picked.note}, live from Hyperliquid` : 'live from Hyperliquid'}</span>
        </span>
        <div className="sk-seg hlx-seg" role="group" aria-label="Which markets">
          {HL_MARKET_SORTS.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === sort} onClick={() => setSort(s.id)} data-hl-sort={s.id}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length > 0 ? (
        <MarketsTable rows={rows} sort={sort} onAsk={onAsk} />
      ) : (
        <p className="apgt-small">{sort === 'gainers' ? 'No market with real volume is up today.' : sort === 'losers' ? 'No market with real volume is down today.' : 'No market to list just now.'}</p>
      )}
      <p className="apgt-small apgt-foot">
        {sort === 'funding'
          ? 'Funding is what longs pay shorts, as a yearly rate. It changes every hour. Each button builds a $25 order in the chat for your wallet to sign.'
          : 'Each button builds a $25 order in the chat for your wallet to sign. Ask for any other market by name.'}
      </p>
    </div>
  )
}

const PULSE_COINS = ['BTC', 'ETH', 'HYPE', 'SOL']

/** The venue itself, for a wallet with no account to show: four live marks
 *  and today's totals. True for anyone; nothing here is the wallet's. */
function VenuePulse() {
  const { marks } = useHlMarks()
  if (!marks) return <div className="apg-skel apg-skel--block" aria-label="Reading the markets" />
  const rows = PULSE_COINS.flatMap((coin) => {
    const c = marks.get(coin)
    return c ? [{ coin, mark: c.markPx, changePct: c.prevDayPx > 0 ? (c.markPx / c.prevDayPx - 1) * 100 : null, funding: c.funding }] : []
  })
  if (rows.length < 2) return null
  const venue = hlVenueToday(marks)
  return (
    <>
      <div className="hlx-band hlx-band--pulse sk-card" data-hl-pulse>
        {rows.map((r) => (
          <div key={r.coin} className="hlx-cell">
            <span className="hlx-pulse__name">
              <TokenIcon symbol={r.coin} size={20} />
              {r.coin}
            </span>
            <span className="hlx-pulse__px sk-num">{fmtPrice(r.mark)}</span>
            <span className="hlx-sub">
              <b className={`sk-num ${toneOf(r.changePct)}`}>{fmtSignedPct(r.changePct)}</b> today
            </span>
            <span className="hlx-sub hlx-sub--quiet">funding {fmtFundingYearly(r.funding)}</span>
          </div>
        ))}
      </div>
      {venue.volumeUsd > 0 && (
        <p className="hlx-venue">
          <b className="sk-num">{fmtCompactUsd(venue.volumeUsd)}</b> traded on Hyperliquid today across {venue.markets} markets
          {venue.openInterestUsd > 0 ? (
            <>
              , with <b className="sk-num">{fmtCompactUsd(venue.openInterestUsd)}</b> in open positions
            </>
          ) : null}
          . Looking is free. Trading takes a deposit and one sentence.
        </p>
      )}
    </>
  )
}

/** What one sentence can do here, priced from the live ETH mark (or from the
 *  wallet's largest position, for the stop). */
function CanDo({ held, onAsk }: { held: HlPos | null; onAsk: AppSectionProps['onAsk'] }) {
  const { marks } = useHlMarks()
  const mark = marks?.get('ETH')?.markPx ?? null
  return <CanDoStrip items={hlCanDo('ETH', mark, held)} onAsk={onAsk} />
}

function Doors({ tiles, onAsk }: { tiles: SplashTile[]; onAsk: AppSectionProps['onAsk'] }) {
  const asks = prompts(tiles)
  if (asks.length === 0) return null
  return (
    <div className="apgt-acts">
      {asks.slice(0, 3).map((a, i) => (
        <AskButton key={a.prompt} strong={i === 0} title={a.prompt} onClick={() => onAsk(a.prompt)}>
          {a.label}
        </AskButton>
      ))}
    </div>
  )
}

/** The scan's tile as an account view, for the moment before the browser's
 *  own read lands. It carries what the tile carries and nothing more: the
 *  fields a tile does not have stay null and draw blank. */
function accountFromTiles(v: HlView, liveFailed: boolean): HlAccount | null {
  if (v.accountUsd == null && v.positions.length === 0) return null
  const whole = v.openCount <= v.positions.length
  return {
    hasAccount: true,
    stateRead: false,
    accountUsd: v.accountUsd,
    accountScope: 'perps',
    perpUsd: v.accountUsd,
    unrealizedUsd: whole ? hlTotalPnl(v.positions) : null,
    availableUsd: null,
    marginUsedUsd: null,
    marginSharePct: null,
    notionalUsd: null,
    leverage: null,
    unified: false,
    positions: v.positions.map((p) => ({
      coin: p.coin,
      ticker: p.coin,
      dex: '',
      side: p.side,
      valueUsd: p.valueUsd,
      pnlUsd: p.pnlUsd,
      leverage: p.leverage,
      leverageType: null,
      size: null,
      entryPx: null,
      markPx: null,
      roePct: null,
      liqPx: null,
      liqDistancePct: p.liqDistancePct,
      marginUsd: null,
      fundingUsd: null,
      stop: null,
      target: null,
    })),
    orders: [],
    fills: null,
    fillsSkipped: 0,
    funding: null,
    periods: null,
    // The band then says the history could not be read, not that it is coming.
    unread: liveFailed ? ['P&L history'] : [],
  }
}

/** "Day +$194.19, week +$829.44" for the side column. */
function PeriodLine({ a }: { a: HlAccount }) {
  if (!a.periods && a.orders.length === 0) return null
  return (
    <p className="hlx-sideline" data-hl-sideline>
      {a.periods &&
        (['day', 'week', 'month'] as const).map((k, i) => (
          <span key={k}>
            {i > 0 ? ', ' : ''}
            {i === 0 ? HL_PERIOD_LABEL[k] : HL_PERIOD_LABEL[k].toLowerCase()}{' '}
            <span className={`sk-num ${a.periods![k].pnlUsd > 0.005 ? 'apgt-pos' : a.periods![k].pnlUsd < -0.005 ? 'apgt-neg' : ''}`}>{signedUsd2(a.periods![k].pnlUsd)}</span>
          </span>
        ))}
      {a.periods && a.orders.length > 0 ? '. ' : ''}
      {a.orders.length > 0 ? `${a.orders.length} ${a.orders.length === 1 ? 'order' : 'orders'} resting.` : a.periods ? '.' : ''}
    </p>
  )
}

export function HyperliquidSection({ server, tiles, pending, density, address, onAsk, onRetry }: AppSectionProps) {
  // The browser's own read. It starts after mount (the first HTML is the
  // wallet-less page), and a `line` row does not need it.
  const live = useHlAccount(density === 'line' ? '' : address)
  if (pending && tiles.length === 0 && !live.account) return <SectionPending server={server} line={density === 'line'} />
  const v = hlView(tiles)
  const a = live.account ?? accountFromTiles(v, live.failed)
  const has = !!a && a.hasAccount
  const n = a ? a.positions.length : 0
  const open = n > 0
  // Still waiting on the browser's first read with nothing from the scan to
  // draw. A failed scan does not count yet: the venue may still answer here.
  const reading = !!address && density !== 'line' && !live.account && !live.failed && !a
  // Neither the scan nor the browser could read the account. Not "no
  // account": nobody knows.
  const cantRead = !a && !reading && (live.failed || !!v.error)
  const retry = () => {
    live.refresh()
    onRetry()
  }

  if (density === 'line') {
    const first = v.positions[0]
    const fallback = prompts(tiles)[0]
    return (
      <AppLineRow
        server={server}
        tone={v.positions.length > 0 ? 'ok' : undefined}
        text={hlLine(v)}
        act={
          v.error
            ? { label: 'Try again', onClick: onRetry }
            : first
              ? { label: `Protect ${first.coin}`, onClick: () => onAsk(hlProtectAsk(first)) }
              : fallback
                ? { label: fallback.label, onClick: () => onAsk(fallback.prompt) }
                : null
        }
      />
    )
  }

  if (density === 'side') {
    const note = open ? `${n} open` : undefined
    return (
      <SectionFrame server={server} note={note} className="apgt">
        {reading ? (
          <div className="apg-skel apg-skel--block" aria-label="Reading the account" />
        ) : has && a ? (
          <>
            <FactRow>
              {a.accountUsd != null && <Fact value={fmtUsdPlain(a.accountUsd)} label="Account value" />}
              {open && a.unrealizedUsd != null && <Fact value={signedUsd(a.unrealizedUsd)} label="Unrealized P&L" tone={a.unrealizedUsd >= 0 ? 'pos' : 'neg'} />}
            </FactRow>
            <PeriodLine a={a} />
            {open ? (
              <ListBlock title="Positions" note={n > 4 ? `${n - 4} more` : undefined}>
                {a.positions.slice(0, 4).map((p) => (
                  <ListRow
                    key={`${p.coin}-${p.side}`}
                    lead={<TokenIcon symbol={p.ticker} size={24} />}
                    main={`${p.ticker} ${p.side}${p.leverage ? `, ${p.leverage}x` : ''}`}
                    sub={p.liqDistancePct != null && p.liqDistancePct < 1000 ? `liquidation ${p.liqDistancePct.toFixed(1)}% away` : undefined}
                    value={fmtUsdPlain(p.valueUsd)}
                    valueSub={<span className={p.pnlUsd >= 0 ? 'apgt-pos' : 'apgt-neg'}>{signedUsd(p.pnlUsd)}</span>}
                    actions={
                      p.dex === '' ? (
                        <AskButton className="apgt-btn-sm" onClick={() => onAsk(hlProtectAsk({ coin: p.ticker, side: p.side }))} title={hlProtectAsk({ coin: p.ticker, side: p.side })}>
                          Protect
                        </AskButton>
                      ) : undefined
                    }
                  />
                ))}
              </ListBlock>
            ) : (
              <MarketsBlock n={4} compact onAsk={onAsk} />
            )}
          </>
        ) : cantRead ? (
          <>
            <p className="apgt-lead">Hyperliquid did not answer just now.</p>
            <div className="apgt-acts">
              <AskButton onClick={retry}>Try again</AskButton>
            </div>
          </>
        ) : (
          <>
            <p className="apgt-lead">Nothing open on Hyperliquid.</p>
            {prompts(tiles)[0] && (
              <div className="apgt-acts">
                <AskButton onClick={() => onAsk(prompts(tiles)[0].prompt)} title={prompts(tiles)[0].prompt}>
                  {prompts(tiles)[0].label}
                </AskButton>
              </div>
            )}
            <MarketsBlock n={4} compact onAsk={onAsk} />
          </>
        )}
      </SectionFrame>
    )
  }

  // full
  const note = cantRead ? undefined : live.staleSince != null ? 'the last read is over a minute old' : live.account ? 'live from Hyperliquid' : 'read from Hyperliquid'
  return (
    <SectionFrame server={server} note={note} className="apgt">
      {reading ? (
        <>
          <div className="apg-skel apg-skel--block" aria-label="Reading the account" />
          <MarketsBlock n={8} onAsk={onAsk} />
        </>
      ) : has && a ? (
        <>
          <AccountBand a={a} />
          {!live.account && live.failed && <p className="apgt-small">Hyperliquid did not answer the live read. These figures are from the last scan of this wallet.</p>}
          {live.account && a.unread.length > 0 && <p className="apgt-small">Not read just now: {a.unread.join(', ')}. Everything shown is as Hyperliquid returned it.</p>}
          {open ? (
            <PositionsBlock a={a} onAsk={onAsk} />
          ) : (
            <div className="apgt-empty">
              <p>Nothing is open. Pick a market below, or ask for one by name.</p>
              <Doors tiles={tiles} onAsk={onAsk} />
            </div>
          )}
          <OrdersBlock a={a} onAsk={onAsk} />
          <AutoTrades address={address} density={density} onAsk={onAsk} />
          {!open && a.orders.length === 0 && <CanDo held={null} onAsk={onAsk} />}
          <div className="apgt-grid hlx-pair">
            <FillsBlock a={a} />
            <FundingBlock a={a} />
          </div>
          <MarketsBlock n={8} onAsk={onAsk} />
        </>
      ) : cantRead ? (
        <div className="apgt-empty">
          <p>Hyperliquid did not answer just now. Your account and anything open on it are unchanged on the venue.</p>
          <div className="apgt-acts">
            <AskButton onClick={retry}>Try again</AskButton>
          </div>
        </div>
      ) : (
        <>
          <div className="apgt-empty">
            <p>
              {live.account
                ? 'This wallet has no Hyperliquid account yet. A deposit opens one, and a long or short is one sentence after that.'
                : 'A deposit opens a Hyperliquid account, and a long or short is one sentence after that.'}
            </p>
            <Doors tiles={tiles} onAsk={onAsk} />
          </div>
          <VenuePulse />
          <CanDo held={null} onAsk={onAsk} />
          {address && <AutoTrades address={address} density={density} onAsk={onAsk} />}
          <MarketsBlock n={8} onAsk={onAsk} />
        </>
      )}
    </SectionFrame>
  )
}

const mod: SectionModule = {
  Section: HyperliquidSection,
  headline: ({ tiles }) => (tiles.length === 0 ? null : hlHeadline(hlView(tiles))),
  quiet: ({ tiles }) => {
    const v = hlView(tiles)
    return !v.error && v.positions.length === 0 && v.openCount === 0
  },
}
export default mod
