'use client'

import { turnFailedReply } from '@/lib/fetch-words'
import { noteSignedReceipt } from '@/lib/first-run'
import { fillSymbolsOf } from '@/lib/fill-symbols'
import { guardWarnLines } from '@/lib/content-origin'
import ExternalBuildNotice from '@/components/ExternalBuildNotice'
import { analytics } from '@/lib/analytics'
import { feeBpsOfArtifact } from '@/lib/fees'
import { Fragment, useState, useRef, useEffect, useSyncExternalStore } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Send, Zap, Check, Loader2, Bot, User, PanelRight, Copy, Link2, History } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { useAccount, useSignTypedData, useConnect, useSwitchChain } from 'wagmi'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { getHostWalletServerState, getHostWalletState, HOST_WALLET_CONNECTOR_ID, subscribeHostWallet } from '@/lib/host-wallet'
import { cleanServerName, cn } from '@/lib/utils'
import MessageReceipts from '@/components/MessageReceipts'
import RouteReport from '@/components/RouteReport'
import SignVoteButton from '@/components/SignVoteButton'
import SignOrderButton from '@/components/SignOrderButton'
import SignNftListingButton from '@/components/SignNftListingButton'
import SignHlActionButton from '@/components/SignHlActionButton'
import JobCard from '@/components/JobCard'
import SpendPolicyFix, { type PolicyBlockInfo } from '@/components/SpendPolicyFix'
import GuardianPolicyCard from '@/components/GuardianPolicyCard'
import ArmDcaButton from '@/components/ArmDcaButton'
import SendTxButton from '@/components/SendTxButton'
import SendTxChain from '@/components/SendTxChain'
import SimpleArtifactReply from '@/components/chat/SimpleArtifactReply'
import { splitSimpleReply, splitFundingOfferReply } from '@/lib/simple-reply'
import SimpleFundingReply from '@/components/chat/SimpleFundingReply'
import ArrivalBanner, { type ArrivalPhase } from '@/components/arrival/ArrivalBanner'
import { takeArrivalIntent, type ArrivalIntent } from '@/lib/arrival-intent'
import { arrivalConnectMessages } from '@/lib/arrival-connect'
import { orderRequestOf, txRequestOf, txChainOf } from '@/lib/transaction-layer'
import { portfolioOf } from '@/lib/portfolio-display'
import { nftGalleryOf, nftMarketOf } from '@/lib/nft-display'
import PortfolioCard from '@/components/PortfolioCard'
import BuyAnswersCard, { buyAnswersOf } from '@/components/pay/BuyAnswersCard'
import PackWaitStrip from '@/components/pay/PackWaitStrip'
import NftGalleryCard from '@/components/NftGalleryCard'
import NftMarketCard from '@/components/NftMarketCard'
import VoteChoiceButtons from '@/components/VoteChoiceButtons'
import VoteCandidates from '@/components/VoteCandidates'
import ClarifyChips from '@/components/ClarifyChips'
import PrivateSwapToggle, { swapPrivacyOf } from '@/components/PrivateSwapToggle'
import PaymentConfirm from '@/components/PaymentConfirm'
import { voteRequestOf, voteCandidatesOf, voteProposalOf } from '@/lib/snapshot-vote'
import { clarifyRequestOf } from '@/lib/clarify'
import { useYeetfulStore, type McpServer, type RouterTraceEvent } from '@/lib/store'
import { askAppSlugs, missingAppIds, typedAskAppSlugs } from '@/lib/ask-apps'
import { DEFAULT_CHAT_FLEET_SLUGS, FREE_FLEET_FALLBACK } from '@/lib/free-fleet'
import { CATALOG } from '@/lib/mcp-data'
import { useSession } from '@/lib/session'
import { latestWorkingContext, type WorkingContext } from '@/lib/working-context'
import { EXAMPLE_PROMPTS, TRY_PROMPTS } from '@/lib/examples'
import { GUEST_TRIAL_LIMIT, GUEST_WALL_COPY, bumpGuestTurns, guestTurnsUsed, refundGuestTurn } from '@/lib/guest-trial'
import { chatHrefFor, isDbChatId } from '@/lib/chat-ids'
import EmptyState from '@/components/chat/EmptyState'
import CreateAccountButton from '@/components/CreateAccountButton'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { signInDoorFor, signInElsewhereHref, signInGateLifted, signInGateOf, shouldRerunSignInAsk } from '@/lib/sign-in-gate'
import { SITE_URL } from '@/lib/site-url'
import { CONNECT_ASK_RELEASE_GRACE_MS, SEND_HOLD_MS, bootHoldingFor, connectAskReleased, hasStoredWalletConnection, initialHoldElapsed, sendHoldFor, shouldRerunConnectAsk } from '@/lib/wallet-reconnect'
import { useHydrated } from '@/lib/use-hydrated'
import { SLOW_TURN_CAPTION, SLOW_TURN_MS } from '@/lib/turn-status'
import { SplashDashboard } from '@/components/SplashDashboard'
import ChatLoader from '@/components/ChatLoader'
import { earnsChatCard, midChatCardServers } from '@/lib/splash/types'
import ShareButton from '@/components/ShareButton'
import ShareReceiptButton from '@/components/ShareReceiptButton'
import PostProofDoor from '@/components/community/PostProofDoor'
import { proofDoorHref } from '@/components/community/feed-rules'
import { signedTxsOf } from '@/components/SignedTxLines'
import XchainSettlement from '@/components/XchainSettlement'
import { REFUNDED_KIND, reportWalletRefusal } from '@/lib/wallet-refusal'
import { claimsSettled, settlementDetailLine, settlementOf, xchainDepositOf } from '@/lib/xchain-settlement'
import EmbedThisChat from '@/components/EmbedThisChat'
import ChainPicker from '@/components/ChainPicker'
import { chainById } from '@/lib/chains'
import AppModeWorkspace from '@/components/AppModeWorkspace'
import { DockControls, DockEmpty, DockScope, DockShortcut } from '@/components/apps/Dock'
import { DockHistory } from '@/components/apps/DockHistory'
import { arrivalAppsView, askPlaceholder, railTabAfterJob } from '@/lib/apps-page'
import LinksWorkspace from '@/components/LinksWorkspace'
import JobDetailOverlay from '@/components/JobDetailOverlay'
import { claimJobStepReport, jobStepSignedInfo } from '@/lib/job-step-telemetry'
import ChartOverlay from '@/components/ChartOverlay'
import VoiceButton, { type VoiceState } from '@/components/VoiceButton'
import { parseChartAsk } from '@/lib/charts'
import { parseMarketsNavAsk } from '@/lib/markets'
import { normalizeSpokenAsk } from '@/lib/voice-ask'
import MintLinkModal from '@/components/MintLinkModal'
import ArmSpotGuardButton from '@/components/ArmSpotGuardButton'
import SiteAccount from '@/components/SiteAccount'
import { useAppShellMode } from '@/components/AppShell'
import ChatMarkdown from '@/components/ChatMarkdown'
import BrandIcon from '@/components/BrandIcon'
import { respondingServers } from '@/lib/responding-mcp'
import ChatPhoneBar from '@/components/chat/ChatPhoneBar'
import { usePhonePosture } from '@/components/chat/usePhonePosture'
import { useSoftKeyboard } from '@/components/mobile/useSoftKeyboard'
import { keyboardLift, threadOwnsAppScroll } from '@/lib/chat-phone'
import { screenForTab } from '@/lib/phone-nav'
import { SCROLL_ATTR } from '@/lib/phone-shell'
import { useAppsUi } from '@/lib/apps-page-ui'

// Typed-data signing request shipped from the server for the wallet to sign.
interface SigningRequest {
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` }
  types: Record<string, { name: string; type: string }[]>
  primaryType: string
  message: {
    from: `0x${string}`
    to: `0x${string}`
    value: string
    validAfter: string
    validBefore: string
    nonce: `0x${string}`
  }
}
interface PaymentToSign {
  id: string
  name: string
  host: string
  /** Listed price. */
  priceUsd: string
  /** What the signature authorizes (lib/x402-bounded challenge amount). */
  amountUsd?: number
  payTo?: string
  signing: SigningRequest
}

/** The directory's fallback when /api/servers is down — the chat workspace's
 *  and the ask door's own. */
const STATIC_SERVERS: McpServer[] = [...FREE_FLEET_FALLBACK, ...CATALOG]
/** How many times a chip send re-adds its apps after a load re-seeded the set
 *  before it sends anyway (sendChip). */
const APP_SEND_ROUNDS = 4

/** Build the assistant message meta from receipts + an optional vote request /
 *  ambiguous-proposal candidates. */
/** An app a send turned on for its ask (the user bubble's meta, or the
 *  reply's when the route's belt did it). */
interface AddedApp {
  id: string
  slug: string
  name: string
}
function addedAppsOf(meta: unknown): AddedApp[] {
  const raw = meta && typeof meta === 'object' ? (meta as { addedApps?: unknown }).addedApps : undefined
  if (!Array.isArray(raw)) return []
  return raw.filter((r): r is AddedApp => !!r && typeof r === 'object' && typeof (r as AddedApp).id === 'string' && typeof (r as AddedApp).name === 'string')
}

/** "Added Robinhood Chain for this ask · Undo" — the one line that tells a
 *  visitor the rail followed their sentence (2026-09-24). Marks from the
 *  directory when it's loaded; names alone when it isn't. */
function AddedAppsLine({ apps, servers, align, undone, onUndo }: { apps: AddedApp[]; servers: McpServer[]; align: 'start' | 'end'; undone: boolean; onUndo?: () => void }) {
  return (
    <div
      data-added-apps={apps.map((a) => a.slug).join(' ')}
      className={cn('flex items-center gap-2 text-[11px] text-[color:var(--muted)] -mt-1', align === 'end' ? 'justify-end pr-11' : 'pl-11 max-sm:pl-0')}
    >
      <span className="flex items-center -space-x-1">
        {apps.slice(0, 4).map((a) => {
          const row = servers.find((s) => s.id === a.id)
          return row ? (
            <span key={a.id} className="w-4 h-4 rounded-full overflow-hidden bg-[var(--surf-2)] ring-1 ring-[var(--bg)] flex items-center justify-center">
              <BrandIcon server={row} size={10} />
            </span>
          ) : null
        })}
      </span>
      <span>
        {undone ? 'Removed' : 'Added'} <span className="text-[color:var(--fg)]">{apps.map((a) => cleanServerName(a.name)).join(' + ')}</span> {undone ? 'again' : 'for this ask'}
      </span>
      {onUndo && !undone && (
        <button type="button" onClick={onUndo} className="underline decoration-dotted underline-offset-2 hover:text-[color:var(--fg)]">
          Undo
        </button>
      )}
    </div>
  )
}

/** Hover copy affordance on every turn — appears top-right of the bubble,
 * flashes a check on success. Flat, no chrome until you want it. */
function CopyTurn({ text, dark }: { text: string; dark?: boolean }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      aria-label="Copy message"
      title="Copy"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        })
      }}
      className={cn(
        'absolute -top-2.5 -right-2.5 w-7 h-7 rounded-full grid place-items-center border backdrop-blur-md',
        'opacity-0 group-hover/bubble:opacity-100 focus-visible:opacity-100 transition-opacity duration-150',
        // Touch: always visible (the (hover:none) reveal rule), so it must be a
        // real target — 36px — and it rides ABOVE the bubble's top edge (over
        // the padding, never the text) instead of poking into the avatar.
        '[@media(hover:none)]:w-9 [@media(hover:none)]:h-9 [@media(hover:none)]:-top-5 [@media(hover:none)]:right-2',
        dark
          ? 'bg-black/70 border-black/30 text-white'
          : 'tint-bg-surf-2-90 border-[var(--line)] text-[color:var(--muted)] hover:text-white',
      )}
      // /i on a phone hides the hover-era tools (components/intent-runtime.css).
      data-turn-tools
    >
      {done ? <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  )
}

/** Hover mint affordance on USER turns — an aha becomes a shareable intent
 *  link, minted IN PLACE: the modal opens prefilled with this ask + the
 *  working set that produced it (no dashboard detour mid-conversation).
 *  Sits left of the copy button. */
function MintLinkTurn({ onMint }: { onMint: () => void }) {
  return (
    <button
      type="button"
      onClick={onMint}
      aria-label="Create an intent link from this ask"
      title="Create an intent link — share this ask as one tap"
      className={cn(
        'absolute -top-2.5 -right-11 w-7 h-7 rounded-full grid place-items-center border backdrop-blur-md',
        'opacity-0 group-hover/bubble:opacity-100 focus-visible:opacity-100 transition-opacity duration-150',
        'bg-black/70 border-black/30 text-white',
        // Touch: the hover-era slot (-right-11) lands ON the user avatar once
        // the button is permanently visible. On phones it sits beside the copy
        // button, above the bubble's top edge, at a 36px target.
        '[@media(hover:none)]:right-12 [@media(hover:none)]:-top-5 [@media(hover:none)]:w-9 [@media(hover:none)]:h-9',
      )}
      data-turn-tools
      data-sheet-open="mint"
    >
      <Link2 className="w-3.5 h-3.5" />
    </button>
  )
}

function buildMeta(receipts: unknown, payer: unknown, voteRequest: unknown, voteCandidates?: unknown, routeReport?: unknown, routerTrace?: unknown, voteProposal?: unknown, orderRequest?: unknown, guardrails?: unknown, txRequest?: unknown, workingContext?: unknown, txChain?: unknown, clarify?: unknown, connectWallet?: unknown, connectAsk?: string, portfolio?: unknown, buildPath?: unknown, jobId?: unknown, guardianPolicyId?: unknown, jobToken?: unknown, nfts?: unknown, nftMarket?: unknown, dcaArm?: unknown, spotGuardArm?: unknown, guardWarnings?: unknown, builtBy?: unknown, signInGate?: unknown, signInAsk?: string) {
  const meta: Record<string, unknown> = {}
  if (Array.isArray(receipts) && receipts.length) {
    meta.receipts = receipts
    if (typeof payer === 'string') meta.payer = payer
  }
  // Structured conversation state (RR2) — persisted on the message so the NEXT
  // turn can echo it to the server (latestWorkingContext scans for it).
  if (workingContext && typeof workingContext === 'object') meta.workingContext = workingContext
  if (voteRequest && typeof voteRequest === 'object') meta.voteRequest = voteRequest
  if (voteProposal && typeof voteProposal === 'object') meta.voteProposal = voteProposal
  if (voteCandidates && typeof voteCandidates === 'object') meta.voteCandidates = voteCandidates
  if (routeReport && typeof routeReport === 'object') meta.routeReport = routeReport
  if (Array.isArray(routerTrace) && routerTrace.length) meta.routerTrace = routerTrace
  // A built CoW/Seaport order awaiting signature (A2c) + its guardrail report
  // (A3) — SignOrderButton (A4) reads these from the persisted message.
  if (orderRequest && typeof orderRequest === 'object') meta.orderRequest = orderRequest
  if (guardrails && typeof guardrails === 'object') meta.guardrails = guardrails
  // A built on-chain transaction awaiting broadcast (evm-tx artifact —
  // Uniswap swaps, transfers, mints…) — SendTxButton reads this.
  if (txRequest && typeof txRequest === 'object') meta.txRequest = txRequest
  // A multi-step transaction chain (approve → swap) — SendTxChain reads this
  // and self-advances as each step confirms.
  if (txChain && typeof txChain === 'object') meta.txChain = txChain
  // Which layer built the artifact (lib/build-path.ts) — persisted so the
  // SIGNED telemetry beacon (fired later from the sign buttons) carries it too.
  if (typeof buildPath === 'string' && buildPath) meta.buildPath = buildPath
  // A compiled multi-step job — JobCard polls /api/jobs/[id] and embeds the
  // per-step sign buttons as the runner offers them. The token is the card's
  // session-less auth (embed visitors — lib/job-token.ts).
  if (typeof jobId === 'string' && jobId) {
    meta.jobId = jobId
    if (typeof jobToken === 'string' && jobToken) meta.jobToken = jobToken
  }
  // A just-armed guardian policy — GuardianPolicyCard watches it live.
  if (typeof guardianPolicyId === 'string' && guardianPolicyId) meta.guardianPolicyId = guardianPolicyId
  // A DCA autopilot arm offer (one signTypedData) — ArmDcaButton reads this.
  if (dcaArm && typeof dcaArm === 'object') meta.dcaArm = dcaArm
  if (spotGuardArm && typeof spotGuardArm === 'object') meta.spotGuardArm = spotGuardArm
  // An ambiguous money/governance target the planner refused to guess (RR17)
  // — ClarifyChips reads this; a chip's pick is sent as the next message.
  if (clarify && typeof clarify === 'object') meta.clarify = clarify
  // A portfolio-shaped tool return (wallet MCP) — PortfolioCard renders it as
  // a rich card under the reply text instead of leaving balances as prose.
  if (portfolio && typeof portfolio === 'object') meta.portfolio = portfolio
  // The native NFT gallery read — NftGalleryCard draws the wallet's NFTs (with
  // their Sell / Transfer prompts) under the reply.
  if (nfts && typeof nfts === 'object') meta.nfts = nfts
  // The native NFT market read — NftMarketCard draws collection floors + a
  // value estimate, or the live bids, under the reply.
  if (nftMarket && typeof nftMarket === 'object') meta.nftMarket = nftMarket
  // The ask needs a transaction but no wallet is connected — the client
  // renders a Connect-wallet button and re-runs `connectAsk` once one lands.
  if (connectWallet === true) {
    meta.connectWallet = true
    if (connectAsk) meta.connectAsk = connectAsk
  }
  // A standing-state mutation from a connected-but-not-signed-in wallet
  // (lib/chat-mutation-gate): the client renders the sign-in door under the
  // reply and re-runs `signInAsk` the moment the session owns the wallet.
  // Both halves or neither — a gate with no held ask renders nothing
  // (lib/sign-in-gate signInGateOf).
  if (signInGate && typeof signInGate === 'object' && typeof (signInGate as { kind?: unknown }).kind === 'string' && signInAsk) {
    meta.signInGate = { kind: (signInGate as { kind: string }).kind }
    meta.signInAsk = signInAsk
  }
  // §E3 passthrough honesty: a planner-sourced signable carries the guard's
  // warnings + the service that built it — the card renders both.
  if (Array.isArray(guardWarnings) && guardWarnings.length) meta.guardWarnings = guardWarnings.filter((w) => typeof w === 'string')
  if (typeof builtBy === 'string' && builtBy) meta.builtBy = builtBy
  return Object.keys(meta).length ? meta : undefined
}

/** §E3: a signable that came out of a directory service through the planner
 *  (buildPath 'planner') — the card wears the external-build marker. */
function externalBuildOf(meta: unknown): { builtBy?: string; warnings?: string[] } | null {
  const m = meta as { buildPath?: unknown; builtBy?: unknown; guardWarnings?: unknown } | null | undefined
  if (!m || m.buildPath !== 'planner') return null
  return {
    builtBy: typeof m.builtBy === 'string' ? m.builtBy : undefined,
    warnings: Array.isArray(m.guardWarnings) ? (m.guardWarnings as unknown[]).filter((w): w is string => typeof w === 'string') : undefined,
  }
}

/** Sum settled receipts into one chat_paid event (no-op when nothing paid). */
function trackPaidReceipts(receipts: unknown) {
  if (!Array.isArray(receipts)) return
  const paid = receipts.filter(
    (r): r is { ok: boolean; name?: string; priceUsd?: string } =>
      !!r && typeof r === 'object' && (r as { ok?: unknown }).ok === true,
  )
  if (paid.length === 0) return
  const totalUsd = paid.reduce((sum, r) => sum + (Number(r.priceUsd) || 0), 0)
  analytics.chatPaid(totalUsd, paid.length, paid.map((r) => r.name ?? '?').join(','))
}

/** A splash-card batch pinned into the chat flow: which MCPs it covers (a
 *  snapshot — later set changes never mutate it once the conversation has
 *  started) and the message index it appeared at. Batches are append-only
 *  history: typing or sending never clears them; they scroll up with the
 *  conversation, and an MCP toggled on mid-chat earns a new batch at the
 *  current point in the flow. */
interface SplashBatch {
  id: string
  serverIds: string[]
  /** Manual picks snapshot — keeps a hand-toggled MCP's "always a card"
   *  status even if the user later untoggles it (the card is history). */
  manualSlugs: string[]
  /** Message count when the batch appeared — it renders before messages[anchor]. */
  anchor: number
}

interface ChatInterfaceProps {
  /** Embed mode (/embed): hides the workspace toolbar (sidebar toggle, agent
   *  strip, share) and skips the /chat URL rewrites — the iframe URL carries
   *  the embed params and must not be clobbered. Default false: the normal
   *  /chat workspace is unchanged. */
  embedded?: boolean
  /** Wallet-address CONTEXT supplied by the embedding page (bridged host
   *  wallet, postMessage, or URL param — EmbedChat resolves the precedence).
   *  Feeds the walletAddress field of POST /api/chat ($USER_ADDRESS in the
   *  planner). Context alone never signs — signing goes through the wagmi
   *  connection (which, on a bridged embed, IS the host page's wallet via the
   *  'yeetfulHost' connector). Wins over the connected account. */
  contextAddress?: `0x${string}`
  /** Notable embed moments (e.g. 'order-signed') → the postMessage bridge. */
  onEmbedEvent?: (name: string, data?: Record<string, unknown>) => void
  /** Host-injected prompt (embed contract v1 `prompt` message): prefill the
   *  input, or send immediately when `send`. `at` disambiguates repeats. */
  injectedPrompt?: { text: string; send: boolean; at: number; /** Apps the ask's gate needs on (a wallet flag's bridge leg → NEAR Intents); they ride the chip send. */ mcps?: string[] } | null
  /** Public embed key (`yfe_…`) from the embed params — rides every
   *  /api/chat body so house-model credits bill the KEY OWNER's plan and the
   *  turn counts toward that site's embed stats. */
  embedKey?: string
  /** Origin of the page hosting the embed (from the SDK's page URL /
   *  referrer) — per-turn attribution for the embeds ledger. */
  embedOrigin?: string
  /** One id per embed mount (EmbedChat mints it) — groups turns into a
   *  conversation so the owner dashboard can spot dead-end sessions. */
  embedSession?: string
  /** /i/<slug> attribution — rides value-bearing telemetry so creator
   *  fee-split earnings accrue server-side (lib/fees CREATOR_FEE_SPLIT). */
  intentLinkSlug?: string
  /** Simple mode (the /i/<slug> intent-link runtime): one ask, one focused
   *  surface. Hides the workspace toolbar and splash cards, and never
   *  rewrites the URL to /chat/<id> — a refresh must land back on the link
   *  page, not the full chat workspace. The viral touchpoints (per-bubble
   *  mint-a-link, receipt "mint as link") stay ON — IntentRuntime's header
   *  carries share + onward paths. Unlike `embedded`, the first-party
   *  /api/chat body (SIWE session, intent-link attribution) is unchanged. */
  simple?: boolean
  /** Docked (with `simple`): the runtime is an order ticket inside another
   *  surface's conversation — /t's Ask the chart. It renders no composer of
   *  its own; the host's composer feeds it through `injectedPrompt`, so the
   *  page keeps ONE place to type. Every card, chip and connect door inside
   *  the thread still works. */
  docked?: boolean
  /** Beside the apps page (components/apps, squad apps-page): this chat is
   *  the dock in a column next to the page. The page IS the dashboard, so no
   *  splash cards mint here and the empty state is the dock's own; the
   *  toolbar names the apps the chat is scoped to and carries the dock's
   *  expand / close controls. Everything else — the thread, every card, the
   *  composer, the send path — is unchanged. First-party /chat only. */
  beside?: 'apps'
}

export default function ChatInterface({ embedded = false, contextAddress, onEmbedEvent, injectedPrompt, embedKey, embedOrigin, embedSession, intentLinkSlug, simple = false, docked = false, beside }: ChatInterfaceProps = {}) {
  const besideApps = beside === 'apps' && !embedded && !simple && !docked
  const {
    servers,
    setServers,
    activeServerIds,
    setActiveServerIds,
    linkSetActive,
    setLinkServerIds,
    noteChipApps,
    manualSlugs,
    updateChatServers,
    chats,
    currentChatId,
    createChat,
    addMessage,
    recordSignedTxs,
    recordSettlement,
    railTab,
    setRailTab,
    mainView,
    setMainView,
    composerPrefill,
    setComposerPrefill,
    composerSend,
    setComposerSend,
    setChartDetail,
    autoRouter,
    pushRouterTrace,
    setRouterTrace,
    clearRouterTrace,
    engineWindowOpen,
    setEngineWindowOpen,
    mcpRailOpen,
    setMcpRailOpen,
    phoneScreen,
    setPhoneScreen,
    selectedChainId,
    workspaceMode,
    setWorkspaceMode,
  } = useYeetfulStore()

  // Logged in, the top nav is removed — the chat toolbar carries the home
  // (back to dashboard) mark and the pay-wallet control instead. Never in embed.
  const { chrome: appChrome } = useAppShellMode()
  const showAppChrome = appChrome && !embedded

  // The breakpoint decides what a toolbar door DOES: at lg+ it opens the
  // desktop drawer on that tab; below lg the destination is a phone SCREEN
  // (squad mobile-native, README D2: a tab is a place, never a pop-up — the
  // 248px overlay drawer with no scrim is retired on a phone).
  // (The running-work badge poll lives on the spine now — the ONE instance.)
  const isNarrow = usePhonePosture()
  const openRail = (tab: 'mcps' | 'chats' | 'jobs' | 'links') => {
    if (isNarrow) {
      setPhoneScreen(screenForTab(tab))
      return
    }
    setRailTab(tab)
    setMcpRailOpen(true)
  }
  // The history drawer is showing (the toolbar's Past chats button says so).
  const historyRailOpen = railTab === 'chats' && mcpRailOpen && !isNarrow
  // First-party /chat (not the embed, not /i, not the /t ticket) — the surface
  // that owns the phone top bar and the Messages-style conversation below sm.
  const firstParty = !embedded && !simple && !docked
  // The ONE scroller of the screen (lib/phone-shell SCROLL_ATTR): this thread
  // while the conversation shows; NAV's phone screens carry it otherwise.
  const ownsAppScroll = threadOwnsAppScroll({ embedded, docked, simple, phoneScreen })
  // The soft keyboard (a phone): the composer rides on top of it.
  const keyboard = useSoftKeyboard()

  // The in-app mint moment: a user-bubble hover icon or a receipt's "mint as
  // link" opens the SAME MintLinkForm the dashboard composes, prefilled with
  // that ask + the working set — the conversation never navigates away.
  const [mintPrefill, setMintPrefill] = useState<{ ask: string; mcps: string[] } | null>(null)

  const router = useRouter()

  const [input, setInput] = useState('')
  // An ask a PAGE put in the composer (a ?prompt= link, a rail verb, a chip
  // parked mid-turn). Pressed unedited, it sends as the chip it came from,
  // with its apps (sendChip below); a single edited character makes it a
  // typed ask.
  const parkedAskRef = useRef<string | null>(null)
  // The apps the page that parked it asked for (2026-11-16: a symbol page's
  // handoff names the venue that trades its symbol, lib/symbol-ask — a
  // visitor with no wallet gets the ask parked, and it must not lose them).
  const parkedAppsRef = useRef<string[]>([])
  const parkAsk = (text: string, apps: readonly string[] = []) => {
    setInput(text)
    parkedAskRef.current = text.trim() || null
    parkedAppsRef.current = [...apps]
  }

  // A rail row's action (a due recurring buy, a pause/cancel verb) lands in
  // the composer — prefill only, the user always sends it. One-shot handoff.
  useEffect(() => {
    if (!composerPrefill) return
    parkAsk(composerPrefill)
    setComposerPrefill(null)
    // A phone: the composer lives on the conversation — a verb tapped on
    // another screen (JOBS, a job's sheet) brings the conversation forward.
    if (isNarrow && !embedded && !simple && useYeetfulStore.getState().phoneScreen !== 'chat') setPhoneScreen('chat')
    textareaRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerPrefill, setComposerPrefill])
  // App Mode's transcript view-switch: a command-bar send opens the transcript
  // over the panels; the pill flips back. Reset when the mode or chat changes.
  const appMode = workspaceMode === 'app' && !embedded && !simple
  // The spine's LINKS destination: the main screen renders the public
  // /links board (LinksWorkspace) in place of the thread. AND-ed with
  // railTab so any rail-tab change — including the auto-flip to Jobs when a
  // turn births a standing intent — naturally returns the conversation
  // even if mainView goes stale. Never on /embed or /i (no spine there,
  // but belt-and-suspenders).
  const linksMode = mainView === 'links' && railTab === 'links' && !embedded && !simple
  const [appTranscriptOpen, setAppTranscriptOpen] = useState(false)
  // Reset only on mode flips — NOT on currentChatId: a command-bar send mints
  // the chat id right after opening the transcript, and a chat-id-keyed reset
  // would slam it shut mid-send.
  useEffect(() => {
    setAppTranscriptOpen(false)
  }, [appMode])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  // Boot hold: at first paint we can't know whether the splash is about to
  // take over (wallet auto-reconnect + store hydration are in flight), so the
  // loader is the DEFAULT and the guest empty state only appears once the
  // wallet has conclusively settled — capped so a wedged connector can't hold
  // the screen hostage (Nate: "we should never see this info on page start").
  //
  // And the hold only makes sense when there IS a wallet to reconnect: for a
  // visitor wagmi has never persisted a connection for, 'reconnecting' is
  // the WalletConnect lane initializing (~4s) and the invitation + example
  // chips sat behind this loader for 4.4s on a prod build (squad gtm
  // 2026-09-08, measured). wagmi's own store decides (lib/wallet-reconnect);
  // a connector that settles connected anyway still takes over.
  //
  // Decided synchronously at mount (initialHoldElapsed) so a new visitor never
  // sees a loader frame between hydration and an effect; and the hold itself
  // only applies to POST-hydration renders (bootHoldingFor + useHydrated):
  // wagmi reads 'connecting' on the first client render of every load while
  // the server rendered 'disconnected', and choosing the loader off that
  // status made the hydration render differ from the server HTML — React
  // #418 on every returning /chat visit on prod (squad gtm 2026-09-08, QA).
  const hydrated = useHydrated()
  const [bootHoldElapsed, setBootHoldElapsed] = useState(() => initialHoldElapsed(typeof window === 'undefined' ? null : window.localStorage))
  useEffect(() => {
    if (bootHoldElapsed) return
    const t = setTimeout(() => setBootHoldElapsed(true), 4000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A planned wallet-mode turn awaiting the user's OK before the wallet pops —
  // so they see the real $ amount (not the wallet's raw base-units value) first.
  const [pendingPayment, setPendingPayment] = useState<{
    userMsg: string
    chatId: string
    data: { plan: unknown; payments: PaymentToSign[]; listedOnly: unknown; notes?: unknown; turnId?: unknown; capabilities?: unknown; message?: unknown; ticket?: unknown }
    history: { role: string; content: string }[]
    workingContext?: WorkingContext
  } | null>(null)
  // Stick-to-bottom scroll (scroller = the overflow container, thread = its
  // content). pinnedRef holds while the reader is AT the newest turn; the
  // thread ResizeObserver re-pins on every content growth — splash scans
  // resolving, cards streaming in — where a one-shot scrollIntoView aims at
  // a layout that's about to grow ~1000px above the thread and strands the
  // just-sent message below the fold. Scrolling up releases the pin (they're
  // reading history); a new turn re-arms it.
  const scrollerRef = useRef<HTMLDivElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(true)
  // Mirrored for the observers: pinning only applies once a conversation is
  // on screen — the empty splash surface reads top-down and must NOT chase
  // its own cards to the bottom as their scans resolve.
  const hasThreadRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const { address, isConnected, status: walletStatus } = useAccount()
  const { status: sessionStatus, address: sessionAddress, connectAndSignIn } = useSession()
  // Loader is the DEFAULT until the wallet conclusively settles (see the
  // boot-hold state above) — 'connecting'/'reconnecting' means the splash may
  // be about to take over.
  const bootHolding = bootHoldingFor({ hydrated, walletStatus, holdElapsed: bootHoldElapsed })
  const { signTypedDataAsync } = useSignTypedData()
  const { switchChainAsync } = useSwitchChain()
  // Effective wallet context for /api/chat: an embed-provided address wins,
  // else the connected account. Context alone never signs anything.
  const effectiveAddress = contextAddress ?? (isConnected ? address : undefined)
  // The SEND hold (lib/wallet-reconnect sendHoldFor): an ask typed while a
  // remembered wallet is still restoring waits for the address, ≤10s, instead
  // of posting wallet-less and answering "Connect your wallet" to a connected
  // wallet (pre-gtm 2026-10-06). Released by the effect below handleSend.
  const [heldSend, setHeldSend] = useState<{ text: string; at: number } | null>(null)
  const [heldTick, setHeldTick] = useState(0)

  const currentChat = chats.find((c) => c.id === currentChatId)
  const activeServers = servers.filter((s) => activeServerIds.includes(s.id))
  // Show the connected-wallet splash when we have a wallet + a MCP that can
  // paint a dashboard tile (Uniswap portfolio / Snapshot proposals / CoW
  // orders / Hyperliquid positions / …) — or one the user hand-picked, which
  // always gets a card (preview when there's no activity).
  // An app an ASK turned on earns no card (lib/splash/types earnsChatCard):
  // the ids are noted where the ask adds them and dropped when the app goes
  // off again, so a later pick by hand is a pick like any other.
  const askAppsRef = useRef<Set<string>>(new Set())
  const noteAskApps = (ids: readonly string[]) => {
    for (const id of ids) askAppsRef.current.add(id)
  }
  useEffect(() => {
    for (const id of [...askAppsRef.current]) if (!activeServerIds.includes(id)) askAppsRef.current.delete(id)
  }, [activeServerIds])
  const splashEligible =
    !simple &&
    !besideApps &&
    !!effectiveAddress &&
    !autoRouter &&
    activeServers.some((s) => earnsChatCard(s, manualSlugs, askAppsRef.current))

  // ── Splash cards live IN the chat flow ────────────────────────────────────
  // Each batch is a snapshot of MCP cards anchored at the message index where
  // it appeared: the boot scan is the first batch (anchor 0); toggling a NEW
  // MCP on later appends a batch for just that MCP at the current point in the
  // conversation. Cards behave like chat history — typing never dismisses
  // them, sending scrolls them up with the messages. Only while the chat is
  // still EMPTY does the grid mirror the working set exactly (toggling an MCP
  // off prunes its card — the pre-send splash is a dashboard, not history yet).
  const [splashBatches, setSplashBatches] = useState<SplashBatch[]>([])
  // Per-batch resolved tile counts — the empty state only shows when every
  // batch has settled and none produced a card.
  const [splashCounts, setSplashCounts] = useState<Record<string, number>>({})
  // The (chatId, wallet) surface the batches belong to. handleSend stamps it
  // when the first send mints the chat id, so batches survive that transition;
  // an actual chat switch or wallet change resets them.
  const splashSurfaceRef = useRef<string | null>(null)
  // MCPs absorbed silently when a surface opens on an EXISTING conversation —
  // its set is context, not news, so it never earns retroactive cards.
  const splashSeedRef = useRef<Set<string>>(new Set())
  const splashSeqRef = useRef(0)
  // The hand picks that were already on when the conversation began. Past the
  // first message only a pick made by hand SINCE earns a card (lib/splash/types
  // midChatCardServers): the boot's own late arrivals are not news.
  const manualAtStartRef = useRef<Set<string>>(new Set())
  // An ask pressed on another page that runs here (the arrival effects below
  // own it). Declared up here because the splash reads it: a conversation
  // that opens on an ask is the ask's, not a dashboard's.
  const [arrival, setArrival] = useState<ArrivalIntent | null>(null)
  const [arrivalPhase, setArrivalPhase] = useState<ArrivalPhase>('holding')

  // Simple mode has no splash surface at all — batches never mint, so the
  // link runtime stays a single focused thread (cards were "too much info").
  const splashableServers = simple || besideApps
    ? []
    : activeServers.filter((s) => earnsChatCard(s, manualSlugs, askAppsRef.current))
  const splashableKey = splashableServers.map((s) => s.id).sort().join(',')
  useEffect(() => {
    const surface = `${currentChatId ?? ''}|${effectiveAddress ?? ''}`
    if (splashSurfaceRef.current !== surface) {
      // An opened chat's history decides whether its pre-existing MCPs get
      // cards — hold until the messages have actually loaded. But only while
      // a load can still deliver: a settled GUEST session can never fetch a
      // DB chat (wallet connected + expired SIWE cookie is the common case),
      // and holding then spins the chat loader forever.
      if (currentChatId && !currentChat?.messagesLoaded && sessionStatus !== 'guest') return
      splashSurfaceRef.current = surface
      setSplashBatches([])
      setSplashCounts({})
      // Opening a conversation that already has messages: absorb its MCPs
      // silently. The chat's own saved set is included so the agent-restore
      // that follows message-load can't race a "new MCP" card into existence.
      splashSeedRef.current = new Set(
        (currentChat?.messages.length ?? 0) > 0
          ? [...(currentChat?.activeServerIds ?? []), ...splashableServers.map((s) => s.id)]
          : [],
      )
      manualAtStartRef.current = new Set(manualSlugs)
    }
    const emptyChat = (currentChat?.messages.length ?? 0) === 0
    // Until the first message every hand pick is part of the opening set; a
    // pick switched off later is forgotten, so switching it on again is news.
    if (emptyChat) manualAtStartRef.current = new Set(manualSlugs)
    else for (const slug of [...manualAtStartRef.current]) if (!manualSlugs.includes(slug)) manualAtStartRef.current.delete(slug)
    if (autoRouter) {
      // Engine mode has no splash surface. An untouched (empty) chat drops its
      // cards like before; mid-conversation cards stay — they're history.
      if (emptyChat) setSplashBatches((prev) => (prev.length ? [] : prev))
      return
    }
    if (!effectiveAddress) return
    setSplashBatches((prev) => {
      // An ask pressed on another page is about to run here (or was called
      // off and parked, which clears `arrival` and brings the dashboard back).
      // No dashboard under it: the wallet card used to paint for a beat above
      // the ask, or, when the wallet's saved apps landed after the send, as a
      // "new app" card UNDER the job (Nate, 2026-11-25).
      if (emptyChat && arrival) return prev.length ? [] : prev
      if (emptyChat) {
        // Pre-send the splash is ONE unified dashboard mirroring the working
        // set — NOT an accumulation of per-MCP batches. The boot sequence adds
        // MCPs incrementally (default fleet → wallet-set restore → manual
        // picks), and a batch-per-increment renders as several left-aligned
        // grids stacked on top of each other instead of one responsive 3/2/1
        // grid. Coalesce every splashable server into a single stable batch so
        // the cards flow together; toggling an MCP off just drops it from the
        // set. (A stable id keeps the SplashDashboard mounted — it re-scans on
        // its own server-set key, so absorbing the boot races is a refetch, not
        // a remount flash.)
        const ids = splashableServers.map((s) => s.id)
        if (ids.length === 0) return prev.length ? [] : prev
        const id = prev[0]?.id ?? `splash-${splashSeqRef.current++}`
        const mSlugs = manualSlugs.filter((slug) => splashableServers.some((s) => s.slug === slug))
        const same =
          prev.length === 1 &&
          prev[0].id === id &&
          prev[0].serverIds.length === ids.length &&
          prev[0].serverIds.every((x) => ids.includes(x)) &&
          prev[0].manualSlugs.length === mSlugs.length &&
          prev[0].manualSlugs.every((m) => mSlugs.includes(m))
        if (same) return prev
        return [{ id, serverIds: ids, manualSlugs: mSlugs, anchor: 0 }]
      }
      // Mid-conversation the cards are append-only history: an MCP toggled on
      // BY HAND after the chat has messages earns its OWN batch at the current
      // point; existing cards never re-fetch and a mid-convo removal keeps its
      // card. Apps the boot brings in late (the default fleet, the wallet's
      // saved set landing after a first send) earn nothing.
      const covered = new Set([...splashSeedRef.current, ...prev.flatMap((b) => b.serverIds)])
      const fresh = midChatCardServers(splashableServers, covered, manualSlugs, manualAtStartRef.current)
      if (fresh.length === 0) return prev
      return [
        ...prev,
        {
          id: `splash-${splashSeqRef.current++}`,
          serverIds: fresh.map((s) => s.id),
          manualSlugs: manualSlugs.filter((slug) => fresh.some((s) => s.slug === slug)),
          anchor: currentChat?.messages.length ?? 0,
        },
      ]
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splashableKey, effectiveAddress, currentChatId, currentChat?.messagesLoaded, autoRouter, sessionStatus, !!arrival])

  // All batches settled with zero tiles → the caller's normal empty state.
  const splashSettledEmpty =
    splashBatches.length > 0 && splashBatches.every((b) => splashCounts[b.id] === 0)
  // The wallet eyebrow rides the first batch that actually painted something
  // (a batch whose scan found nothing renders null — chrome on it would
  // orphan the header).
  const splashChromeBatchId = splashBatches.find((b) => splashCounts[b.id] !== 0)?.id

  const renderSplashBatch = (b: SplashBatch, opts: { chrome: boolean; hint: boolean }) => besideApps ? null : (
    <SplashDashboard
      key={b.id}
      address={effectiveAddress}
      servers={servers.filter((s) => b.serverIds.includes(s.id))}
      manualSlugs={b.manualSlugs}
      onPick={runExample}
      chrome={opts.chrome}
      hint={opts.hint}
      onResolve={(n) => setSplashCounts((prev) => (prev[b.id] === n ? prev : { ...prev, [b.id]: n }))}
    />
  )

  // "What can I do?" example: prefill the input and toggle the mapped agent on
  // (when it's in the live catalog). Used by deep links (?try/?q/?prompt land
  // prefilled — a URL must never fire a turn) and by chips whose MCP still
  // needs a toggle.
  const pickExample = (prompt: string, slug?: string) => {
    parkAsk(prompt)
    if (slug) {
      const srv = servers.find((s) => s.slug === slug)
      if (srv && !activeServerIds.includes(srv.id)) {
        const next = [...activeServerIds, srv.id]
        setActiveServerIds(next)
        if (currentChatId) updateChatServers(currentChatId, next)
      }
    }
    textareaRef.current?.focus()
  }

  // ── A chip runs with the apps its ask needs ───────────────────────────────
  // Every chip is a sentence one of our surfaces composed: a /markets row
  // handed to the app, a /t order, the ask door, a chart or example chip, a
  // clarify chip, a wallet flag. The route's venue gates build nothing without
  // their dapp in the set — a tap on the EARN board's Aave row answered "it
  // just needs the Aave dapp in this chat's set", and "2x Short $25 of HYPE on
  // Hyperliquid" hit the same wall (prod, 2026-09-16, /p/WVONZuJSbfra). So a
  // chip's send first turns on the apps its sentence composes (lib/ask-apps:
  // Aave, Hyperliquid, Lido, Morpho… plus NEAR Intents for the bridge a short
  // wallet needs), waits for the LIVE set to carry them (the request body
  // reads it), then fires. A typed ask keeps the user's own set and still
  // meets the add-the-dapp door. The embed's set is its host's
  // (mountPantessaChat `mcps`) and is never grown from here.
  //
  // A load that re-seeds the set in the meantime (the wallet's cached set,
  // its DB copy) is absorbed by re-adding, up to APP_SEND_ROUNDS; past that
  // the ask sends anyway and the route names what's missing — a definitive
  // settle, never a hostage ask ([[chat-id-load-race]]).
  const [chipSend, setChipSend] = useState<{ text: string; slugs: string[]; rounds: number; added: string[] } | null>(null)
  // The directory ids a send turned on before it fired — handleSend stamps
  // them on the user bubble (meta.addedApps) so the thread says so and the
  // line under it offers the undo. Consumed once per send.
  const addedForSendRef = useRef<string[]>([])
  const fireChip = (prompt: string) => {
    // Mid-turn the ask lands in the composer instead, so it's never silently
    // dropped (handleSend no-ops while loading) — and still sends as a chip.
    if (loading || pendingPayment) {
      parkAsk(prompt)
      textareaRef.current?.focus()
      return
    }
    void handleSend(prompt)
  }
  /** Directory rows for ids a send turned on → the bubble's `addedApps`. */
  const appsAdded = (ids: readonly string[]): AddedApp[] =>
    ids.map((id) => servers.find((r) => r.id === id)).filter((r): r is McpServer => !!r).map((r) => ({ id: r.id, slug: r.slug, name: r.name }))
  /** The belt's `addedMcps` → on in the rail + on the chat; returns what was new here. */
  const syncEchoedApps = (raw: unknown): AddedApp[] => {
    if (!Array.isArray(raw)) return []
    const rows = raw.filter((r): r is AddedApp => !!r && typeof r === 'object' && typeof (r as AddedApp).id === 'string' && typeof (r as AddedApp).name === 'string' && typeof (r as AddedApp).slug === 'string')
    const live = useYeetfulStore.getState()
    const fresh = rows.filter((r) => !live.activeServerIds.includes(r.id) && (live.servers.length === 0 || live.servers.some((s) => s.id === r.id)))
    if (fresh.length === 0) return []
    const next = [...live.activeServerIds, ...fresh.map((r) => r.id)]
    if (live.linkSetActive) setLinkServerIds(next)
    else setActiveServerIds(next)
    noteAskApps(fresh.map((r) => r.id))
    noteChipApps(fresh.map((r) => r.id))
    if (currentChatId) updateChatServers(currentChatId, next)
    return fresh
  }
  // Undo for the "Added X for this ask" line: the row goes back off, on the
  // rail and on the chat. Remembered per bubble so the line reads "Removed".
  const [undoneApps, setUndoneApps] = useState<Set<string>>(() => new Set())
  const undoAddedApps = (msgId: string, apps: readonly AddedApp[]) => {
    const live = useYeetfulStore.getState()
    const drop = new Set(apps.map((a) => a.id))
    const next = live.activeServerIds.filter((id) => !drop.has(id))
    if (live.linkSetActive) setLinkServerIds(next)
    else setActiveServerIds(next)
    if (currentChatId) updateChatServers(currentChatId, next)
    setUndoneApps((u) => new Set([...u, msgId]))
  }
  // `typed` = the composer's own sentence (2026-09-24): it takes the
  // narrower typed rule (money-shaped asks only, NEAR only for a cross-chain
  // move — lib/ask-apps typedAskAppSlugs) instead of a chip's full compose,
  // and lights the first-party apps the sentence needs before it sends. The
  // route's belt covers anything this misses and echoes `addedMcps`.
  const sendChip = (prompt: string, slugs: readonly string[] = [], opts: { typed?: boolean } = {}) => {
    // A chart ask opens the overlay and a markets ask navigates: reads that
    // need no dapp (handleSend owns both).
    if (embedded || parseChartAsk(prompt)?.pair || (!simple && parseMarketsNavAsk(prompt))) {
      fireChip(prompt)
      return
    }
    const want = opts.typed ? typedAskAppSlugs(prompt) : [...new Set([...slugs, ...askAppSlugs(prompt)])]
    if (want.length === 0 || (servers.length > 0 && missingAppIds(want, servers, activeServerIds).length === 0)) {
      fireChip(prompt)
      return
    }
    setChipSend({ text: prompt, slugs: want, rounds: 0, added: [] })
  }
  useEffect(() => {
    if (!chipSend || servers.length === 0) return
    const missing = missingAppIds(chipSend.slugs, servers, activeServerIds)
    if (missing.length > 0 && chipSend.rounds < APP_SEND_ROUNDS) {
      const next = [...activeServerIds, ...missing]
      // An /i link's set stays marked as the link's (store.linkSetActive).
      if (linkSetActive) setLinkServerIds(next)
      else setActiveServerIds(next)
      noteAskApps(missing)
      noteChipApps(missing)
      if (currentChatId) updateChatServers(currentChatId, next)
      setChipSend({ ...chipSend, rounds: chipSend.rounds + 1, added: [...new Set([...chipSend.added, ...missing])] })
      return
    }
    setChipSend(null)
    addedForSendRef.current = chipSend.added
    fireChip(chipSend.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chipSend, servers, activeServerIds])
  // The /t order panel and the ask door mount this runtime on pages that
  // never loaded the directory: a chip send there fetches it once.
  const directoryAskedRef = useRef(false)
  useEffect(() => {
    if (!chipSend || servers.length > 0 || directoryAskedRef.current) return
    directoryAskedRef.current = true
    const land = (rows: McpServer[]) => {
      if (useYeetfulStore.getState().servers.length === 0) setServers(rows)
    }
    fetch('/api/servers')
      .then((r) => r.json())
      .then((data: McpServer[]) => land(Array.isArray(data) && data.length > 0 ? data : STATIC_SERVERS))
      .catch(() => land(STATIC_SERVERS))
  }, [chipSend, servers.length, setServers])

  // One-tap RUN for in-page example chips (empty state + splash cards): a
  // click IS the first turn — asking is free, and anything transactional
  // still ends at the wallet signature (wallet-mode payments get the heads-up
  // confirm; native builds get the sign card), so an auto-sent ask can never
  // move money. The chip's own MCP rides along with the ask's apps.
  const runExample = (prompt: string, slug?: string) => {
    analytics.exampleRun(prompt, true)
    sendChip(prompt, slug ? [slug] : [])
  }

  // Chart-overlay chips SEND their ask — the click is the send (2026-07-28:
  // prefill-then-press-send-again read as friction).
  const sendFromOverlay = (prompt: string) => runExample(prompt)

  // A wallet-window action on a chat surface (a flag's "Fix gas on …", a
  // rebalance shape) and a /markets handoff: the store hands the complete ask
  // over once and it sends as a chip. Its `mcps` (a bridge leg → NEAR
  // Intents) ride along with the ask's own apps.
  useEffect(() => {
    if (!composerSend) return
    setComposerSend(null)
    sendChip(composerSend.text, composerSend.mcps ?? [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerSend])

  // ── Arrival: a chip tapped on /markets RUNS here ──────────────────────────
  // The tap on the public page was the send; this surface is only where it
  // renders (lib/arrival-intent). Taken ONCE per mount, and taken EARLY —
  // the record is one-shot, so a reload, a back button or a second surface
  // in the same tab can never fire it twice. Only the first-party /chat
  // surface receives: /i (simple) and the embed run their own asks and must
  // never inherit one from another page in the tab.
  const pathname = usePathname()
  const arrivalTakenRef = useRef(false)
  useEffect(() => {
    if (arrivalTakenRef.current) return
    if (embedded || simple) return
    if (!pathname?.startsWith('/chat')) return
    arrivalTakenRef.current = true
    const taken = takeArrivalIntent()
    if (!taken) return
    setArrival(taken)
    // A press on another page (a hero logo, a row chip, the /t order ticket)
    // runs HERE, and on a desktop it runs in the APPS VIEW: the apps it
    // needs in the row, the chat docked on the right (Nate, 2026-12-04). The
    // view used to be whatever the last visit left persisted (a full-width
    // chat after the dock's expand, the CHATS tab), so the same Buy landed
    // beside the apps one day and full width the next (lib/apps-page
    // arrivalAppsView). The dock may be closed too (its state persists), and
    // the turn then ran unseen: open it. A phone keeps its own screen.
    if (!isNarrow) {
      const view = arrivalAppsView()
      setRailTab(view.railTab)
      setMainView(view.mainView)
      setMcpRailOpen(view.railOpen)
    }
    useAppsUi.getState().setChatOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, simple, pathname])

  // A turn just compiled a job (or armed a schedule or a guardian policy).
  // With a full-width conversation the drawer turns to Jobs, as it always
  // has. In the apps view the rail STAYS: the card is in the chat docked
  // beside the page, and turning the rail would take the visitor off the
  // page their buy just opened on (lib/apps-page railTabAfterJob; Nate,
  // 2026-12-09). Read from the store at the moment the reply lands: the turn
  // is a long await, and an arrival sets the view after this render's
  // closure was made.
  const noteJobBorn = () => {
    const s = useYeetfulStore.getState()
    const tab = railTabAfterJob({ narrow: isNarrow, railTab: s.railTab, railOpen: s.mcpRailOpen, mainView: s.mainView })
    if (tab) setRailTab(tab)
  }

  // Hold the fire until the surface can actually run it: a wallet is HERE
  // (an address, not merely a settled status), and the MCP directory has
  // landed (the ask's gate may need a slug turned on, and the request body
  // reads the LIVE set). Sending while wagmi still reads 'connecting'
  // answers "connect your wallet" and then auto-resends (website#763).
  // Then the existing composerSend consumer above activates the MCPs and
  // sends.
  useEffect(() => {
    if (!arrival || arrivalPhase === 'sent') return
    if (walletStatus === 'connecting' || walletStatus === 'reconnecting') return
    // Settled with NOBODY here. Every real sender runs post-connect, so this
    // is a record that outlived its wallet (or one no page of ours wrote) —
    // and a guest turn fired here would race AppSpine's signed-out bounce.
    // The ask parks in the composer instead; nothing runs unasked.
    if (servers.length === 0) return
    // Settled with NOBODY here: a stranger pressed a tile on the landing's
    // hero (components/home/HeroMosaic sends without a door since
    // 2026-12-15). Nothing runs: the ask's apps turn on, and the chat shows
    // the sentence with "Connect wallet to get started" under it
    // (lib/arrival-connect). The connect gate below re-runs it when a wallet
    // lands. No turn is sent as a guest, so nothing races AppSpine.
    if (walletStatus === 'disconnected' || !effectiveAddress) {
      void showArrivalConnect(arrival.text, arrival.mcps ?? [])
      setArrival(null)
      return
    }
    setArrivalPhase('sent')
    setComposerSend({ text: arrival.text, mcps: arrival.mcps })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrival, arrivalPhase, servers.length, walletStatus, effectiveAddress, setComposerSend])

  // The walletless arrival: apps on, the sentence and the connect gate in a
  // local thread. Reads the store at call time (the directory may have
  // landed after this render's closure was made).
  const showArrivalConnect = async (text: string, slugs: readonly string[]) => {
    const live = useYeetfulStore.getState()
    const missing = missingAppIds([...new Set([...slugs, ...askAppSlugs(text)])], live.servers, live.activeServerIds)
    if (missing.length > 0) {
      // An empty set here is a first visit whose default fleet has not been
      // seeded yet (ChatWorkspace seeds it in a later effect of this commit,
      // and stands down once a set exists): the ask's apps join the fleet.
      const base = live.activeServerIds.length > 0 ? live.activeServerIds : DEFAULT_CHAT_FLEET_SLUGS.flatMap((slug) => live.servers.find((s) => s.slug === slug)?.id ?? [])
      const next = [...new Set([...base, ...missing])]
      if (live.linkSetActive) setLinkServerIds(next)
      else setActiveServerIds(next)
      noteAskApps(missing)
      noteChipApps(missing)
    }
    if (isNarrow && useYeetfulStore.getState().phoneScreen !== 'chat') setPhoneScreen('chat')
    const [mine, gate] = arrivalConnectMessages(text)
    const chatId = await createChat(mine.content.slice(0, 40) + (mine.content.length > 40 ? '...' : ''))
    addMessage(chatId, mine)
    addMessage(chatId, gate)
  }

  // "Don't run it", pressed while the row still holds: the pending fire is
  // dropped (the effect above bails once the intent is gone) and the ask
  // PARKS IN THE COMPOSER — the visitor asked not to run it yet, not to lose
  // it. Offered only while we can honour it: once the turn has fired there is
  // nothing to call off, and the row retires itself after the reply lands.
  const dropArrival = () => {
    if (arrival) {
      parkAsk(arrival.text, arrival.mcps)
      textareaRef.current?.focus()
    }
    setArrival(null)
  }

  // The voice door (components/VoiceButton). Words mirror into the composer
  // as they're heard; the finished transcript is normalized to a typed-
  // looking ask ("ten dollars" → "$10") and SENT — the gesture is the send,
  // the wallet signature is the gate (same contract as a chip tap). A
  // recognizer that ends with nothing leaves the composer as it was.
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const voiceDraftRef = useRef('')
  const onVoiceInterim = (text: string) => {
    voiceDraftRef.current = text
    setInput(text)
  }
  const onVoiceFinal = (text: string) => {
    const ask = normalizeSpokenAsk(text)
    voiceDraftRef.current = ''
    if (!ask) {
      analytics.voiceAsk(text, false)
      return
    }
    analytics.voiceAsk(ask, true)
    if (loading || pendingPayment) {
      // Mid-turn: land it in the composer instead of dropping it.
      setInput(ask)
      textareaRef.current?.focus()
      return
    }
    setInput('')
    void handleSend(ask)
  }
  const onVoiceCancel = () => {
    if (voiceDraftRef.current) setInput('')
    voiceDraftRef.current = ''
  }

  // Render-time mirror for the scroll observers (see refs above). App Mode's
  // workspace face scrolls panels, not the thread — growing tiles there must
  // not yank the view to the bottom.
  hasThreadRef.current =
    ((currentChat?.messages.length ?? 0) > 0 || loading) &&
    !(appMode && !appTranscriptOpen) &&
    // The links board scrolls like a page, top-down — its content resolving
    // (the board fetch landing) must never yank the view to the bottom.
    !linksMode

  // `loading` in the deps re-pins the view when the reply lands AND when a
  // send starts. Instant (not smooth): a smooth scroll animates toward a
  // target computed against the CURRENT layout, and on a splash-heavy
  // surface the cards are still growing the page above the thread — the
  // animation lands somewhere stale and the new turn sits off-screen. The
  // ResizeObserver below keeps the pin honest through that growth.
  useEffect(() => {
    if (!hasThreadRef.current) return
    pinnedRef.current = true
    const el = scrollerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [currentChat?.messages, loading])

  // Hold the bottom-pin while thread content grows; release it when the
  // reader scrolls away from the bottom. The 80px slack means "within a
  // bubble of the newest turn still counts as reading it" — and absorbs
  // sub-pixel rounding between scrollHeight and scrollTop.
  useEffect(() => {
    const scroller = scrollerRef.current
    const thread = threadRef.current
    if (!scroller || !thread) return
    const ro = new ResizeObserver(() => {
      if (pinnedRef.current && hasThreadRef.current) scroller.scrollTop = scroller.scrollHeight
    })
    ro.observe(thread)
    // The scroller itself resizing (the frame shrinking onto the soft
    // keyboard, a banner coming or going) keeps the newest turn in view too,
    // the way Messages does when the keyboard opens.
    ro.observe(scroller)
    // Only the READER releases the pin. The browser scrolls this element by
    // itself too — scroll anchoring nudges scrollTop when content lands above
    // the anchor (a splash batch minting mid-conversation: +76px measured,
    // with the page growing 501px), and SHELL's route memory lands a URL
    // change at the top — and each of those fires a scroll event. Read as the
    // reader, the pin let go and the JobCard landed 685px below the fold
    // (squad mobile-native, CHAT F8). A wheel, a touch, a pointer on the
    // scrollbar or a scrolling key within the last second is the reader;
    // reaching the end re-arms the pin whoever scrolled.
    let userAt = 0
    const markUser = () => {
      userAt = performance.now()
    }
    const onKey = (e: KeyboardEvent) => {
      // Keys typed into a field (the composer) never scroll the thread.
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown| )$/.test(e.key)) markUser()
    }
    const onScroll = () => {
      const nearEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
      if (nearEnd) {
        pinnedRef.current = true
        return
      }
      // Only the reader lets go. A scroll nobody's finger made (anchoring,
      // a route's scroll memory) leaves the pin as it was — the next growth
      // re-pins through the ResizeObserver — and is never fought: a
      // scrollIntoView, a focus moving up the thread (keyboard, VoiceOver)
      // or find-in-page lands where it asked to (round 2: snapping back broke
      // the mint verb's scroll-into-view on the first bubble).
      if (performance.now() - userAt < 1000) pinnedRef.current = false
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', markUser, { passive: true })
    scroller.addEventListener('touchmove', markUser, { passive: true })
    scroller.addEventListener('pointerdown', markUser, { passive: true })
    // Scrolling keys land on whatever has focus, not on the scroller.
    window.addEventListener('keydown', onKey)
    return () => {
      ro.disconnect()
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('wheel', markUser)
      scroller.removeEventListener('touchmove', markUser)
      scroller.removeEventListener('pointerdown', markUser)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // The composer rides the soft keyboard (squad mobile-native, CHAT row 3).
  // Inside a FRAME (/chat, /i) the frame itself shrinks onto the keyboard
  // (SHELL's html[data-keyboard] + --kb-inset, applied in an effect after
  // paint), so the composer is already there and this lift measures 0. It is
  // the belt for a surface the frame doesn't cover. Measured, never assumed —
  // and only AFTER the frame has had its frame (two rAFs) and again whenever
  // the surface resizes, so the two answers can never add up to a double lift.
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const [kbLift, setKbLift] = useState(0)
  const kbLiftRef = useRef(0)
  kbLiftRef.current = kbLift
  useEffect(() => {
    if (!isNarrow || embedded || docked || !keyboard.open) {
      setKbLift(0)
      return
    }
    const measure = () => {
      const el = composerRef.current
      if (!el) return
      const bottom = el.getBoundingClientRect().bottom + kbLiftRef.current
      setKbLift(keyboardLift(bottom, window.innerHeight, keyboard.inset))
    }
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(measure)
    })
    const root = rootRef.current
    const ro = root ? new ResizeObserver(measure) : null
    if (root && ro) ro.observe(root)
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      ro?.disconnect()
    }
  }, [keyboard.open, keyboard.inset, isNarrow, embedded, docked])
  // The field grows with what's typed on a phone (squad mobile-native, CHAT
  // round 2): a one-line field scrolled a 70-character ask out of sight while
  // it was being written. Up to its max-h-40 (~6 lines), then it scrolls.
  // The pill growing shrinks the thread; the pin's ResizeObserver on the
  // scroller keeps the newest turn right above it (drive: kb-typing-no-jump).
  useEffect(() => {
    const t = textareaRef.current
    if (!t) return
    if (!isNarrow || embedded) {
      t.style.height = ''
      return
    }
    t.style.height = 'auto'
    // The cap is the field's own CSS max-height: max-h-40 (~6 lines), or
    // 2 lines on a short landscape phone (chat-phone.css).
    const cap = parseFloat(getComputedStyle(t).maxHeight) || 160
    t.style.height = `${Math.min(t.scrollHeight, cap)}px`
  }, [input, isNarrow, embedded])

  // A lift re-pins the newest turn (the spacer grows the thread; the
  // ResizeObserver above does the rest while the pin holds).
  useEffect(() => {
    if (kbLift <= 0 || !hasThreadRef.current || !pinnedRef.current) return
    const el = scrollerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [kbLift])

  // View flips between the thread and the links board reuse ONE scroller:
  // the board reads top-down (start at 0), and coming back to a
  // conversation re-pins to the newest turn instead of stranding the reader
  // wherever the board left the scroll.
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    if (linksMode) {
      el.scrollTop = 0
    } else if (hasThreadRef.current) {
      pinnedRef.current = true
      el.scrollTop = el.scrollHeight
    }
  }, [linksMode])

  // Deep-link prefill: /chat?try=<slug> (toggle that agent + prefill its example
  // ask) or /chat?q=<text> (just prefill). Fires once the catalog has loaded,
  // then cleans the URL so a refresh doesn't re-trigger.
  const deepLinkRef = useRef(false)
  useEffect(() => {
    if (deepLinkRef.current) return
    if (embedded) {
      // The embed's query string is the contract params (mcps/address/theme/
      // host), not ?try/?q — and it must never be rewritten.
      deepLinkRef.current = true
      return
    }
    const params = new URLSearchParams(window.location.search)
    const trySlug = params.get('try')
    const q = params.get('q')
    if (!trySlug && !q) {
      deepLinkRef.current = true
      return
    }
    if (trySlug && servers.length === 0) return // wait for the catalog
    deepLinkRef.current = true
    if (trySlug) {
      const ex = EXAMPLE_PROMPTS.find((e) => e.slug === trySlug)
      const srv = servers.find((s) => s.slug === trySlug)
      // Per-MCP TRY_PROMPTS give every /servers row a concrete, runnable ask —
      // the old "Try <name>: " stub left the visitor composing from scratch.
      pickExample(q ?? TRY_PROMPTS[trySlug] ?? ex?.prompt ?? `Try ${srv?.name ?? 'this agent'}: `, trySlug)
    } else if (q) {
      parkAsk(q)
      textareaRef.current?.focus()
    }
    window.history.replaceState(null, '', '/chat')
  }, [servers]) // eslint-disable-line react-hooks/exhaustive-deps

  // ?mode=app deep link — open the workspace face directly (shareable, and
  // the SDK's future embed seam). One-shot; the param is part of the surface,
  // not cleaned like ?try/?q.
  const modeLinkRef = useRef(false)
  useEffect(() => {
    if (modeLinkRef.current || embedded) return
    modeLinkRef.current = true
    const mode = new URLSearchParams(window.location.search).get('mode')
    if (mode === 'app' || mode === 'chat') setWorkspaceMode(mode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSendRef = useRef<(text?: string, released?: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    if (!heldSend) return
    const verdict = sendHoldFor({ walletStatus, hasAddress: !!effectiveAddress, stored: true, heldAt: heldSend.at, now: Date.now() })
    if (verdict === 'send') {
      setHeldSend(null)
      void handleSendRef.current(heldSend.text, true)
      return
    }
    const t = setTimeout(() => setHeldTick((n) => n + 1), Math.max(50, SEND_HOLD_MS - (Date.now() - heldSend.at)))
    return () => clearTimeout(t)
  }, [heldSend, heldTick, walletStatus, effectiveAddress])

  const handleSend = async (textOverride?: string, released = false) => {
    // textOverride lets UI affordances (e.g. a vote-candidate chip) submit a
    // composed message without going through the input box.
    const raw = typeof textOverride === 'string' ? textOverride : input
    if (!raw.trim()) return
    // Hold the send — not the splash — while a stored wallet connection is
    // restoring (released below with the landed address, or without it at the
    // cap). A released send passes `released` and never re-holds.
    if (!released && sendHoldFor({ walletStatus, hasAddress: !!effectiveAddress, stored: hasStoredWalletConnection(typeof window === 'undefined' ? null : window.localStorage), heldAt: null, now: Date.now() }) === 'hold') {
      setHeldSend({ text: raw.trim(), at: Date.now() })
      if (typeof textOverride !== 'string') setInput('')
      return
    }
    // Chart asks are a READ the client already owns: "show me the ETH chart"
    // (typed or spoken) opens ChartOverlay right here — no turn burned, no
    // round trip, and it works mid-turn. The route carries the same parser
    // for API/embed consumers; a named-but-chartless token falls through to
    // it and gets refused by name.
    const chartAsk = parseChartAsk(raw)
    if (chartAsk?.pair) {
      setChartDetail({ symbol: chartAsk.pair.symbol })
      if (typeof textOverride !== 'string') setInput('')
      return
    }
    // "open apple in markets" / "markets aapl" is a NAVIGATION, not a turn:
    // the symbol page (/t/<symbol>) owns the chart + tabs + order panel.
    // First-party surfaces only — the embed and /i stay on their own page.
    const marketsNav = !embedded && !simple ? parseMarketsNavAsk(raw) : null
    if (marketsNav) {
      if (typeof textOverride !== 'string') setInput('')
      router.push(marketsNav.href)
      return
    }
    if (loading || pendingPayment) return

    // Guest trial lane (first-party only — the embed has its own contract):
    // signed-out visitors without a wallet get GUEST_TRIAL_LIMIT free turns
    // before the sign-in gate closes. Counted here so every path (composer,
    // run-chips, connect-wallet re-runs) shares one meter; the gate watches
    // the same counter and swaps its banner for the scrim at zero.
    const guestTrialTurn = !embedded && sessionStatus === 'guest' && !effectiveAddress
    if (guestTrialTurn) {
      if (guestTurnsUsed() >= GUEST_TRIAL_LIMIT) {
        // On /chat the sign-in gate's scrim is already up. The simple
        // runtimes (the ask door's sheet, /i) mount no gate, so this used
        // to be a send button that did nothing. Say why, and offer the door;
        // the typed ask stays in the composer.
        if (simple) {
          setGuestWall(true)
          // An ask handed in (the ask door's own composer, a chip) never
          // touched this composer: put it there so it isn't lost.
          if (typeof textOverride === 'string' && !input.trim()) setInput(raw)
        }
        return
      }
      bumpGuestTurns()
    }
    analytics.chatMessage(activeServers.length, isConnected)

    // App Mode: a command-bar send slides the transcript view over the panels
    // (same markup, every artifact behavior intact) — the workspace is one tap
    // away and the answer is never invisible behind the panels.
    if (workspaceMode === 'app' && !embedded) setAppTranscriptOpen(true)
    // A send from the docked composer while the links board is up returns
    // the main screen to the conversation — the reply must never stream
    // invisibly behind the board.
    if (mainView === 'links') setMainView('chat')
    // Same on a phone: a send from another screen (a rail verb, a chip) shows
    // the conversation — the reply never streams behind a screen.
    if (isNarrow && !embedded && !simple && phoneScreen !== 'chat') setPhoneScreen('chat')

    let chatId = currentChatId
    // Guest dead-id guard: a guest's chats are ephemeral (local only), so a
    // reload of /chat/<localId> leaves currentChatId pointing at nothing —
    // addMessage against it would silently drop the turn. Mint a fresh local
    // chat instead. (Authed chats load from the DB, so their id resolves.)
    if (chatId && !currentChat && sessionStatus === 'guest') chatId = null
    if (!chatId) {
      // Title from the MESSAGE, not the composer — chip taps send via
      // textOverride with an empty input box (they used to title chats '').
      chatId = await createChat(raw.trim().slice(0, 40) + (raw.trim().length > 40 ? '...' : ''))
      // The splash batches were born on the bare surface — adopt the freshly
      // minted chat id so the id change reads as the SAME surface and the
      // cards ride into the conversation instead of resetting.
      splashSurfaceRef.current = `${chatId}|${effectiveAddress ?? ''}`
      // Reflect the new chat in the URL without a remount (which would refetch
      // an empty message list and clobber the optimistic messages below).
      // Not in the embed: the iframe URL carries the embed params. Not in
      // simple mode either: /i/<slug> IS the mode flag — rewriting it to
      // /chat/<id> made a refresh reopen the full chat workspace.
      // Only a DB thread has an address of its own (lib/chat-ids
      // chatHrefFor): a guest's LOCAL thread keeps the bare /chat, the
      // public surface whose banner promised the answer. /chat/<localId>
      // read as an open thread to the spine's gate (AppSpine, #757), which
      // sent the guest home before the reply landed (2026-10-20,
      // scripts/guest-chat-drive.mjs).
      if (!embedded && !simple && isDbChatId(chatId)) window.history.replaceState(null, '', chatHrefFor(chatId))
    }

    const userMsg = raw.trim()
    // Prior turns (before this message is added) → sent so the server can keep
    // conversational context in the planner + the answer. Capped server-side.
    const history = (currentChat?.messages ?? []).map((m) => ({ role: m.role, content: m.content }))
    // Structured continuity (RR2): the most recent turn's working context —
    // the scope + numbered list the user was shown — echoed to the server so
    // follow-ups ("lets vote yes", "the second one") resolve deterministically.
    const workingContext = latestWorkingContext(currentChat?.messages ?? [])
    if (typeof textOverride !== 'string') setInput('')
    setLoading(true)

    // The apps this send turned on (the chip/typed send effect above) ride
    // on the user bubble: "Added Robinhood Chain for this ask · Undo".
    const addedApps = appsAdded(addedForSendRef.current)
    addedForSendRef.current = []
    addMessage(chatId, { role: 'user', content: userMsg, ...(addedApps.length ? { meta: { addedApps } } : {}) })

    try {
      // ── Auto-Router: stream the engine's reasoning + answer (no manual
      //    agent selection; the server picks across the whole directory). ──
      if (autoRouter) {
        setStatus('Routing…')
        const out = await runAutoRouter(chatId, userMsg, history, workingContext)
        if (out.kind === 'plan') {
          // Wallet mode: the engine routed; now confirm + sign the payments
          // (reuses the heads-up confirm → execute flow from manual mode).
          setPendingPayment({ userMsg, chatId, data: out.data, history, workingContext })
        } else {
          trackPaidReceipts(out.receipts)
          addMessage(chatId, {
            role: 'assistant',
            content: out.content,
            meta: buildMeta(out.receipts, out.payer, out.voteRequest, undefined, out.routeReport, out.routerTrace, out.voteProposal, out.orderRequest, undefined, out.txRequest, out.workingContext, out.txChain, out.clarify, undefined, undefined, out.portfolio, out.buildPath, out.jobId, out.guardianPolicyId, out.jobToken, undefined, undefined, out.dcaArm, out.spotGuardArm, out.guardWarnings, out.builtBy),
          })
          // Same standing-intent rail signal as the manual path.
          if (!embedded && (typeof out.jobId === 'string' || typeof out.guardianPolicyId === 'string')) {
            noteJobBorn()
          }
          reportEmbedTurn(userMsg, { ...out, reply: out.content })
        }
        return
      }

      // Phase 1 — plan. If a wallet is connected, the server returns the
      // payments to sign; otherwise it pays with the house wallet and replies.
      setStatus(isConnected ? 'Reasoning…' : null)
      // Live engine terminal (manual mode): we mint the turn id CLIENT-side so
      // we can poll the server-recorded trace WHILE the request is in flight —
      // the router's thinking (tool picks, MCP calls, receipts) appears in the
      // engine window in near-realtime instead of after the reply lands.
      const turnId = globalThis.crypto?.randomUUID?.() ?? `t-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
      clearRouterTrace()
      const tracePoll = setInterval(async () => {
        try {
          const r = await fetch(`/api/chat/trace?turn=${turnId}`)
          const j = (await r.json()) as { events?: unknown[] }
          if (Array.isArray(j.events) && j.events.length) setRouterTrace(j.events as Parameters<typeof setRouterTrace>[0])
        } catch {
          /* polling is best-effort */
        }
      }, 700)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any — res.json()
      // was untyped before the trace-poll try/finally wrapped it; keep parity.
      let data: any
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: userMsg,
            chatId,
            activeServerIds,
            activeServers, // full objects: endpoint/protocol/price per server
            walletAddress: effectiveAddress,
            selectedChainId, // chain picker — swap asks build on this chain
            history,
            workingContext,
            turnId,
            embedKey,
            embedOrigin,
            intentLinkSlug, // /i-originated turns price spot flow at the link tier (C2b)
          }),
        })
        data = await res.json()
      } finally {
        clearInterval(tracePoll)
        // One last read so the terminal has the complete turn.
        fetch(`/api/chat/trace?turn=${turnId}`)
          .then((r) => r.json())
          .then((j: { events?: unknown[] }) => {
            if (Array.isArray(j.events) && j.events.length) setRouterTrace(j.events as Parameters<typeof setRouterTrace>[0])
          })
          .catch(() => {})
      }

      if (data.phase === 'awaiting-signatures') {
        // Don't pop the wallet yet — show the $ amount + warning heads-up first,
        // then sign on the user's explicit OK (see confirmPayment).
        setPendingPayment({ userMsg, chatId, data, history, workingContext })
      } else {
        trackPaidReceipts(data.receipts)
        // The route's belt turned on apps this send hadn't (lib/turn-scope
        // `addedMcps`): light them in the rail, keep them on the chat, and
        // say so under the reply — the same line the pre-send path writes
        // under the ask. Never in the embed (the host's set; the route never
        // adds there either).
        const echoed = !embedded ? syncEchoedApps(data.addedMcps) : []
        addMessage(chatId, {
          role: 'assistant',
          content: data.reply || data.error || 'No response.',
          meta: {
            ...buildMeta(data.receipts, data.payer, data.voteRequest, data.voteCandidates, undefined, undefined, data.voteProposal, data.orderRequest, data.guardrails, data.txRequest, data.workingContext, data.txChain, data.clarify, data.connectWallet, userMsg, data.portfolio, data.buildPath, data.jobId, data.guardianPolicyId, data.jobToken, data.nfts, data.nftMarket, data.dcaArm, data.spotGuardArm, data.guardWarnings, data.builtBy, data.signInGate, userMsg),
            ...(echoed.length ? { addedApps: echoed } : {}),
            // The connect door's own words when the route names them ("Sign
            // in to see your wallet" on an own-wallet read).
            ...(data.connectWallet === true && typeof data.connectLabel === 'string' && data.connectLabel ? { connectLabel: data.connectLabel.slice(0, 60) } : {}),
            // "Buy more answers" (lib/core-actions/answers): the pack and how
            // it can be paid, drawn as BuyAnswersCard under the reply. Kept
            // only in the card's own shape.
            ...(buyAnswersOf(data) ? { buyAnswers: buyAnswersOf(data) } : {}),
          },
        })
        // A reply that only said "connect your wallet" answered nothing —
        // the guest allowance is for answers, not for doors (QA O-3).
        if (guestTrialTurn && data.connectWallet === true) refundGuestTurn()
        // A standing intent was born this turn (job / DCA schedule / guardian
        // policy): the JobCard renders inline, AND the drawer turns to Jobs so
        // the new running work shows beside it. Beside the apps page the rail
        // stays where it is (noteJobBorn).
        if (!embedded && (typeof data.jobId === 'string' || typeof data.guardianPolicyId === 'string')) {
          noteJobBorn()
        }
        // The route answered a chart ask (only reachable when the client
        // intercept above didn't claim it) — open the same overlay.
        const chartSym = (data as { chart?: { symbol?: unknown } }).chart?.symbol
        if (typeof chartSym === 'string') setChartDetail({ symbol: chartSym })
        reportEmbedTurn(userMsg, data as Record<string, unknown>)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      addMessage(chatId, {
        role: 'assistant',
        content: /rejected|denied|User rejected/i.test(msg)
          ? '🚫 Payment signature rejected — nothing was charged.'
          : turnFailedReply(msg),
      })
      reportEmbedTurn(userMsg, null, msg || 'request failed')
    } finally {
      setLoading(false)
      setStatus(null)
    }
  }

  // ── Turn telemetry (keyed embeds + first-party money flow) ───────────────
  // One compact beacon per turn → /api/embed/telemetry, so the owner
  // dashboard can render asks → outcomes → transactions and detect dead-end
  // sessions. Classified from exactly what the UI received; fire-and-forget.
  // First-party chat (yeetful.com itself, no embed key) reports ONLY its
  // value-bearing outcomes (tx-built / signed) — no prompt ever leaves the
  // client on that lane — so "money moved" counts the whole product.
  const chainLabel = (id: unknown): string | undefined => {
    const n = typeof id === 'string' ? parseInt(id, 16) || Number(id) : typeof id === 'number' ? id : NaN
    if (Number.isNaN(n)) return undefined
    // The registry is the single source (lib/chains) — the hand-written map
    // it replaced had no Robinhood Chain, the chain most job steps sign on.
    return chainById(n)?.key ?? { 100: 'gnosis' }[n] ?? String(n)
  }
  // The guardrail layer prices every transaction it builds (policy caps are
  // USD) — that notional rides the beacon as valueUsd.
  const guardrailUsdOf = (source: unknown): number | undefined => {
    const v = (source as { guardrails?: { valueUsd?: unknown } } | null | undefined)?.guardrails?.valueUsd
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
  }
  // Which layer built the artifact (native-* | planner | manual) — read from
  // the chat response on tx-built, from the persisted msg.meta on signed, so
  // the dashboard's per-layer built → signed breakdown pairs both ends.
  const buildPathOf = (source: unknown): string | undefined => {
    const v = (source as { buildPath?: unknown } | null | undefined)?.buildPath
    return typeof v === 'string' && v ? v : undefined
  }
  // The fee tier the ARTIFACT actually carried (C2b: 20 organic / 50 link) —
  // the ONE shared reader (lib/fees.feeBpsOfArtifact), also used by JobCard
  // so job-step beacons price like one-shots.
  const feeBpsOf = feeBpsOfArtifact
  // One session id per first-party mount — same role embedSession plays for embeds.
  const [chatSession] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `s-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
  )
  const postEmbedTelemetry = (payload: Record<string, unknown>) => {
    // The signing wallet rides every beacon — it keys first-touch lifetime
    // referral earnings (HANDOFF-yeetcall-gtm C2) server-side.
    const body = embedded
      ? embedKey && embedSession
        ? { key: embedKey, sessionId: embedSession, page: embedOrigin, walletAddress: address, ...payload }
        : null // keyless third-party embeds record nothing
      : payload.outcome === 'tx-built' || payload.outcome === 'signed'
        ? {
            firstParty: true,
            sessionId: chatSession,
            page: typeof window !== 'undefined' ? window.location.href : undefined,
            intentLinkSlug,
            walletAddress: address,
            ...payload,
            prompt: undefined,
            detail: undefined,
          }
        : null // first-party lane carries value-bearing outcomes only
    if (!body) return
    void fetch('/api/embed/telemetry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {})
  }
  const reportEmbedTurn = (prompt: string, data: Record<string, unknown> | null, error?: string) => {
    let outcome = 'answered'
    let artifact: string | undefined
    let chain: string | undefined
    let detail: string | undefined
    if (error || !data) {
      outcome = 'error'
      detail = error?.slice(0, 200)
    } else if (data.jobId) {
      outcome = 'tx-built'
      artifact = 'job'
      chain = 'multi'
    } else if (data.orderRequest) {
      outcome = 'tx-built'
      const isHl = (data.orderRequest as { protocol?: unknown }).protocol === 'hyperliquid'
      artifact = isHl ? 'hl-order' : 'cow-order'
      chain = isHl ? 'hyperliquid' : (chainLabel((data.orderRequest as { chainId?: unknown }).chainId) ?? 'ethereum')
    } else if (data.txChain) {
      outcome = 'tx-built'
      artifact = 'tx-chain'
      // A chain carries no top-level chainId — the steps' txs do.
      const tc = data.txChain as { chainId?: unknown; steps?: Array<{ tx?: { chainId?: unknown } }> }
      chain = chainLabel(tc.chainId ?? tc.steps?.[0]?.tx?.chainId) ?? 'base'
    } else if (data.txRequest) {
      outcome = 'tx-built'
      artifact = 'tx'
      chain = chainLabel((data.txRequest as { chainId?: unknown }).chainId) ?? 'base'
    } else if (data.voteRequest || data.voteProposal) {
      outcome = 'tx-built'
      artifact = 'vote'
    } else if (data.clarify) {
      outcome = 'clarify'
    } else if (data.planGate) {
      outcome = 'credit-gate'
    } else if (typeof data.reply === 'string' && /^(⚡|🚫|⚠️|🪙|🗳️ .*(isn’t|isn't|needs))/u.test(data.reply)) {
      outcome = 'refused'
      detail = (data.reply as string).slice(0, 200)
    } else if (!data.reply && data.error) {
      outcome = 'error'
      detail = String(data.error).slice(0, 200)
    }
    // the host page hears every turn (the fusion hero reacts to these);
    // durable telemetry still requires a key. valueUsd rides along for
    // listeners with their own funnels (intent links) — guardrail-priced.
    onEmbedEvent?.('turn', { outcome, artifact, valueUsd: outcome === 'tx-built' ? guardrailUsdOf(data) : undefined })
    postEmbedTelemetry({
      prompt: prompt.slice(0, 280),
      outcome,
      artifact,
      chain,
      detail,
      valueUsd: outcome === 'tx-built' ? guardrailUsdOf(data) : undefined,
      buildPath: outcome === 'tx-built' ? buildPathOf(data) : undefined,
      // Job-driven turns carry the job id so the server can tag DCA-schedule
      // runs as standing dca-run origin (attended vs standing money-moved).
      jobId: data && typeof data.jobId === 'string' ? data.jobId : undefined,
      // The traded symbols, side-tagged ("buy:ETH") — the only trade detail
      // the first-party lane keeps, so /t/<symbol> can paint the fill.
      symbols: outcome === 'tx-built' ? fillSymbolsOf({ ask: prompt, meta: data, artifact }) : undefined,
    })
  }
  // The user ask a rendered assistant message answered — the sentence
  // fillSymbolsOf reads on the signed beacon (it never leaves the client).
  const askBefore = (index: number): string | null => {
    const list = currentChat?.messages ?? []
    for (let j = index - 1; j >= 0; j--) if (list[j]?.role === 'user') return list[j].content
    return null
  }
  const reportEmbedSigned = (info: { artifact: string; chain?: string; chainId?: number; txUrl?: string; detail?: string; valueUsd?: number; buildPath?: string; feeBps?: number; jobId?: string; symbols?: string[] }) => {
    // txUrl + chainId ride the turn event so /i's signed beacon can carry
    // the tx hash for on-chain receipt verification (2026-09-01).
    // A first-party host (the /t order ticket) also hears which venue built
    // it and the side-tagged symbols, so it can paint the fill on its chart
    // before the fills read catches up. The embed's host contract is unchanged.
    onEmbedEvent?.('turn', { outcome: 'signed', artifact: info.artifact, valueUsd: info.valueUsd, txUrl: info.txUrl, chainId: info.chainId, ...(embedded ? {} : { buildPath: info.buildPath, symbols: info.symbols }) })
    postEmbedTelemetry({ outcome: 'signed', ...info })
    // The keep-it moment reads this (lib/first-run → ChatSignInGate).
    noteSignedReceipt({ artifact: info.artifact, valueUsd: info.valueUsd, txUrl: info.txUrl })
  }

  // ── Connect-wallet-to-continue (transactional ask, no wallet) ───────────
  // The server flags connectWallet on swap/vote asks that arrived without a
  // wallet. The button below the reply connects one — the host-page bridge
  // when this is an embed with a bridged provider, else the RainbowKit
  // modal — and the original ask re-runs the moment an address lands.
  const { openConnectModal, connectModalOpen } = useConnectModal()
  const { connectAsync: connectForTx, connectors: txConnectors } = useConnect()
  const hostBridge = useSyncExternalStore(subscribeHostWallet, getHostWalletState, getHostWalletServerState)
  const [pendingConnectAsk, setPendingConnectAsk] = useState<string | null>(null)
  // A native build reads balances + live quotes on-chain and a funding scan
  // walks five chains — 10–12s of "Thinking…" on a money surface reads as
  // stuck (MOBILE finding 11 on /i). After SLOW_TURN_MS the row says what
  // is taking the time; the server's own status (routing/payments) wins.
  const [slowTurn, setSlowTurn] = useState(false)
  useEffect(() => {
    if (!loading) {
      setSlowTurn(false)
      return
    }
    const t = window.setTimeout(() => setSlowTurn(true), SLOW_TURN_MS)
    return () => window.clearTimeout(t)
  }, [loading])
  // The way back: the gate used to read "Connecting…" forever once pressed
  // unless an address landed (door dismissed, wallet not installed, request
  // rejected — QA O-4, reproduced live). lib/wallet-reconnect decides when
  // nothing is still trying; a short grace covers door→list handoff.
  const [connectDoorOpen, setConnectDoorOpen] = useState(false)
  const [connectMissed, setConnectMissed] = useState(false)
  // A walletless guest out of free asks pressed send on a surface with no
  // sign-in gate (see the guest trial lane in handleSend).
  const [guestWall, setGuestWall] = useState(false)
  useEffect(() => {
    if (guestWall && (effectiveAddress || sessionStatus === 'authed')) setGuestWall(false)
  }, [guestWall, effectiveAddress, sessionStatus])
  const [handshakeInFlight, setHandshakeInFlight] = useState(false)
  useEffect(() => {
    const released = connectAskReleased({
      pending: pendingConnectAsk !== null,
      hasAddress: !!effectiveAddress,
      doorOpen: connectDoorOpen,
      listOpen: !!connectModalOpen,
      walletStatus,
      storedConnection: hasStoredWalletConnection(typeof window === 'undefined' ? null : window.localStorage),
      handshakeInFlight,
    })
    if (!released) return
    const t = window.setTimeout(() => {
      setPendingConnectAsk(null)
      setConnectMissed(true)
    }, CONNECT_ASK_RELEASE_GRACE_MS)
    return () => window.clearTimeout(t)
  }, [pendingConnectAsk, effectiveAddress, connectDoorOpen, connectModalOpen, walletStatus, handshakeInFlight])
  const connectForAsk = (ask: string) => {
    setPendingConnectAsk(ask)
    const hostConnector = txConnectors.find((c) => c.id === HOST_WALLET_CONNECTOR_ID)
    if (embedded && hostBridge.available && hostConnector) {
      setHandshakeInFlight(true)
      connectForTx({ connector: hostConnector })
        .catch(() => {
          setPendingConnectAsk(null)
          setConnectMissed(true)
        })
        .finally(() => setHandshakeInFlight(false))
    } else if (openConnectModal) {
      openConnectModal()
    }
  }
  const connectAskConsumed = useRef(new Set<string>())
  useEffect(() => {
    if (!pendingConnectAsk || !effectiveAddress) return
    const ask = pendingConnectAsk
    setPendingConnectAsk(null)
    const last = currentChat?.messages[currentChat.messages.length - 1]
    if (last) connectAskConsumed.current.add(last.id)
    void handleSend(ask)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingConnectAsk, effectiveAddress])
  // The address can also land WITHOUT the button: a returning visitor's
  // wallet reconnects ~4s after load, and an example chip tapped before that
  // ran as a guest — the reply said "connect your wallet" while the banner
  // said "Wallet connected", the button hid, and the ask was stranded (squad
  // gtm 2026-09-08, live). Same for the nav's sign-in door. A FRESH
  // connect-wallet reply at the end of the thread re-runs its ask once the
  // address is here (lib/wallet-reconnect decides; once per reply).
  useEffect(() => {
    // Every surface, the embed included: the SERVER decides what may re-run.
    // On link/embed origin a connect-wallet reply for an outbound ask (a send
    // to an address, an ENS name, a token typed as 0x…, an NFT sale) carries
    // no `connectAsk` at all (§E5 fenceConnectAsk, one choke point), and a
    // raw-address token refuses by name there — so a host-injected
    // `prompt send:true` can only re-fire what it could already have sent to
    // a connected wallet, and every build still needs that wallet's signature.
    // Before E5 this was fenced `!embedded`; the embed stranger then met
    // "connect your wallet" → connected → nothing happened → retyped the ask
    // (measured: click 3 of 3 was a retype, squad gtm 2026-09-08 round 3).
    if (pendingConnectAsk !== null || !currentChat) return
    const last = currentChat.messages[currentChat.messages.length - 1] ?? null
    if (!last || connectAskConsumed.current.has(last.id)) return
    const ask = shouldRerunConnectAsk({ last, hasAddress: !!effectiveAddress, loading, now: Date.now() })
    if (!ask) return
    connectAskConsumed.current.add(last.id)
    void handleSend(ask)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveAddress, currentChat?.messages.length, loading, pendingConnectAsk])

  // The SIGN-IN gate's way back (lib/sign-in-gate): a standing-state mutation
  // from a connected-but-unsigned wallet answers the gate, the door under the
  // reply signs in, and the held ask re-runs by itself the moment the session
  // owns this wallet — whichever lane brought it (the door here, the nav's,
  // another tab, a Google lane that reloaded the page). Once per reply. The
  // server re-checks ownership on the new turn, so this can only re-run what
  // the gate was already asking for.
  const signInAskConsumed = useRef(new Set<string>())
  useEffect(() => {
    if (!currentChat) return
    const last = currentChat.messages[currentChat.messages.length - 1] ?? null
    if (!last || signInAskConsumed.current.has(last.id)) return
    const ask = shouldRerunSignInAsk({ last, sessionAddress, walletAddress: effectiveAddress, loading, now: Date.now() })
    if (!ask) return
    signInAskConsumed.current.add(last.id)
    void handleSend(ask)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionAddress, effectiveAddress, currentChat?.messages.length, loading])

  // Host-injected prompt (embed `prompt` message): prefill or send. Keyed on
  // `at` so the same text can be injected twice.
  const lastInjectedAt = useRef(0)
  useEffect(() => {
    if (!injectedPrompt || injectedPrompt.at === lastInjectedAt.current) return
    lastInjectedAt.current = injectedPrompt.at
    // A first-party injection is a chip: a /t order, the ask door, an /i
    // link's ask. The embed's host prompt runs on the host's own set.
    if (injectedPrompt.send) {
      if (embedded) void handleSend(injectedPrompt.text)
      else sendChip(injectedPrompt.text, injectedPrompt.mcps ?? [])
    } else parkAsk(injectedPrompt.text)
  }, [injectedPrompt]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Auto-Router: POST the streaming endpoint, buffer each trace event into the
   *  store (the engine window renders them live), and return the final reply. */
  const runAutoRouter = async (
    chatId: string,
    userMsg: string,
    history: { role: string; content: string }[],
    workingContext?: WorkingContext,
  ): Promise<
    | { kind: 'reply'; content: string; receipts?: unknown; payer?: string; voteRequest?: unknown; voteProposal?: unknown; routeReport?: unknown; routerTrace?: unknown; orderRequest?: unknown; txRequest?: unknown; txChain?: unknown; clarify?: unknown; workingContext?: unknown; portfolio?: unknown; buildPath?: unknown; jobId?: unknown; jobToken?: unknown; guardianPolicyId?: unknown; dcaArm?: unknown; spotGuardArm?: unknown; guardWarnings?: unknown; builtBy?: unknown }
    | { kind: 'plan'; data: { plan: unknown; payments: PaymentToSign[]; listedOnly: unknown; notes?: unknown; turnId?: unknown; capabilities?: unknown; message?: unknown; ticket?: unknown } }
  > => {
    clearRouterTrace()
    setEngineWindowOpen(true) // show the engine working as soon as a turn starts
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: userMsg,
        chatId,
        autoRouter: true,
        history,
        workingContext,
        // Wallet connected → the engine streams its routing, then hands the
        // data + answer payments back for the wallet to sign (B5).
        walletAddress: effectiveAddress,
        selectedChainId,
        embedKey,
        embedOrigin,
        intentLinkSlug, // /i-originated turns price spot flow at the link tier (C2b)
      }),
    })
    if (!res.body) {
      const data = await res.json().catch(() => ({}))
      return { kind: 'reply', content: data.reply || data.error || 'No response.', receipts: data.receipts, payer: data.payer }
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let reply: { kind: 'reply'; content: string; receipts?: unknown; payer?: string; voteRequest?: unknown; voteProposal?: unknown; routeReport?: unknown; routerTrace?: unknown; orderRequest?: unknown; txRequest?: unknown; txChain?: unknown; clarify?: unknown; workingContext?: unknown; portfolio?: unknown; buildPath?: unknown; jobId?: unknown; jobToken?: unknown; guardianPolicyId?: unknown; dcaArm?: unknown; spotGuardArm?: unknown; guardWarnings?: unknown; builtBy?: unknown } | null = null
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const parts = buf.split('\n\n')
      buf = parts.pop() ?? '' // keep the trailing partial frame for the next read
      for (const part of parts) {
        const line = part.trim()
        if (!line.startsWith('data:')) continue
        let event: { type: string; [k: string]: unknown }
        try {
          event = JSON.parse(line.slice(5).trim())
        } catch {
          continue
        }
        if (event.type === 'plan') {
          // Wallet mode: routing is done; the wallet signs the payments next
          // (handed to the existing confirm → execute flow).
          return {
            kind: 'plan',
            data: {
              plan: event.plan,
              payments: (event.payments as PaymentToSign[]) ?? [],
              listedOnly: event.listedOnly ?? [],
              notes: event.notes,
              turnId: event.turnId, // group the execute-phase receipts with this plan in the live feed
              message: event.message, // the message the plan was written for
              ticket: event.ticket, // the server runs only a plan it vouches for (lib/plan-ticket)
            },
          }
        } else if (event.type === 'reply') {
          reply = {
            kind: 'reply',
            content: String(event.content ?? 'No response.'),
            receipts: event.receipts,
            payer: typeof event.payer === 'string' ? event.payer : undefined,
            voteRequest: event.voteRequest,
            voteProposal: event.voteProposal,
            routeReport: event.routeReport,
            routerTrace: event.trace,
            orderRequest: event.orderRequest,
            txRequest: event.txRequest,
            txChain: event.txChain,
            clarify: event.clarify,
            workingContext: event.workingContext,
            portfolio: event.portfolio,
            buildPath: event.buildPath,
            jobId: event.jobId,
            jobToken: event.jobToken,
            guardianPolicyId: event.guardianPolicyId,
            guardWarnings: event.guardWarnings,
            builtBy: event.builtBy,
            dcaArm: event.dcaArm,
            spotGuardArm: event.spotGuardArm,
          }
        } else if (event.type === 'error') {
          const message = typeof event.message === 'string' ? event.message : 'Auto-router failed'
          pushRouterTrace({ type: 'error', message }) // show it in the engine window too
          throw new Error(message)
        } else if (event.type !== 'done') {
          pushRouterTrace(event as RouterTraceEvent)
        }
      }
    }
    return reply ?? { kind: 'reply', content: 'No response.' }
  }

  /** Sign each x402 payment with the connected wallet, then run the calls. */
  const payWithWalletThenAnswer = async (
    userMsg: string,
    data: { plan: unknown; payments: PaymentToSign[]; listedOnly: unknown; notes?: unknown; turnId?: unknown; capabilities?: unknown; message?: unknown; ticket?: unknown },
    history: { role: string; content: string }[] = [],
    workingContext?: WorkingContext,
  ): Promise<{ reply: string; receipts?: unknown[]; payer?: string; portfolio?: unknown }> => {
    const signatures: Record<string, string> = {}
    let i = 0
    for (const p of data.payments) {
      i += 1
      setStatus(`Sign payment ${i}/${data.payments.length} in your wallet — ${p.name} ($${typeof p.amountUsd === 'number' ? p.amountUsd.toFixed(p.amountUsd > 0 && p.amountUsd < 0.01 ? 4 : 2) : p.priceUsd})`)
      // The EIP-3009 domain carries the payment chain — MetaMask refuses
      // typed data whose domain.chainId isn't the wallet's ACTIVE chain (the
      // 2026-08-17 HL finding, same class), so align the wallet first.
      // Best-effort: a wallet that can't switch still gets the prompt.
      await switchChainAsync({ chainId: p.signing.domain.chainId }).catch(() => {})
      signatures[p.id] = await signTypedDataAsync({
        domain: p.signing.domain,
        types: p.signing.types,
        primaryType: p.signing.primaryType,
        message: {
          from: p.signing.message.from,
          to: p.signing.message.to,
          value: BigInt(p.signing.message.value),
          validAfter: BigInt(p.signing.message.validAfter),
          validBefore: BigInt(p.signing.message.validBefore),
          nonce: p.signing.message.nonce,
        },
      })
    }

    setStatus('Settling payments and fetching results…')
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phase: 'execute',
        // The message phase 1 planned for, and its ticket: the server runs
        // only the plan it wrote (lib/plan-ticket).
        message: typeof data.message === 'string' ? data.message : userMsg,
        ticket: data.ticket,
        plan: data.plan,
        signatures,
        listedOnly: data.listedOnly,
        notes: data.notes, // plan-time diagnostics, echoed into the final reply
        capabilities: data.capabilities, // connected-agent summary → grounds meta-questions in phase 2
        turnId: data.turnId, // groups the settlements with the plan in the live feed
        history,
        workingContext,
        // Answer-prompt context ("my address") — the server falls back to the
        // SIWE session when absent; the plan phase already validated this shape.
        walletAddress: effectiveAddress,
        selectedChainId,
      }),
    })
    const out = await res.json()
    return {
      reply: out.reply || out.error || 'No response.',
      receipts: Array.isArray(out.receipts) ? out.receipts : undefined,
      payer: typeof out.payer === 'string' ? out.payer : undefined,
      portfolio: out.portfolio,
    }
  }

  /** User confirmed the amount → pop the wallet, sign, run the calls. */
  const confirmPayment = async () => {
    if (!pendingPayment) return
    const { userMsg, chatId, data, history, workingContext } = pendingPayment
    setPendingPayment(null)
    setLoading(true)
    try {
      const out = await payWithWalletThenAnswer(userMsg, data, history, workingContext)
      trackPaidReceipts(out.receipts)
      addMessage(chatId, {
        role: 'assistant',
        content: out.reply,
        // voteRequest is produced by the burner path; wallet mode has none yet.
        meta: buildMeta(out.receipts, out.payer, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, out.portfolio),
      })
      reportEmbedTurn(userMsg, { reply: out.reply })
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      addMessage(chatId, {
        role: 'assistant',
        content: /rejected|denied|User rejected/i.test(msg)
          ? '🚫 Payment signature rejected — nothing was charged.'
          : turnFailedReply(msg),
      })
    } finally {
      setLoading(false)
      setStatus(null)
    }
  }

  const cancelPayment = () => {
    if (!pendingPayment) return
    addMessage(pendingPayment.chatId, { role: 'assistant', content: '🚫 Payment cancelled — nothing was charged.' })
    setPendingPayment(null)
  }

  // The composer's send. An ask a page parked here, sent unedited, is still
  // that page's chip and runs with its apps; anything typed is the user's
  // own ask on the user's own set.
  const sendComposer = () => {
    const text = input.trim()
    const parked = parkedAskRef.current
    if (text && text === parked && !loading && !pendingPayment) {
      parkedAskRef.current = null
      setInput('')
      sendChip(text, parkedAppsRef.current)
      return
    }
    if (text && !loading && !pendingPayment) parkedAskRef.current = null
    // A typed money ask lights the first-party apps its sentence needs
    // before it sends (typedAskAppSlugs) — the rail is a record, not a
    // prerequisite. Reads and non-money asks compose nothing and send as
    // before; the embed keeps its host's set.
    if (text && !loading && !pendingPayment && !embedded && typedAskAppSlugs(text).length > 0) {
      setInput('')
      sendChip(text, [], { typed: true })
      return
    }
    void handleSend()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendComposer()
    }
  }

  handleSendRef.current = handleSend

  return (
    <div ref={rootRef} className={cn('relative flex flex-col h-full', firstParty && 'yf-chat')} {...(firstParty ? { 'data-chat-gate-root': '' } : {})}>
      {/* The conversation's top bar on a PHONE (squad mobile-native): the way
          to the chat list, the title over the apps count, chain, share, the
          account door — one 52px row, 44px targets (components/chat/
          ChatPhoneBar). Below lg only; the toolbar under it is the desktop's. */}
      {firstParty && (
        <ChatPhoneBar title={currentChat?.title} appCount={activeServers.length} showAccount={showAppChrome} />
      )}
      {/* Toolbar: the rail reopen chips + view toggle + chain picker. Hidden
          in the embed — EmbedChat renders its own slim header — and in simple
          mode, where IntentRuntime's own header carries the ask. At lg+ only:
          a phone gets ChatPhoneBar above. */}
      {!embedded && !simple && (
      <div className="max-lg:hidden flex-shrink-0 px-3 py-2.5 border-b border-[var(--line)] flex items-center gap-2">
        {/* The home mark (phone-only → /dashboard) retired with this row's
            phone posture (squad mobile-native): the spine's SETTINGS seat
            carries the way to the dashboard on every breakpoint. */}
        {/* NEW + the four reopen chips are GONE from the toolbar on every
            breakpoint — the spine column owns them ≥lg and the bottom bar
            owns them below (the old chip row was the mobile header's
            horizontal-overflow bug: nine flex-shrink-0 items vs 375px). */}
        {besideApps ? (
          <DockScope servers={activeServers} />
        ) : (
        <div className="flex-1 min-w-0 flex items-center">
          {/* Auto Router is DISABLED for now — the toggle is hidden and the
              feature behaves as if it never existed (forced off in the store);
              the wiring is kept for a later revival. The spending-policy switch
              that used to sit beside it is gone for good (retired 2026-10-30). */}
          {autoRouter ? (
            <span className="text-[11px] text-[color:var(--muted-2)] whitespace-nowrap pl-1">
              Sharp routing — Pantessa picks the best MCP for each message
            </span>
          ) : (
            activeServers.length > 0 && (
              // The working-set line is a DOOR, not dead text — it names the
              // agents on duty and opens the set for editing.
              <button
                onClick={() => openRail('mcps')}
                title="Your working set — click to edit"
                className="text-[11px] text-[color:var(--muted-2)] truncate pl-1 text-left hover:text-white transition-colors"
              >
                {/* Desktop only now: a phone names the COUNT on its own top
                    bar ("4 apps", ChatPhoneBar) and opens the APPS screen. */}
                {activeServers.map((s) => cleanServerName(s.name)).join(' · ')}
              </button>
            )
          )}
          </div>
        )}
          {autoRouter && (
            <button
              onClick={() => setEngineWindowOpen(!engineWindowOpen)}
              aria-pressed={engineWindowOpen}
              title={engineWindowOpen ? 'Hide the routing engine' : 'Show the routing engine'}
              className={cn(
                'flex-shrink-0 w-10 h-10 md:w-8 md:h-8 grid place-items-center rounded-lg border transition-colors',
                engineWindowOpen
                  ? 'bg-[var(--surf-2)] border-white/30 text-white'
                  : 'bg-[var(--surf-1)] border-[var(--line)] text-[color:var(--muted)] hover:text-white hover:border-[var(--line-2)]',
              )}
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
          {/* The Chat|App ModeToggle came off the toolbar (nav rethink,
              2026-07-17) — App Mode stays in-tree behind ?mode=app. */}
          {/* PAST CHATS (2026-12-16): the column has no CHATS seat since
              12-10, so the full-width conversation carries the door to the
              history drawer itself. Beside the apps page the dock's header
              has its own (DockControls). */}
          {firstParty && !besideApps && (
            <button
              onClick={() => (historyRailOpen ? setMcpRailOpen(false) : openRail('chats'))}
              aria-pressed={historyRailOpen}
              aria-label="Past chats"
              title={historyRailOpen ? 'Hide your past chats' : 'Past chats'}
              data-chat-history=""
              className={cn(
                'flex-shrink-0 w-10 h-10 md:w-8 md:h-8 grid place-items-center rounded-lg border transition-colors',
                historyRailOpen
                  ? 'bg-[var(--surf-2)] border-white/30 text-white'
                  : 'bg-[var(--surf-1)] border-[var(--line)] text-[color:var(--muted)] hover:text-white hover:border-[var(--line-2)]',
              )}
            >
              <History className="w-4 h-4" />
            </button>
          )}
          {!besideApps && <ChainPicker />}
          {/* Embedding is a desk job — the control stays off the phone
              header (Share keeps its seat everywhere; sharing is mobile). */}
          {!besideApps && (
          <div className="max-lg:hidden flex-shrink-0">
            <EmbedThisChat slugs={activeServers.map((s) => s.slug)} />
          </div>
          )}
          <ShareButton />
          {/* Beside the apps page the account pill lives on the page's row
              (components/apps/AppsPage), so the dock's one-line header keeps
              its room for the names it is scoped to. */}
          {showAppChrome && !besideApps && (
            <div className="flex-shrink-0 pl-1">
              {/* The site's account door (SiteAccount): "Sign in" for a guest
                  — the brochure nav is gone on /chat for everyone, so this seat
                  beside Embed IS the way in — and the consolidated account pill
                  (Dashboard / Wallet details / Sign out) once connected. Chain
                  switching lives in the ChainPicker to the left, so the pill
                  needs no chain chip. Sign-in keeps you in THIS chat: the
                  door names no destination, so it lands on the page you're
                  on, read when you press it (lib/app-entry signInLandingFor). */}
              <SiteAccount />
            </div>
          )}
          {besideApps && <DockControls />}
          {besideApps && <DockShortcut />}
        </div>
      )}
      {/* Past chats, over the dock's thread (renders nothing until its
          header button opens it). */}
      {besideApps && <DockHistory />}

      {/* The rail's job detail card (portaled — renders nothing until a
          jobs-tab row opens it). First-party chat only. */}
      {!embedded && !simple && <JobDetailOverlay />}
      {/* Chart buttons live inside cards that render on EVERY surface
          (embed + /i included), so their overlay mounts ungated — a button
          that no-ops would read as broken. No chrome, no auth inside. */}
      <ChartOverlay onAsk={sendFromOverlay} />
      {/* The mint-in-place modal (portaled) — opened by MintLinkTurn and the
          receipt chip; both gate on !embedded, so it never mounts in embeds. */}
      {!embedded && (
        <MintLinkModal
          open={mintPrefill !== null}
          onClose={() => setMintPrefill(null)}
          initialAsk={mintPrefill?.ask}
          initialMcps={mintPrefill?.mcps}
        />
      )}

      {/* Messages area — or, in App Mode, the structured workspace (panels
          fed by the working set; the input below stays docked as the command
          bar). A command-bar send slides the transcript view over the panels
          (appTranscriptOpen) — same markup, every artifact intact — with a
          pill to flip back. Never in the embed (v2 seam). */}
      <div
        ref={scrollerRef}
        // The ONE scroller of this screen on a phone (lib/phone-shell): the
        // frame never scrolls the document, this does.
        {...(ownsAppScroll ? { [SCROLL_ATTR]: '' } : {})}
        // The guest banner (ChatSignInGate) floats over the bottom of this
        // scroller, and the stick-to-bottom pin lands the newest card exactly
        // there: on 2026-09-08 a connected-not-signed visitor's "Sign & send
        // swap" button sat UNDER "Sign in to keep". Reserve the banner's
        // height while it's up (first-party only; below lg it rides 48px
        // higher over the tab bar — same numbers as EmptyState's pad).
        className={cn(
          // `relative`: the thread is the containing block of everything in
          // it. Without it an absolute descendant whose nearest positioned
          // ancestor sits OUTSIDE the scroller escapes the scroller's clip —
          // ChatLoader's sr-only line did, at its static position deep in the
          // thread, and grew the DOCUMENT to 1299px at 812 (squad
          // mobile-native, F1): a document that scrolls is exactly what
          // collapses Safari's toolbar and floats the tab bar.
          'relative flex-1 overflow-y-auto px-4 py-6',
          // lg+ only: below lg the banner is in flow above the composer.
          !embedded && !simple && sessionStatus === 'guest' && 'lg:pb-32',
        )}
      >
        {/* Inner thread wrapper: the stick-to-bottom ResizeObserver watches
            THIS element — content growth (splash scans resolving, replies
            streaming) re-pins the scroll, which the container itself can't
            report. min-h-full + flex-col so centered empty states (flex-1 /
            h-full children) still fill the viewport. */}
        <div ref={threadRef} className="min-h-full flex flex-col space-y-4">
        {/* The arrival moment: the ask tapped on /markets, shown while it
            waits for the wallet + directory to settle and once it has been
            sent, so the composer firing by itself reads as the handoff it
            is. Mounted only when an intent was TAKEN on this mount, which
            can only happen on the first-party /chat surface. */}
        {arrival && <ArrivalBanner intent={arrival} phase={arrivalPhase} onDismiss={arrivalPhase === 'holding' ? dropArrival : undefined} />}
        {/* The LINKS destination: the public /links page rendered as the
            main screen (board on top, mint composer in place) — the spine's
            LINKS tab is a real place, not just a drawer. Branch INSIDE the
            thread wrapper so the stick-to-bottom ResizeObserver keeps
            observing one node across view flips (hasThreadRef gates it off
            while the board is up). The docked composer below stays live; a
            send flips the main screen back to the conversation. */}
        {linksMode ? (
          <LinksWorkspace />
        ) : (
          <>
        {appMode && appTranscriptOpen && (
          <div className="sticky top-0 z-10 flex justify-center">
            <button
              type="button"
              onClick={() => setAppTranscriptOpen(false)}
              className="rounded-full border border-[var(--line)] bg-[var(--surf-1)] px-3 py-1 text-[11px] text-[color:var(--muted)] shadow-sm transition-colors hover:border-[var(--line-2)] hover:text-white"
            >
              ↓ Back to workspace
            </button>
          </div>
        )}
        {appMode && !appTranscriptOpen ? (
          <>
            {(currentChat?.messages.length ?? 0) > 0 && (
              <div className="sticky top-0 z-10 flex justify-center">
                <button
                  type="button"
                  onClick={() => setAppTranscriptOpen(true)}
                  className="rounded-full border border-[var(--line)] bg-[var(--surf-1)] px-3 py-1 text-[11px] text-[color:var(--muted)] shadow-sm transition-colors hover:border-[var(--line-2)] hover:text-white"
                >
                  ↑ Transcript · {currentChat!.messages.length}
                </button>
              </div>
            )}
            <AppModeWorkspace address={effectiveAddress} onPick={pickExample} />
          </>
        ) : (
          <>
            {/* Boot splash batches (anchor 0) render at this SAME tree slot on
                both the empty surface and the conversation — the first send
                must not move them in the tree: a remount re-runs every card's
                scan, and the collapsing-then-regrowing cards yank ~1000px of
                layout out from under the just-sent message (the "glitchy
                scroll" report). Mid-conversation batches (anchor > 0) still
                render inline with their message below. */}
            {!besideApps && (splashEligible || splashBatches.length > 0) && (
              <>
                {/* The batch effect hasn't committed yet (first paint after
                    connect / chat-load) — hold with the loader, same as a
                    batch's own in-flight scan. */}
                {splashBatches.length === 0 &&
                  (!currentChat || currentChat.messages.length === 0) && <ChatLoader inline />}
                {splashBatches
                  .filter((b) => b.anchor === 0)
                  .map((b) =>
                    renderSplashBatch(b, {
                      chrome: b.id === splashChromeBatchId,
                      hint:
                        (!currentChat || currentChat.messages.length === 0) &&
                        b.id === splashChromeBatchId,
                    }),
                  )}
              </>
            )}
            {!currentChat || currentChat.messages.length === 0 ? (
              besideApps ? (
                // Beside the apps page the dashboard is the page: the dock's
                // empty state says what the chat is for and offers the open
                // apps' own asks.
                <DockEmpty count={activeServers.length} onPick={runExample} phone={isNarrow} />
              ) : splashEligible || splashBatches.length > 0 ? (
                splashSettledEmpty ? (
                  <EmptyState activeCount={activeServers.length} autoRouter={autoRouter} onPick={runExample} showLinksHint={!embedded && !simple} guestBannerPad={!embedded && !simple && sessionStatus === 'guest'} />
                ) : null
              ) : bootHolding ? (
                // Wallet auto-reconnect / store hydration in flight: the splash may
                // be about to take over — hold with the loader instead of flashing
                // the guest empty state and swapping a beat later.
                <ChatLoader inline />
              ) : simple ? (
                // Simple mode: the link's ask auto-runs the moment it lands (or
                // sits prefilled in the composer for transfer-shaped asks), so an
                // example gallery here is noise — hold the surface clean.
                null
              ) : (
                <EmptyState activeCount={activeServers.length} autoRouter={autoRouter} onPick={runExample} showLinksHint={!embedded && !simple} guestBannerPad={!embedded && !simple && sessionStatus === 'guest'} />
              )
            ) : (
          <>
            <AnimatePresence initial={false}>
              {currentChat.messages.map((msg, i) => (
                <Fragment key={msg.id}>
                {/* Splash batches anchored at this point in the conversation —
                    an MCP added mid-conversation slots in right where it
                    joined (anchor-0 boot cards render above, outside this
                    map, so they survive the 0→1 message transition). */}
                {splashBatches
                  .filter((b) => b.anchor === i && b.anchor > 0)
                  .map((b) => renderSplashBatch(b, { chrome: false, hint: false }))}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className={cn(
                    'flex gap-3',
                    msg.role === 'user' ? 'flex-row-reverse' : 'flex-row',
                    // Phones: stack the responder marks ABOVE the reply so the
                    // copy owns the full column. Side-by-side, the avatar + gap
                    // ate ~44px of a 375px screen and wrapped every reply into a
                    // narrow ribbon (Nate, mobile /i). Assistant turns only — the
                    // user's own short bubble reads fine right-aligned.
                    msg.role === 'assistant' && 'max-sm:flex-col max-sm:gap-2',
                  )}
                >
                  {/* Avatar — assistant turns show the MCP(s) that answered,
                      resolved from the turn's receipts (falling back to the
                      active working set on pure-inference turns, so talking TO
                      an agent always shows its mark). A multi-MCP turn keeps
                      the coin treatment but overlaps only the circle EDGES
                      (-ml-1.5 + the 2px ring = 8px intrusion, exactly the
                      margin around a 16px icon in a 32px coin) — every mark
                      stays fully legible, never buried under the coin above
                      it. Only a turn with no MCPs anywhere falls back to the
                      robot. */}
                  {(() => {
                    const responders =
                      msg.role === 'assistant' ? respondingServers(msg.meta, servers, activeServers) : []
                    const stack = responders.slice(0, 3)
                    if (msg.role === 'assistant' && stack.length > 1) {
                      return (
                        <div
                          className="flex-shrink-0 flex items-center self-start"
                          title={stack.map((s) => s.name).join(' + ')}
                        >
                          {stack.map((s, i) => (
                            <div
                              key={s.slug}
                              className={cn(
                                'relative w-8 h-8 rounded-full flex items-center justify-center overflow-hidden bg-[var(--surf-2)] border border-[var(--line-2)] ring-2 ring-[var(--bg)]',
                                i > 0 && '-ml-1.5'
                              )}
                              style={{ zIndex: stack.length - i }}
                            >
                              <BrandIcon server={s} size={16} />
                            </div>
                          ))}
                        </div>
                      )
                    }
                    const responder = stack[0] ?? null
                    return (
                      <div
                        title={responder ? responder.name : undefined}
                        data-avatar={msg.role}
                        className={cn(
                          'flex-shrink-0 w-8 h-8 rounded-xl flex items-center justify-center overflow-hidden',
                          msg.role === 'user'
                            ? 'bg-white text-black'
                            : 'bg-[var(--surf-2)] border border-[var(--line)] text-[color:var(--fg)]'
                        )}
                      >
                        {msg.role === 'user' ? (
                          <User className="w-4 h-4" />
                        ) : responder ? (
                          <BrandIcon server={responder} size={18} />
                        ) : (
                          <Bot className="w-4 h-4 text-[color:var(--muted)]" />
                        )}
                      </div>
                    )
                  })()}

                  {/* Bubble */}
                  <div
                    data-bubble={msg.role}
                    className={cn(
                      // min-w-0: as a flex child next to the avatar the bubble
                      // must be allowed to shrink — at 85vw alone it clipped
                      // off-screen on phones (avatar + gap + 85vw > 100vw).
                      'group/bubble relative min-w-0 max-w-[85vw] lg:max-w-[80%] px-4 py-3 rounded-2xl text-sm leading-relaxed',
                      // Stacked on a phone: no avatar sits beside the reply, so
                      // it takes the full column instead of 85vw.
                      msg.role === 'assistant' && 'max-sm:max-w-full',
                      msg.role === 'user'
                        ? 'chat-bubble--user rounded-br-sm'
                        : 'tint-bg-surf-1-70 text-[color:var(--fg)] border border-white/[0.06] rounded-tl-sm'
                    )}
                  >
                    <CopyTurn text={msg.content} dark={msg.role === 'user'} />
                    {/* The mint-a-link affordance stays in simple mode too —
                        a visitor remixing an ask into their OWN link is the
                        viral loop, not workspace chrome. */}
                    {msg.role === 'user' && !embedded && (
                      <MintLinkTurn
                        onMint={() =>
                          setMintPrefill({ ask: msg.content, mcps: activeServers.map((s) => s.slug) })
                        }
                      />
                    )}
                    {msg.role === 'assistant' ? (
                      // /i (simple) leads with the human line and folds the
                      // router/pool detail — the chat + embed print the reply
                      // unchanged (lib/simple-reply.ts; memory intent-link-
                      // simple-mode). Only artifact-bearing replies split.
                      (() => {
                        const split =
                          simple && (txChainOf(msg.meta) || txRequestOf(msg.meta) || orderRequestOf(msg.meta))
                            ? splitSimpleReply(msg.content)
                            : null
                        // The funding-offer turn (a clarify, no artifact yet):
                        // headline + plan first, the holdings folded (2026-09-23,
                        // the META screenshot). /i only; the chat prints the
                        // route's paragraph unchanged.
                        const fund = simple && !split && clarifyRequestOf(msg.meta) ? splitFundingOfferReply(msg.content) : null
                        if (fund) return <SimpleFundingReply split={fund} />
                        return split ? <SimpleArtifactReply split={split} /> : <ChatMarkdown content={msg.content} />
                      })()
                    ) : (
                      <pre className="whitespace-pre-wrap [font-family:var(--font-chat-body)] [overflow-wrap:anywhere]">{msg.content}</pre>
                    )}
                    {msg.role === 'assistant' &&
                      (() => {
                        // Display layer: a portfolio-shaped tool return renders
                        // as a rich card under the reply text (never prose-only).
                        const p = portfolioOf(msg.meta)
                        return p ? <PortfolioCard data={p} /> : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        // The native NFT gallery — the wallet's NFTs drawn under
                        // the reply, each row one tap from a sell or transfer.
                        const g = nftGalleryOf(msg.meta)
                        return g ? <NftGalleryCard data={g} onPick={(prompt) => runExample(prompt)} /> : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        // The native NFT market read — collection floors + a
                        // value estimate, or the live bids, with Sell chips.
                        const m = nftMarketOf(msg.meta)
                        return m ? <NftMarketCard data={m} onPick={(prompt) => runExample(prompt)} /> : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        // "Buy more answers": the pack, the USDC and USDT
                        // buttons and the card checkout. A wallet short of
                        // the token is offered a swap, sent in this thread.
                        const b = buyAnswersOf(msg.meta)
                        return b ? <BuyAnswersCard data={b} onAsk={(ask) => runExample(ask)} /> : null
                      })()}
                    {msg.role === 'assistant' && <MessageReceipts meta={msg.meta} />}
                    {msg.role === 'assistant' && <RouteReport meta={msg.meta} />}
                    {msg.role === 'assistant' &&
                      (() => {
                        const t = (msg.meta as { routerTrace?: unknown } | undefined)?.routerTrace
                        if (!Array.isArray(t) || t.length === 0) return null
                        return (
                          <button
                            onClick={() => {
                              clearRouterTrace()
                              ;(t as RouterTraceEvent[]).forEach((e) => pushRouterTrace(e))
                              setEngineWindowOpen(true)
                            }}
                            className="mt-1 text-[11px] text-[color:var(--muted-2)] hover:text-white mono inline-flex items-center gap-1"
                            title="Re-open this turn's routing in the engine window"
                          >
                            ↻ Replay routing
                          </button>
                        )
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const vote = voteRequestOf(msg.meta)
                        return vote ? <SignVoteButton vote={vote} /> : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const order = orderRequestOf(msg.meta)
                        if (order?.protocol === 'opensea') {
                          return (
                            <SignNftListingButton
                              order={order}
                              onPlaced={(info) => {
                                onEmbedEvent?.('order-signed', info)
                                reportEmbedSigned({
                                  artifact: 'opensea-listing',
                                  chain: String(order.chainId ?? 1),
                                  txUrl: info.explorerUrl ?? undefined,
                                  detail: info.orderUid?.slice(0, 60),
                                  valueUsd: guardrailUsdOf(msg.meta),
                                  buildPath: buildPathOf(msg.meta),
                                  feeBps: feeBpsOf(msg.meta),
                                })
                              }}
                            />
                          )
                        }
                        if (order?.protocol === 'hyperliquid') {
                          return (
                            <SignHlActionButton
                              order={order}
                              onPlaced={(info) => {
                                onEmbedEvent?.('order-signed', info)
                                reportEmbedSigned({
                                  artifact: 'hl-order',
                                  symbols: fillSymbolsOf({ ask: askBefore(i), meta: msg.meta, artifact: 'hl-order' }),
                                  chain: 'hyperliquid',
                                  txUrl: info.explorerUrl,
                                  detail: info.detail?.slice(0, 60),
                                  valueUsd: info.valueUsd ?? guardrailUsdOf(msg.meta),
                                  buildPath: buildPathOf(msg.meta),
                                  feeBps: feeBpsOf(msg.meta),
                                })
                              }}
                            />
                          )
                        }
                        return order ? (
                          <SignOrderButton
                            order={order}
                            // Embed bridge: surface the placed order as an
                            // 'order-signed' event on the host page, and log
                            // the SIGNED outcome to the owner's telemetry.
                            onPlaced={(info) => {
                              onEmbedEvent?.('order-signed', info)
                              reportEmbedSigned({
                                artifact: 'cow-order',
                                symbols: fillSymbolsOf({ ask: askBefore(i), meta: msg.meta, artifact: 'cow-order' }),
                                chain: 'ethereum',
                                txUrl: (info as { explorerUrl?: string }).explorerUrl,
                                detail: (info as { orderUid?: string }).orderUid?.slice(0, 60),
                                valueUsd: guardrailUsdOf(msg.meta),
                                buildPath: buildPathOf(msg.meta),
                                feeBps: feeBpsOf(msg.meta),
                              })
                            }}
                          />
                        ) : null
                      })()}
                    {msg.role === 'assistant' &&
                      typeof (msg.meta as { guardianPolicyId?: unknown } | undefined)?.guardianPolicyId === 'string' && (
                        <GuardianPolicyCard policyId={(msg.meta as { guardianPolicyId: string }).guardianPolicyId} />
                      )}
                    {msg.role === 'assistant' &&
                      (() => {
                        const arm = (msg.meta as { dcaArm?: unknown } | undefined)?.dcaArm
                        return arm && typeof arm === 'object' && typeof (arm as { scheduleId?: unknown }).scheduleId === 'string' ? (
                          <ArmDcaButton offer={arm as import('@/components/ArmDcaButton').DcaArmOfferWire} />
                        ) : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const arm = (msg.meta as { spotGuardArm?: unknown } | undefined)?.spotGuardArm
                        return arm && typeof arm === 'object' && typeof (arm as { policyId?: unknown }).policyId === 'string' ? (
                          <ArmSpotGuardButton offer={arm as import('@/components/ArmSpotGuardButton').SpotGuardArmOfferWire} />
                        ) : null
                      })()}
                    {msg.role === 'assistant' &&
                      typeof (msg.meta as { jobId?: unknown } | undefined)?.jobId === 'string' && (
                        <JobCard
                          jobId={(msg.meta as { jobId: string }).jobId}
                          token={typeof (msg.meta as { jobToken?: unknown }).jobToken === 'string' ? (msg.meta as { jobToken: string }).jobToken : undefined}
                          onStepSigned={(info) => {
                            // Shared fence: the Jobs rail's overlay mounts a
                            // JobCard over this same job, and the beacon is
                            // keyed only by sessionId server-side — a second
                            // report would count the money twice.
                            if (!claimJobStepReport(info)) return
                            // The field mapping lives in lib/job-step-telemetry
                            // so this lane and the rail's keyless one cannot
                            // drift: same chain label, same BUILT path (never
                            // the raw builder id — that lands build_path NULL,
                            // i.e. $0 of creator earnings on a swap that paid).
                            reportEmbedSigned(jobStepSignedInfo(info))
                          }}
                          onSettled={(info) => {
                            // Additive turn outcome (embed contract): a job
                            // reached a terminal state. Hosts that don't know
                            // 'settled' ignore it; /i flips its arc to done.
                            onEmbedEvent?.('turn', { outcome: 'settled', jobId: info.jobId, jobStatus: info.status, valueUsd: info.valueUsd ?? undefined })
                          }}
                        />
                      )}
                    {msg.role === 'assistant' &&
                      (() => {
                        const builtTx = txRequestOf(msg.meta)
                        // §E5: the transfer guard's full-address disclosure
                        // ("N USDC LEAVES your wallet to 0x…") finally has a
                        // renderer — the one line that prints the recipient
                        // IN FULL, right above the button that sends it.
                        // §E5/§E6: every warn-level guardrail note — the
                        // transfer guard's full-address "LEAVES your wallet
                        // to 0x…" line, a self-signed cap pass — printed
                        // right above the button that sends it.
                        const warnLines = builtTx ? guardWarnLines((msg.meta as { guardrails?: unknown } | undefined)?.guardrails) : []
                        const external = builtTx ? externalBuildOf(msg.meta) : null
                        // Cross-chain swaps carry their privacy state on the
                        // card: the Private switch re-asks through the chat's
                        // own amend grammar (one path for a press and a typed ask).
                        const privacy = builtTx ? swapPrivacyOf(msg.meta) : null
                        // A cross-chain swap is ONE signature and then the
                        // venue's work: the deposit confirming is the start,
                        // not the end (lib/xchain-settlement). Once the
                        // deposit is signed the card watches check_status and
                        // prints what the venue actually did.
                        const xdep = builtTx ? xchainDepositOf(msg.meta) : null
                        const xsigned = xdep ? signedTxsOf(msg.meta) : []
                        return builtTx ? (
                          <div data-tx-card>
                            {external && <ExternalBuildNotice builtBy={external.builtBy} warnings={external.warnings} txs={[builtTx as { to?: string; value?: string; data?: string; chainId?: number }]} />}
                            {privacy && (
                              <PrivateSwapToggle
                                privacy={privacy}
                                live={i === currentChat.messages.length - 1}
                                disabled={loading}
                                onSend={(ask) => sendChip(ask)}
                              />
                            )}
                            {warnLines.map((line, i) => (
                              <p key={i} className="mb-2 text-[12px] leading-snug text-amber-400 [overflow-wrap:anywhere]" data-recipient-check={/LEAVES your wallet/.test(line) ? 'recipient' : 'warn'}>
                                {line}
                              </p>
                            ))}
                          <SendTxButton
                            tx={builtTx}
                            onConfirmed={(hash) => {
                              const chainId = builtTx.chainId ?? 8453
                              // Explorer base from the chain registry (the single
                              // source of truth) so Robinhood/Arbitrum/etc. link to
                              // the right explorer, not a basescan fallback.
                              const explorer = chainById(chainId)?.explorerTx ?? 'https://basescan.org/tx/'
                              reportEmbedSigned({ artifact: 'tx', chain: chainLabel(chainId), chainId, txUrl: `${explorer}${hash}`, valueUsd: guardrailUsdOf(msg.meta), buildPath: buildPathOf(msg.meta), feeBps: feeBpsOf(msg.meta), symbols: fillSymbolsOf({ ask: askBefore(i), meta: msg.meta, artifact: 'tx' }) })
                              // Durable signing log → the message's DB meta
                              // (the /p share page renders it with explorer links).
                              if (currentChatId) recordSignedTxs(currentChatId, msg.id, [{ hash, chainId, title: builtTx.action ?? 'transaction' }])
                            }}
                          />
                          {xdep && xsigned.length > 0 && (
                            <XchainSettlement
                              dep={xdep}
                              signedHashes={xsigned.map((t) => t.hash)}
                              initial={settlementOf(msg.meta)}
                              onOutcome={(outcome) => {
                                if (currentChatId) recordSettlement(currentChatId, msg.id, outcome)
                                if (outcome.status === 'refunded' || outcome.status === 'failed') {
                                  // The money moved and came home: a queue row
                                  // of its own, so a refund is never something
                                  // only one browser ever saw.
                                  reportWalletRefusal({
                                    kind: REFUNDED_KIND,
                                    wallet: address ?? null,
                                    artifact: 'tx',
                                    ask: askBefore(i) || (builtTx.action ?? 'cross-chain swap'),
                                    detail: settlementDetailLine(outcome, xdep),
                                    buildPath: buildPathOf(msg.meta),
                                    valueUsd: guardrailUsdOf(msg.meta),
                                    chainId: builtTx.chainId,
                                  })
                                }
                              }}
                            />
                          )}
                          </div>
                        ) : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const chain = txChainOf(msg.meta)
                        const externalChain = chain ? externalBuildOf(msg.meta) : null
                        return chain ? (
                          <div data-tx-chain-card>
                          {externalChain && <ExternalBuildNotice builtBy={externalChain.builtBy} warnings={externalChain.warnings} txs={chain.steps.map((st) => st.tx as { to?: string; value?: string; data?: string; chainId?: number })} />}
                          <SendTxChain
                            chain={chain}
                            manualSteps={!!externalChain}
                            // The message's durable signed record: a card
                            // re-rendered after a reload paints a finished
                            // chain finished and never re-offers it
                            // (lib/sign-round-trip chainResumePlan).
                            completed={signedTxsOf(msg.meta)}
                            // The chain's money moves when its FINAL step (the
                            // swap, not the approve) confirms — that's the
                            // signed event for the money-flow metric.
                            onCompleted={({ hash, chainId, txs }) => {
                              const explorer = chainById(chainId)?.explorerTx ?? 'https://basescan.org/tx/'
                              reportEmbedSigned({
                                artifact: 'tx-chain',
                                symbols: fillSymbolsOf({ ask: askBefore(i), meta: msg.meta, artifact: 'tx-chain' }),
                                chain: chainLabel(chainId),
                                chainId,
                                txUrl: `${explorer}${hash}`,
                                valueUsd: guardrailUsdOf(msg.meta),
                                buildPath: buildPathOf(msg.meta),
                                feeBps: feeBpsOf(msg.meta),
                              })
                              // Every confirmed step (approve AND swap AND fee)
                              // → durable meta.signed for the share page's log.
                              if (currentChatId) recordSignedTxs(currentChatId, msg.id, txs)
                            }}
                          />
                          </div>
                        ) : null
                      })()}
                    {/* One-tap receipt share, the moment a signed turn settles
                        (store merges meta.signed locally; the sign buttons above
                        already show the hashes — this row is the share, not a
                        second log). Needs the persisted row id to snapshot from. */}
                    {/* A cross-chain turn may only claim this once the VENUE
                        says SUCCESS (lib/xchain-settlement claimsSettled) —
                        the deposit's own confirmation proved a transfer, not
                        a swap. A refund renders its own line above instead,
                        and never offers a receipt that says money moved. */}
                    {/* A connect-only wallet's thread has no row yet, so there
                        is no receipt to mint: offer the one signature that
                        keeps the chat, after which this row becomes the real
                        share (GTM share lane; "sign in to keep"). */}
                    {msg.role === 'assistant' &&
                      signedTxsOf(msg.meta).length > 0 &&
                      claimsSettled(msg.meta) &&
                      !msg.dbId &&
                      !embedded && (
                        <div className="mt-2 pt-1.5 border-t border-[var(--line)] flex items-center gap-2" data-signed-share="sign-in">
                          <span className="text-[10.5px] mono text-[color:var(--muted-2)]">✍️ signed &amp; settled</span>
                          <ShareReceiptButton kind="tx" signInFirst />
                        </div>
                      )}
                    {msg.role === 'assistant' &&
                      signedTxsOf(msg.meta).length > 0 &&
                      claimsSettled(msg.meta) &&
                      currentChatId &&
                      msg.dbId && (
                        <div className="mt-2 pt-1.5 border-t border-[var(--line)] flex items-center gap-2">
                          <span className="text-[10.5px] mono text-[color:var(--muted-2)]">✍️ signed &amp; settled</span>
                          <ShareReceiptButton kind="tx" chatId={currentChatId} messageId={msg.dbId} />
                          {/* One quiet door into the community: shown only when
                              this turn built a same-chain swap and the receipt
                              holds its mined transaction (never an order, a
                              send, a bridge or a cross-chain deposit). A new
                              tab, so this thread stays mounted. */}
                          {!embedded && <PostProofDoor href={proofDoorHref(signedTxsOf(msg.meta), buildPathOf(msg.meta))} />}
                          {/* The aha→link loop closes itself: the receipt that
                              just proved the ask offers to become an intent
                              link, minted in place (same modal as the
                              user-bubble mint icon — no dashboard detour). */}
                          {!embedded &&
                            (() => {
                              let ask = ''
                              for (let j = i - 1; j >= 0; j--) {
                                if (currentChat.messages[j].role === 'user') {
                                  ask = currentChat.messages[j].content
                                  break
                                }
                              }
                              if (!ask) return null
                              const receiptAsk = ask
                              return (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMintPrefill({ ask: receiptAsk, mcps: activeServers.map((s) => s.slug) })
                                  }
                                  title="Mint this ask as an intent link — one tap for anyone you share it with"
                                  className="inline-flex items-center gap-1 text-[10.5px] mono text-[color:var(--muted-2)] hover:text-[color:var(--fg)] transition-colors"
                                  data-sheet-open="mint"
                                >
                                  <Link2 className="w-3 h-3" aria-hidden />
                                  mint as link
                                </button>
                              )
                            })()}
                        </div>
                      )}
                    {msg.role === 'assistant' &&
                      (() => {
                        const vp = voteProposalOf(msg.meta)
                        return vp ? <VoteChoiceButtons proposal={vp} /> : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const cands = voteCandidatesOf(msg.meta)
                        return cands ? (
                          <VoteCandidates
                            data={cands}
                            disabled={loading}
                            onPick={(id) => void handleSend(`vote ${cands.choiceText} on ${id}`)}
                          />
                        ) : null
                      })()}
                    {msg.role === 'assistant' &&
                      (() => {
                        const clarify = clarifyRequestOf(msg.meta)
                        return clarify ? (
                          <ClarifyChips clarify={clarify} disabled={loading} onPick={(resume) => sendChip(resume)} />
                        ) : null
                      })()}
                    {/* A spend-policy refusal (blocked build) is fixable right
                        here: the guardrails report carries the structured
                        block; "ask again" re-runs the ask that was refused. */}
                    {msg.role === 'assistant' &&
                      (() => {
                        const pb = (msg.meta as { guardrails?: { policyBlock?: PolicyBlockInfo } } | undefined)?.guardrails?.policyBlock
                        if (!pb) return null
                        const prevAsk = currentChat.messages
                          .slice(0, i)
                          .reverse()
                          .find((m) => m.role === 'user')?.content
                        return (
                          <SpendPolicyFix
                            block={pb}
                            onFixed={prevAsk ? () => void handleSend(prevAsk) : undefined}
                            retryLabel="Ask again"
                          />
                        )
                      })()}
                    {/* Transactional ask, no wallet → one-click connect, then the
                        ask re-runs by itself. Hidden once a wallet is present. */}
                    {msg.role === 'assistant' &&
                      (msg.meta as { connectWallet?: boolean } | undefined)?.connectWallet === true &&
                      !effectiveAddress && (
                        (() => {
                          const connectAsk = (msg.meta as { connectAsk?: string } | undefined)?.connectAsk ?? ''
                          const connectLabel = (msg.meta as { connectLabel?: string } | undefined)?.connectLabel
                          const cls =
                            'mt-2 inline-flex items-center gap-2 px-4 h-10 rounded-full bg-[color:var(--accent)] text-black text-[13.5px] font-semibold hover:opacity-90 transition-opacity disabled:opacity-60'
                          const label = (
                            <>
                              <Zap className="w-3.5 h-3.5" />
                              {pendingConnectAsk !== null ? 'Connecting…' : connectMissed ? 'Try connecting again' : connectLabel || 'Connect wallet to continue'}
                            </>
                          )
                          // Only the newest connect gate carries the miss line —
                          // an older one in the thread is history.
                          const isLastMsg = i === currentChat.messages.length - 1
                          const missed = connectMissed && isLastMsg && pendingConnectAsk === null ? (
                            <p className="mt-1.5 text-[12px] text-[color:var(--muted)]">
                              Nothing connected — nothing happened, nothing was sent. Try again, or use Google or email in the door.
                            </p>
                          ) : null
                          // First-party surfaces open the UNIFIED door (wallet /
                          // Google / email — rule 6): a stranger with no extension
                          // used to hit RainbowKit's wallet list here and dead-end.
                          // Connect-only wallet lane; the ask re-runs when the
                          // address lands (pendingConnectAsk, or the effect above
                          // for the sign-in lanes that route back to this page).
                          // The embed keeps the host-bridge / RainbowKit path.
                          if (embeddedEnabled && !embedded) {
                            return (
                              <div>
                                <span
                                  className="inline-flex"
                                  onClickCapture={() => {
                                    if (loading || pendingConnectAsk !== null) return
                                    setConnectMissed(false)
                                    setPendingConnectAsk(connectAsk)
                                  }}
                                >
                                  <CreateAccountButton
                                    className={cls}
                                    label={label}
                                    walletConnectOnly
                                    onOpenChange={setConnectDoorOpen}
                                  />
                                </span>
                                {missed}
                              </div>
                            )
                          }
                          return (
                            <div>
                              <button
                                className={cls}
                                disabled={loading || pendingConnectAsk !== null}
                                onClick={() => {
                                  setConnectMissed(false)
                                  connectForAsk(connectAsk)
                                }}
                              >
                                {label}
                              </button>
                              {missed}
                            </div>
                          )
                        })()
                      )}
                    {/* A standing-state mutation needs SIWE (rule 6 gates
                        account surfaces, and these four act with no further
                        signature). The door signs in and the held ask re-runs
                        by itself — no menu to find, no sentence to retype.
                        Gone the moment the session owns this wallet. */}
                    {msg.role === 'assistant' &&
                      (() => {
                        const gate = signInGateOf(msg.meta)
                        if (!gate) return null
                        if (signInGateLifted({ sessionAddress, walletAddress: effectiveAddress })) return null
                        const door = signInDoorFor({ embedded, embeddedEnabled })
                        const cls =
                          'mt-2 inline-flex items-center gap-2 px-4 h-10 rounded-full bg-[color:var(--accent)] text-black text-[13.5px] font-semibold hover:opacity-90 transition-opacity disabled:opacity-60'
                        const held = (
                          <p className="mt-1.5 text-[12px] text-[color:var(--muted)]">
                            {door === 'elsewhere'
                              ? 'Your ask travels with the link — sign in there and press send.'
                              : 'Your ask is held — it runs by itself the moment you’re signed in.'}
                          </p>
                        )
                        if (door === 'elsewhere') {
                          return (
                            <div>
                              <a
                                className={cls}
                                href={signInElsewhereHref(gate.ask, SITE_URL)}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Zap className="w-3.5 h-3.5" />
                                Sign in on Pantessa to continue
                              </a>
                              {held}
                            </div>
                          )
                        }
                        const label = (
                          <>
                            <Zap className="w-3.5 h-3.5" />
                            Sign in to continue
                          </>
                        )
                        return (
                          <div>
                            {door === 'unified' ? (
                              // The unified door — wallet · Google · email
                              // (rule 6). No `redirectTo`: this page IS the
                              // flow, so the sign-in stays put (#784).
                              <CreateAccountButton className={cls} label={label} />
                            ) : (
                              <button type="button" className={cls} disabled={loading} onClick={() => connectAndSignIn()}>
                                {label}
                              </button>
                            )}
                            {held}
                          </div>
                        )
                      })()}
                  </div>
                </motion.div>
                {addedAppsOf(msg.meta).length > 0 && (
                  <AddedAppsLine
                    apps={addedAppsOf(msg.meta)}
                    servers={servers}
                    align={msg.role === 'user' ? 'end' : 'start'}
                    undone={undoneApps.has(msg.id)}
                    onUndo={embedded ? undefined : () => undoAddedApps(msg.id, addedAppsOf(msg.meta))}
                  />
                )}
                </Fragment>
              ))}
            </AnimatePresence>

            {/* Batches newer than the latest message (an MCP toggled on just
                now) flow in at the bottom, like the next turn arriving. */}
            {splashBatches
              .filter((b) => b.anchor >= currentChat.messages.length)
              .map((b) => renderSplashBatch(b, { chrome: false, hint: false }))}

            {loading && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-3"
              >
                <div className="w-8 h-8 rounded-xl bg-[var(--surf-2)] border border-[var(--line)] flex items-center justify-center">
                  <Bot className="w-4 h-4 text-[color:var(--muted)]" />
                </div>
                <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-[var(--surf-1)] border border-[var(--line)] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 text-[color:var(--muted)] animate-spin flex-shrink-0" />
                  <span className="text-xs text-[color:var(--muted)]">{status ?? (slowTurn ? SLOW_TURN_CAPTION : 'Thinking…')}</span>
                </div>
              </motion.div>
            )}

            {pendingPayment && !loading && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-3"
              >
                <div className="w-8 h-8 rounded-xl bg-[var(--surf-2)] border border-[var(--line)] flex items-center justify-center flex-shrink-0">
                  <Bot className="w-4 h-4 text-[color:var(--muted)]" />
                </div>
                <PaymentConfirm
                  payments={pendingPayment.data.payments}
                  onConfirm={() => void confirmPayment()}
                  onCancel={cancelPayment}
                />
              </motion.div>
            )}

          </>
            )}
          </>
        )}
          {/* end of the chat face — the linksMode ternary's else branch */}
          </>
        )}
        {/* While the soft keyboard is up the composer rides on it (kbLift
            below); this spacer keeps the newest turn above the lifted
            composer, and its growth re-pins the stick-to-bottom scroll. */}
        {kbLift > 0 && <div aria-hidden data-keyboard-spacer style={{ height: kbLift, flexShrink: 0 }} />}
        </div>
      </div>

      {/* The guest banner's phone seat (ChatSignInGate portals into it below
          lg): IN FLOW between the thread and the composer, so it can never
          sit over the newest card or the composer, and needs no bar math
          (squad mobile-native — the old absolute offset counted a fixed tab
          bar that is now the frame's in-flow last row). */}
      {/* Swap, then pay (components/pay/PackWaitStrip): a pack waiting on the swap that funds it. In flow above the
          composer, so it stays in view while the swap's own cards scroll the thread. Draws nothing when no wait is
          live. */}
      {firstParty && <PackWaitStrip />}
      {firstParty && <div data-chat-gate-banner-slot="" className={cn('flex-shrink-0', !besideApps && 'lg:hidden')} />}
      {/* Input area — the command bar. First-party chat and the /i runtime
          float it as a free-standing pill: no full-width border-t (the pill
          itself is the boundary; the rule read as a stray line) and the
          keyboard hint only fades in once the composer has focus. The embed
          keeps the bordered treatment — hosts' look stays put. A docked
          ticket has none: its host's composer is the one place to type. */}
      {!docked && (
      <div
        ref={composerRef}
        data-composer=""
        className={cn(
          'flex-shrink-0 p-4 max-lg:pb-[max(1rem,env(safe-area-inset-bottom))]',
          embedded ? 'border-t border-[var(--line)]' : 'group/composer pb-5',
          // A phone: the composer sits flush on the tab bar (which owns the
          // home-indicator inset below it) with Messages' tight padding.
          firstParty && 'max-lg:px-3 max-lg:pt-2 max-lg:pb-2',
          simple && 'max-lg:pt-2',
          kbLift > 0 && 'relative z-30',
        )}
        // Rides the soft keyboard (a phone): lifted by exactly the pixels the
        // keyboard covers below it. A frame that already shrank for the
        // keyboard (SHELL's --kb-inset) measures 0 here, never twice.
        style={kbLift > 0 ? { transform: `translateY(-${kbLift}px)` } : undefined}
      >
        <div
          // The whole pill is the field (squad mobile-native, CHAT r2; QA: a
          // tap on the pill's padding landed outside the 24px textarea and did
          // nothing). A tap anywhere that isn't a button focuses the textarea
          // inside the tap's own gesture, so a phone's keyboard opens.
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest('button, textarea, a')) textareaRef.current?.focus()
          }}
          data-composer-pill=""
          className={cn(
            'flex items-center gap-3 py-2 pl-4 pr-2 rounded-full border border-[var(--line)] bg-[color-mix(in_srgb,var(--surf-1)_85%,transparent)] backdrop-blur-md transition-[border-color,box-shadow] duration-200 focus-within:tint-border-accent-45 focus-within:shadow-[0_0_0_4px_rgba(52,227,160,0.07),0_0_24px_rgba(52,227,160,0.06)]',
            !embedded && 'shadow-[0_10px_36px_-14px_rgba(0,0,0,0.55)]',
            // A phone: the 44px send sets the pill's height — no extra air.
            // The field grows with what's typed (up to ~6 lines, the way
            // Messages does), so the mic and send sit on the bottom line and
            // the pill becomes a rounded rect — at one line its 26px radius is
            // exactly the capsule it was.
            !embedded && 'max-lg:py-1 max-lg:items-end max-lg:rounded-[26px]',
          )}
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              simple
                ? 'Ask a follow-up…'
                : besideApps && !isNarrow
                  ? `${askPlaceholder(activeServers.map((s) => cleanServerName(s.name)))}…`
                : // A phone: "Ask your 4 agents anything…" wrapped in the
                  // 190px field at 360 and showed only "anything…" (the
                  // #872 /i lesson, now on /chat — squad mobile-native).
                  isNarrow && !embedded
                  ? 'Ask anything…'
                  : autoRouter
                ? 'Ask anything — Pantessa routes it to the best MCP…'
                : activeServers.length > 1
                  ? `Ask your ${activeServers.length} agents anything…`
                  : activeServers.length === 1
                    ? `Message ${activeServers[0].name}…`
                    : 'Type a message…'
            }
            rows={1}
            data-composer-input=""
            className="flex-1 self-center bg-transparent text-sm max-lg:text-base text-white placeholder:text-[color:var(--muted-2)] resize-none border-0 focus:outline-none focus-visible:outline-none max-h-40 overflow-y-auto leading-6 max-lg:py-2.5"
            style={{ minHeight: '24px', outline: 'none', boxShadow: 'none' }}
          />
          <VoiceButton
            onInterim={onVoiceInterim}
            onFinal={onVoiceFinal}
            onCancel={onVoiceCancel}
            onStateChange={setVoiceState}
            disabled={loading || !!pendingPayment}
            // 44px below lg (its own md: step shrank it to 36px on a landscape
            // phone, 844×390 — drive:native targets, polish R1).
            className="max-lg:w-11 max-lg:h-11"
          />
          <button
            onClick={() => sendComposer()}
            disabled={!input.trim() || loading || !!pendingPayment}
            aria-label="Send"
            data-composer-send=""
            className={cn(
              // Touch keeps 44px at every width: a landscape phone is ≥md
              // (844px) and measured 36×36 (squad mobile-native, CHAT).
              'flex-shrink-0 w-11 h-11 md:w-9 md:h-9 [@media(hover:none)]:w-11 [@media(hover:none)]:h-11 rounded-full flex items-center justify-center transition-all duration-200',
              input.trim() && !loading
                ? 'bg-[color:var(--accent)] text-black hover:brightness-110 scale-100 shadow-[0_0_18px_rgba(52,227,160,0.35)]'
                // Touch: no hover to grow back into, and a 44px target must
                // stay 44px — the 95% rest state measured 42px on a phone.
                : 'bg-[var(--surf-2)] text-[color:var(--muted-2)] cursor-not-allowed scale-95 [@media(hover:none)]:scale-100'
            )}
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </div>
        {guestWall && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center text-[12.5px] text-[color:var(--muted)]" role="status" data-guest-wall>
            <span>{GUEST_WALL_COPY}</span>
            {embeddedEnabled ? (
              <CreateAccountButton className="btn btn--solid" label="Connect a wallet" walletConnectOnly />
            ) : (
              <button type="button" className="btn btn--solid" onClick={() => connectAndSignIn()}>
                Connect a wallet
              </button>
            )}
          </div>
        )}
        <p
          className={cn(
            'text-[11px] text-[color:var(--muted-2)] mt-2 text-center mono',
            !embedded && voiceState === 'idle' && 'opacity-0 transition-opacity duration-300 group-focus-within/composer:opacity-100',
            // A keyboard hint: touch devices have no Shift+Enter, and on a phone
            // it sat between the composer and the spine bar as noise. The voice
            // states are the opposite — a phone is where the mic matters most.
            voiceState === 'idle' && '[@media(hover:none)]:hidden',
            (voiceState === 'listening' || voiceState === 'transcribing') && 'text-[color:var(--accent)]',
          )}
          aria-live="polite"
        >
          {heldSend
            ? `Connecting your wallet… “${heldSend.text.slice(0, 48)}${heldSend.text.length > 48 ? '…' : ''}” sends the moment it lands`
            : voiceState === 'listening'
            ? 'Listening… tap the mic to send · Esc to cancel'
            : voiceState === 'transcribing'
            ? 'Writing down what you said…'
            : voiceState === 'denied'
              ? embedded
                ? 'Microphone blocked — the page hosting this chat has to allow it'
                : "Microphone blocked — allow it in your browser's site settings"
              : 'Enter to send · Shift+Enter for newline'}
        </p>
      </div>
      )}
    </div>
  )
}
