'use client'

// Clarify chips (RR17) — the general "which one did you mean?" surface.
// Rendered when a routed turn returns a clarify artifact instead of picks:
// the planner judged a MONEY/GOVERNANCE target genuinely ambiguous and
// refused to guess (read-only asks never clarify — they best-guess and say
// so). Each chip carries the user's request FULLY RESOLVED with that
// choice; clicking sends it as the next message, so the route resumes as a
// perfectly normal turn (working context, guardrails, sign flow all see
// nothing special). Generalizes VoteCandidates' proven pattern.
//
// Funding chips get a ROUTE CARD instead of a bare label: the resume
// string is a strict grammar (the chip IS the contract), so
// lib/funding-path derives the actual money path — origin chain → bridge /
// swap legs → destination → the buy — and the user picks by seeing it.
// A resume that doesn't parse as funding legs (planner clarifies, vote
// options) renders as the plain chip it always was.
//
// The plain funding shape (one chain pays, one hop, then the ask) reads as a
// short row instead (lib/funding-row, 2026-12-09): the chain's mark, "From
// Base", the amount that leaves, and one line for what happens next. The card
// is a row of the same shape; "Not now" is a quiet line under the rows. A
// longer job keeps the path strip so no leg is hidden.
//
// A chip carrying `fund` (lib/onramp) outranks both: the wallet is EMPTY, so
// no resume can succeed yet and no route exists to draw. It takes a free
// signature naming the destination wallet (personal_sign — an empty wallet
// pays no gas but can still prove it is the wallet, which is what the on-ramp
// route requires), opens the Stripe-hosted on-ramp, and then offers the very
// same resume: the ask survives the trip off-site, which is the whole point.
// One exception (fund.completes, lib/swap-shortfall): when the ask was to buy
// the very asset the on-ramp delivers ("Buy $50 of ETH"), the landing IS the
// buy, so the chip confirms it and fires nothing.
// We deliberately do NOT try to detect completion — Stripe settles in another
// tab on its own clock, so guessing fires the resume too early and walls the
// user a second time. The user tells us, we re-scan, the funding layer
// decides.

import { useEffect, useRef, useState } from 'react'
import { HelpCircle, ChevronRight, ArrowRight, CreditCard, Loader2, Check } from 'lucide-react'
import { useAccount, useSignMessage } from 'wagmi'
import type { ClarifyRequest, ClarifyOption } from '@/lib/clarify'
import { fundingPathOf, type FundingPath } from '@/lib/funding-path'
import { startOnrampSession } from '@/lib/onramp-client'
import { arrivalPhrase, clearFundWait, loadFundWait, saveFundWait, type Arrival, type FundWait } from '@/lib/funding-arrival'
import { useFundingArrival } from '@/lib/use-funding-arrival'
import { ONRAMP_NETWORK_LABEL } from '@/lib/onramp'
import { fundingRowOf } from '@/lib/funding-row'
import { getChainMark } from '@/components/chain-marks'

function PathStrip({ path }: { path: FundingPath }) {
  return (
    <span className="flex flex-wrap items-center gap-y-1.5">
      {path.nodes.map((n, i) => (
        <span key={i} className="flex items-center">
          {i > 0 && (
            <span className="flex flex-col items-center px-1.5 shrink-0">
              <span className="text-[8px] uppercase tracking-wider leading-none text-[color:var(--muted-2)]">{path.arrows[i - 1]}</span>
              <ArrowRight className="w-3 h-3 text-[color:var(--muted-2)]" />
            </span>
          )}
          {n.kind === 'chain' ? (
            <span className="flex flex-col rounded-lg bg-[var(--surf-2)] px-2 py-1 leading-tight">
              <span className="text-[11.5px] font-medium text-[color:var(--fg)]">{n.title}</span>
              {n.detail && <span className="text-[10.5px] text-[color:var(--muted)]">{n.detail}</span>}
            </span>
          ) : (
            <span className="rounded-lg tint-bg-accent-10 px-2 py-1 text-[11.5px] font-medium leading-tight text-[color:var(--accent)]">
              {n.title}
            </span>
          )}
        </span>
      ))}
    </span>
  )
}

/** Every option is one list cell (2026-09-23, the /i phone pass): a
 *  full-width card, a 56px tap target, the label wrapping below lg instead
 *  of cutting mid-sentence, a chevron on the right (native list grammar),
 *  and the first option's "best guess" as a pill beside the label rather
 *  than an inline dash. Shared by the three option kinds so they line up. */
const CELL =
  'group flex w-full items-center gap-3 text-left rounded-xl border border-[var(--line)] bg-[var(--surf-1)] px-3.5 py-3 min-h-14 hover:border-[var(--line-2)] active:scale-[0.99] disabled:opacity-50 transition-[border-color,transform] duration-150'

function BestGuess() {
  return (
    <span data-best-guess className="mono flex-shrink-0 rounded-full tint-bg-accent-15 px-1.5 py-0.5 text-[9.5px] uppercase tracking-wider text-[color:var(--accent)]">
      Best guess
    </span>
  )
}

const CHEVRON = <ChevronRight className="w-4 h-4 flex-shrink-0 text-[color:var(--muted-2)] group-hover:text-[color:var(--fg)] transition-colors" />

export default function ClarifyChips({
  clarify,
  onPick,
  disabled,
}: {
  clarify: ClarifyRequest
  onPick: (resume: string) => void
  disabled?: boolean
}) {
  const { address } = useAccount()
  const { signMessageAsync } = useSignMessage()
  const [funding, setFunding] = useState<number | null>(null)
  const [opened, setOpened] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  // ── The wait for the money (lib/funding-arrival). Written when the on-ramp
  // tab opens, persisted so a reload picks it back up, watched by the hook
  // below; the resume fires ITSELF when the balance rises. Until 2026-09-08
  // this chip only hoped the user would come back and press "Funded it".
  const [wait, setWait] = useState<FundWait | null>(null)
  const firedRef = useRef(false)
  // The landing, kept by THIS component: the watcher below is switched off
  // once the resume has fired, and its state resets with it — the alert must
  // outlive that (the first drive showed the banner for one render).
  const [landed, setLanded] = useState<Arrival | null>(null)
  const [fired, setFired] = useState(false)

  // A stored wait for this wallet that matches one of these chips (same
  // resume) restores the waiting state — the user came back to the tab, or
  // reloaded, after paying. Keyed on the resumes, not the clarify object,
  // so a re-render can't re-run it.
  const resumesKey = clarify.options.map((o) => (o.fund ? `${o.fund.network}:${o.resume}` : '')).join('|')
  useEffect(() => {
    if (!address) return
    const w = loadFundWait(address)
    if (!w) return
    const i = clarify.options.findIndex((o) => o.fund && o.resume === w.resume && o.fund.network === w.network)
    if (i < 0) return
    setWait((cur) => (cur && cur.openedAt === w.openedAt ? cur : w))
    setOpened(i)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, resumesKey])

  const watch = useFundingArrival(wait, opened !== null && !!wait && !fired)
  useEffect(() => {
    if (watch.status === 'arrived' && watch.arrival) setLanded(watch.arrival)
  }, [watch.status, watch.arrival])

  // Continue the ask the moment the money is here — but only in front of the
  // user: the tab must be visible and the chat idle. A turn that starts while
  // they are still on the Stripe tab is a surprise; one that waits for them
  // is the point.
  useEffect(() => {
    if (watch.status !== 'arrived' || !wait || firedRef.current) return
    // The delivery WAS the ask ("Buy $50 of ETH" and ETH landed): say so and
    // continue nothing. Firing the resume here would re-buy what just arrived,
    // planned as ETH → USDC → ETH off the new balance.
    if (wait.completes) {
      firedRef.current = true
      setFired(true)
      clearFundWait(wait.address)
      return
    }
    if (disabled) return
    const fire = () => {
      if (firedRef.current) return
      firedRef.current = true
      setFired(true)
      clearFundWait(wait.address)
      onPick(wait.resume)
    }
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      fire()
      return
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') fire()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [watch.status, wait, disabled, onPick])

  async function startFunding(o: ClarifyOption, i: number) {
    if (!o.fund) return
    if (!address) {
      setError('Connect a wallet first — the funds need somewhere to land.')
      return
    }
    setError(null)
    setFunding(i)
    // Called synchronously off the click: startOnrampSession opens the tab as
    // its first statement, and a popup opened after an `await` is no longer a
    // user gesture. It signs the consent, mints the Stripe session and hands
    // the user off; it never throws.
    const res = await startOnrampSession({ address, fund: o.fund, signMessage: signMessageAsync })
    setFunding(null)
    if (res.ok) {
      const w: FundWait = {
        address: address.toLowerCase(),
        network: o.fund.network,
        resume: o.resume,
        label: o.label,
        ...(o.fund.completes ? { completes: true } : {}),
        baselineEth: null,
        baselineStable: null,
        openedAt: Date.now(),
        checkoutUrl: res.url,
      }
      firedRef.current = false
      saveFundWait(w)
      setWait(w)
      setOpened(i)
    } else setError(res.error)
  }

  /** The user says it's there (or wants to try anyway) — same continuation,
   *  by hand. Clears the wait so the watcher can't fire it a second time. */
  function continueNow(o: ClarifyOption) {
    firedRef.current = true
    setFired(true)
    clearFundWait(address)
    onPick(o.resume)
  }

  // A way out is not a way to pay: "Not now" reads as a quiet line under the rows.
  const declineAt = clarify.options.findIndex((o) => fundingRowOf(o)?.kind === 'decline')
  const list = (
    <div data-clarify className="mt-3 pt-3 border-t border-[var(--line)] space-y-2">
      <div className="flex items-center gap-1.5 text-[13px] font-medium text-[color:var(--fg)]">
        <HelpCircle className="w-3.5 h-3.5 flex-shrink-0 text-[color:var(--muted)]" />
        <span>{clarify.question}</span>
      </div>
      <div className="flex flex-col gap-2">
        {clarify.options.map((o, i) => {
          if (o.fund) {
            const busy = funding === i
            const waiting = opened === i
            const arrived = waiting && !!landed
            const chainName = ONRAMP_NETWORK_LABEL[o.fund.network] ?? o.fund.network
            // The delivery IS the buy (lib/swap-shortfall): nothing to pick up
            // afterwards, so there is no "pick up where I left off" button to
            // press while waiting — the watcher confirms the landing on its own.
            const completes = o.fund.completes === true
            return (
              <div key={`${o.label}-${i}`} className="space-y-1">
                {/* The alert: money landed. The resume fires the moment this
                    tab is in front — say both, and keep saying it after. A
                    completing chip has no resume to fire: the landing is the
                    receipt. */}
                {arrived && landed && (
                  <div className="flex items-start gap-2 rounded-lg border tint-border-accent-50 tint-bg-accent-8 px-3 py-2 text-[12px]">
                    <Check className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-[color:var(--accent)]" strokeWidth={3} />
                    <span className="text-[color:var(--fg)]">
                      <span className="font-semibold">{arrivalPhrase(landed, watch.stableSymbol)} landed on {chainName}.</span>{' '}
                      <span className="text-[color:var(--muted)]">
                        {completes ? (
                          <>That&rsquo;s your buy — it&rsquo;s in this wallet now, nothing left to sign.</>
                        ) : fired ? (
                          <>Ready to keep going — picked up &ldquo;{o.resume}&rdquo; below.</>
                        ) : (
                          <>Ready to keep going — picking up &ldquo;{o.resume}&rdquo;.</>
                        )}
                      </span>
                    </span>
                  </div>
                )}
                {!(waiting && (fired || completes)) && (
                <button
                  data-clarify-option
                  onClick={() => (waiting ? continueNow(o) : void startFunding(o, i))}
                  disabled={disabled || busy}
                  title={completes ? `Buy ${o.fund.asset} with a card or bank — it lands in this wallet on ${chainName}` : waiting ? o.resume : `Add funds, then: ${o.resume}`}
                  className={CELL}
                >
                  {busy || (waiting && watch.status === 'watching') ? (
                    <Loader2 className="w-4 h-4 flex-shrink-0 animate-spin text-[color:var(--muted-2)]" />
                  ) : (
                    <CreditCard className="w-4 h-4 flex-shrink-0 text-[color:var(--accent)]" />
                  )}
                  {/* The label IS the money ("Add $25 with card or bank → buy
                      $10 of AAPL"): at 375 a one-line truncate cut it to
                      "buy $10 o…". Wrap below lg like the other chips. */}
                  <span className="min-w-0 flex-1 truncate max-lg:whitespace-normal text-[14px] leading-snug">
                    <span className="text-[color:var(--fg)] font-medium">
                      {arrived ? 'Keep going now' : waiting ? 'Funded it — pick up where I left off' : o.label}
                    </span>
                  </span>
                  {CHEVRON}
                </button>
                )}
                {waiting && !arrived && !fired && (
                  <div className="px-1 text-[11px] text-[color:var(--muted-2)]">
                    {completes
                      ? watch.status === 'timeout'
                        ? `Stopped watching ${chainName} after a while — Wallet details shows the ${o.fund.asset} as soon as Stripe delivers it.`
                        : watch.failures >= 3
                          ? `${chainName} isn’t answering right now — still trying.`
                          : `Stripe opened in a new tab — finish the purchase there. Watching ${chainName} for the ${o.fund.asset} — this confirms on its own when it lands${watch.lastReadAt ? ` · checked ${Math.max(1, Math.round((Date.now() - new Date(watch.lastReadAt).getTime()) / 1000))}s ago` : ''}.`
                      : watch.status === 'timeout'
                        ? `Stopped watching ${chainName} after a while — when the purchase lands, press the button above.`
                        : watch.failures >= 3
                          ? `${chainName} isn’t answering right now — still trying. Press the button above once it’s there.`
                          : `Stripe opened in a new tab — finish the purchase there, then come back. Watching ${chainName} for the funds — this continues on its own when they land${watch.lastReadAt ? ` · checked ${Math.max(1, Math.round((Date.now() - new Date(watch.lastReadAt).getTime()) / 1000))}s ago` : ''}.`}
                  </div>
                )}
              </div>
            )
          }
          const row = fundingRowOf(o)
          if (row?.kind === 'decline') return null
          if (row) {
            const Mark = row.kind === 'chain' ? getChainMark(row.chainKey) : null
            return (
              <button
                key={`${o.label}-${i}`}
                data-clarify-option
                data-fund-row={row.kind}
                onClick={() => onPick(o.resume)}
                disabled={disabled}
                title={o.resume}
                aria-label={o.label}
                className={CELL}
              >
                <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-[var(--surf-2)]">
                  {Mark ? <Mark size={32} /> : <CreditCard className="w-4 h-4 text-[color:var(--accent)]" />}
                </span>
                <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[14.5px] font-medium leading-snug text-[color:var(--fg)]">{row.kind === 'chain' ? `From ${row.from}` : 'Card or bank'}</span>
                    {i === 0 && <BestGuess />}
                  </span>
                  <span className="text-[12px] leading-snug text-[color:var(--muted)]">{row.kind === 'chain' ? row.then : 'No crypto needed'}</span>
                </span>
                {/* The amount is the row's trailing element (value over token), so a
                    320px screen keeps the chain's name on one line; the card has no
                    amount of its own and keeps the chevron. */}
                {row.kind === 'chain' ? (
                  <span className="mono flex flex-shrink-0 flex-col items-end leading-tight">
                    <span className="text-[14px] text-[color:var(--fg)]">{row.amount.split(' ')[0]}</span>
                    <span className="text-[10.5px] text-[color:var(--muted)]">{row.amount.split(' ').slice(1).join(' ')}</span>
                  </span>
                ) : (
                  CHEVRON
                )}
              </button>
            )
          }
          const path = fundingPathOf(o.resume)
          if (path) {
            return (
              <button
                key={`${o.label}-${i}`}
                data-clarify-option
                onClick={() => onPick(o.resume)}
                disabled={disabled}
                title={o.resume}
                className={CELL}
              >
                <span className="min-w-0 flex-1 flex flex-col gap-2">
                  {/* The pill sits ABOVE the label as an eyebrow: beside it,
                      it pushed "Just enough (~$11.5 from Ethereum)" onto two
                      lines at 375. */}
                  {i === 0 && <span className="flex"><BestGuess /></span>}
                  {/* Wrap below lg: the option names the money ("Just
                      enough (~$10 from Base)") and truncated at 375. */}
                  <span className="min-w-0 flex-1 truncate max-lg:whitespace-normal text-[14px] leading-snug">
                    <span className="text-[color:var(--fg)] font-medium">{o.label}</span>
                  </span>
                  <PathStrip path={path} />
                </span>
                {CHEVRON}
              </button>
            )
          }
          return (
            <button
              key={`${o.label}-${i}`}
              data-clarify-option
              onClick={() => onPick(o.resume)}
              disabled={disabled}
              title={o.resume}
              className={CELL}
            >
              <span className="min-w-0 flex-1 flex flex-col gap-1">
                {i === 0 && <span className="flex"><BestGuess /></span>}
                <span className="min-w-0 flex-1 truncate max-lg:whitespace-normal text-[14px] leading-snug">
                  <span className="text-[color:var(--fg)] font-medium">{o.label}</span>
                </span>
              </span>
              {CHEVRON}
            </button>
          )
        })}
      </div>
      {declineAt >= 0 && (
        <button
          data-clarify-option
          data-fund-row="decline"
          onClick={() => onPick(clarify.options[declineAt].resume)}
          disabled={disabled}
          className="mx-auto block min-h-11 px-4 text-[13px] text-[color:var(--muted)] hover:text-[color:var(--fg)] disabled:opacity-50 transition-colors"
        >
          {clarify.options[declineAt].label}
        </button>
      )}
      {error && <div className="text-[12px] text-[color:var(--sell)]">{error}</div>}
    </div>
  )
  return list
}
