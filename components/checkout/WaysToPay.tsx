'use client'

// The list of ways to pay (2026-12-18), shared by Checkout's pay page (components/checkout/FundOrder) and an intent
// link's landing (components/link-pay/LinkWays).
//
// One row per holding that can pay, the USDC on Base first, and the buyer picks (Nate, 2026-12-18: "here are the 6
// ways you can do it... USDC on Base, USDC on Ethereum, AAPL on Robinhood"). A row that covers it alone is picked
// alone; rows that cover part combine. It asks the SERVER what the wallet holds and what plan covers the amount (POST
// `endpoint`): this component sends only the wallet's address and which rows are picked, and draws what comes back.
// It computes no amount and writes no sentence. `children` is the plain button for USDC on Base, drawn when that is
// the way picked (and whenever the wallet could not be read, so paying never waits on this list).
//
// The start button asks the server to start and hands the server's own sentence to `onAsk`. Nothing is built or sent
// from here. The words that differ between an order and a link's buy come in as `words`; the rules do not differ.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import TokenIcon from '@/components/TokenIcon'
import { getChainMark } from '@/components/chain-marks'
import './checkout.css'

export interface WaySource {
  id: string
  chain: string
  symbol: string
  kind: 'direct' | 'swap' | 'bridge' | 'stock'
  balance: number
  valueUsd: number
  spendableUsd: number
  unavailable?: string
  /** Covers the order by itself (the server's reading). */
  alone?: boolean
  /** The shop takes this holding as it is: picking it SENDS it, nothing is sold (lib/checkout/stock-direct). */
  direct?: boolean
  signatures?: number
  minutes?: number
}
interface Leg {
  sourceId: string
  kind: string
  symbol: string
  chain: string
  amount: string
  usd: number
  sentence: string
  /** Delivers gas to the chain the plan ends on (a link's buy, for a wallet with no ETH there). */
  gas?: boolean
}
export interface WaysAnswer {
  status?: string
  available?: boolean
  reason?: string
  amountUsdc?: string
  buffer?: { pct: number; minUsd: number }
  sources?: WaySource[]
  selected?: string[]
  plan?: { kind: 'direct' | 'legs' | 'short' | 'send'; heldUsd: number; shortUsd?: number; targetUsd?: number; coveredUsd?: number; missingUsd?: number; signatures?: number; minutes?: number; gasUsd?: number; legs?: Leg[] }
  coverable?: boolean
  mostUsd?: number
  neededUsd?: number
  stocks?: boolean
  /** The shop takes shares as they are: share rows send, and combine only with each other. */
  direct?: boolean
  notice?: string
  ask?: string
  /** A link's buy, in the server's words ("Buy $50 of ETH on Base"). */
  final?: string
  gas?: { usd: number; chain: string }
}

/** What the stock door priced for a pick: the shares the wallet is asked to send, and what they are worth. Display only. */
export interface QuotedLeg {
  symbol: string
  amount: string
  usd: number
}

/** The words that differ between an order's payment and a link's buy. */
export interface WaysWords {
  reading: string
  failed: string
  /** "less than this order needs." */
  nothingHead: string
  /** After "Nothing else in this wallet can cover it[...]. " */
  nothingTail: string
  /** The whole "nothing here can pay" panel in the host's own words, when it wants to say exact amounts. */
  nothing?: (a: WaysAnswer) => { head: string; body: string }
  /** After "$60.00 · covers it · " on the USDC on Base row. */
  directCost: (s: WaySource) => string
  /** The plan's last line. */
  lastStep: (a: WaysAnswer) => string
  /** "this order" in "to cover this order plus ...". */
  thing: string
  /** After the signatures and minutes, or empty. */
  sumTail: string
  startLabel: string
  shortTail: string
  startFailed: string
  /** After "Send about 0.12 AAPL on Robinhood Chain (about $40.00) ": "to Casa Azul". */
  sendTo?: string
  sendLabel?: string
  /** The start button of a plan that sells shares ("Sell shares and pay"). */
  sellLabel?: string
  /** Which of the two things a share row is, in the host's words: sold for USDC in the buyer's own wallet... */
  rowSold?: string
  /** ...or sent as they are, to a store that takes shares. */
  rowShares?: string
  /** The same, under the picked way's name over the button. */
  planSold?: string
  planShares?: string
}

const usd = (v: number | undefined) => `$${(v ?? 0).toFixed(2)}`
/** How many rows the checkout layout shows beside the picked ones before "Show all N ways". */
export const MORE_WAYS = 4
const units = (v: number) => (v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toPrecision(4))
/** Does the USDC on Base cover the order alone? A plan that sends shares carries no USDC (its heldUsd is 0), so this
 *  is also read from the USDC row itself, which the server marks `alone` in every plan. */
const usdcCoversOf = (a: WaysAnswer) => (a.plan?.heldUsd ?? 0) >= Number(a.amountUsdc ?? Infinity) || (a.sources ?? []).some((s) => s.kind === 'direct' && s.balance > 0 && s.alone === true)
/** Nothing this wallet holds can pay: no USDC that covers, and no other holding (or no set of them) that does. */
const nothingOf = (a: WaysAnswer) => !usdcCoversOf(a) && (!(a.sources ?? []).some((s) => s.kind !== 'direct' && !s.unavailable) || a.coverable === false)

export default function WaysToPay({
  endpoint,
  payer,
  words,
  onAsk,
  onAnswer,
  startClassName = 'btn btn--solid cko__pay',
  focused = false,
  send,
  children,
}: {
  endpoint: string
  payer: `0x${string}`
  words: WaysWords
  /** The server's sentence for the plan that was started. */
  onAsk: (ask: string) => void
  /** Every answer the server gives to a read (null when it could not be read): for a host that falls back. */
  onAnswer?: (a: WaysAnswer | null) => void
  startClassName?: string
  /** The checkout layout (Checkout's pay page, squad simplify 2026-12-18): the way the server's plan picked is named
   *  above the button, the button comes first, then at most MORE_WAYS other rows and the rest behind "Show all".
   *  Same rows, same picks, same plan: only the order on screen and how many rows show. Off for a link's buy. */
  focused?: boolean
  /** The button that sends shares to a shop that takes them (plan kind `send`). The host draws it: this list sends nothing. */
  send?: (ctx: {
    selected: string[]
    noticeSeen: boolean
    frozen: boolean
    label: string
    className: string
    /** The stock door priced this pick: the step line shows these numbers from now on. Display only. */
    onQuoted: (legs: QuotedLeg[]) => void
    /** The stock door refused to price this pick, in its own sentence: the list is read again. */
    onRefused: (said: string) => void
  }) => ReactNode
  children?: ReactNode
}) {
  const heard = useRef(onAnswer)
  heard.current = onAnswer
  const [answer, setAnswer] = useState<WaysAnswer | null>(null)
  const [state, setState] = useState<'reading' | 'ready' | 'failed' | 'starting'>('reading')
  const [note, setNote] = useState<string | null>(null)
  const [noticeSeen, setNoticeSeen] = useState(false)
  // The checkout layout's "Show all N ways".
  const [showAll, setShowAll] = useState(false)
  // What the stock door priced, and for which pick: shown in the step line in place of the list's estimate.
  const [quoted, setQuoted] = useState<{ pick: string; legs: QuotedLeg[] } | null>(null)
  const turn = useRef(0)

  const ask = useCallback(
    async (body: Record<string, unknown>): Promise<WaysAnswer | null> => {
      try {
        const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payer, ...body }) })
        return (await res.json().catch(() => null)) as WaysAnswer | null
      } catch {
        return null
      }
    },
    [endpoint, payer],
  )

  const read = useCallback(
    async (select?: string[]) => {
      const mine = ++turn.current
      setNote(null)
      const data = await ask(select ? { select } : {})
      if (mine !== turn.current) return
      heard.current?.(data && (data.sources || data.available === false) ? data : null)
      if (!data || !data.sources) {
        setState('failed')
        setNote(data?.reason ?? null)
        return
      }
      setAnswer(data)
      setState('ready')
    },
    [ask],
  )

  useEffect(() => {
    setState('reading')
    setAnswer(null)
    setNoticeSeen(false)
    void read()
  }, [read])

  // Before the first answer the order's own button stands alone: paying never waits on this list.
  if (!answer && state === 'reading') {
    return (
      <>
        {children}
        <p className="cko__fine" data-cko-fund="reading" role="status">
          {words.reading}
        </p>
      </>
    )
  }
  if (state === 'failed' || !answer) {
    return (
      <>
        {children}
        <p className="cko__note mono" data-cko-fund="failed" role="status">
          {note ?? words.failed}{' '}
          <button type="button" className="cko__link" onClick={() => void read()}>
            Read it again
          </button>
        </p>
      </>
    )
  }
  if (answer.available === false) return <>{children}</>

  const plan = answer.plan
  const listed = answer.sources ?? []
  const direct = listed.filter((s) => s.kind === 'direct' && s.balance > 0)
  const sources = listed.filter((s) => s.kind !== 'direct')
  const ticked = new Set(answer.selected ?? [])
  const usable = sources.filter((s) => !s.unavailable)
  // Drawn under "nothing here can pay", so a holding that only lacks gas is not passed over in silence.
  const blocked = sources.filter((s) => !!s.unavailable)
  const sending = plan?.kind === 'send'
  const legs = plan?.kind === 'legs' || sending ? (plan.legs ?? []) : []
  // Words only: does the plan sell shares (a share leg of a conversion plan), and is that all it does?
  const soldLeg = sending ? undefined : legs.find((l) => l.kind === 'stock' && !l.gas)
  const sellsOnly = !!soldLeg && legs.filter((l) => !l.gas).every((l) => l.kind === 'stock')
  const buffer = answer.buffer ? `${Math.round(answer.buffer.pct * 100)}% (at least ${usd(answer.buffer.minUsd)})` : 'a little'
  const heldCovers = (plan?.heldUsd ?? 0) >= Number(answer.amountUsdc ?? Infinity)
  const usdcCovers = usdcCoversOf(answer)
  const reading = state === 'reading'
  const frozen = reading || state === 'starting'
  const nothing = nothingOf(answer)
  const ways = usable.length + (usdcCovers ? 1 : 0)
  // The same pick, written the same way whatever order it was ticked in.
  const pickKey = [...ticked].sort().join(',')
  const quotedLegs = sending && quoted?.pick === pickKey ? quoted.legs : null

  const pick = (next: string[]) => {
    setState('reading')
    void read(next)
  }
  // A way that covers the order alone is picked alone; ways that cover part combine.
  const toggle = (s: WaySource) => {
    if (ticked.has(s.id)) return pick([...ticked].filter((id) => id !== s.id))
    const combining = [...ticked].every((id) => !sources.find((x) => x.id === id)?.alone)
    // Shares a shop takes as they are go in one transaction on their own chain: they combine with each other, never
    // with a conversion.
    const sameWay = [...ticked].every((id) => !!sources.find((x) => x.id === id)?.direct === !!s.direct)
    pick(s.alone || !combining || !sameWay ? [s.id] : [...ticked, s.id])
  }

  // The stock door refused to price the pick (the shares' price moved, or the wallet's gas did): the list on screen is
  // older than the door's answer. Read the wallet again, fresh, then plan the SAME pick from that reading, so the rows,
  // the plan and the words agree. A pick is planned from the reading before it, which is why the fresh read comes first.
  // Both are the list's own request: the wallet's address and which rows are picked, nothing else. A row the fresh
  // reading no longer offers is not picked again; if none of the pick is left, the list starts over and the notice is
  // asked for again, so a different holding is never sent on an old tick.
  const reread = async (said: string) => {
    const mine = ++turn.current
    const kept = [...ticked]
    setState('reading')
    setNote(said)
    let data = await ask({})
    if (mine !== turn.current) return
    const still = kept.filter((id) => data?.sources?.some((s) => s.id === id && !s.unavailable))
    if (data?.sources && still.length > 0) data = await ask({ select: still })
    else setNoticeSeen(false)
    if (mine !== turn.current) return
    heard.current?.(data && (data.sources || data.available === false) ? data : null)
    if (!data || !data.sources) {
      setState('failed')
      setNote(data?.reason ?? said)
      return
    }
    setAnswer(data)
    setState('ready')
    // The list now says in its own words, from this reading, that the same pick does not cover: the door's sentence
    // would say it a second time, from an older reading.
    if (data.plan?.kind === 'short' && still.length === kept.length) setNote(null)
  }

  const start = async () => {
    setState('starting')
    setNote(null)
    const data = await ask({ select: [...ticked], start: true, ...(answer.notice ? { stockNoticeSeen: noticeSeen } : {}) })
    if (!data?.ask) {
      setNote(data?.reason ?? words.startFailed)
      if (data?.sources) setAnswer(data)
      setState('ready')
      return
    }
    onAsk(data.ask)
  }

  // A share row says what is held and what it is worth in its own line (a phone has no room for the units column).
  const holds = (s: WaySource) => `Holds ${units(s.balance)} ${s.symbol}, worth ${usd(s.valueUsd)}`
  const meta = (s: WaySource) =>
    s.unavailable
      ? s.kind === 'stock' && s.valueUsd > 0
        ? `${holds(s)} · cannot pay yet`
        : 'not usable'
      : s.direct
        ? `${holds(s)} · ${s.alone ? 'covers it · 1 transaction' : 'covers part'}`
        : s.kind === 'stock'
          ? `${holds(s)} · ${s.alone ? `covers it · ${s.signatures} signatures, about ${s.minutes} min in all` : 'covers part'}`
          : `${usd(s.valueUsd)} · ${s.alone ? `covers it · ${s.signatures} signatures, about ${s.minutes} min` : 'covers part'}`
  // Which of the two things a share row is: sold for USDC in the buyer's own wallet, or sent as it is.
  const rowKind = (s: WaySource) => (s.kind !== 'stock' ? null : s.direct ? (words.rowShares ?? 'Shares as they are. Nothing is sold.') : (words.rowSold ?? 'Sold for USDC in your own wallet.'))

  // A row's mark: the holding's own art with its chain's badge on the corner. The chain's key is the row id's prefix.
  const mark = (s: WaySource) => {
    const Chain = getChainMark(s.id.split(':')[0])
    return (
      <span className="cko__mark" aria-hidden>
        <TokenIcon symbol={s.symbol} size={32} chain={s.chain} />
        {Chain ? (
          <span className="cko__markchain">
            <Chain size={14} />
          </span>
        ) : null}
      </span>
    )
  }
  // Every row is a switch (Nate, 2026-12-19): the words sit on the left, the switch on the right. It is still a
  // checkbox underneath, so a screen reader and the drives read it the same way.
  const directRow = (s: WaySource) => (
    <li key={s.id} className="cko__source" data-cko-source={s.id} data-cko-source-state={usdcCovers ? (ticked.size === 0 ? 'on' : 'off') : sending ? 'off' : 'first'}>
      <label>
        {mark(s)}
        <input type="checkbox" role="switch" className="cko__switch" checked={usdcCovers ? ticked.size === 0 : sending ? false : true} disabled={!usdcCovers || frozen || ticked.size === 0} onChange={() => pick([])} />
        <span className="cko__sourcename">
          {s.symbol} <em>on {s.chain}</em>
        </span>
        <span className="cko__sourceusd mono">{usdcCovers ? `${usd(s.valueUsd)} · covers it · ${words.directCost(s)}${sending ? ' · switch on to pay with USDC instead' : ''}` : sending ? `${usd(s.valueUsd)} · not used while shares are picked` : `${usd(s.valueUsd)} · used first`}</span>
      </label>
    </li>
  )
  const sourceRow = (s: WaySource) => (
    <li key={s.id} className="cko__source" data-cko-source={s.id} data-cko-source-state={s.unavailable ? 'unavailable' : ticked.has(s.id) ? 'on' : 'off'} data-cko-source-kind={s.kind === 'stock' ? (s.direct ? 'shares' : 'sold') : undefined}>
      <label>
        {mark(s)}
        <input type="checkbox" role="switch" className="cko__switch" checked={ticked.has(s.id)} disabled={!!s.unavailable || frozen} onChange={() => toggle(s)} />
        <span className="cko__sourcename">
          {s.symbol} <em>on {s.chain}</em>
        </span>
        {rowKind(s) ? (
          <span className="cko__sourcekind" data-cko-source-says>
            {rowKind(s)}
          </span>
        ) : null}
        <span className="cko__sourceheld mono">
          {units(s.balance)} {s.symbol}
        </span>
        <span className="cko__sourceusd mono">{meta(s)}</span>
      </label>
      {s.unavailable && <p className="cko__sourcewhy">{s.unavailable}</p>}
      {/* Gas is missing on the shares' own chain: what to do about it, under the server's reason. */}
      {s.unavailable && s.kind === 'stock' && /for gas/.test(s.unavailable) ? (
        <p className="cko__sourcewhy cko__sourcehelp" data-cko-gas-help>
          Your shares are fine and nothing was sent. To use them here, send a little ETH to this wallet on {s.chain} (under a dollar is plenty), then reload this page.
        </p>
      ) : null}
    </li>
  )
  const legList = quotedLegs ? (
    // Priced at the press: these are the numbers the wallet is asked to send, not the list's estimate.
    <ol className="cko__legs" data-cko-legs={quotedLegs.length} data-cko-send data-cko-send-quoted>
      {quotedLegs.map((q) => (
        <li key={q.symbol}>
          Send {q.amount} {q.symbol} on {legs.find((l) => l.symbol === q.symbol)?.chain ?? legs[0]?.chain}, worth {usd(q.usd)} at the price read when you pressed, {words.sendTo ?? 'to the store'}
        </li>
      ))}
    </ol>
  ) : sending ? (
    <ol className="cko__legs" data-cko-legs={legs.length} data-cko-send>
      {legs.map((l) => (
        <li key={l.sourceId}>
          Send about {l.amount} {l.symbol} on {l.chain}, worth about {usd(l.usd)}, {words.sendTo ?? 'to the store'}
        </li>
      ))}
    </ol>
  ) : plan?.kind === 'legs' ? (
      <ol className="cko__legs" data-cko-legs={legs.length}>
        {legs.map((l) =>
          l.gas ? (
            <li key={`${l.sourceId}:gas`} data-cko-leg-gas>
              Convert {l.amount} {l.symbol} on {l.chain} (about {usd(l.usd)}) into ETH on Base, in your own wallet, to pay for gas there
            </li>
          ) : (
            <li key={l.sourceId}>
              {l.kind === 'stock' ? `Sell ${l.amount} ${l.symbol} on ${l.chain} for about ${usd(l.usd)} of USDC. The USDC arrives on Base, in your own wallet` : `Convert ${l.amount} ${l.symbol} on ${l.chain} (about ${usd(l.usd)}) into USDC on Base, in your own wallet`}
            </li>
          ),
        )}
        <li>{words.lastStep(answer)}</li>
      </ol>
    ) : null
  const legSum = sending ? (
    <p className="cko__fine" data-cko-fund-sum>
      Nothing is sold or converted: the store receives the shares themselves. {quotedLegs ? 'The number of shares above was set when you pressed, at the price read then: it is the number your wallet is asked to send.' : 'The number of shares is set when you press, at the latest price read, so it can differ a little from the number above. Your wallet shows the exact number before you confirm.'} Sending costs a small network fee in ETH on Robinhood Chain, paid from this wallet: a few cents of ETH there is enough. {legs.length > 1 ? `In your wallet: ${legs.length} approvals (nothing moves yet), one signature, then one transaction that moves all the shares together, or none of them.` : 'One transaction to confirm in your wallet.'}
    </p>
  ) : plan?.kind === 'legs' ? (
      <p className="cko__fine" data-cko-fund-sum>
        {sellsOnly ? `Sells about ${usd(plan.coveredUsd)} of your shares` : `Converts about ${usd(plan.coveredUsd)}`} to cover {heldCovers ? words.thing : `the ${usd(plan.shortUsd)} missing`} plus {buffer} for fees and price moves. What is left over stays in your wallet as USDC. About {plan.signatures} signatures in your wallet and about {plan.minutes} minutes from start to finish.{soldLeg ? ` The sale's steps on ${soldLeg.chain} use a little of your ETH there for gas.` : ''}{words.sumTail}
      </p>
    ) : null
  const notice =
    (plan?.kind === 'legs' || sending) && answer.notice ? (
      <label className="cko__notice" data-cko-stock-notice>
        <input type="checkbox" checked={noticeSeen} onChange={(e) => setNoticeSeen(e.target.checked)} />
        <span>{answer.notice}</span>
      </label>
    ) : null
  const startButton = sending ? (
    (send?.({ selected: [...ticked], noticeSeen, frozen: frozen || (!!answer.notice && !noticeSeen), label: words.sendLabel ?? 'Send shares and pay', className: startClassName, onQuoted: (priced) => setQuoted({ pick: pickKey, legs: priced }), onRefused: (said) => void reread(said) }) ?? null)
  ) : plan?.kind === 'legs' ? (
      <button type="button" className={startClassName} data-cko-fund-start disabled={frozen || (!!answer.notice && !noticeSeen)} onClick={() => void start()}>
        {state === 'starting' ? 'Starting...' : soldLeg ? (words.sellLabel ?? words.startLabel) : words.startLabel}
      </button>
    ) : null
  const shortNote = (where: 'above' | 'below') =>
    plan?.kind === 'short' && !nothing ? (
      <p className="cko__note mono" data-cko-fund-short role="status">
        {ticked.size === 0 ? `Pick a way to pay ${where}.` : (answer.direct && [...ticked].some((id) => sources.find((x) => x.id === id)?.direct)) ? `The shares picked are worth about ${usd(plan.coveredUsd)}, and this needs ${usd(plan.targetUsd)}. Pick more shares, or another way to pay. Nothing was sent.` : `What is picked covers ${usd(plan.coveredUsd)} of the ${usd(plan.targetUsd)} needed (the amount missing plus ${buffer}). ${words.shortTail}`}
      </p>
    ) : null
  const fundNote = note ? (
    <p className="cko__note mono" role="status" data-cko-fund-note>
      {note}
    </p>
  ) : null

  if (focused && !nothing) {
    // The way the server's plan picked, named: USDC on Base for a plain payment, else the holdings its legs convert
    // (with the USDC on Base already held, which a short wallet's plan uses first).
    const name = (s: WaySource) => `${s.symbol} on ${s.chain}`
    const legSources = legs.filter((l) => !l.gas).map((l) => listed.find((s) => s.id === l.sourceId)).filter((s): s is WaySource => !!s)
    const pickedNames =
      plan?.kind === 'direct'
        ? direct.map(name)
        : sending
          ? legSources.map(name)
          : plan?.kind === 'legs'
            ? [...(heldCovers ? [] : direct.map(name)), ...legSources.map(name).filter((n, i, a) => a.indexOf(n) === i)]
          : []
    const joined = pickedNames.length <= 1 ? (pickedNames[0] ?? '') : `${pickedNames.slice(0, -1).join(', ')} and ${pickedNames.at(-1)}`
    // A plain payment's cost is said under its own button (the host's fine print); a plan's is said here.
    const cost = sending ? (legs.length > 1 ? `${plan?.signatures} steps in your wallet, then one transaction moves the shares` : '1 transaction in your wallet') : plan?.kind === 'legs' ? `${plan.signatures} signatures in your wallet, about ${plan.minutes} min from start to finish` : ''
    // Which of the two things it is, said under the name: shares as they are, or sold for USDC in the buyer's own wallet.
    const planKind = sending ? (words.planShares ?? 'Shares as they are. Nothing is sold.') : soldLeg ? (words.planSold ?? 'Sold for USDC in your own wallet.') : ''
    // The rows: the picked ones first, then the others in the server's order (usable before unusable), MORE_WAYS of
    // them unless "Show all" was pressed. A picked row is never hidden.
    const pickedRow = (s: WaySource) => (s.kind === 'direct' ? (heldCovers ? ticked.size === 0 : !sending) : ticked.has(s.id))
    const rows = [...direct, ...sources]
    const picked = rows.filter(pickedRow)
    const others = rows.filter((s) => !pickedRow(s)).sort((a, b) => Number(!!a.unavailable) - Number(!!b.unavailable))
    const shown = showAll ? others : others.slice(0, MORE_WAYS)
    const hidden = others.length - shown.length
    const hiddenUsable = others.slice(shown.length).filter((s) => !s.unavailable).length
    // Stocks come last in the server's order, so a wallet with several coins would never see them named.
    const hiddenStocks = others.slice(shown.length).filter((s) => !s.unavailable && s.kind === 'stock').length
    const row = (s: WaySource) => (s.kind === 'direct' ? directRow(s) : sourceRow(s))
    return (
      <div className="cko__fund cko__fund--focused" data-cko-fund={reading ? 'reading' : (plan?.kind ?? 'none')} data-cko-ways={ways}>
        <div className="cko__plan">
          {joined ? (
            <p className="cko__way" data-cko-way>
              <span className="cko__waylabel mono">Pay with</span> <strong>{joined}</strong>
              {planKind ? (
                <span className="cko__waykind" data-cko-way-kind={sending ? 'shares' : 'sold'}>
                  {planKind}
                </span>
              ) : null}
              {cost ? <span className="cko__waycost mono">{cost}</span> : null}
            </p>
          ) : null}
          {legList}
          {notice}
          {plan?.kind === 'direct' && children}
          {startButton}
          {legSum}
        </div>
        {shortNote('below')}
        {fundNote}
        {/* The rows are a block of their own: on a wide screen it is the right-hand column (checkout.css). */}
        <div className="cko__ways" data-cko-ways-block>
          <p className="cko__fundhead" data-cko-fund-head>
            {ways === 1 ? 'One way to pay from this wallet.' : `${ways} ways to pay from this wallet.`}
            {usable.some((s) => !s.alone) ? <span className="cko__fundhint"> Ways that cover part add up.</span> : null}
          </p>
          <ul className="cko__sources" data-cko-rows-shown={picked.length + shown.length}>
            {picked.map(row)}
            {shown.map(row)}
          </ul>
          {hidden > 0 ? (
            <button type="button" className="cko__link cko__more" onClick={() => setShowAll(true)} data-cko-ways-more={hidden} data-cko-ways-more-stocks={hiddenStocks}>
              {hiddenUsable > 0 ? `Show all ${ways} ways${hiddenStocks > 0 ? `, ${hiddenStocks === 1 ? 'one stock' : `${hiddenStocks} stocks`} among them` : ''}` : `Show ${hidden} that cannot pay`}
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="cko__fund" data-cko-fund={reading ? 'reading' : nothing ? 'none' : (plan?.kind ?? 'none')} data-cko-ways={ways}>
      <p className="cko__fundhead" data-cko-fund-head>
        {nothing
          ? (words.nothing?.(answer).head ?? `This wallet holds ${usd(plan?.heldUsd)} of USDC on Base, ${words.nothingHead}`)
          : ways === 1
            ? 'One way to pay from this wallet.'
            : `${ways} ways to pay from this wallet. Pick one, or combine the ones that cover part.`}
      </p>
      {nothing ? (
        <p className="cko__fine" data-cko-fund-none>
          {words.nothing?.(answer).body ?? `Nothing else in this wallet can cover it${usable.length > 0 ? `: what could be converted comes to about ${usd(answer.mostUsd)}, and ${usd(answer.neededUsd)} is needed` : ''}. ${words.nothingTail}`}
        </p>
      ) : (
        <ul className="cko__sources">
          {direct.map(directRow)}
          {sources.map(sourceRow)}
        </ul>
      )}

      {/* USDC on Base is the way picked (or nothing else can pay, and a wallet topped up since can still press). */}
      {(plan?.kind === 'direct' || nothing) && children}
      {nothing && blocked.length > 0 ? (
        <div className="cko__blocked" data-cko-blocked={blocked.length}>
          <p className="cko__blockedhead">Also in this wallet, and not usable yet:</p>
          <ul className="cko__sources">{blocked.map(sourceRow)}</ul>
        </div>
      ) : null}

      {(plan?.kind === 'legs' || sending) && (
        <>
          {legList}
          {legSum}
          {notice}
          {startButton}
        </>
      )}
      {shortNote('above')}
      {fundNote}
    </div>
  )
}
