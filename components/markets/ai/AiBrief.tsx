'use client'

// MK2/AI — the symbol brief (README "Slots": AiBrief). TradingView's page
// has no one in it who has read the tape; this one has.
//
// Since 2026-12-08 (squad asset-page) the brief is something a person reads:
//   · a LEAD of one or two sentences in the display face, the section's one
//     display moment, with its lines reserved so nothing jumps while it loads;
//   · "Read more" opens the DETAIL (the indicators, the headlines, what the
//     page can do) in body type, ending in at most two quiet acts;
//   · "Your position", only for a wallet that holds the symbol;
//   · ONE credit line: when it was written, that a model wrote it from
//     Pantessa's own data, which model, and that it is not advice.
// The model writes the two parts on purpose (lib/markets-ai BRIEF_SYSTEM rule
// 1); `splitBrief` reads them off the one streamed text, and reads a brief
// that came in one piece the same way.
//
// Unchanged: the brief streams from `POST /api/markets/brief`, shared and
// cached per symbol+tf; nothing is asked until a hand touches the page; an
// act is a chip-send (a click sends through `onAsk`; the wallet signature is
// the gate); the position paragraph is its own uncached, address-keyed call.

import { shownError } from '@/lib/fetch-words'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { useSession } from '@/lib/session'
import { useHumanInput } from '@/lib/human-input'
import { canSellAsk } from '@/lib/sell-gate'
import { useHeld } from '@/lib/use-held'
import { useAskDoor } from '@/lib/ask-door'
import { splitBrief, type AiChip, type BriefEvent } from '@/lib/markets-ai'
import type { ChartPair, ChartTf } from '@/lib/charts'
import '../ai.css'
import { canTradeAsk } from '@/lib/trade-venue-gate'
import { useTradable } from '@/lib/use-tradable'

export type AiBriefProps = { symbol: string; pair: ChartPair; tf?: ChartTf; onAsk: (ask: string) => void }

type Phase = 'idle' | 'streaming' | 'done' | 'error'

/** The acts the opened brief draws. The ways to buy sit right below this
 *  section, so the brief keeps to two quiet ones. */
export const BRIEF_ACTS_MAX = 2

/** The byline names the model the way a reader would ("Claude Haiku"), not by
 *  its API id (pre-gtm POLISH, GTM WRAP decision 1); the raw id stays in the
 *  title attribute for anyone who wants it. */
export function modelLabel(id: string): string {
  const fam = /opus|sonnet|haiku|fable/i.exec(id)?.[0]
  if (/claude/i.test(id) && fam) return `Claude ${fam[0].toUpperCase()}${fam.slice(1).toLowerCase()}`
  return id
}

/** The one credit line: who writes the brief, from what, and that it is not
 *  advice. Said once. Before a brief is on the page it says what will write
 *  it; once one is, when it was written and by which model. */
export const BRIEF_CREDIT_SOURCE = 'from Pantessa\u2019s own market data'
export const BRIEF_CREDIT_NOT_ADVICE = 'Not advice.'

export default function AiBrief({ symbol, pair, tf = '1h', onAsk }: AiBriefProps) {
  const { walletAddress } = useSession()
  const human = useHumanInput()
  const [phase, setPhase] = useState<Phase>('idle')
  const [text, setText] = useState('')
  const [chips, setChips] = useState<AiChip[]>([])
  const [meta, setMeta] = useState<{ cached: boolean; asOf: number; model: string; feed: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<{ text: string; held: boolean } | null>(null)
  const [open, setOpen] = useState(false)
  const [nonce, setNonce] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const moreId = useId()

  const load = useCallback(
    async (signal: AbortSignal) => {
      setPhase('streaming')
      setText('')
      setChips([])
      setMeta(null)
      setError(null)
      try {
        const res = await fetch('/api/markets/brief', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ symbol: pair.symbol, tf }),
          signal,
        })
        if (!res.ok || !res.body) {
          const j = (await res.json().catch(() => ({}))) as { error?: string }
          // Never a bare status code: a stranger can't act on "HTTP 502".
          throw new Error(j.error ?? 'The brief is not answering right now. The chart and the numbers below are live.')
        }
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        let failed = false
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let nl: number
          while ((nl = buf.indexOf('\n')) >= 0) {
            const raw = buf.slice(0, nl)
            buf = buf.slice(nl + 1)
            if (!raw.trim()) continue
            let ev: BriefEvent
            try {
              ev = JSON.parse(raw) as BriefEvent
            } catch {
              continue
            }
            if (ev.type === 'meta') setMeta({ cached: ev.cached, asOf: ev.asOf, model: ev.model, feed: ev.feed })
            else if (ev.type === 'text') setText((t) => t + ev.text)
            else if (ev.type === 'chips') setChips(ev.chips)
            else if (ev.type === 'error') {
              failed = true
              setError(ev.reason)
            }
          }
        }
        // A stream that ended on an error is not a written brief: the
        // credit line must not say "Written just now" over "did not finish".
        setPhase(failed ? 'error' : 'done')
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
        setError(shownError(e, 'The brief', 'The chart and the numbers below are live.'))
        setPhase('error')
      }
    },
    [pair.symbol, tf],
  )

  // The model writes for a person: nothing is asked until a hand touches the
  // page (lib/human-input), so a crawler that loads /t/<sym> and leaves
  // costs no brief. Inside the app a hand has always touched it already.
  useEffect(() => {
    if (!human) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load, nonce, human])

  // The position paragraph: only with a wallet, only after the shared brief
  // has landed (one call, uncached, address-keyed on the server). It is kept
  // only when the wallet HOLDS the symbol: a wallet that holds none is told
  // nothing here (the ways to buy, right below, are the answer to that).
  useEffect(() => {
    if (!walletAddress || phase !== 'done') {
      setPosition(null)
      return
    }
    const ctrl = new AbortController()
    void (async () => {
      try {
        const res = await fetch('/api/markets/brief', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ symbol: pair.symbol, tf, part: 'position', address: walletAddress }),
          signal: ctrl.signal,
        })
        if (!res.ok) return
        const j = (await res.json()) as { text: string; held: boolean }
        setPosition(j.held && j.text ? j : null)
      } catch {
        /* fail-soft */
      }
    })()
    return () => ctrl.abort()
  }, [walletAddress, phase, pair.symbol, tf])

  // The brief is shared across viewers, so its Sell chips are this viewer's
  // call: shown only while the connected wallet holds the token (lib/sell-gate).
  const held = useHeld()
  const tradable = useTradable()
  const shown = useMemo(() => chips.filter((c) => canSellAsk(c.ask, held) && canTradeAsk(c.ask, tradable)), [chips, held, tradable])

  // The ⌘K door's suggestion row shows this brief's chips while the page is
  // up (lib/ask-door askDoorChips merges them on /t/<sym>): all of them, not
  // only the two the opened brief draws.
  const setBriefChips = useAskDoor((s) => s.setBriefChips)
  useEffect(() => {
    setBriefChips(shown.length ? { symbol: pair.symbol, chips: shown.map((c) => ({ label: c.label, ask: c.ask })) } : null)
    return () => setBriefChips(null)
  }, [shown, pair.symbol, setBriefChips])

  const { lead, more } = useMemo(() => splitBrief(text), [text])
  const streaming = phase === 'streaming'
  const failed = phase === 'error'
  const acts = shown.slice(0, BRIEF_ACTS_MAX)
  const reread = () => setNonce((n) => n + 1)
  // The caret rides the end of whatever is being written, where it can be seen.
  const caretInLead = streaming && (!more.length || !open)
  const when = meta && phase === 'done' ? ageWords(meta.asOf) : null

  return (
    <section className="mk-ai mk-ai--brief" data-slot="AiBrief" data-lane="AI" data-phase={phase} data-open={open ? '1' : '0'} aria-busy={streaming}>
      <header className="mk-ai__head">
        <span className="mk-ai__title">
          <Sparkles className="mk-ai__ico" aria-hidden />
          {symbol} brief
        </span>
        <button type="button" className="mk-ai__ghost" onClick={reread} disabled={streaming} aria-label="Reread the brief" title="Reread">
          <RefreshCw className={`mk-ai__ico${streaming ? ' mk-ai__ico--spin' : ''}`} aria-hidden />
        </button>
      </header>

      {/* The lead: the section's display line. Its lines are reserved from the first paint. */}
      <div className="mk-ai__leadbox">
        {lead ? (
          <p className="mk-ai__lead">
            {lead}
            {caretInLead ? <span className="mk-ai__caret" aria-hidden /> : null}
          </p>
        ) : failed ? null : (
          <p className="mk-ai__lead mk-ai__lead--wait">
            Reading {symbol}&rsquo;s price, chart and headlines
            {streaming ? <span className="mk-ai__caret" aria-hidden /> : null}
          </p>
        )}
        {error ? (
          <p className="mk-ai__err" role="status">
            {error}
          </p>
        ) : null}
      </div>

      {position ? (
        <p className="mk-ai__mine" data-held="1">
          <span className="mk-ai__mine-label">Your position</span>
          {position.text}
        </p>
      ) : null}

      {/* One row, one control: "Read more" for a written brief, "Try again" for one that failed. */}
      <div className="mk-ai__row">
        {failed ? (
          <button type="button" className="mk-ai__toggle mk-ai__retry" onClick={reread}>
            Try again
          </button>
        ) : (
          <button type="button" className="mk-ai__toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={moreId} disabled={!more.length} data-ready={more.length ? '1' : '0'}>
            {open ? 'Show less' : 'Read more'}
            <ChevronDown className="mk-ai__toggle-ico" aria-hidden />
          </button>
        )}
      </div>

      {open && more.length && !failed ? (
        <div className="mk-ai__more" id={moreId}>
          {more.map((p, i) => (
            <p key={i} className="mk-ai__more-p">
              {withNumbers(p)}
              {streaming && i === more.length - 1 ? <span className="mk-ai__caret" aria-hidden /> : null}
            </p>
          ))}
          {acts.length ? (
            <div className="mk-ai__acts" role="group" aria-label={`Act on ${symbol}`}>
              {acts.map((c) => (
                <button key={c.id} type="button" className="sk-btn sk-btn--quiet mk-ai__act" onClick={() => onAsk(c.ask)} title={c.ask} data-ask={c.ask}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <footer className="mk-ai__credit">
        {when ? `Written ${when} by a model` : 'A model writes this'}
        {meta?.model ? <span title={meta.model}> ({modelLabel(meta.model)})</span> : null} {BRIEF_CREDIT_SOURCE}. {BRIEF_CREDIT_NOT_ADVICE}
      </footer>
    </section>
  )
}

/** A figure standing as its own word: "$46,897", "-1.50%", "(46,512)", "48.2". */
const FIGURE_RE = /^([("']*)([+\-−]?\$?\d[\d,]*(?:\.\d+)?%?)([)"'.,:!?]*)$/

/** The detail's figures in the mono face (tabular, so a row of levels reads
 *  as data); the words around them stay in the body face. "1h" and "24h" are
 *  words, not figures. */
function withNumbers(p: string) {
  const words = p.split(/(\s+)/)
  return words.map((w, i) => {
    const m = FIGURE_RE.exec(w)
    // "SMA 50", "RSI 14": the number is part of the indicator's name.
    const named = m && /^\d{1,3}$/.test(m[2]) && /^(?:SMA|EMA|MA|RSI|S|R)$/i.test(words[i - 2] ?? '')
    if (!m || named) return <Fragment key={i}>{w}</Fragment>
    return (
      <Fragment key={i}>
        {m[1]}
        <span className="mk-ai__num">{m[2]}</span>
        {m[3]}
      </Fragment>
    )
  })
}

function ageWords(asOfSec: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - asOfSec)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  return `${m} min ago`
}
