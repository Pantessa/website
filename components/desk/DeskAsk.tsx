'use client'

// The live box on /desk: type a sentence, see what the desk answers an agent. It makes the
// SAME call an agent makes (broker_open on the public MCP endpoint, plain JSON-RPC, no
// wallet), so what a visitor reads here is the product and not a recording.
//
// Nothing is built and nothing can be signed from here: an open is a quote. The call is
// stamped as our own (x-yf-internal-run) so a visitor trying the page is never counted as
// an agent arriving, and the intent is closed again once its answer is on screen.
//
// Everything the desk returns is drawn as text. Nothing from the answer becomes markup, a
// link or a style.

import { useRef, useState } from 'react'
import { DESK_ASK_CHIPS, DESK_EXAMPLE_ASK } from '@/app/desk/copy'

type Option = { id: string; label: string; kind?: string }
type Answer = { say: string; gate: string | null; note: string | null; apps: string[]; options: Option[]; next: string[]; raw: string }

const MCP = '/api/broker/mcp'
const HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-yf-internal-run': '1' }

const str = (v: unknown, max = 400): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/** The desk answers as JSON or as one SSE `data:` line. Either way: the JSON-RPC body. */
function rpcBody(text: string): Record<string, unknown> | null {
  const line = text.split('\n').find((l) => l.startsWith('data:'))
  try {
    return obj(JSON.parse(line ? line.slice(5) : text))
  } catch {
    return null
  }
}

async function call(tool: string, args: Record<string, unknown>): Promise<{ ok: true; payload: Record<string, unknown>; raw: string } | { ok: false; why: string }> {
  const res = await fetch(MCP, { method: 'POST', headers: HEADERS, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) })
  if (res.status === 429) return { ok: false, why: 'Too many calls from this network in the last hour. Try again later.' }
  const body = rpcBody(await res.text())
  const result = obj(body?.result)
  const first = obj(Array.isArray(result?.content) ? result.content[0] : null)
  const text = str(first?.text, 20_000)
  if (!text) return { ok: false, why: 'The desk did not answer. Try again.' }
  if (result?.isError) return { ok: false, why: text.slice(0, 400) }
  try {
    const payload = obj(JSON.parse(text))
    return payload ? { ok: true, payload, raw: JSON.stringify(payload, null, 2) } : { ok: false, why: 'The desk did not answer. Try again.' }
  } catch {
    return { ok: false, why: text.slice(0, 400) }
  }
}

/** `robinhood-free` → `robinhood`: the server slugs the desk names, without their suffixes. */
const appName = (slug: string) => slug.replace(/-(free|mcp).*$/, '').replace(/-/g, ' ')

function read(payload: Record<string, unknown>, raw: string): Answer {
  const plan = obj(payload.plan)
  const quote = obj(plan?.quote)
  const options = (Array.isArray(plan?.options) ? plan.options : [])
    .map((o) => obj(o))
    .filter((o): o is Record<string, unknown> => !!o)
    .map((o) => ({ id: str(o.id, 24) ?? '', label: str(o.label, 80) ?? '', kind: str(o.kind, 24) ?? undefined }))
    .filter((o) => o.id && o.label)
    .slice(0, 6)
  return {
    say: str(plan?.say, 600) ?? str(payload.say, 600) ?? 'The desk took the sentence.',
    gate: str(quote?.gate, 40),
    note: str(quote?.note, 120),
    apps: (Array.isArray(quote?.mcps) ? quote.mcps : []).map((m) => str(m, 60)).filter((m): m is string => !!m).map(appName).slice(0, 6),
    options,
    next: (Array.isArray(payload.next) ? payload.next : []).map((n) => str(n, 200)).filter((n): n is string => !!n).slice(0, 4),
    raw,
  }
}

export default function DeskAsk({ open }: { open: boolean }) {
  const [ask, setAsk] = useState(DESK_EXAMPLE_ASK)
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [asked, setAsked] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showRaw, setShowRaw] = useState(false)
  const turn = useRef(0)

  const run = async (sentence: string) => {
    const text = sentence.trim()
    if (text.length < 3 || busy) return
    const mine = ++turn.current
    setBusy(true)
    setError(null)
    setAnswer(null)
    setAsked(text)
    try {
      const res = await call('broker_open', { ask: text.slice(0, 400), origin: { feed: 'other', surface: 'pantessa.com/desk' } })
      if (mine !== turn.current) return
      if (!res.ok) setError(res.why)
      else {
        setAnswer(read(res.payload, res.raw))
        // A quote on a page is not an intent anyone is working: close it again.
        const id = str(res.payload.intentId, 24)
        if (id) void call('broker_close', { intent_id: id }).catch(() => {})
      }
    } catch {
      if (mine === turn.current) setError('The desk could not be reached. Check your connection and try again.')
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }

  return (
    <div className="agd-ask" data-desk-ask>
      <div className="agd-ask__bar">
        <span className="agd-ask__dot" data-on={open ? '1' : '0'} aria-hidden />
        <span className="agd-label">{open ? 'THE LIVE DESK' : 'THE DESK IS PAUSED'}</span>
        <span className="agd-ask__tool mono">broker_open</span>
      </div>

      <form
        className="agd-ask__form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(ask)
        }}
      >
        <label className="agd-ask__who mono" htmlFor="agd-ask-input">
          agent
        </label>
        {/* A textarea so a phone shows the whole sentence; Enter still sends it. */}
        <textarea
          id="agd-ask-input"
          className="agd-ask__input"
          rows={1}
          value={ask}
          onChange={(e) => setAsk(e.target.value.replace(/[\r\n]+/g, ' '))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void run(ask)
            }
          }}
          maxLength={400}
          autoComplete="off"
          spellCheck={false}
          disabled={!open}
          aria-label="A sentence for the desk"
        />
        <div className="agd-ask__row">
          <div className="agd-ask__chips">
            {DESK_ASK_CHIPS.filter((c) => c !== ask).map((c) => (
              <button
                key={c}
                type="button"
                className="agd-chip"
                disabled={!open || busy}
                onClick={() => {
                  setAsk(c)
                  void run(c)
                }}
              >
                {c}
              </button>
            ))}
          </div>
          <button className="agd-btn agd-btn--solid" type="submit" disabled={!open || busy || ask.trim().length < 3} data-journey="Ask the desk">
            {busy ? 'Asking' : 'Ask the desk'}
          </button>
        </div>
      </form>

      <div className="agd-ask__out" aria-live="polite">
        {!open ? (
          <p className="agd-ask__idle">The desk is not taking new sentences right now. The steps below still describe how it works.</p>
        ) : error ? (
          <p className="agd-ask__error">{error}</p>
        ) : busy ? (
          <p className="agd-ask__idle">The desk is reading &ldquo;{asked}&rdquo;</p>
        ) : answer ? (
          <>
            <div className="agd-ask__line">
              <span className="agd-ask__who agd-ask__who--desk mono">desk</span>
              <p className="agd-ask__say">{answer.say}</p>
            </div>
            <dl className="agd-ask__facts">
              {answer.gate ? (
                <div>
                  <dt className="agd-label">BUILDER</dt>
                  <dd className="mono">{answer.gate}</dd>
                </div>
              ) : null}
              {answer.note ? (
                <div>
                  <dt className="agd-label">READ AS</dt>
                  <dd className="mono">{answer.note}</dd>
                </div>
              ) : null}
              {answer.apps.length ? (
                <div>
                  <dt className="agd-label">APPS</dt>
                  <dd className="mono">{answer.apps.join(' · ')}</dd>
                </div>
              ) : null}
              {answer.options.length ? (
                <div>
                  <dt className="agd-label">THE AGENT MAY</dt>
                  <dd>{answer.options.map((o) => o.label).join(' · ')}</dd>
                </div>
              ) : null}
            </dl>
            <p className="agd-ask__fine">
              This was a quote. Nothing was built and nothing can be signed from this page.{' '}
              <button type="button" className="agd-link" onClick={() => setShowRaw((v) => !v)} aria-expanded={showRaw}>
                {showRaw ? 'Hide the raw answer' : 'See the raw answer your agent gets'}
              </button>
            </p>
            {showRaw ? <pre className="agd-code agd-code--raw mono">{answer.raw}</pre> : null}
          </>
        ) : (
          <p className="agd-ask__idle">Press the button. The answer is the one your agent would get, from the desk itself.</p>
        )}
      </div>
    </div>
  )
}
