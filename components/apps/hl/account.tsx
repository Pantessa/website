'use client'

// THE HYPERLIQUID ACCOUNT on the apps page (squad hyper, lane `account`,
// 2026-12-14). The pieces the section composes when Hyperliquid has the page
// to itself: the account band, the positions, the resting orders, the fills,
// the funding, and the strip of what one sentence can do here.
//
// Every number is one the venue returned (lib/hl-account). A part that was
// not read is blank or says so; nothing is filled in. Every button hands the
// chat a sentence: the page builds and signs nothing.
//
// Classes: components/apps/hl/account.css, prefix `hlx-`.

import { useState, type ReactNode } from 'react'
import TokenIcon from '@/components/TokenIcon'
import { AskButton } from '@/components/apps/parts'
import { fmtCompactUsd, fmtPrice, fmtUsdPlain, hlCloseAsk, hlProtectAsk } from '@/lib/apps-trade'
import { hlCancelAllAsk, hlCancelOrderAsk, hlNum, hlStopOrderAsk, hlTargetOrderAsk } from '@/lib/hl-asks'
import {
  HL_FUNDING_DAYS,
  HL_PERIODS,
  HL_PERIOD_LABEL,
  HL_PERIOD_WORDS,
  hlDefaultStops,
  hlSparkPath,
  type HlAccount,
  type HlCanDo,
  type HlFill,
  type HlFundingView,
  type HlOrder,
  type HlPeriodKey,
  type HlPos,
} from '@/lib/hl-account'
import './account.css'

type Ask = (text: string, opts?: { send?: boolean }) => void

// ── Words and numbers ────────────────────────────────────────────────────────

/** "$18,902.78": money with its cents, for the band's own figures. */
export function usd2(n: number): string {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
/** "+$194.19" · "-$3.10". A plain hyphen-minus. */
export function signedUsd2(n: number): string {
  if (Math.abs(n) < 0.005) return '$0.00'
  return `${n < 0 ? '-' : '+'}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function signedUsd(n: number): string {
  return `${n < 0 ? '-' : '+'}${fmtUsdPlain(Math.abs(n))}`
}
/** Green for money gained, red for money lost, plain when it rounds to zero. */
function moneyTone(n: number | null): string {
  if (n == null || Math.abs(n) < 0.005) return ''
  return n > 0 ? 'apgt-pos' : 'apgt-neg'
}
/** A price that may be far outside a market's range (a cross account's
 *  liquidation price on a small short): "$15.4M" past a million. */
function fmtPx(p: number): string {
  return p >= 1_000_000 ? fmtCompactUsd(p) : fmtPrice(p)
}
function fmtSize(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  return n.toLocaleString('en-US', { maximumSignificantDigits: 4 })
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function when(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  const d = new Date(t)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
function liqTone(pct: number | null): string {
  if (pct == null) return 'apgt-muted'
  return pct < 10 ? 'apgt-neg' : pct < 25 ? 'apgt-warn' : ''
}

/** The band's big figure, a size down when the number is long: an eight-
 *  figure account must not run out of its cell. */
function bigClass(text: string, tone = ''): string {
  const size = text.length > 14 ? ' hlx-big--xs' : text.length > 11 ? ' hlx-big--sm' : ''
  return `hlx-big sk-num${size}${tone ? ` ${tone}` : ''}`
}

function Block({ title, note, action, children }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="apg-list hlx-block">
      <div className="apg-list__head hlx-block__head">
        <span className="apg-eyebrow">{title}</span>
        <span className="hlx-block__right">
          {note && <span className="apg-list__note">{note}</span>}
          {action}
        </span>
      </div>
      {children}
    </div>
  )
}

function More({ shown, total, step, onMore, noun }: { shown: number; total: number; step: number; onMore: () => void; noun: string }) {
  if (shown >= total) return null
  const next = Math.min(step, total - shown)
  return (
    <button type="button" className="hlx-more" onClick={onMore}>
      Show {next} more {noun}
      <span className="hlx-more__n">{shown} of {total}</span>
    </button>
  )
}

// ── The account band ─────────────────────────────────────────────────────────

function Spark({ series, up }: { series: [number, number][]; up: boolean }) {
  const W = 320
  const H = 56
  const s = hlSparkPath(series, W, H, 3)
  if (!s) return <div className="hlx-spark hlx-spark--flat" aria-hidden />
  return (
    <svg className="hlx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden focusable="false">
      {s.zeroY != null && <line className="hlx-spark__zero" x1="0" x2={W} y1={s.zeroY} y2={s.zeroY} />}
      <path className={up ? 'hlx-spark__line hlx-spark__line--up' : 'hlx-spark__line hlx-spark__line--down'} d={s.d} />
    </svg>
  )
}

export function AccountBand({ a }: { a: HlAccount }) {
  const [period, setPeriod] = useState<HlPeriodKey>('day')
  const p = a.periods?.[period] ?? null
  const closest = a.positions.reduce<HlPos | null>((best, x) => (x.liqDistancePct != null && (best == null || x.liqDistancePct < (best.liqDistancePct as number)) ? x : best), null)
  const n = a.positions.length
  return (
    <div className="hlx-band sk-card" data-hl-band>
      <div className="hlx-cell">
        <span className="sk-label">Account value</span>
        <span className={bigClass(a.accountUsd != null ? usd2(a.accountUsd) : '')} data-hl-value>
          {a.accountUsd != null ? usd2(a.accountUsd) : <span className="hlx-blank" aria-label="not read yet" />}
        </span>
        <span className="hlx-sub">
          {a.unrealizedUsd != null && n > 0 ? (
            <>
              Unrealized <b className={`sk-num ${moneyTone(a.unrealizedUsd)}`}>{signedUsd2(a.unrealizedUsd)}</b>
            </>
          ) : a.accountScope === 'all' ? (
            'Perps and spot together'
          ) : (
            'The perp account'
          )}
        </span>
        <span className="hlx-sub hlx-sub--quiet">
          {n === 0 ? 'Nothing open' : `${n} open`}
          {a.leverage != null && a.leverage >= 0.005 ? `, ${a.leverage.toFixed(2)}x of the account` : ''}
          {a.orders.length > 0 ? `, ${a.orders.length} ${a.orders.length === 1 ? 'order' : 'orders'} resting` : ''}
        </span>
      </div>

      <div className="hlx-cell hlx-cell--pnl">
        <div className="hlx-cell__head">
          <span className="sk-label">P&amp;L</span>
          <div className="sk-seg hlx-seg" role="group" aria-label="P&L period">
            {HL_PERIODS.map((k) => (
              <button key={k} type="button" aria-pressed={k === period} onClick={() => setPeriod(k)} data-hl-period={k}>
                {HL_PERIOD_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        {p ? (
          <>
            <span className={bigClass(signedUsd2(p.pnlUsd), moneyTone(p.pnlUsd))} data-hl-pnl>
              {signedUsd2(p.pnlUsd)}
            </span>
            <Spark series={p.pnl} up={p.pnlUsd >= 0} />
            <span className="hlx-sub hlx-sub--quiet">
              {p.volumeUsd > 0 ? `${fmtCompactUsd(p.volumeUsd)} traded in ${HL_PERIOD_WORDS[period]}` : `No trades in ${HL_PERIOD_WORDS[period]}`}
            </span>
          </>
        ) : (
          <>
            <span className="hlx-big">
              <span className="hlx-blank" aria-label="not read yet" />
            </span>
            <div className="hlx-spark hlx-spark--flat" aria-hidden />
            <span className="hlx-sub hlx-sub--quiet">{a.unread.includes('P&L history') ? 'The P&L history could not be read just now.' : 'Reading the P&L history'}</span>
          </>
        )}
      </div>

      <div className="hlx-cell">
        <span className="sk-label">Available to trade</span>
        <span className={bigClass(a.availableUsd != null ? usd2(a.availableUsd) : '')}>{a.availableUsd != null ? usd2(a.availableUsd) : <span className="hlx-blank" aria-label="not read yet" />}</span>
        <span className="hlx-meter" role="img" aria-label={a.marginSharePct != null ? `${a.marginSharePct.toFixed(1)}% of the perp account is margin in use` : 'Margin in use'}>
          {(a.marginSharePct ?? 0) > 0 && <span className="hlx-meter__fill" style={{ width: `${Math.min(100, a.marginSharePct as number)}%` }} />}
        </span>
        <span className="hlx-sub">
          {a.marginUsedUsd != null ? (
            <>
              Margin in use <b className="sk-num">{usd2(a.marginUsedUsd)}</b>
              {a.marginSharePct != null ? `, ${a.marginSharePct.toFixed(1)}%` : ''}
            </>
          ) : (
            'Margin in use'
          )}
        </span>
        <span className="hlx-sub hlx-sub--quiet">
          {closest ? (
            <>
              Closest liquidation{' '}
              <span className="hlx-nowrap">
                {closest.ticker} <span className={`sk-num ${liqTone(closest.liqDistancePct)}`}>{(closest.liqDistancePct as number).toFixed(1)}% away</span>
              </span>
            </>
          ) : n > 0 ? (
            'No liquidation price on any position'
          ) : a.unified ? (
            'Spot USDC backs the perps on this account'
          ) : (
            'No margin at work'
          )}
        </span>
      </div>
    </div>
  )
}

// ── Positions ────────────────────────────────────────────────────────────────

function Cell({ k, area, children, className }: { k: string; area: string; children: ReactNode; className?: string }) {
  return (
    <span className={`hlx-c hlx-c--${area}${className ? ` ${className}` : ''}`} role="cell">
      <span className="hlx-c__k">{k}</span>
      {children}
    </span>
  )
}

/** The sentence a row's Stop / Target button fills the composer with. */
function stopAsks(p: HlPos): { stop: { ask: string; px: number } | null; target: { ask: string; px: number } | null } {
  // Stop and target orders build on the main book and on `xyz` (the bare
  // ticker resolves there); other builder dexes are shown, not traded.
  const d = p.dex === '' || p.dex === 'xyz' ? hlDefaultStops(p) : null
  if (!d) return { stop: null, target: null }
  return {
    stop: { px: d.stop, ask: hlStopOrderAsk({ coin: p.ticker, side: p.side, price: d.stop }) },
    target: { px: d.target, ask: hlTargetOrderAsk({ coin: p.ticker, side: p.side, price: d.target }) },
  }
}

function PositionRow({ p, onAsk }: { p: HlPos; onAsk: Ask }) {
  const asks = stopAsks(p)
  // The order layer builds on the main book and the xyz dex. A position on
  // another builder dex is shown and left alone.
  const canAct = p.dex === '' || p.dex === 'xyz'
  const close = hlCloseAsk({ coin: p.ticker, side: p.side })
  const protect = hlProtectAsk({ coin: p.ticker, side: p.side })
  const resting = [p.stop ? `Stop resting at ${fmtPx(p.stop.price)}` : null, p.target ? `Target resting at ${fmtPx(p.target.price)}` : null].filter(Boolean).join(', ')
  return (
    <div className="hlx-pos" role="row" data-hl-position={p.coin}>
      <span className="hlx-c hlx-c--mkt apgt-mkt" role="cell">
        <TokenIcon symbol={p.ticker} size={28} />
        <span className="apgt-mkt__text">
          <span className="apgt-mkt__name">
            {p.ticker}
            {p.dex && <span className="hlx-tag">{p.dex}</span>}
          </span>
          <span className="apgt-small">
            <span className={p.side === 'long' ? 'apgt-pos' : 'apgt-neg'}>{p.side === 'long' ? 'Long' : 'Short'}</span>
            {p.leverage ? ` ${p.leverage}x` : ''}
            {p.leverageType === 'isolated' ? ' isolated' : ''}
          </span>
        </span>
      </span>
      <Cell k="Size" area="size">
        <span className="apgt-num">{fmtUsdPlain(p.valueUsd)}</span>
        <span className="apgt-num hlx-c__sub">{p.size != null ? `${fmtSize(p.size)} ${p.ticker}` : ''}</span>
      </Cell>
      <Cell k="Entry, mark" area="entry">
        <span className="apgt-num">{p.entryPx != null ? fmtPx(p.entryPx) : ''}</span>
        <span className="apgt-num hlx-c__sub">{p.markPx != null ? fmtPx(p.markPx) : ''}</span>
      </Cell>
      <Cell k="P&L" area="pnl">
        <span className={`apgt-num ${moneyTone(p.pnlUsd)}`}>{signedUsd(p.pnlUsd)}</span>
        <span className={`apgt-num hlx-c__sub ${moneyTone(p.roePct)}`}>{p.roePct != null ? `${p.roePct >= 0 ? '+' : ''}${p.roePct.toFixed(1)}% on margin` : ''}</span>
      </Cell>
      <Cell k="Liquidation" area="liq">
        {/* "none" is the venue's own null. A row drawn from the scan's tile
            (no mark yet) does not know the price, so it says nothing. */}
        <span className="apgt-num">{p.liqPx != null ? fmtPx(p.liqPx) : p.markPx == null || p.liqDistancePct != null ? '' : <span className="apgt-muted">none</span>}</span>
        <span className={`apgt-num hlx-c__sub ${liqTone(p.liqDistancePct)}`}>
          {p.liqDistancePct != null ? (p.liqDistancePct >= 1000 ? 'far away' : `${p.liqDistancePct.toFixed(1)}% away`) : ''}
        </span>
      </Cell>
      <Cell k="Funding" area="fund">
        <span className={`apgt-num ${moneyTone(p.fundingUsd)}`}>{p.fundingUsd != null ? signedUsd2(p.fundingUsd) : ''}</span>
        <span className="hlx-c__sub">{p.fundingUsd == null ? '' : Math.abs(p.fundingUsd) < 0.005 ? 'since open' : p.fundingUsd > 0 ? 'received' : 'paid'}</span>
      </Cell>
      <span className="hlx-c hlx-c--acts" role="cell">
        <span className="hlx-resting">{resting || (!canAct ? `On the ${p.dex} dex: shown here, traded on Hyperliquid` : '')}</span>
        {canAct && (
          <span className="apgt-acts hlx-acts">
            {asks.stop && !p.stop && (
              <AskButton className="apgt-btn-sm" onClick={() => onAsk(asks.stop!.ask, { send: false })} title={`${asks.stop.ask}. A stop order that rests on Hyperliquid. Change the price before you send it.`}>
                <span>
                  Stop<span className="hlx-at"> at {fmtPx(asks.stop.px)}</span>
                </span>
              </AskButton>
            )}
            {asks.target && !p.target && (
              <AskButton className="apgt-btn-sm" onClick={() => onAsk(asks.target!.ask, { send: false })} title={`${asks.target.ask}. A target order that rests on Hyperliquid. Change the price before you send it.`}>
                <span>
                  Target<span className="hlx-at"> at {fmtPx(asks.target.px)}</span>
                </span>
              </AskButton>
            )}
            {p.dex === '' && (
              <AskButton className="apgt-btn-sm" onClick={() => onAsk(protect)} title={protect}>
                Protect
              </AskButton>
            )}
            <AskButton className="apgt-btn-sm" strong onClick={() => onAsk(close)} title={close}>
              Close
            </AskButton>
          </span>
        )}
      </span>
    </div>
  )
}

const POS_CAP = 12

export function PositionsBlock({ a, onAsk }: { a: HlAccount; onAsk: Ask }) {
  const [shown, setShown] = useState(POS_CAP)
  const n = a.positions.length
  if (n === 0) return null
  return (
    <Block title="Positions" note={`${n} open, P&L at the mark`}>
      <div className="hlx-tbl hlx-tbl--pos" role="table" aria-label="Open positions">
        <div className="hlx-pos hlx-pos--head" role="row">
          <span className="apg-eyebrow hlx-c--mkt" role="columnheader">Market</span>
          <span className="apg-eyebrow hlx-c--size" role="columnheader">Size</span>
          <span className="apg-eyebrow hlx-c--entry" role="columnheader">Entry, mark</span>
          <span className="apg-eyebrow hlx-c--pnl" role="columnheader">P&amp;L</span>
          <span className="apg-eyebrow hlx-c--liq" role="columnheader">Liquidation</span>
          <span className="apg-eyebrow hlx-c--fund" role="columnheader">Funding</span>
        </div>
        {a.positions.slice(0, shown).map((p) => (
          <PositionRow key={`${p.coin}-${p.side}`} p={p} onAsk={onAsk} />
        ))}
      </div>
      <More shown={Math.min(shown, n)} total={n} step={POS_CAP} onMore={() => setShown((s) => s + POS_CAP)} noun="positions" />
    </Block>
  )
}

// ── Open orders ──────────────────────────────────────────────────────────────

function orderWords(o: HlOrder): string {
  const side = o.side === 'buy' ? 'Buy' : 'Sell'
  const kind = o.kind === 'limit' ? 'limit' : o.kind === 'stop' ? 'stop' : 'target'
  return `${side} ${kind}${o.reduceOnly && o.kind === 'limit' ? ', reduce only' : ''}`
}

const ORDER_CAP = 6

export function OrdersBlock({ a, onAsk }: { a: HlAccount; onAsk: Ask }) {
  const [shown, setShown] = useState(ORDER_CAP)
  const n = a.orders.length
  const failed = a.unread.includes('open orders')
  if (n === 0) {
    if (!failed) return null
    return (
      <Block title="Open orders">
        <p className="apgt-small">The open orders could not be read just now. They are unchanged on Hyperliquid.</p>
      </Block>
    )
  }
  const now = Date.now()
  const all = hlCancelAllAsk()
  return (
    <Block
      title="Open orders"
      note={`${n} resting on Hyperliquid`}
      action={
        n > 1 ? (
          <AskButton className="apgt-btn-sm" onClick={() => onAsk(all)} title={all}>
            Cancel all
          </AskButton>
        ) : undefined
      }
    >
      <div className="hlx-tbl hlx-tbl--ord" role="table" aria-label="Open orders">
        <div className="hlx-row hlx-row--head" role="row">
          <span className="apg-eyebrow" role="columnheader">Order</span>
          <span className="apg-eyebrow apgt-r" role="columnheader">Price</span>
          <span className="apg-eyebrow apgt-r" role="columnheader">Size</span>
          <span className="apg-eyebrow apgt-r hlx-hide-n" role="columnheader">Placed</span>
          <span role="columnheader" />
        </div>
        {a.orders.slice(0, shown).map((o) => {
          // The order layer cancels on the main book and the xyz dex.
          const cancel = o.dex === '' || o.dex === 'xyz' ? hlCancelOrderAsk({ coin: o.ticker, oid: o.oid }) : null
          return (
            <div key={o.oid} className="hlx-row" role="row" data-hl-order={o.oid}>
              <span className="apgt-mkt" role="cell">
                <TokenIcon symbol={o.ticker} size={24} />
                <span className="apgt-mkt__text">
                  <span className="apgt-mkt__name">
                    {o.ticker}
                    {o.dex && <span className="hlx-tag">{o.dex}</span>}
                  </span>
                  <span className="apgt-small">{orderWords(o)}</span>
                </span>
              </span>
              <span className="apgt-num apgt-r" role="cell">
                {o.kind !== 'limit' && o.triggerWhen ? <span className="hlx-quiet">{o.triggerWhen} </span> : null}
                {fmtPx(o.price)}
              </span>
              <span className="apgt-num apgt-r" role="cell">
                {o.size != null ? fmtSize(o.size) : <span className="hlx-quiet">whole position</span>}
              </span>
              <span className="apgt-num apgt-r hlx-hide-n hlx-quiet" role="cell">
                {o.placedAt != null ? when(o.placedAt, now) : ''}
              </span>
              <span className="apgt-acts apgt-acts--row" role="cell">
                {cancel && (
                  <AskButton className="apgt-btn-sm" onClick={() => onAsk(cancel)} title={cancel}>
                    Cancel
                  </AskButton>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <More shown={Math.min(shown, n)} total={n} step={20} onMore={() => setShown((s) => s + 20)} noun="orders" />
    </Block>
  )
}

// ── Recent fills ─────────────────────────────────────────────────────────────

const FILL_CAP = 8

/** "$0.10" · "$0.0060" · "+$0.0021" (a rebate) · "0.02 HYPE". */
function fmtFee(f: HlFill): string {
  const abs = Math.abs(f.fee)
  if (f.feeToken !== 'USDC') return `${hlNum(abs)} ${f.feeToken}`
  const s = `$${abs.toFixed(abs > 0 && abs < 0.01 ? 4 : 2)}`
  return f.fee < 0 ? `+${s}` : s
}

function FillRow({ f, now }: { f: HlFill; now: number }) {
  const long = /long/i.test(f.dir.split('>').pop() ?? f.dir)
  const opens = /^open/i.test(f.dir)
  return (
    <div className="hlx-row" role="row">
      <span className="apgt-mkt" role="cell">
        <TokenIcon symbol={f.ticker} size={24} />
        <span className="apgt-mkt__text">
          <span className="apgt-mkt__name">{f.ticker}</span>
          <span className="apgt-small">
            <span className={opens ? (long ? 'apgt-pos' : 'apgt-neg') : ''}>{f.dir}</span>
            <span className="hlx-quiet">, {when(f.time, now)}</span>
          </span>
        </span>
      </span>
      <span className="apgt-num apgt-r" role="cell">{fmtPx(f.px)}</span>
      <span className="apgt-num apgt-r hlx-hide-n" role="cell">{fmtSize(f.size)}</span>
      <span className={`apgt-num apgt-r ${moneyTone(f.closedPnlUsd)}`} role="cell">
        {f.closedPnlUsd != null ? signedUsd2(f.closedPnlUsd) : ''}
      </span>
      <span className="apgt-num apgt-r hlx-hide-n hlx-quiet" role="cell" title={f.fee < 0 ? 'A rebate: the venue paid this fill' : undefined}>
        {fmtFee(f)}
      </span>
    </div>
  )
}

export function FillsBlock({ a }: { a: HlAccount }) {
  const [shown, setShown] = useState(FILL_CAP)
  if (a.fills == null) {
    if (!a.unread.includes('fills')) return null
    return (
      <Block title="Recent fills">
        <p className="apgt-small">The fills could not be read just now.</p>
      </Block>
    )
  }
  const n = a.fills.length
  if (n === 0) return null
  const now = Date.now()
  return (
    <Block title="Recent fills" note={a.fillsSkipped > 0 ? 'perp fills, newest first' : 'newest first'}>
      <div className="hlx-tbl hlx-tbl--fill" role="table" aria-label="Recent fills">
        <div className="hlx-row hlx-row--head" role="row">
          <span className="apg-eyebrow" role="columnheader">Fill</span>
          <span className="apg-eyebrow apgt-r" role="columnheader">Price</span>
          <span className="apg-eyebrow apgt-r hlx-hide-n" role="columnheader">Size</span>
          <span className="apg-eyebrow apgt-r" role="columnheader">Closed P&amp;L</span>
          <span className="apg-eyebrow apgt-r hlx-hide-n" role="columnheader">Fee</span>
        </div>
        {a.fills.slice(0, shown).map((f) => (
          <FillRow key={f.key} f={f} now={now} />
        ))}
      </div>
      <More shown={Math.min(shown, n)} total={n} step={20} onMore={() => setShown((s) => s + 20)} noun="fills" />
    </Block>
  )
}

// ── Funding ──────────────────────────────────────────────────────────────────

const FUND_CAP = 6

export function fundingSentence(f: HlFundingView): string {
  return `net. ${usd2(f.paidUsd)} paid and ${usd2(f.receivedUsd)} received.`
}

export function FundingBlock({ a }: { a: HlAccount }) {
  const [shown, setShown] = useState(FUND_CAP)
  const f = a.funding
  if (!f) {
    if (!a.unread.includes('funding')) return null
    return (
      <Block title="Funding">
        <p className="apgt-small">The funding history could not be read just now.</p>
      </Block>
    )
  }
  if (f.markets.length === 0) return null
  const n = f.markets.length
  // An account in many markets has more rows than the page reads: the note
  // then says which part of the week the totals cover.
  const span = f.complete || f.until == null ? `last ${HL_FUNDING_DAYS} days` : `the first ${Math.max(1, Math.round((f.until - f.since) / 3_600_000))} hours of the last ${HL_FUNDING_DAYS} days`
  return (
    <Block title="Funding" note={span}>
      <p className="hlx-fundline">
        <b className={`sk-num ${moneyTone(f.netUsd)}`}>{signedUsd2(f.netUsd)}</b>
        <span>{fundingSentence(f)}</span>
      </p>
      <div className="hlx-tbl hlx-tbl--fund" role="table" aria-label="Funding by market">
        <div className="hlx-row hlx-row--head" role="row">
          <span className="apg-eyebrow" role="columnheader">Market</span>
          <span className="apg-eyebrow apgt-r hlx-hide-n" role="columnheader">Paid</span>
          <span className="apg-eyebrow apgt-r hlx-hide-n" role="columnheader">Received</span>
          <span className="apg-eyebrow apgt-r" role="columnheader">Net</span>
        </div>
        {f.markets.slice(0, shown).map((m) => (
          <div key={m.coin} className="hlx-row hlx-row--tight" role="row">
            <span className="apgt-mkt" role="cell">
              <TokenIcon symbol={m.ticker} size={20} />
              <span className="apgt-mkt__name">{m.ticker}</span>
            </span>
            <span className="apgt-num apgt-r hlx-hide-n hlx-quiet" role="cell">{m.paidUsd > 0 ? usd2(m.paidUsd) : ''}</span>
            <span className="apgt-num apgt-r hlx-hide-n hlx-quiet" role="cell">{m.receivedUsd > 0 ? usd2(m.receivedUsd) : ''}</span>
            <span className={`apgt-num apgt-r ${moneyTone(m.netUsd)}`} role="cell">{signedUsd2(m.netUsd)}</span>
          </div>
        ))}
      </div>
      <More shown={Math.min(shown, n)} total={n} step={12} onMore={() => setShown((s) => s + 12)} noun="markets" />
    </Block>
  )
}

// ── What one sentence can do here ────────────────────────────────────────────

export function CanDoStrip({ items, onAsk }: { items: HlCanDo[]; onAsk: Ask }) {
  if (items.length === 0) return null
  return (
    <div className="hlx-can" data-hl-can>
      {items.map((c) => (
        <div key={c.id} className="hlx-can__cell">
          <span className="sk-label">{c.label}</span>
          <p className="hlx-can__line">{c.line}</p>
          <button type="button" className="hlx-chip" onClick={() => onAsk(c.ask, { send: false })} title="Puts this sentence in the chat box. Nothing is sent until you send it." data-hl-can-chip={c.id}>
            {c.ask}
          </button>
        </div>
      ))}
    </div>
  )
}
