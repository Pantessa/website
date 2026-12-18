'use client'

// The intent-link runtime shell. Pre-connect: the ask + the guardrail
// contract + ONE button — "Connect & build my path". Connecting IS the
// consent: the ask then runs through the full chat machinery (scan, funding
// cascade, guarded build) with no typing. Transfer-shaped asks are the
// exception — they prefill but never auto-run (the phishing shape).
//
// Auth model: CONNECT TO ACT, SIGN IN TO KEEP. The run itself never demands
// SIWE — the tx signature is the ownership proof that matters, and the
// pre-ask SIWE wall was pure funnel loss. A live matching session still runs
// authed (DB chat, cross-device); everyone else runs the guest lane, and the
// post-receipt save bar offers sign-in to adopt the thread + receipt.
//
// Funnel events (open → connect → built → signed) post best-effort to the
// link's event sink; the post-receipt "Return to <host>" button renders only
// from the MINT-TIME redirect stored on the link row — never from the URL.

import { useEffect, useRef, useState } from 'react'
import './intent-runtime.css'
import Link from 'next/link'
import SpineLink from '@/components/SpineLink'
import { linksStudioHref } from '@/lib/links-href'
import ShareActions from '@/components/ShareActions'
import LinkWays from '@/components/link-pay/LinkWays'
import { intentLinkPost } from '@/lib/share-posts'
import { useAccount, useSignMessage } from 'wagmi'
import { declineCard } from '@/lib/decline-client'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { ArrowRight, BellRing, Check, Copy, ExternalLink, Fingerprint, Link2, MessageSquare, ReceiptText, ShieldCheck, Smartphone, Zap } from 'lucide-react'
import ChatInterface from '@/components/ChatInterface'
import ChatLoader from '@/components/ChatLoader'
import { SignatureWaitModal, useSignatureWait } from '@/components/SignatureWaitTakeover'
import { useBackToClose } from '@/components/mobile/useBackToClose'
import Sheet from '@/components/mobile/Sheet'
import { usePhonePosture } from '@/components/chat/usePhonePosture'
import CreateAccountButton from '@/components/CreateAccountButton'
import { I_STEPS } from '@/lib/first-run'
import KeepItBar from '@/components/guide/KeepItBar'
import NavAccount from '@/components/NavAccount'
import ShareButton from '@/components/ShareButton'
import SignInFlowLink from '@/components/SignInFlowLink'
import { YeetfulMark } from '@/components/Logo'
import { useSession } from '@/lib/session'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { bootHoldingFor, initialHoldElapsed } from '@/lib/wallet-reconnect'
import { useHydrated } from '@/lib/use-hydrated'
import { brandCtaStyle, brandThemeStyle, type LinkBrand } from '@/lib/brand-theme'
import { isTransferShaped, linkEyebrow } from '@/lib/intent-links'
import { useYeetfulStore, McpServer } from '@/lib/store'
import { CATALOG } from '@/lib/mcp-data'
import { FREE_FLEET_FALLBACK } from '@/lib/free-fleet'
import { resolveAppIds } from '@/lib/ask-apps'
import { androidChromeIntent, inAppEscapeCopy, safeStorage, type InAppBrowser } from '@/lib/inapp-browser'
import { beaconsAlreadyPosted, readLinkRun, reconcileWithSignOutcome, returnCopy, returnVerdict, verdictAfterRoundTrip, writeLinkRun, type ReturnVerdict, type RoundTripOutcome } from '@/lib/intent-link-return'
import { readSignOutcome, signOutcomeKey } from '@/lib/sign-round-trip'
import { txChainOf, txRequestOf } from '@/lib/transaction-layer'
import { chainById } from '@/lib/chains'
import { friendlyError } from '@/lib/friendly-error'

const STATIC_SERVERS: McpServer[] = [...FREE_FLEET_FALLBACK, ...CATALOG]

/** THE SEAM for SIGN's round-trip outcome (mobile-onboarding squad): when
 *  lib/sign-round-trip learns how a signature ended while the page was away,
 *  call `linkReturnSeam.flip(outcome)` and the came-back card follows
 *  (lib/intent-link-return verdictAfterRoundTrip). Set while a runtime is
 *  mounted; null otherwise. */
export const linkReturnSeam: { flip: ((outcome: RoundTripOutcome) => void) | null } = { flip: null }

const CONTRACT = [
  {
    icon: ShieldCheck,
    title: 'Deterministic builders',
    body: 'Pantessa rebuilds this ask from scratch — no AI writes the calldata, and a link can never smuggle a transaction.',
  },
  {
    icon: ReceiptText,
    title: 'Guarded & receipted',
    body: 'Every build is guarded fail-closed, priced in dollars, and receipted.',
  },
  {
    icon: Fingerprint,
    title: 'Only you can sign',
    body: 'Your wallet is the only thing that can sign. Close the tab and nothing happens.',
  },
]

export default function IntentRuntime({
  slug,
  ask,
  variant = 0,
  mcps,
  agent,
  redirectUrl,
  hasCreator = false,
  creatorHandle = null,
  restricted = false,
  brand = null,
  notify = null,
  provenance = null,
  roster = null,
  recipient = null,
  ownLink = false,
  prefillOnly = false,
  waysToPay = false,
  holdCopy = '',
  browser = null,
}: {
  slug: string
  ask: string
  /** Which A/B phrasing this visit was served (0 = the base ask) — rides
   *  every funnel event so the creator sees conversion per phrasing. */
  variant?: number
  mcps: string
  agent: string
  redirectUrl: string
  hasCreator?: boolean
  /** The creator's CLAIMED /l handle, when any — the eyebrow says WHOSE. */
  creatorHandle?: string | null
  /** The link carries a wallet allowlist — the connected wallet must pass
   *  the membership probe before the ask auto-runs. The list itself never
   *  reaches the client. */
  restricted?: boolean
  /** The creator's white-label brand — the splash wears it (bg + accent +
   *  logo, powered by Pantessa); the post-connect runtime keeps the chat
   *  legible and takes only the accent + a logo chip. */
  brand?: LinkBrand | null
  /** U2 — desk-bound / addressed links close the loop on screen: who sent
   *  this, and whether they're webhook-notified (push) or watching the
   *  status feed. Label + mode only; never a URL. */
  notify?: { label: string; push: boolean } | null
  /** PROVENANCE (lib/broker-origin): where the agent said this intent was
   *  born, already worded ("Born from Dune · query 5551234"). Its own claim:
   *  shown, never a link, never a factor in the build. */
  provenance?: string | null
  /** THE ROSTER (R2): a proposal from a HIRED agent wears its mandate —
   *  kind label + the canonical (grammar-constrained, DB-stored) mandate
   *  sentence + the cap the wallet's hire consent named. */
  roster?: { label: string; mandate: string; capUsd: number } | null
  /** The wallet this card is ADDRESSED to (M5), lowercased — lights the
   *  Decline verb for exactly that wallet (doors run). Null = plain link. */
  recipient?: string | null
  /** The signed-in viewer minted this link — say so, and say that these
   *  visits don't count in its funnel (server-side skip in the events
   *  route). Preview, not arrival. */
  ownLink?: boolean
  /** Content-origin fence (SECURITY-AUDIT §E5), decided by the SERVER from
   *  the row + the phrasing shown: this ask names an outside party, so it
   *  PREFILLS and a human presses send. `holdCopy` is the one-line why. */
  prefillOnly?: boolean
  /** The link is a dollar buy on Base (the server's reading of its stored ask: lib/link-pay/buy): a connected
   *  wallet is shown the ways it can pay before anything runs. */
  waysToPay?: boolean
  holdCopy?: string
  /** The browser this link opened in, read by the server from the request
   *  UA (lib/inapp-browser): inside X / LinkedIn / a bare WebView a wallet
   *  app cannot be launched, so the splash says how to leave for Safari or
   *  Chrome instead of offering a tap that stalls. */
  browser?: InAppBrowser | null
}) {
  const { address, isConnected, status: walletStatus } = useAccount()
  const { openConnectModal } = useConnectModal()
  const { status, needsSignIn, signIn, signingIn } = useSession()
  const { servers, setServers, setLinkServerIds, setCurrentChatId } = useYeetfulStore()

  const [started, setStarted] = useState(false)
  const [built, setBuilt] = useState(false)
  const [signed, setSigned] = useState(false)
  // THE KEEP-IT SHEET (squad polish R1, FLOW-MOBILE; rule B4): on a phone the
  // post-receipt "keep it" bar is a Sheet — it rises once, after the
  // signature (the answer to the user's own tap, never on load), and every
  // way out (scrim, ✕, swipe, back) is "Not now": the same sessionStorage
  // key components/guide/KeepItBar reads, so the inline bar below stays
  // quiet too and a reload does not re-ask. At lg+ the inline bar is
  // unchanged (the drive's desktop baseline).
  const phone = usePhonePosture()
  const [keepSheetClosed, setKeepSheetClosed] = useState(false)
  const quietKeep = () => {
    try {
      window.sessionStorage.setItem(`pantessa.keep.notnow.i:${slug}`, '1')
    } catch {
      /* private mode: forgets on reload, that is all */
    }
    setKeepSheetClosed(true)
  }
  const keepSheetOpen = phone && signed && needsSignIn && !keepSheetClosed
  // What the receipt said (the keep-it bar quotes it): the dollars and the explorer link.
  const [receipt, setReceipt] = useState<{ txUrl?: string; valueUsd?: number } | null>(null)
  // The Decline verb (doors run) — addressed cards only, recipient only.
  const { signMessageAsync } = useSignMessage()
  const [declined, setDeclined] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [declineError, setDeclineError] = useState<string | null>(null)
  const runDecline = async () => {
    if (!address || !recipient || declining) return
    setDeclining(true)
    setDeclineError(null)
    try {
      await declineCard(slug, address, signMessageAsync)
      setDeclined(true)
    } catch (e) {
      setDeclineError(friendlyError(e, 'Could not decline it. Try again.'))
    } finally {
      setDeclining(false)
    }
  }
  // The fourth stop: a compiled job reached 'done' (JobCard's one-shot
  // settlement signal, forwarded as turn outcome 'settled'). Lone artifacts
  // (a plain swap sign) have no settlement signal — signed stays their 100%.
  const [settled, setSettled] = useState(false)
  const [blocked, setBlocked] = useState(false)
  // Why the run stopped at the door: the wallet isn't on the list, or the
  // membership probe itself never answered (fail-closed, but the copy must
  // not accuse the wallet of something the network did).
  const [blockReason, setBlockReason] = useState<'not-listed' | 'probe-failed'>('not-listed')
  // A turn settled with nothing to sign (no funds, plain answer, refusal) —
  // the visitor must never dead-end here: surface the onward paths. Cleared
  // the moment any turn actually builds.
  const [flowNudge, setFlowNudge] = useState(false)
  const [sigDismissed, setSigDismissed] = useState(false)
  // An email or Google account's save-bar sign-in is silent: its card waits a
  // beat and says it's signing them in (useSignatureWait).
  const sigWait = useSignatureWait(signingIn)
  // The back gesture closes the wait card and stays on /i (squad
  // mobile-native, CHAT r2) — the same as its "Continue without signing in".
  useBackToClose(sigWait.shown && !sigDismissed, () => setSigDismissed(true), 'sigwait-i')
  // wagmi sits in 'reconnecting' until every connector settles; a relay that
  // never answers (offline WalletConnect/CDP init) left the splash on
  // "checking for a connected wallet" with NO door forever. After a beat the
  // door renders regardless — a connected wallet still auto-starts.
  //
  // And a visitor who has NEVER connected here has nothing to reconnect:
  // wagmi still reports 'reconnecting' for ~4s while the WalletConnect lane
  // inits, and this door was hidden behind "checking for a connected wallet"
  // for 5.3s on a prod build (squad gtm 2026-09-08, measured). wagmi's own
  // persisted store says whether a reconnect is even possible — when it
  // isn't, the door paints at once (lib/wallet-reconnect) — decided at mount
  // from wagmi's store, and never applied to the HYDRATION render: the server
  // painted the door, so the client's first render must too (bootHoldingFor).
  const hydrated = useHydrated()
  // The storage accessor itself throws in some in-app browsers (iOS with
  // cross-site tracking prevention, a blocked origin) — never touch it bare.
  const [walletWaitOver, setWalletWaitOver] = useState(() => initialHoldElapsed(safeStorage(typeof window === 'undefined' ? null : window)))
  useEffect(() => {
    if (walletWaitOver) return
    const t = setTimeout(() => setWalletWaitOver(true), 4000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [prompt, setPrompt] = useState<{ text: string; send: boolean; at: number } | null>(null)
  // THE WAYS TO PAY (lib/link-pay, 2026-12-18): for a dollar buy on Base a connected wallet first sees every holding
  // that can pay for it (components/link-pay/LinkWays). 'ask' holds the auto-start until the visitor picks; 'skip' is
  // the landing as it always was, and is where the list sends every case it has nothing to add to. A restricted
  // link keeps its own probe-then-run order. `runAsk` is the SERVER's sentence for a way other than USDC on Base
  // (the conversions, then this link's buy): it runs here, in the link's own thread, in place of the bare ask.
  const [ways, setWays] = useState<'ask' | 'skip'>(waysToPay && !restricted && !prefillOnly ? 'ask' : 'skip')
  const [runAsk, setRunAsk] = useState<string | null>(null)
  // THE WAY BACK (mobile-onboarding squad, 2026-09-23): on a phone the page
  // usually RELOADS when the visitor returns from the wallet app, and a
  // reload used to re-run the ask into a fresh thread — a second sign card
  // for a swap the wallet may just have approved (measured: a second
  // POST /api/chat + open → connect → built, thread gone). The run this
  // link offered this wallet is remembered for a short while
  // (lib/intent-link-return); a return inside that window holds the ask and
  // says what to do instead. The chips send; nothing fires on its own.
  const runStore = () => safeStorage(typeof window === 'undefined' ? null : window)
  const [returned, setReturned] = useState<Exclude<ReturnVerdict, { kind: 'fresh' }> | null>(null)
  const [returnClosed, setReturnClosed] = useState(false)
  const rememberRun = (outcome: 'started' | 'built' | 'signed', extra?: { txUrl?: string; valueUsd?: number; signKey?: string; chainId?: number }) => {
    // A later state keeps the earlier record's key (the signed beacon has
    // no tx in hand; the built one did).
    const prev = readLinkRun(runStore(), slug, Date.now())
    const carry = prev && prev.wallet === (address ?? '').toLowerCase() ? { ...(prev.signKey ? { signKey: prev.signKey } : {}), ...(prev.chainId ? { chainId: prev.chainId } : {}) } : {}
    writeLinkRun(runStore(), { slug, wallet: address ?? null, outcome, at: Date.now(), ...carry, ...extra })
  }
  /** SIGN's outcome key for the LAST tx the thread's newest build offers —
   *  read from the store the moment the build lands (the turn event carries
   *  no tx). Orders have no key. */
  const lastBuiltTxKey = (): { signKey: string; chainId: number } | null => {
    if (!address) return null
    const { chats, currentChatId } = useYeetfulStore.getState()
    const chat = chats.find((c) => c.id === currentChatId)
    const msgs = chat?.messages ?? []
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m.role !== 'assistant') continue
      const chain = txChainOf(m.meta)
      const tx = chain ? chain.steps[chain.steps.length - 1]?.tx ?? null : txRequestOf(m.meta)
      if (!tx?.to) return null
      const chainId = tx.chainId ?? 8453
      return { signKey: signOutcomeKey({ wallet: address, chainId, to: tx.to, data: tx.data }), chainId }
    }
    return null
  }
  useEffect(() => {
    linkReturnSeam.flip = (outcome) => {
      setReturned((prev) => {
        const next = verdictAfterRoundTrip(prev, outcome, Date.now())
        if (next?.kind === 'signed') writeLinkRun(runStore(), { ...next.run })
        return next && next.kind !== 'fresh' ? next : null
      })
    }
    return () => {
      linkReturnSeam.flip = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The post-receipt SIWE round-trip renders the waiting card only for a
  // sign-in the visitor ASKED for (the save bar) — never on arrival.
  useEffect(() => {
    if (!signingIn) setSigDismissed(false)
  }, [signingIn])
  // The link's MCP set must be APPLIED to the store before the ask fires —
  // a visitor arriving with a wallet already connected raced /api/servers
  // and sent the turn against the DEFAULT set (live 2026-07-22: an intent
  // link showing NEAR Intents branding answered "add the NEAR Intents agent
  // to your set"). True immediately when the link composes no set.
  const [mcpsReady, setMcpsReady] = useState(!mcps)
  // Held = the client-side verb belt (isTransferShaped) OR the server's
  // content-origin verdict — either alone is enough to hold the ask.
  const transferShaped = isTransferShaped(ask) || prefillOnly
  const heldCopy = holdCopy || 'This ask moves money to someone — Pantessa never auto-sends a transfer from a link, so nothing runs until you press send yourself.'
  // The held state is a CARD in the run, not a line in the header: a visitor
  // whose ask was held used to land on a black runtime with one amber
  // sentence at the top and a prefilled composer at the bottom, and nothing
  // said what to press (LINKS, squad gtm 2026-09-08). It stays up until a
  // turn settles — their own send — then the thread is the state.
  const [heldTurnSeen, setHeldTurnSeen] = useState(false)
  const focusComposer = () => {
    const boxes = document.querySelectorAll<HTMLTextAreaElement>('textarea')
    const box = boxes[boxes.length - 1]
    if (!box) return
    box.focus()
    box.scrollIntoView({ block: 'center' })
  }

  // Best-effort funnel events — never block or throw into the runtime.
  const posted = useRef(new Set<string>())
  const postEvent = (kind: string, extra?: { valueUsd?: number; txHash?: string; chainId?: number }) => {
    const once = kind === 'open' || kind === 'connect' || kind === 'settled'
    if (once && posted.current.has(kind)) return
    posted.current.add(kind)
    void fetch(`/api/intent-links/${slug}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, wallet: address, variant, ...extra }),
    }).catch(() => {})
  }

  useEffect(() => {
    // A return inside the run window is the SAME visit: the once-only
    // beacons were posted the first time (funnel honesty — a phone signer
    // used to count as two opens and two connects).
    const early = returnVerdict(readLinkRun(runStore(), slug, Date.now()), null, Date.now())
    for (const k of beaconsAlreadyPosted(early)) posted.current.add(k)
    // A return to a run already under way goes back to that run, never to a list of ways to start another.
    if (early.kind !== 'fresh') setWays('skip')
    postEvent('open')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Load the MCP directory once, then apply the link's composed set.
  useEffect(() => {
    if (servers.length === 0) {
      fetch('/api/servers')
        .then((r) => r.json())
        .then((data: McpServer[]) => setServers(data.length > 0 ? data : STATIC_SERVERS))
        .catch(() => setServers(STATIC_SERVERS))
    }
  }, [servers.length, setServers])
  const appliedMcps = useRef(false)
  useEffect(() => {
    if (appliedMcps.current || servers.length === 0 || !mcps) return
    appliedMcps.current = true
    const ids = resolveAppIds(
      mcps.split(',').map((s) => s.trim()).filter(Boolean),
      servers,
    )
    // The LINK's set, marked as such — it runs this page and never becomes
    // the wallet's working set on /chat (store.linkSetActive).
    if (ids.length) setLinkServerIds(ids)
    // Definitive settle either way ([[chat-id-load-race]]): a stale slug
    // list must release the ask (the refusal copy then says what to add),
    // never hold the link's whole flow hostage.
    setMcpsReady(true)
  }, [servers, mcps, setLinkServerIds])

  // Connect IS the consent: the moment a wallet is present, start the
  // runtime. The auto path (wagmi reconnect resolving a beat after load)
  // takes a short branded pause first — the splash announces the wallet was
  // found and fades, instead of hard-cutting to the chat shell mid-read.
  const [autoStarting, setAutoStarting] = useState(false)
  useEffect(() => {
    if (!isConnected || started || !mcpsReady) return
    // The ways to pay are on screen (or being read): the visitor's pick starts the run, not the connection.
    if (ways !== 'skip') return
    setAutoStarting(true)
    const t = setTimeout(() => setStarted(true), 900)
    return () => clearTimeout(t)
  }, [isConnected, started, mcpsReady, ways])

  // The start side-effects run once, whichever path flipped `started`.
  // Restricted links insert the allowlist probe between connect and run —
  // fail CLOSED (a partner's "reserved" promise beats a flaky network),
  // with the ask still one honest click away in /chat.
  const [allowCleared, setAllowCleared] = useState(false)
  const startedFx = useRef(false)
  useEffect(() => {
    if (!started || startedFx.current) return
    startedFx.current = true
    // Now the wallet is known: hold the ask when THIS wallet was mid-signature
    // or signed here minutes ago; otherwise remember that a run started.
    const raw = returnVerdict(readLinkRun(runStore(), slug, Date.now()), address ?? null, Date.now())
    // THE WIRE: SIGN recorded how that exact transaction ended while the
    // page was away (lib/sign-round-trip) — a settled hash flips the hold
    // straight to the receipt card.
    const verdict =
      raw.kind === 'hold' && raw.run.signKey
        ? reconcileWithSignOutcome(raw, readSignOutcome(runStore(), raw.run.signKey, Date.now()), chainById(raw.run.chainId)?.explorerTx ?? null, Date.now())
        : raw
    if (verdict.kind === 'signed' && raw.kind === 'hold') writeLinkRun(runStore(), { ...verdict.run })
    if (verdict.kind !== 'fresh') setReturned(verdict)
    else rememberRun('started')
    postEvent('connect')
    // The link runtime is its own thread: never append the ask into whatever
    // chat the visitor happened to have open (same-session nav from /chat
    // keeps the store's currentChatId — EmbedChat isolates the same way).
    setCurrentChatId(null)
    if (!restricted) {
      setAllowCleared(true)
      return
    }
    fetch(`/api/intent-links/${slug}/allowed?wallet=${address}`)
      .then((r) => r.json())
      .then((d: { allowed?: boolean }) => {
        if (d.allowed) setAllowCleared(true)
        else {
          setBlockReason('not-listed')
          setBlocked(true)
        }
      })
      .catch(() => {
        setBlockReason('probe-failed')
        setBlocked(true)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started])

  // Connect to act, sign in to keep: the ask injects the moment the session
  // has HYDRATED (a fast /api/auth/me cookie check — never a signature). A
  // returning visitor with a live matching session runs authed into a DB
  // chat; everyone else runs the guest lane into a local chat immediately —
  // no SIWE wall between the click and the build. The tx signature itself is
  // the proof of ownership that matters here; SIWE is offered AFTER the
  // receipt, to keep the thread (the save bar below + adoptLocalChat).
  //
  // Holding for 'loading' is what prevents the historical blank-screen race:
  // firing before hydration once ran the turn into a local chat that a
  // just-settled session's loadChats then wiped (2026-07-22, /i/bridge-usdc
  // — see also isDbChatId gating in the store, and loadChats now preserves
  // local chats regardless). Transfer-shaped asks still only prefill — a
  // human presses send.
  useEffect(() => {
    if (!started || blocked || !allowCleared || prompt) return
    if (status === 'loading') return
    // A held return never auto-fires: its chips are the only way to run.
    if (returned || returnClosed) return
    setPrompt({ text: runAsk ?? ask, send: !transferShaped, at: Date.now() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, blocked, allowCleared, prompt, status, returned, returnClosed])

  const onTurnEvent = (name: string, data?: Record<string, unknown>) => {
    if (name !== 'turn' || !data) return
    setHeldTurnSeen(true)
    const valueUsd = typeof data.valueUsd === 'number' ? data.valueUsd : undefined
    // Receipt verification (2026-09-01): the signed beacon carries the tx
    // hash + chain so the server can verify the receipt on-chain before
    // the event fires anything (lib/receipt-verify).
    const txHash = typeof data.txUrl === 'string' ? data.txUrl.match(/0x[0-9a-fA-F]{64}/)?.[0] : undefined
    const chainId = typeof data.chainId === 'number' ? data.chainId : undefined
    if (data.outcome === 'tx-built') {
      postEvent('built', { valueUsd })
      setBuilt(true)
      rememberRun('built', lastBuiltTxKey() ?? undefined)
    }
    if (data.outcome === 'signed') {
      postEvent('signed', { valueUsd, txHash, chainId })
      setBuilt(true)
      setSigned(true)
      setReceipt((r) => r ?? { ...(typeof data.txUrl === 'string' ? { txUrl: data.txUrl } : {}), ...(valueUsd !== undefined ? { valueUsd } : {}) })
      rememberRun('signed', { ...(typeof data.txUrl === 'string' ? { txUrl: data.txUrl } : {}), ...(valueUsd !== undefined ? { valueUsd } : {}) })
    }
    if (data.outcome === 'settled') {
      setBuilt(true)
      setSigned(true)
      if (data.jobStatus === 'done') {
        setSettled(true)
        postEvent('settled', { valueUsd, txHash, chainId })
      }
    }
    // Keep-the-flow-going bar: any settled turn that produced nothing to sign
    // (answered / refused / error — the no-funds wall) raises it; a build
    // clears it. 'clarify' is excluded — its chips ARE the continuation.
    const o = data.outcome
    if (o === 'tx-built' || o === 'signed' || o === 'settled') setFlowNudge(false)
    else if (typeof o === 'string' && o !== 'clarify') setFlowNudge(true)
  }

  const redirectHost = (() => {
    try {
      return redirectUrl ? new URL(redirectUrl).hostname : null
    } catch {
      return null
    }
  })()
  const returnHref = redirectUrl ? `${redirectUrl}${redirectUrl.includes('?') ? '&' : '?'}yeetful=signed&ilink=${slug}` : null

  // Onward paths — the visitor never dead-ends on a link. "Make your own
  // link" opens the mint board prefilled with THIS ask + set (remixing is
  // the loop); SignInFlowLink gives guests the unified sign-in door with
  // redirectTo, per the sign-in UX contract.
  const mintHref = linksStudioHref({ ask, mcps: mcps || undefined })
  const chipClass =
    'flex items-center gap-1.5 px-2.5 min-h-[32px] [@media(hover:none)]:min-h-10 rounded-[var(--r-sm)] border bg-[var(--surf-1)] border-[var(--line)] text-[color:var(--muted)] hover:text-white hover:border-[var(--line-2)] transition-colors mono text-[11px] font-medium whitespace-nowrap'

  if (!started) {
    const ctaLabel = (
      <>
        <Zap className="w-4 h-4" /> Connect &amp; build my path
      </>
    )
    // The ONE button (squad mobile-sleek, 2026-11-24): the kit's cut-corner
    // button, green when the ask buys or goes long, red when it sells or goes
    // short, the brand violet for everything else (a bridge, a look). A
    // creator's brand still repaints it (ctaStyle). Full width on a phone.
    const ctaTone = /^\s*(?:\d+(?:\.\d+)?x\s+)?(?:sell|short)\b/i.test(ask) ? ' sk-btn--sell' : /^\s*(?:\d+(?:\.\d+)?x\s+)?(?:buy|long)\b/i.test(ask) ? ' sk-btn--buy' : ''
    const ctaClass = `isplash__cta sk-btn${ctaTone} min-h-[54px] px-8 text-[15px] max-sm:flex max-sm:w-full`
    // On a branded splash the stock fg-on-bg pill reads as a dark blob —
    // repaint the CTA in the creator's accent with luminance-picked ink.
    const ctaStyle = brandCtaStyle(brand)
    // wagmi resolves a returning wallet a beat after load ('reconnecting'),
    // and a found wallet auto-starts the runtime — both moments read as a
    // stall or a hard cut without a stage direction. The loader IS the
    // stage direction: checking → found → fade → the chat takes over.
    const walletResolving = bootHoldingFor({ hydrated, walletStatus, holdElapsed: walletWaitOver })
    return (
      // The splash wears the creator's brand wholesale (bg + accent + logo,
      // scoped here) — the post-connect chat keeps Pantessa's own legibility.
      <main className="relative min-h-dvh overflow-hidden" style={brandThemeStyle(brand)}>
        {/* (The bloom behind the ask is gone, squad mobile-sleek 2026-11-24: a flat ground, the creator's colours carried by the theme and the button.) */}
        <div
          className={`isplash relative max-w-3xl mx-auto px-4 py-16 max-sm:py-7 min-h-dvh flex flex-col items-center justify-center max-sm:justify-start text-center transition-opacity duration-700 ${autoStarting ? 'opacity-0' : 'opacity-100'}`}
        >
          {/* flex-wrap: the branded creator lockup is four segments wide
              (logo · brand · CALL · powered-by) and 375px is the drill
              width — wrapping centered beats a clipped row. */}
          <div className="flex flex-wrap justify-center items-center gap-2 mb-8">
            {brand?.logo ? (
              <>
                {/* the creator's mark (data URI from our DB, capped at scan) */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={brand.logo} alt={brand.name ?? brand.domain ?? 'logo'} className="w-7 h-7 rounded-[var(--r-sm)] object-contain" />
                <span className="mono text-[11px] uppercase tracking-widest text-[color:var(--muted-2)]">
                  {brand.name ?? brand.domain}
                </span>
                {/* Each separator travels WITH the segment it introduces, so
                    a wrapped lockup never strands a lone "·" at a line end. */}
                {/* CALL framing survives the white label: a branded creator
                    page is still a posted call, and the brand lockup used to
                    swallow the word entirely. The Powered-by chip stays
                    always-on either way (pinned). */}
                <span className="mono text-[11px] uppercase tracking-widest text-[color:var(--muted-2)] whitespace-nowrap">
                  <span aria-hidden>· </span>
                  {linkEyebrow({ hasCreator, handle: creatorHandle, agent }, '')}
                </span>
                <span className="inline-flex items-center gap-1.5 mono text-[10.5px] uppercase tracking-widest text-[color:var(--muted-2)] whitespace-nowrap">
                  <span aria-hidden>·</span> Powered by <YeetfulMark size={12} /> Pantessa
                </span>
              </>
            ) : (
              <>
                <YeetfulMark size={15} />
                {/* CALL framing (C3): creator links read as a posted call —
                    the thing a KOL shares. House links (creator=null) keep
                    the neutral "Intent link" lockup, pure Pantessa (pinned). */}
                <span className="mono text-[11px] uppercase tracking-widest text-[color:var(--muted-2)]">
                  {linkEyebrow({ hasCreator, handle: creatorHandle, agent })}
                </span>
              </>
            )}
          </div>
          {ownLink && (
            <p className="mb-6 mono text-[11px] uppercase tracking-widest text-[color:var(--muted-2)]" data-own-link>
              Your link — a preview; visits from this wallet don&rsquo;t count in its funnel
            </p>
          )}
          {/* THE ROSTER (R2): the slot badge — which mandate is speaking.
              DB-stored canonical text only (threat T2). */}
          {roster && (
            <div className="mb-6 inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-[var(--r-pill)] border border-[var(--line)] bg-[var(--surf-1)] px-3.5 py-1.5 max-w-2xl">
              <span className="mono text-[10px] uppercase tracking-widest text-[color:var(--accent)]">
                {roster.label} mandate
              </span>
              <span aria-hidden className="text-[color:var(--muted-2)]">·</span>
              <span className="text-[11px] text-[color:var(--muted)] truncate max-w-[16rem]">&ldquo;{roster.mandate}&rdquo;</span>
              <span aria-hidden className="text-[color:var(--muted-2)]">·</span>
              <span className="mono text-[10px] text-[color:var(--muted-2)]">${roster.capUsd} cap</span>
            </div>
          )}
          {/* THE TRADE (squad mobile-sleek, 2026-11-24): the ask is the page's one
              display line, on the kit's cut card, with the three things the
              contract below promises as its mono facts. */}
          <div className="isplash__ask sk-card sk-card--raised w-full max-w-2xl px-5 py-6 sm:px-8 sm:py-9" data-i-ask="">
            <h1 className="sk-display text-[clamp(1.75rem,4.6vw,3.1rem)] leading-[1.1] text-[color:var(--fg)] [text-wrap:balance] [overflow-wrap:anywhere]">
              &ldquo;{ask}&rdquo;
            </h1>
            <p className="isplash__facts sk-label mt-4 leading-relaxed">Guarded build · Your wallet signs · Receipted</p>
          </div>

          {/* The DECLINE verb (doors run): an addressed card offers its
              recipient a real "no" — session declines in one tap, otherwise
              one personal_sign over the server's own consent bytes. Ignoring
              stays free; declining frees the sender's stacking fence and
              never benches the agent. */}
          {recipient && address?.toLowerCase() === recipient && !signed && !declined && (
            <button
              type="button"
              onClick={() => void runDecline()}
              disabled={declining}
              className="mt-4 text-[12px] text-[color:var(--muted-2)] underline underline-offset-2 hover:text-[color:var(--fail)] transition-colors disabled:opacity-50"
            >
              {declining ? 'Declining…' : 'Decline this card — the sender sees "declined", not silence'}
            </button>
          )}
          {declined && (
            <p className="mt-4 text-[13px] text-[color:var(--muted)]">
              Declined — this card left your inbox and the sender was told. Nothing moved; the agent is not
              penalized and may propose differently next period.
            </p>
          )}
          {declineError && <p className="mt-2 text-[12px] text-[color:var(--fail)]">{declineError}</p>}

          {/* ≤sm the CTA leads and the three contract cards follow (flex
              order): on a phone the cards pushed the door below the fold —
              the recruit saw guardrail prose and no button. */}
          <div className="isplash__contract mt-10 grid grid-cols-1 sm:grid-cols-3 gap-3 max-sm:gap-0 w-full max-w-2xl text-left max-sm:order-3 max-sm:mt-7">
            {CONTRACT.map((c) => (
              <div
                key={c.title}
                // Opaque surface, not a 72%-transparent one: over a saturated
                // brand bg the alpha composites the card straight back into
                // the field, and the three contract points stop reading as
                // cards at all.
                className="rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surf-1)] px-4 py-4 max-sm:border-0 max-sm:border-t max-sm:bg-transparent max-sm:px-0 max-sm:py-3.5"
              >
                <c.icon className="w-4 h-4 mb-2.5 max-sm:float-left max-sm:mb-0 max-sm:mr-2 max-sm:mt-px" style={{ color: 'var(--accent)' }} />
                <p className="text-[12.5px] font-semibold text-[color:var(--fg)]">{c.title}</p>
                <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--muted)]">{c.body}</p>
              </div>
            ))}
          </div>

          {/* IN-APP BROWSER (mobile-onboarding squad): a tweet or a DM opens
              this page inside the app's own browser, where a wallet app can
              never be brought forward (measured: the launch is dropped and
              the handoff card asks for a tap that goes nowhere). Say so
              first, hand over the URL, and name the app's own way out. The
              door below still works for the email lane. */}
          {browser?.inApp && !browser.canLaunchApps && (
            <InAppEscape browser={browser} />
          )}
          <div className="isplash__go mt-10 max-sm:order-1 max-sm:mt-5 max-sm:w-full">
            {autoStarting ? (
              <ChatLoader compact lines={['wallet connected — building your path']} />
            ) : walletResolving ? (
              <ChatLoader compact lines={['checking for a connected wallet']} />
            ) : isConnected && address && ways === 'ask' ? (
              <LinkWays
                slug={slug}
                payer={address}
                ctaClassName={ctaClass}
                ctaStyle={ctaStyle}
                onSkip={() => setWays('skip')}
                onDirect={() => setStarted(true)}
                onAsk={(text) => {
                  setRunAsk(text)
                  setStarted(true)
                }}
              />
            ) : isConnected ? (
              <button type="button" onClick={() => setStarted(true)} className={ctaClass} style={ctaStyle}>
                {ctaLabel}
              </button>
            ) : embeddedEnabled ? (
              // The unified sign-in door — wallet, Google, or email — landing
              // right back on this link (sign-in UX contract, CLAUDE.md): it
              // names no destination, so it stays on the page it is pressed
              // on. A redirect read here at render named the PREVIOUS page
              // after an in-app click into /i (#758).
              // walletConnectOnly: connecting IS the whole step here — the run
              // is the guest lane, and no SIWE popup lands between the click
              // and the build.
              <CreateAccountButton className={ctaClass} style={ctaStyle} label={ctaLabel} walletConnectOnly />
            ) : (
              <button type="button" onClick={() => openConnectModal?.()} className={ctaClass} style={ctaStyle}>
                {ctaLabel}
              </button>
            )}
          </div>
          {/* WHAT HAPPENS NEXT (squad pre-gtm, FIRSTRUN): the line a stranger
              from a tweet was missing between the quoted sentence and the
              button — three steps, the second being the promise (nothing is
              signed by looking). Reads left-aligned like the empty doors;
              rides the phone's CTA-first order right under the button. */}
          {!autoStarting && !walletResolving && !isConnected && (
            <ol className="mt-5 w-full max-w-md text-left grid gap-2 max-sm:order-2" data-i-steps aria-label="What happens next">
              {I_STEPS.map((st) => (
                <li key={st.n} className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-2 items-baseline">
                  <span className="mono text-[10px] tracking-[.06em]" style={{ color: 'var(--accent)' }} aria-hidden>
                    {st.n}
                  </span>
                  <span className="text-[12.5px] leading-snug text-[color:var(--muted)]">
                    <span className="font-semibold text-[color:var(--fg)]">{st.title}</span> — {st.body}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {!autoStarting && !walletResolving && (
            <p className="text-[12px] text-[color:var(--muted-2)] mt-4 max-w-md max-sm:order-2">
              Connecting runs the scan and the build for your wallet — signing stays yours
              {transferShaped ? `. ${heldCopy}` : '.'}
              {/* An embed-generated link promises its host a way back — say so
                  HERE, before the signature; the visitor used to learn it only
                  from the post-receipt button (LINKS, squad gtm 2026-09-08). */}
              {redirectHost && (
                <span className="block mt-2" data-return-host={redirectHost}>
                  After you sign, a <strong className="font-medium text-[color:var(--muted)]">Return to {redirectHost}</strong> button brings you back to where you started.
                </span>
              )}
            </p>
          )}
          {/* NO WALLET ON THIS PHONE (the common phone case): the wallet lane
              of the door leads to an app-store round trip that ends with
              nothing. The SAME unified door makes an account with email or
              Google (rule 6 — one door; its wallet lane still leads inside),
              and this line tells a stranger the door is for them too. */}
          {!autoStarting && !walletResolving && !isConnected && embeddedEnabled && (
            <p className="mt-3 text-[12px] text-[color:var(--muted-2)] max-w-md max-sm:order-2" data-no-wallet-lane>
              <Smartphone className="inline w-3.5 h-3.5 -mt-0.5 mr-1" aria-hidden />
              No wallet on this phone?{' '}
              <CreateAccountButton
                walletConnectOnly
                className="hit-44 underline decoration-dotted underline-offset-2 text-[color:var(--muted)] hover:text-[color:var(--fg)] transition-colors"
                label="Make one with email or Google"
              />
              {' '}— nothing to install, and it signs right here.
            </p>
          )}
          {/* Pass it on (GTM share lane): a link is made to travel, and the
              person holding it is the likeliest to know who wants it. One tap
              opens the phone's share sheet; elsewhere copy / the pre-written
              post. The link is unchanged, so its creator keeps the credit. */}
          {!autoStarting && !walletResolving && !recipient && !restricted && (
            <div className="mt-6 max-sm:order-3" data-link-share="splash">
              <ShareActions post={intentLinkPost({ slug, ask })} variant="pill" label="Send this link to someone" surface="i-splash" />
            </div>
          )}
          {provenance && (
            // PROVENANCE: the agent's claim of what it read before it asked —
            // one lettered line (no partner mark exists on file).
            <p className="mono text-[11px] text-[color:var(--muted-2)] mt-6 max-w-md max-sm:order-4" data-provenance="">
              {provenance}
            </p>
          )}
          {hasCreator && (
            // The disclosure badge (C3): the counter-position to undisclosed
            // KOL shilling — a paid call says it's paid, and says the WHOLE
            // deal (lifetime first-touch, the #607 rail). Rate-agnostic on
            // purpose ("half of Pantessa's fee") — the tier varies by origin.
            <p className="mono text-[11px] text-[color:var(--muted-2)] mt-10 pt-4 border-t border-[var(--line)] max-w-md max-sm:order-4">
              {/* {' '} is load-bearing: SWC drops a line-leading space after
                  an expression (the standing JSX entity-space gotcha). */}
              {agent ? `${agent} posted this call — its creator` : 'The creator of this call'}
              {' '}earns half of Pantessa&apos;s fee on the trades it produces, and on later trades from wallets it brings
              (lifetime, first touch) — disclosed here because paid calls should say so. Receipts live
              on-chain. Sales, transfers, and bridges are always fee-free.
            </p>
          )}
          {/* The rebrand pointer every other page carries in its footer — /i
              has no site footer, and a first-time visitor who saw the old
              name on a blocklist page deserves the same disclosure here
              (squad round 2, ideation premortem). */}
          <p className={`mono text-[10.5px] uppercase tracking-widest text-[color:var(--muted-2)] max-sm:order-5 ${hasCreator ? 'mt-4' : 'mt-10 pt-4 border-t border-[var(--line)] max-w-md w-full'}`}>
            {/* A 10.5px mono line is a 14px-tall link; under a thumb it
                hit-tests 44px (the ::after hit area, polish R1). */}
            <Link href="/rebrand" data-journey="Open rebrand record" className="relative inline-block py-[15px] -my-[15px] hover:text-[color:var(--fg)] underline decoration-dotted underline-offset-2">
              Pantessa · formerly Yeetful
            </Link>
          </p>
        </div>
      </main>
    )
  }

  if (blocked) {
    return (
      <main className="min-h-dvh max-w-xl mx-auto px-4 py-12 flex flex-col justify-center">
        <div className="flex items-center gap-2 mb-8">
          <YeetfulMark size={15} />
          <span className="mono text-[11px] uppercase tracking-widest text-[color:var(--muted-2)]">
            {linkEyebrow({ hasCreator, handle: creatorHandle, agent })}
          </span>
        </div>
        <h1 className="text-xl font-semibold text-[color:var(--fg)] mb-3">
          {blockReason === 'probe-failed'
            ? 'This link is reserved for specific wallets — and the check didn\u2019t answer.'
            : 'This link is reserved for specific wallets.'}
        </h1>
        <p className="text-[14px] leading-relaxed text-[color:var(--muted)] mb-6">
          {blockReason === 'probe-failed'
            ? 'We couldn\u2019t confirm whether your wallet is on this link\u2019s list (a network hiccup on our side), so nothing was run and nothing was signed. Reload to try the check again, or take the ask to the chat yourself:'
            : 'The wallet you connected isn\u2019t on this link\u2019s list, so nothing was run and nothing was signed. The ask itself isn\u2019t a secret — you can take it to the chat yourself:'}
        </p>
        <a
          href={`/chat?prompt=${encodeURIComponent(ask)}`}
          className="btn btn--solid inline-flex items-center gap-2 text-[13px]"
        >
          <Zap className="w-4 h-4" /> Open in chat (prefilled, never auto-sent)
        </a>
      </main>
    )
  }

  return (
    // Full-screen shell: the global nav is hidden on /i (Navigation.tsx), so
    // the runtime owns the viewport — header pinned, the thread scrolls
    // inside ChatInterface. Simple mode keeps the surface to ONE focused ask:
    // no workspace toolbar, no splash cards, URL stays on /i/<slug>.
    // Brand carries over as ACCENT + the logo chip only — the chat thread
    // keeps Pantessa's bg for legibility; the fade-in meets the splash's
    // fade-out so the handoff reads as one motion, not a hard cut.
    <div
      className="yf-runtime relative h-dvh flex flex-col overflow-hidden yf-runtime-in"
      // THE FRAME (squad mobile-native, README D1): the runtime owns the
      // viewport and never scrolls the document; its ONE scroller is the
      // thread inside ChatInterface (data-app-scroll). The three bottom bars
      // below are flex rows of this frame, so they sit on its bottom edge in
      // every Safari toolbar state.
      data-app-frame=""
      style={brand ? brandThemeStyle({ ...brand, bg: null }) : undefined}
    >
      <style>{'@keyframes yfRuntimeIn { from { opacity: 0 } to { opacity: 1 } } .yf-runtime-in { animation: yfRuntimeIn 0.5s ease-out }'}</style>
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-64 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 70% 100% at 50% 0%, color-mix(in srgb, var(--accent) 8%, transparent), transparent 70%)',
        }}
      />
      {/* Waiting-for-signature takeover (shared card — the global mount in
          Providers skips /i, so this instance covers it): shown ONLY while a
          SIWE round-trip the visitor asked for (the save bar) is in flight —
          a silent stall reads as broken. Arrival never fires a signature;
          the run itself is the guest lane. */}
      {sigWait.shown && !sigDismissed && (
        <SignatureWaitModal
          signingIn
          silent={sigWait.silent}
          onOpenRequest={() => void signIn()}
          onDismiss={() => setSigDismissed(true)}
          dismissLabel="Continue without signing in"
          overlayClassName="absolute inset-0 z-50"
        />
      )}
      {/* z-20: backdrop-blur makes this header a stacking context, and the
          thread wrapper below is a LATER positioned sibling — without a
          z-index the header's dropdowns (Share popover, account menu) render
          visibly but the thread's scroll container wins hit-testing over
          them: visible, unclickable controls. */}
      <header className="relative z-20 flex-shrink-0 bg-[color-mix(in_srgb,var(--bg)_82%,transparent)] backdrop-blur">
        <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/"
                title="Pantessa home"
                aria-label="Pantessa home"
                // A phone: a 44px target in the same 32px footprint (the
                // negative margin keeps the header's layout; QA measured 32×32).
                className="flex-shrink-0 grid place-items-center w-8 h-8 max-lg:w-11 max-lg:h-11 max-lg:-m-1.5 rounded-[var(--r-sm)] text-white hover:bg-[var(--surf-1)] transition-colors"
              >
                <YeetfulMark size={15} />
              </Link>
              {brand?.logo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.logo} alt={brand.name ?? brand.domain ?? ''} className="w-5 h-5 rounded flex-shrink-0 object-contain" />
              )}
              <div className="min-w-0">
                <p className="mono text-[10px] uppercase tracking-widest text-[color:var(--muted-2)] leading-none truncate">
                  {/* One line: at 375 beside the account pill the framing
                      wrapped to three stacked lines above the ask; the visitor
                      read the whole lockup on the splash a moment ago. */}
                  {/* The framing has to survive the splash: a visitor spends
                      the whole run under this header, and it read "intent
                      link" on posted calls too. */}
                  {/* Phones: the tail ("your wallet signs" / "powered by
                      Pantessa") is what the truncate cut mid-word ("FROM PAN…"),
                      so it yields to the head there. */}
                  {(() => {
                    const head = linkEyebrow({ hasCreator, handle: creatorHandle, agent }, '')
                    // Beside the account pill a phone has ~180px here, so the
                    // eyebrow keeps its LAST segment ("from Pantessa", or the
                    // brand's own name) and the full framing returns from sm up.
                    const phone = brand ? (brand.name ?? brand.domain ?? head) : head.includes(' · ') ? head.slice(head.lastIndexOf(' · ') + 3) : head
                    const wide = brand ? `${brand.name ?? brand.domain} · ${head.toLowerCase()} · powered by Pantessa` : `${head} · your wallet signs`
                    return (
                      <>
                        <span className="sm:hidden">{phone}</span>
                        <span className="max-sm:hidden">{wide}</span>
                      </>
                    )
                  })()}
                </p>
                <p
                  data-runtime-ask
                  // The ask IS the link's identity: beside the account pill at
                  // 375 a one-line truncate left "Swap 1 USDC for ET…". Two
                  // lines on phones, one line from sm up.
                  className="mt-1 text-[15px] leading-tight text-[color:var(--fg)] max-sm:line-clamp-2 sm:truncate"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  &ldquo;{ask}&rdquo;
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {/* Phones: the sticky bottom bar below carries this same button;
                  in the header at 375 its 240px crushed the logo, the ask line
                  and the account pill off the edges (measured, mobile-onboarding
                  squad: signed-1-receipt.png on the unmodified tree). */}
              {signed && returnHref && redirectHost && (
                <a
                  href={returnHref}
                  // The sticky bar at the bottom carries the same door on a
                  // phone; two of them squeezed the ask out of the header.
                  // `!`: x402-design.css's `.btn { display: inline-flex }` is
                  // imported after the utilities and wins the cascade over a
                  // plain max-sm:hidden (measured: the button stayed up).
                  className="btn btn--solid inline-flex items-center gap-1.5 text-[13px] flex-shrink-0 max-sm:!hidden"
                  data-return-host-header
                >
                  Return to {redirectHost} <ArrowRight className="w-3.5 h-3.5" />
                </a>
              )}
              {/* The Decline verb again, past the splash: an auto-started or
                  already-built addressed card still owes its recipient a
                  real "no" (the splash button never shows once started). */}
              {recipient && address?.toLowerCase() === recipient && !signed && !declined && (
                <button
                  type="button"
                  onClick={() => void runDecline()}
                  disabled={declining}
                  title='Decline this card — the sender sees "declined", not silence'
                  className={`${chipClass} hover:!text-[color:var(--fail)] disabled:opacity-50`}
                  data-decline-verb
                >
                  {declining ? 'DECLINING…' : 'DECLINE'}
                </button>
              )}
              {declined && (
                <span className="mono text-[11px] text-[color:var(--muted)]" data-declined>
                  DECLINED — the sender was told
                </span>
              )}
              {/* Share this run — the owner-gated chat share (renders once
                  the visitor's link chat persists). */}
              <ShareButton />
              {/* Exit ramps stay off the header while the ask is building or
                  awaiting the signature (the one job on this surface); they
                  return on the receipt — or when a turn settled with nothing
                  to sign (the flow-nudge bar carries them then too). */}
              {(signed || flowNudge) && (
                <>
                  <SignInFlowLink href={mintHref} className={`${chipClass} max-sm:hidden`}>
                    <Link2 className="w-4 h-4" /> MAKE A LINK
                  </SignInFlowLink>
                  <SpineLink href="/chat" className={`${chipClass} max-sm:hidden`}>
                    <MessageSquare className="w-4 h-4" /> OPEN THE APP
                  </SpineLink>
                </>
              )}
              {/* Dashboard / wallet / sign-out live in the account pill — a
                  bare "Dashboard" button would dead-end signed-out visitors. */}
              <NavAccount />
            </div>
          </div>
        </div>
        {/* The header's bottom rule doubles as the run's progress line:
            connected → built → signed fills it in thirds. Decorative-only
            (the funnel events are the truth), but it turns the chrome into
            the stage's arc instead of a static border. */}
        <div aria-hidden className={`yprog absolute inset-x-0 bottom-0 rounded-none ${settled ? 'yprog--full' : ''}`} style={{ height: '1px', background: 'var(--line)' }}>
          <div className="yprog__fill" style={{ width: signed ? '100%' : built ? '66%' : '33%' }} />
        </div>
      </header>
      {/* One focused reading column — the runtime is a single ask on a
          stage, not a workspace; a 5xl-wide thread scattered the user bubble
          and the reply to opposite edges of big screens. */}
      {/* THE WAY BACK: this wallet was mid-signature (or signed) here minutes
          ago and the page reloaded on its way back from the wallet app. The
          ask is HELD; the two chips are the only way forward, and one of
          them sends. */}
      {returned && (
        <ReturnCard
          verdict={returned}
          ask={ask}
          onDone={() => {
            setReturnClosed(true)
            setReturned(null)
            setFlowNudge(true)
          }}
          onAgain={() => {
            rememberRun('started')
            // "Build it again" is the link's own ask, never a plan's sentence: a way to pay is picked afresh.
            setPrompt({ text: ask, send: !transferShaped, at: Date.now() })
            setReturned(null)
          }}
          chipClass={chipClass}
        />
      )}
      {transferShaped && !heldTurnSeen && (
        <div className="relative flex-shrink-0 max-w-3xl w-full mx-auto px-4 sm:px-6 pt-4" data-origin-fence="held">
          <div className="yenter rounded-[var(--r-card)] border border-amber-400/40 bg-[color-mix(in_srgb,var(--surf-1)_88%,transparent)] px-4 py-4 sm:px-5 max-sm:max-h-[42dvh] max-sm:overflow-y-auto">
            <p className="mono text-[11px] uppercase tracking-widest text-amber-400 leading-none">Held for you to send</p>
            <p className="mt-2 text-[15px] leading-snug text-[color:var(--fg)]" style={{ fontFamily: 'var(--font-serif)' }}>
              This link doesn&apos;t run itself.
            </p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--muted)]">{heldCopy}</p>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[color:var(--muted)]">
              It&apos;s waiting in the composer below, exactly as written — read the address, then send it if it&apos;s what you meant.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={focusComposer} className={`${chipClass} border-amber-400/60 bg-amber-400/10 text-[color:var(--fg)] hover:border-amber-400`}>
                <ArrowRight className="w-4 h-4" /> READ IT IN THE COMPOSER
              </button>
              <SpineLink href="/chat" className={chipClass}>
                <MessageSquare className="w-4 h-4" /> NOT MINE — OPEN THE APP
              </SpineLink>
            </div>
          </div>
        </div>
      )}
      {/* Phones: the thread's own 16px padding IS the gutter — this wrapper's
          added 16px put the reply text 49px in from the edge. */}
      <div className="relative flex-1 max-w-3xl w-full mx-auto px-0 sm:px-6 min-h-0">
        <ChatInterface simple injectedPrompt={prompt} onEmbedEvent={onTurnEvent} intentLinkSlug={slug} />
      </div>
      {/* Soft floor bloom grounding the docked composer — the stage has a
          top light and a footlight, never a bare line. */}
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-48 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 72% 100% at 50% 100%, color-mix(in srgb, var(--accent) 5%, transparent), transparent 70%)',
        }}
      />
      {/* Keep-the-flow-going bar: a turn settled with nothing to sign (the
          no-funds wall, a refusal, a plain answer) — never a dead end. */}
      {flowNudge && !signed && (
        <div data-runtime-bar="" className="relative flex-shrink-0 border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] backdrop-blur px-4 py-2.5 max-sm:pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-[color:var(--muted)]">
              Don&apos;t stop here — the full app scans any wallet, funds shortfalls, and builds the path.
            </span>
            {/* Phones: two equal cells, 44px tall — the native two-button row. */}
            <div className="flex items-center gap-1.5 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2">
              <SpineLink href="/chat" className={`${chipClass} max-sm:justify-center max-sm:min-h-11`}>
                <MessageSquare className="w-4 h-4" /> OPEN THE APP
              </SpineLink>
              <SignInFlowLink href={mintHref} className={`${chipClass} max-sm:justify-center max-sm:min-h-11`}>
                <Link2 className="w-4 h-4" /> MAKE YOUR OWN LINK
              </SignInFlowLink>
            </div>
          </div>
        </div>
      )}
      {/* U2 — the closed loop, on screen: this link came from an agent (or a
          sender), and the signature just reached them. Push = the M3 webhook
          fired at the signed event; feed = broker_status server truth. The
          invisible back-and-forth, made visible at the aha moment. */}
      {/* The share moment: the trade is signed and the feeling is fresh. The
          link that did it is one tap from the next person (an addressed or
          allowlisted link is somebody's private errand; it is not offered). */}
      {signed && !recipient && !restricted && (
        <div data-runtime-bar="" data-link-share="signed" className="yenter relative flex-shrink-0 border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] backdrop-blur px-4 py-2.5">
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] text-[color:var(--muted)]">
              <strong className="text-[color:var(--fg)] font-medium">Signed.</strong> Know someone who wants the same trade? This link does it for them too.
            </span>
            <ShareActions post={intentLinkPost({ slug, ask })} variant="pill" label="Share this link" lead surface="i-signed" />
          </div>
        </div>
      )}
      {signed && notify && (
        <div data-runtime-bar="" className="yenter relative flex-shrink-0 border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] backdrop-blur px-4 py-2.5">
          <div className="max-w-3xl mx-auto flex items-center gap-2.5">
            <BellRing className="w-4 h-4 flex-shrink-0 text-[color:var(--accent)]" />
            <span className="text-[13px] text-[color:var(--muted)]">
              <strong className="text-[color:var(--fg)]">{notify.label}</strong>{' '}
              {notify.push
                ? 'was notified the moment you signed — the loop is closed.'
                : 'can see this signature on their status feed — the loop is closed.'}
            </span>
          </div>
        </div>
      )}
      {/* Post-receipt save bar — the one moment SIWE is worth a signature to
          a visitor: the trade is explicit (keep this thread + receipt on your
          dashboard), and it comes AFTER the aha, never before it. Guest runs
          live in a local chat; signing in adopts it into the DB
          (session.tsx → adoptLocalChat). */}
      {signed && needsSignIn && !phone && (
        // THE KEEP-IT MOMENT (squad pre-gtm r3): what just happened, and one
        // warm invitation to keep it. Non-blocking; "Not now" quiets it.
        <div data-runtime-bar="" className="yenter relative flex-shrink-0 border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] backdrop-blur px-4 py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <KeepItBar id={`i:${slug}`} ask={ask} valueUsd={receipt?.valueUsd ?? null} txUrl={receipt?.txUrl ?? null} onKeep={() => void signIn()} busy={signingIn} />
        </div>
      )}
      {signed && needsSignIn && phone && (
        <Sheet id="keep" open={keepSheetOpen} onClose={quietKeep} title="Keep this" description="Sign in once; the thread and the receipt stay yours." journey="Keep receipt">
          <div className="px-4 pb-3" data-runtime-bar="" data-keep-sheet="">
            <KeepItBar id={`i:${slug}`} ask={ask} valueUsd={receipt?.valueUsd ?? null} txUrl={receipt?.txUrl ?? null} onKeep={() => void signIn()} busy={signingIn} />
          </div>
        </Sheet>
      )}
      {signed && returnHref && redirectHost && (
        <div data-runtime-bar="" className="relative sticky bottom-0 border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] backdrop-blur px-4 py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-return-host-bar>
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
            <span className="text-[13px] text-[color:var(--muted)]">
              Signed and receipted — all done here.
            </span>
            <a href={returnHref} className="btn btn--solid inline-flex items-center justify-center gap-1.5 text-[13px] max-sm:w-full max-sm:min-h-12">
              Return to {redirectHost} <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}

/** The in-app browser escape (lib/inapp-browser): who we're inside, how to
 *  leave, and the URL to carry. iOS gives a page no way to open Safari
 *  itself; Android's Chrome intent link is offered beside the copy, never
 *  instead of it (unmeasured on a phone here). */
function InAppEscape({ browser }: { browser: InAppBrowser }) {
  const { app, where, browser: target } = inAppEscapeCopy(browser)
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    setUrl(window.location.href)
  }, [])
  const intent = url ? androidChromeIntent(url, browser) : null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard blocked — the URL is on screen to select by hand */
    }
  }
  return (
    <div
      className="mt-8 w-full max-w-md text-left rounded-[var(--r-card)] border border-amber-400/40 bg-[var(--surf-1)] px-4 py-4 max-sm:order-1"
      data-inapp-browser={browser.vendor ?? 'webview'}
    >
      <p className="mono text-[11px] uppercase tracking-widest text-amber-400 leading-none">You&apos;re in {app}&apos;s browser</p>
      <p className="mt-2 text-[15px] leading-snug text-[color:var(--fg)]" style={{ fontFamily: 'var(--font-serif)' }}>
        Wallet apps can&apos;t open from here.
      </p>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--muted)]">
        To sign with a wallet, open this page in {target}: {where}. Or copy the link and paste it there.
      </p>
      {url && (
        <p className="mt-2 mono text-[11px] text-[color:var(--muted-2)] break-all select-all" data-inapp-url>
          {url}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copy()}
          className="flex items-center gap-1.5 px-2.5 min-h-10 rounded-[var(--r-sm)] border border-solid border-amber-400/60 bg-amber-400/10 text-[color:var(--fg)] hover:border-amber-400 transition-colors mono text-[11px] font-medium whitespace-nowrap"
          data-inapp-copy
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? 'COPIED' : 'COPY THIS LINK'}
        </button>
        {intent && (
          <a
            href={intent}
            className="flex items-center gap-1.5 px-2.5 min-h-10 rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--surf-1)] text-[color:var(--muted)] hover:text-[color:var(--fg)] hover:border-[var(--line-2)] transition-colors mono text-[11px] font-medium whitespace-nowrap"
            data-inapp-intent
          >
            <ExternalLink className="w-4 h-4" /> OPEN IN CHROME
          </a>
        )}
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-[color:var(--muted-2)]">
        No wallet? The door below makes an account with email — that works right here.
      </p>
    </div>
  )
}

/** The came-back card (lib/intent-link-return returnCopy). */
function ReturnCard({
  verdict,
  ask,
  onDone,
  onAgain,
  chipClass,
}: {
  verdict: Exclude<ReturnVerdict, { kind: 'fresh' }>
  ask: string
  onDone: () => void
  onAgain: () => void
  chipClass: string
}) {
  const copy = returnCopy(verdict, ask, Date.now())
  return (
    <div className="relative flex-shrink-0 max-w-3xl w-full mx-auto px-4 sm:px-6 pt-4" data-link-return={verdict.kind}>
      <div className="yenter rounded-[var(--r-card)] border border-amber-400/40 bg-[color-mix(in_srgb,var(--surf-1)_88%,transparent)] px-4 py-4 sm:px-5 max-sm:max-h-[48dvh] max-sm:overflow-y-auto">
        <p className="mono text-[11px] uppercase tracking-widest text-amber-400 leading-none">{copy.eyebrow}</p>
        <p className="mt-2 text-[15px] leading-snug text-[color:var(--fg)]" style={{ fontFamily: 'var(--font-serif)' }}>
          {copy.title}
        </p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--muted)]">{copy.body}</p>
        {copy.txUrl && (
          <a
            href={copy.txUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] text-[color:var(--accent)] underline decoration-dotted underline-offset-2"
            data-link-return-receipt
          >
            <ReceiptText className="w-3.5 h-3.5" /> View the transaction <ExternalLink className="w-3 h-3" />
          </a>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onDone} className={`${chipClass} border-amber-400/60 bg-amber-400/10 text-[color:var(--fg)] hover:border-amber-400`} data-link-return-done>
            <Check className="w-4 h-4" /> {copy.chips.done}
          </button>
          <button type="button" onClick={onAgain} className={chipClass} data-link-return-again>
            <Zap className="w-4 h-4" /> {copy.chips.again}
          </button>
        </div>
      </div>
    </div>
  )
}
