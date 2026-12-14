'use client'

// AUTO TRADES on the Hyperliquid app page (squad hyper, lane `auto`).
//
// A rule the wallet signs once: "Auto long $50 of ETH on Hyperliquid when it
// falls to 1300". This panel is the one place on a page that asks a wallet
// for a signature without going through the chat, because what is signed is
// not an order: it is the rule's own text (lib/hl-auto hlAutoConsentText),
// composed here from the form, drawn above the button word for word (the
// same string the wallet is then asked to sign: an embedded wallet shows no
// prompt of its own, so this panel is where the text is read), and
// re-derived on the server before anything is armed and before every fire.
// The panel builds no order and holds no key.
//
// Who sees what:
//   - anyone: what an auto trade is, and three examples that fill the form;
//   - the session that owns this wallet: its rules (state, last receipt,
//     Pause, Delete) and the form, which ends in one signature;
//   - a wallet with no approved agent: the venue's one-time "enable trading"
//     approval first (the existing /api/hl/delegation door), then the rule.
// A chat reply's "Review and sign" link lands here by a URL fragment
// (#auto=<sentence>): the form opens prefilled, nothing is sent.
//
// Hydration: the first HTML is the same for everyone (title, one line, the
// examples). The session, the rules and the marks arrive after mount.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount, useChainId, useSignMessage, useSignTypedData } from 'wagmi'
import CreateAccountButton from '@/components/CreateAccountButton'
import type { SectionDensity } from '@/lib/apps-page'
import { readArmyContexts } from '@/lib/battle-feed'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import {
  HL_AUTO_MAX_LEVERAGE,
  HL_AUTO_MAX_RULES,
  hlAutoAsk,
  hlAutoConsentText,
  hlAutoDefaultExpiry,
  hlAutoExamples,
  hlAutoStateWord,
  hlAutoSummaryLines,
  hlAutoTermsProblem,
  parseHlAutoAsk,
  type HlAutoMode,
  type HlAutoNetwork,
  type HlAutoTerms,
} from '@/lib/hl-auto'
import { isUserRejectedSignError } from '@/lib/hyperliquid-exec'
import { reportWalletRefusal, walletErrorWords, type WalletArtifact } from '@/lib/wallet-refusal'
import { useSession } from '@/lib/session'
import './auto.css'

export interface AutoTradesProps {
  /** The connected wallet (the Hyperliquid account). */
  address: string
  density: SectionDensity
  /** Hand a sentence to the chat docked beside the page. */
  onAsk: (text: string, opts?: { send?: boolean }) => void
}

interface RuleView {
  id: string
  sentence: string
  terms: HlAutoTerms
  mode: HlAutoMode
  status: string
  firesDone: number
  times: number
  expiresAt: string
  lastCode: string | null
  lastNote: string | null
  lastRun: { action: string; mode: string; reason: string; valueUsd: number | null; at: string } | null
}

type Check = { ok: true; terms: HlAutoTerms; markPx: number | null; mode: HlAutoMode; network: HlAutoNetwork } | { ok: false; error: string }
type When = 'falls' | 'rises' | 'day' | 'week'

interface Form {
  coin: string
  side: 'long' | 'short'
  usd: string
  when: When
  price: string
  times: string
  leverage: string
  stop: string
}

const BLANK: Form = { coin: 'ETH', side: 'long', usd: '50', when: 'falls', price: '', times: '7', leverage: '', stop: '' }

const formOf = (t: HlAutoTerms): Form => ({
  coin: t.coin,
  side: t.side,
  usd: String(t.usd),
  when: t.kind === 'price' ? (t.direction as 'falls' | 'rises') : (t.period as 'day' | 'week'),
  price: t.triggerPx ? String(t.triggerPx) : '',
  times: t.kind === 'schedule' ? String(t.times) : '7',
  leverage: t.leverage ? String(t.leverage) : '',
  stop: t.stopPct ? String(t.stopPct) : '',
})

const termsOf = (f: Form): HlAutoTerms => {
  const price = f.when === 'falls' || f.when === 'rises'
  return {
    kind: price ? 'price' : 'schedule',
    coin: f.coin.trim(),
    side: f.side,
    usd: Number(f.usd.replace(/[$,\s]/g, '')),
    leverage: f.leverage ? Number(f.leverage) : null,
    direction: price ? (f.when as 'falls' | 'rises') : null,
    triggerPx: price ? Number(f.price.replace(/[$,\s]/g, '')) : null,
    period: price ? null : (f.when as 'day' | 'week'),
    times: price ? 1 : Number(f.times),
    stopPct: f.stop ? Number(f.stop) : null,
  }
}

const fmtPx = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 6 })
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86_400)} d ago`
}
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`
const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

const PRACTICE_LINE = 'Practice mode: a rule runs on real prices and records what it would have done. Nothing is sent to Hyperliquid.'

export default function AutoTrades({ address, density }: AutoTradesProps) {
  const session = useSession()
  const { address: connected } = useAccount()
  const chainId = useChainId()
  const { signMessageAsync } = useSignMessage()
  const { signTypedDataAsync } = useSignTypedData()

  const [mounted, setMounted] = useState(false)
  const [mode, setMode] = useState<HlAutoMode | null>(null)
  const [rules, setRules] = useState<RuleView[] | null>(null)
  const [frozen, setFrozen] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [marks, setMarks] = useState<Map<string, { markPx: number; dayNtlVlm: number }>>(new Map())
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>(BLANK)
  const [check, setCheck] = useState<Check | null>(null)
  const [delegation, setDelegation] = useState<'unknown' | 'active' | 'none'>('unknown')
  const [busy, setBusy] = useState<'' | 'enabling' | 'signing' | 'arming'>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [now, setNow] = useState(0)
  const formRef = useRef<HTMLDivElement | null>(null)
  const [showForm, setShowForm] = useState(0)
  // The time and the nonce of the text on screen. They are fixed BEFORE the
  // press, so what is read is, to the character, what is signed.
  const [draft, setDraft] = useState<{ issuedAt: number; nonce: string } | null>(null)
  const [fromLink, setFromLink] = useState(false)

  const wallet = address.toLowerCase()
  const owner = mounted && !!session.address && session.address === wallet
  const full = density === 'full'

  useEffect(() => {
    setMounted(true)
    setNow(Date.now())
  }, [])

  // The owner's rules. A signed-out read still answers with the mode.
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/hl/auto', { cache: 'no-store' })
      const data = (await res.json().catch(() => null)) as { mode?: HlAutoMode; rules?: RuleView[]; wallet?: string; frozen?: boolean } | null
      if (data?.mode) setMode(data.mode)
      if (res.ok && data?.rules && data.wallet === wallet) {
        setRules(data.rules)
        setFrozen(data.frozen === true)
        setLoadError(false)
      } else if (res.status === 401) setRules(null)
      else if (!res.ok) setLoadError(true)
      setNow(Date.now())
    } catch {
      setLoadError(true)
    }
  }, [wallet])

  useEffect(() => {
    if (!mounted || density === 'line') return
    void load()
    const tick = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const id = window.setInterval(tick, 20_000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', tick)
    }
  }, [mounted, density, load, session.address])

  // Marks, from Hyperliquid's keyless API in the browser (the markets block's
  // own read: one per tab per 45 seconds, shared).
  useEffect(() => {
    if (!mounted || !full) return
    let alive = true
    const read = () =>
      readArmyContexts()
        .then((m) => {
          if (alive) setMarks(new Map([...m].filter(([coin]) => !coin.includes(':'))))
        })
        .catch(() => {})
    void read()
    const id = window.setInterval(read, 45_000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [mounted, full])

  // Does this wallet have an approved agent? Public read by address.
  useEffect(() => {
    if (!owner || !full) return
    let alive = true
    fetch(`/api/hl/delegation?wallet=${wallet}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { active?: boolean } | null) => {
        if (alive) setDelegation(d?.active ? 'active' : 'none')
      })
      .catch(() => {
        if (alive) setDelegation('none')
      })
    return () => {
      alive = false
    }
  }, [owner, full, wallet])

  const fill = useCallback((t: HlAutoTerms, opts?: { fromLink?: boolean }) => {
    setForm(formOf(t))
    setFromLink(opts?.fromLink === true)
    setOpen(true)
    setError('')
    setNotice('')
    setShowForm((n) => n + 1)
  }, [])

  // Bring the form to the top of the screen when it opens: on a phone it
  // opens below the rules, off screen.
  useEffect(() => {
    if (!showForm) return
    const id = window.setTimeout(() => formRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80)
    return () => window.clearTimeout(id)
  }, [showForm])

  // A chat reply's "Review and sign" link: /chat?tab=mcps&mcps=hyperliquid-free#auto=<sentence>.
  // Two ways in. Arriving by the link (a phone, where the conversation is its
  // own screen): the fragment is read on mount. Pressing it while this panel
  // is already on screen (a desktop, the chat docked beside the page): the
  // press is caught here, so the thread stays where it is and the form opens
  // beside it. Either way the sentence goes through the strict grammar and
  // nothing is sent anywhere.
  useEffect(() => {
    if (!mounted || !full) return
    const open = (fragment: string): boolean => {
      const m = /^#auto=(.+)$/.exec(fragment)
      if (!m) return false
      let sentence = ''
      try {
        sentence = decodeURIComponent(m[1])
      } catch {
        return false
      }
      const parsed = parseHlAutoAsk(sentence)
      if (!parsed?.ok) return false
      // Filled, never sent: the form says where it came from and waits.
      fill(parsed.terms, { fromLink: true })
      return true
    }
    const read = () => {
      if (open(window.location.hash)) history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    const press = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href*="#auto="]')
      const href = a?.getAttribute('href') ?? ''
      if (!a || !href.startsWith('/chat?')) return
      if (open(href.slice(href.indexOf('#')))) e.preventDefault()
    }
    read()
    window.addEventListener('hashchange', read)
    document.addEventListener('click', press)
    return () => {
      window.removeEventListener('hashchange', read)
      document.removeEventListener('click', press)
    }
  }, [mounted, full, fill])

  const terms = useMemo(() => termsOf(form), [form])
  const shapeProblem = useMemo(() => {
    if (!form.usd.trim()) return 'Enter an amount.'
    if (terms.kind === 'price' && !form.price.trim()) return 'Enter the price.'
    return hlAutoTermsProblem(terms)
  }, [terms, form.usd, form.price])
  const termsKey = JSON.stringify(terms)

  // The live half of the check (the coin, its leverage cap, today's volume,
  // "would fire at once"), asked of the server before the wallet is.
  useEffect(() => {
    if (!open || shapeProblem) {
      setCheck(null)
      return
    }
    let alive = true
    setCheck(null)
    const id = window.setTimeout(() => {
      fetch('/api/hl/auto/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ terms: JSON.parse(termsKey) }) })
        .then((r) => r.json())
        .then((d: Check) => {
          if (alive) setCheck(d && typeof d.ok === 'boolean' ? d : { ok: false, error: 'The check did not answer. Try again.' })
        })
        .catch(() => {
          if (alive) setCheck({ ok: false, error: 'The check did not answer. Try again.' })
        })
    }, 450)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [open, shapeProblem, termsKey])

  // The exact text the wallet will be asked to sign, composed once the server
  // has checked the terms. Mode and network come from that same answer, so
  // the badge, the button and the signature cannot disagree. A text left on
  // screen is re-stamped every four minutes (a signature arms a rule only
  // while it is ten minutes fresh).
  const checkKey = check?.ok ? JSON.stringify([check.terms, check.mode, check.network]) : ''
  useEffect(() => {
    if (!open || !checkKey) {
      setDraft(null)
      return
    }
    const stamp = () => setDraft({ issuedAt: Date.now(), nonce: hex(16) })
    stamp()
    const id = window.setInterval(stamp, 4 * 60_000)
    return () => window.clearInterval(id)
  }, [open, checkKey])
  const signRecord = useMemo(() => {
    if (!check?.ok || !draft) return null
    return { wallet, network: check.network, mode: check.mode, terms: check.terms, issuedAt: draft.issuedAt, expiresAt: hlAutoDefaultExpiry(check.terms, draft.issuedAt), nonce: draft.nonce }
    // checkKey stands for the three fields of `check` this reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey, draft, wallet])
  const signText = useMemo(() => (signRecord ? hlAutoConsentText(signRecord) : ''), [signRecord])

  /** A wallet's own refusal (not the person's "no", not a server answer) is
   *  filed where every other sign button files its own (/dashboard/failures). */
  const fromWallet = (e: unknown): never => {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { fromWallet: true })
  }
  const fail = (e: unknown, fallback: string, artifact?: WalletArtifact, ask?: string) => {
    const msg = e instanceof Error ? e.message : String(e)
    if (artifact && msg && (e as { fromWallet?: boolean } | null)?.fromWallet && !isUserRejectedSignError(msg)) {
      reportWalletRefusal({ wallet: connected ?? wallet, chainId, artifact, ask: ask ?? fallback, detail: walletErrorWords(e), buildPath: 'native-hl-auto' })
    }
    setError(isUserRejectedSignError(msg) ? 'You declined in the wallet. Nothing changed.' : msg.length < 220 ? msg || fallback : fallback)
    setBusy('')
  }

  /** The venue's one-time approval of this wallet's Pantessa agent, through
   *  the existing door (/api/hl/delegation): typed data on the wallet's own
   *  chain, recovered and submitted by that route. */
  const enableTrading = async () => {
    setError('')
    setBusy('enabling')
    try {
      const created = await fetch('/api/hl/delegation', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: wallet, signatureChainId: chainId }) })
      const cj = (await created.json().catch(() => ({}))) as { active?: boolean; id?: string; typedData?: { domain: object; types: object; primaryType: string; message: Record<string, unknown> }; error?: string }
      if (!created.ok) throw new Error(cj.error || 'Could not start the approval.')
      if (!cj.active) {
        if (!cj.id || !cj.typedData) throw new Error('Could not start the approval.')
        const message = { ...cj.typedData.message, nonce: BigInt(cj.typedData.message.nonce as number) }
        const signature = await signTypedDataAsync({ ...cj.typedData, message } as Parameters<typeof signTypedDataAsync>[0]).catch(fromWallet)
        const activated = await fetch('/api/hl/delegation', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: cj.id, from: wallet, signature }) })
        const aj = (await activated.json().catch(() => ({}))) as { error?: string }
        if (!activated.ok) throw new Error(aj.error || 'Hyperliquid did not accept the approval.')
      }
      setDelegation('active')
      setNotice('Trading is enabled. Now sign the rule.')
      setBusy('')
    } catch (e) {
      fail(e, 'The approval did not go through.', 'hl-agent', 'Approve the Pantessa agent on Hyperliquid (auto trades panel)')
    }
  }

  /** One press, one signature: compose the rule's text from the checked
   *  terms, ask the wallet to sign it, hand both to the arm route. */
  const arm = async () => {
    if (!check?.ok || !signRecord || !signText) return
    setError('')
    setNotice('')
    if (Date.now() - signRecord.issuedAt > 8 * 60_000) {
      // The tab slept past the timer. Never sign a text other than the one
      // on screen: re-stamp it and ask for the press again.
      setDraft({ issuedAt: Date.now(), nonce: hex(16) })
      setError('The text above was refreshed with the current time. Read it and press again.')
      return
    }
    setBusy('signing')
    try {
      const { terms: signedTerms, mode: signedMode, issuedAt, expiresAt, nonce } = signRecord
      const signature = await signMessageAsync({ message: signText }).catch(fromWallet)
      setBusy('arming')
      const res = await fetch('/api/hl/auto', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ terms: signedTerms, mode: signedMode, issuedAt, expiresAt, nonce, signature }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
      if (res.status === 409 && data.code === 'delegation-required') {
        setDelegation('none')
        setBusy('')
        setError('Enable trading first, then sign the rule again.')
        return
      }
      if (!res.ok) throw new Error(data.error || 'The rule was not armed.')
      setBusy('')
      setOpen(false)
      setFromLink(false)
      setForm(BLANK)
      setNotice(signedMode === 'live' ? 'Armed, live. It is watching now.' : 'Armed in practice mode. It is watching now.')
      await load()
    } catch (e) {
      fail(e, 'The rule was not armed.', 'consent', 'Sign an auto trade rule on Hyperliquid')
    }
  }

  /** The wallet-level stop: every watching rule of this wallet, one call. */
  const pauseAll = async () => {
    setError('')
    setNotice('')
    const res = await fetch('/api/hl/auto/pause-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null)
    const data = (await res?.json().catch(() => ({}))) as { error?: string; paused?: number } | undefined
    if (!res?.ok) setError(data?.error || 'Pause all did not go through. Try again, or pause each rule.')
    else setNotice(data?.paused ? `Paused ${data.paused} auto ${data.paused === 1 ? 'trade' : 'trades'}. Each stays paused until you resume it.` : 'Nothing was watching. Nothing changed.')
    await load()
  }

  /** Lift the account's kill switch (every frozen grant row of this wallet). */
  const thaw = async () => {
    setError('')
    setNotice('')
    const res = await fetch('/api/hl/auto/thaw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null)
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined
    if (!res?.ok) setError(data?.error || 'The kill switch was not lifted. Try again.')
    else setNotice('The kill switch is off. Rules that are watching can trade again.')
    await load()
  }

  const act = async (id: string, what: 'pause' | 'resume' | 'delete') => {
    setError('')
    setNotice('')
    const res = await fetch(`/api/hl/auto/${id}`, what === 'delete' ? { method: 'DELETE' } : { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused: what === 'pause' }) }).catch(() => null)
    if (!res?.ok) {
      const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined
      setError(data?.error || 'That did not go through. Try again.')
    }
    setConfirmDelete(null)
    await load()
  }

  if (density === 'line') return null

  const shown = owner ? (rules ?? []) : []
  const watching = shown.filter((r) => r.status === 'armed' || r.status === 'firing').length

  if (!full) {
    // One calm line in a column, or nothing.
    if (!owner || shown.length === 0) return null
    return (
      <p className="hla-side" data-hl-auto="side">
        <span className="sk-label">Auto trades</span>
        <span>
          {watching > 0 ? `${watching} auto ${watching === 1 ? 'trade' : 'trades'} watching` : `${shown.length} auto ${shown.length === 1 ? 'trade' : 'trades'}, none watching`}
          {mode === 'practice' ? ', in practice mode' : ''}
        </span>
      </p>
    )
  }

  // One answer for the badge, the card and the button: the mode the text
  // on screen carries when there is one, the server's own otherwise.
  const signMode = check?.ok ? check.mode : mode
  const practice = signMode !== 'live'
  const coins = (() => {
    const busiest = [...marks].filter(([, c]) => c.dayNtlVlm >= 1_000_000).sort((a, b) => b[1].dayNtlVlm - a[1].dayNtlVlm).slice(0, 40).map(([coin]) => coin)
    return busiest.includes(form.coin) || !form.coin ? busiest : [form.coin, ...busiest]
  })()
  const markOf = (coin: string) => marks.get(coin)?.markPx ?? [...marks].find(([c]) => c.toUpperCase() === coin.toUpperCase())?.[1].markPx ?? null
  const formMark = check?.ok && check.markPx ? check.markPx : markOf(form.coin)
  const preview = !shapeProblem ? hlAutoSummaryLines(check?.ok ? check.terms : terms, hlAutoDefaultExpiry(terms, now || 0)) : null
  const wrongWallet = owner && !!connected && connected.toLowerCase() !== wallet
  const atLimit = shown.filter((r) => ['armed', 'paused', 'firing'].includes(r.status)).length >= HL_AUTO_MAX_RULES
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const doorClass = 'sk-btn hla-door'

  return (
    <section className="hla" data-hl-auto={owner ? 'owner' : 'visitor'} aria-label="Auto trades">
      <header className="hla-head">
        <span className="sk-label hla-head__title">Auto trades</span>
        <span className="hla-head__right">
          {owner && watching > 0 && (
            <button type="button" className="hla-act" onClick={() => void pauseAll()} data-hl-auto-pause-all="">
              Pause all
            </button>
          )}
          {mounted && signMode && (
            <span className="hla-mode" data-hl-auto-mode={signMode}>
              {practice ? 'Practice mode' : 'Live'}
            </span>
          )}
        </span>
      </header>
      {owner && frozen && (
        <p className="hla-note hla-note--bad" data-hl-auto-frozen="">
          Your kill switch is on. No auto trade opens while it is, and paid calls on this account are held too.{' '}
          <button type="button" className="hla-act" onClick={() => void thaw()} data-hl-auto-thaw="">
            Lift the kill switch
          </button>
        </p>
      )}

      <p className="hla-lead">
        A rule you sign once. It opens one order when its price or its day comes, inside limits you read before you sign.
        {mounted && signMode && practice ? ` ${PRACTICE_LINE}` : ''}
      </p>

      {owner && shown.length > 0 && (
        <ul className="hla-rules">
          {shown.map((r) => {
            const state = hlAutoStateWord({ status: r.status, expiresAt: new Date(r.expiresAt).getTime(), firesDone: r.firesDone, times: r.times, lastCode: r.lastCode }, now)
            const mark = markOf(r.terms.coin)
            const live = r.status === 'armed' || r.status === 'firing'
            // A rule Pantessa paused by itself (trading turned off, a stop
            // that did not arm) says why, ahead of its last receipt.
            const flagged = (r.status === 'paused' || r.status === 'done') && !!r.lastCode && !!r.lastNote
            const held = (live && !!r.lastCode && !!r.lastNote) || flagged
            const lastLine = held ? r.lastNote : r.lastRun ? r.lastRun.reason : r.lastNote
            return (
              <li key={r.id} className="hla-rule" data-hl-auto-rule={r.status}>
                <div className="hla-rule__main">
                  <p className="hla-rule__sentence">{r.sentence}</p>
                  <p className="hla-rule__state">
                    <span className={`hla-state hla-state--${state.tone}`}>{state.word}</span>
                    <span>{r.mode === 'live' ? 'Live' : 'Practice'}</span>
                    {live && mark !== null && (
                      <span className="sk-num">
                        {r.terms.coin} {fmtPx(mark)}
                      </span>
                    )}
                    {live && <span>ends {fmtDay(r.expiresAt)}</span>}
                  </p>
                  {lastLine && (
                    <p className="hla-rule__last">
                      {lastLine}
                      {r.lastRun && !held ? <span className="hla-rule__ago"> {ago(r.lastRun.at, now)}</span> : null}
                    </p>
                  )}
                </div>
                <div className="hla-rule__acts">
                  {confirmDelete === r.id ? (
                    <>
                      <button type="button" className="hla-act hla-act--strong" onClick={() => void act(r.id, 'delete')}>
                        Yes, delete
                      </button>
                      <button type="button" className="hla-act" onClick={() => setConfirmDelete(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      {r.status === 'armed' && (
                        <button type="button" className="hla-act" onClick={() => void act(r.id, 'pause')}>
                          Pause
                        </button>
                      )}
                      {r.status === 'paused' && (
                        <button type="button" className="hla-act" onClick={() => void act(r.id, 'resume')}>
                          Resume
                        </button>
                      )}
                      <button type="button" className="hla-act" onClick={() => setConfirmDelete(r.id)}>
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {owner && loadError && rules === null && <p className="hla-note">Your auto trades could not be read. Reload to try again.</p>}

      {notice && (
        <p className="hla-note hla-note--ok" role="status">
          {notice}
        </p>
      )}

      {!open && (
        <div className="hla-examples">
          <span className="hla-examples__label">{owner && shown.length > 0 ? 'Add one' : 'Three shapes a rule can take'}</span>
          <div className="hla-chips">
            {hlAutoExamples().map((t) => (
              <button key={hlAutoAsk(t)} type="button" className="hla-chip" onClick={() => fill(t)} data-hl-auto-example="">
                {hlAutoAsk(t).replace(' on Hyperliquid', '')}
              </button>
            ))}
            <button
              type="button"
              className="hla-chip hla-chip--plain"
              onClick={() => {
                setForm(BLANK)
                setFromLink(false)
                setOpen(true)
                setShowForm((n) => n + 1)
              }}
              data-hl-auto-new=""
            >
              Write your own
            </button>
          </div>
        </div>
      )}

      {open && (
        <div ref={formRef} className="hla-form" data-hl-auto-form="">
          {fromLink && (
            <p className="hla-note hla-note--bad" data-hl-auto-from-link="">
              This form was filled in from a link, not by you. Read every line of the text below before you sign. Nothing is armed until you do.
            </p>
          )}
          <div className="hla-grid">
            <label className="hla-field">
              <span className="sk-label">Market</span>
              <select className="hla-input" value={form.coin} onChange={(e) => set('coin', e.target.value)}>
                {(coins.length ? coins : [form.coin]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <div className="hla-field">
              <span className="sk-label">Side</span>
              <div className="hla-seg" role="group" aria-label="Side">
                {(['long', 'short'] as const).map((s) => (
                  <button key={s} type="button" aria-pressed={form.side === s} onClick={() => set('side', s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <label className="hla-field">
              <span className="sk-label">Amount, per trade</span>
              <span className="hla-money">
                <span aria-hidden>$</span>
                <input className="hla-input sk-num" inputMode="decimal" value={form.usd} onChange={(e) => set('usd', e.target.value)} aria-label="Dollars per trade" />
              </span>
            </label>
          </div>

          <div className="hla-field">
            <span className="sk-label">When</span>
            <div className="hla-seg hla-seg--four" role="group" aria-label="When">
              {(
                [
                  ['falls', 'Price falls to'],
                  ['rises', 'Price rises to'],
                  ['day', 'Every day'],
                  ['week', 'Every week'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={form.when === k} onClick={() => set('when', k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="hla-grid">
            {terms.kind === 'price' ? (
              <label className="hla-field">
                <span className="sk-label">Price{formMark ? ` (${form.coin} is ${fmtPx(formMark)} now)` : ''}</span>
                <input
                  className="hla-input sk-num"
                  inputMode="decimal"
                  placeholder={formMark ? fmtPx(formMark * (form.when === 'falls' ? 0.9 : 1.1)).replace(/,/g, '') : ''}
                  value={form.price}
                  onChange={(e) => set('price', e.target.value)}
                  aria-label="Trigger price"
                />
              </label>
            ) : (
              <label className="hla-field">
                <span className="sk-label">How many times</span>
                <input className="hla-input sk-num" inputMode="numeric" value={form.times} onChange={(e) => set('times', e.target.value.replace(/\D/g, ''))} aria-label="How many times" />
              </label>
            )}
            <label className="hla-field">
              <span className="sk-label">Leverage</span>
              <select className="hla-input" value={form.leverage} onChange={(e) => set('leverage', e.target.value)}>
                <option value="">Account setting</option>
                {Array.from({ length: HL_AUTO_MAX_LEVERAGE }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}x
                  </option>
                ))}
              </select>
            </label>
            <label className="hla-field">
              <span className="sk-label">Stop after a fill</span>
              <select className="hla-input" value={form.stop} onChange={(e) => set('stop', e.target.value)}>
                <option value="">None</option>
                {[5, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>
                    {n}% from entry
                  </option>
                ))}
                {form.stop && ![5, 10, 15, 20].includes(Number(form.stop)) && <option value={form.stop}>{form.stop}% from entry</option>}
              </select>
            </label>
          </div>

          <div className="hla-terms sk-card" data-hl-auto-terms="">
            {preview ? (
              <>
                <p className="hla-terms__sentence sk-num">{hlAutoAsk(check?.ok ? check.terms : terms)}</p>
                <ul className="hla-terms__lines">
                  <li>{preview.what}</li>
                  <li>{preview.most}</li>
                  <li>{preview.leverage}</li>
                  <li>{preview.until}</li>
                  <li>{preview.stop}</li>
                  {practice ? <li>{PRACTICE_LINE}</li> : <li className="hla-terms__live">Real orders with real money. This rule trades while you are away.</li>}
                </ul>
              </>
            ) : (
              <p className="hla-terms__problem">{shapeProblem}</p>
            )}
            {preview && check && !check.ok && (
              <p className="hla-terms__problem" role="alert">
                {check.error}
              </p>
            )}
          </div>

          {signText && (
            <div className="hla-signed" data-hl-auto-signed="">
              <p className="sk-label hla-signed__label">The exact text your wallet signs</p>
              <pre className="hla-signed__text" tabIndex={0} aria-label="The exact text your wallet signs" data-hl-auto-signed-text="">
                {signText}
              </pre>
              <p className="hla-signed__why">Pressing the button signs these words and nothing else. Some wallets sign without showing them again, so read them here.</p>
            </div>
          )}

          {error && (
            <p className="hla-note hla-note--bad" role="alert">
              {error}
            </p>
          )}

          <div className="hla-go">
            {!owner ? (
              <>
                <p className="hla-go__why">Signing in with this wallet comes first: a rule trades later with no further signature, so it has to be yours.</p>
                {embeddedEnabled ? (
                  <CreateAccountButton className={doorClass} label="Sign in to add it" />
                ) : (
                  <button type="button" className={doorClass} onClick={() => session.connectAndSignIn()}>
                    Sign in to add it
                  </button>
                )}
              </>
            ) : wrongWallet ? (
              <p className="hla-go__why">Your wallet is on another account. Switch it to {short(wallet)} to sign this rule.</p>
            ) : atLimit ? (
              <p className="hla-go__why">
                A wallet holds at most {HL_AUTO_MAX_RULES} auto trades at once. Delete one first.
              </p>
            ) : delegation === 'none' ? (
              <>
                <p className="hla-go__why">First time only: approve the Pantessa agent on Hyperliquid. It can place orders for this wallet. It can never withdraw.</p>
                <button type="button" className="sk-btn" disabled={busy !== ''} onClick={() => void enableTrading()} data-hl-auto-enable="">
                  {busy === 'enabling' ? 'Waiting for your wallet' : 'Enable trading'}
                </button>
              </>
            ) : (
              <button type="button" className="sk-btn" disabled={busy !== '' || !check?.ok || !signText || delegation === 'unknown'} onClick={() => void arm()} data-hl-auto-arm="" data-hl-auto-arm-mode={signMode ?? ''}>
                {busy === 'signing' ? 'Waiting for your wallet' : busy === 'arming' ? 'Arming' : practice ? 'Sign to arm, in practice mode' : 'Sign to arm, live: real orders'}
              </button>
            )}
            <button
              type="button"
              className="hla-act"
              onClick={() => {
                setOpen(false)
                setFromLink(false)
                setError('')
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {!open && error && (
        <p className="hla-note hla-note--bad" role="alert">
          {error}
        </p>
      )}
      {mounted && !owner && !open && <p className="hla-note">Sign in with this wallet to add a rule or see yours.</p>}
    </section>
  )
}
