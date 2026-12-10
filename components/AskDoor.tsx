'use client'

// The ask door — Pantessa's composer on every page (2026-09-11).
//
// Three ways in, one panel:
//   • the docked pill at the bottom of every brochure page (a fake composer:
//     mark · placeholder · mic · ⌘K), which steps aside where a composer
//     already lives (/chat, /embed, /i, the dashboard's DashAskBar);
//   • the "Ask" button in the site nav + the mobile drawer;
//   • ⌘K / Ctrl+K anywhere the door is allowed.
//
// ONE PANEL (2026-12-10, Nate: "anytime ask pops up should be the same
// search"): every way in opens the search panel (components/markets/search):
// the asset finder, the apps row, the mic and the page's suggestion chips in
// one box. This file's sheet is only the RUNTIME: once a sentence is sent the
// SAME ChatInterface the intent-link runtime mounts in `simple` mode takes it
// as an injected prompt, so the guarded build and the sign card appear right
// here, over the page you were reading (a symbol page is the exception since
// 2026-11-16: there the send runs in the app, lib/ask-door `handoff`). Connect to act, sign in to keep (rule 6 — every
// sign-in CTA inside ChatInterface is the unified door). Chart / markets
// asks never burn a turn: the door navigates to /t/<symbol>, which is the
// better answer (chart + tabs + order panel) for a visitor who isn't in the
// chat. The door is its own thread — it never appends into whatever chat
// the visitor last had open (the Trade panel's rule).

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import dynamic from 'next/dynamic'
import SpineLink from '@/components/SpineLink'
import { useRouter } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { useAccount } from 'wagmi'
import { ArrowUpRight, Mic, X } from 'lucide-react'
import { PantessaMark } from '@/components/Logo'
import ShareButton from '@/components/ShareButton'
import Sheet from '@/components/mobile/Sheet'
import { isPhoneViewport } from '@/lib/phone-shell'
import { analytics } from '@/lib/analytics'
import { askDoorHidden, askDoorNav, askDoorPillHidden, askDoorPlaceholder, askDoorPlaceholderFirst, askPillInitial, askPillStep, useAskDoor } from '@/lib/ask-door'
import { useSymbolSearch } from '@/lib/symbol-search'
import { useHydrated } from '@/lib/use-hydrated'
import type { CtaBarState } from '@/lib/cta-bar'
import { appScrollTop, getAppScroller, onAppScroll } from '@/lib/app-scroller'
import { normalizeSpokenAsk } from '@/lib/voice-ask'
import { useYeetfulStore, type McpServer } from '@/lib/store'
import { FREE_FLEET_FALLBACK } from '@/lib/free-fleet'
import { missingAppIds } from '@/lib/ask-apps'
import { CATALOG } from '@/lib/mcp-data'
import type { InjectedPrompt } from '@/lib/trade-asks'

// ChatInterface is heavy (wagmi, the store, every card); it loads only when
// a visitor actually sends something through the door.
const ChatInterface = dynamic(() => import('@/components/ChatInterface'), { ssr: false })

/** The nav / drawer / markets-rail trigger. Renders nothing where the door
 *  is hidden. `rail` is the nav pill docked in the markets watchlist column
 *  (the strip above the watchlist — the brochure nav is gone there). On a
 *  phone the rail trigger IS the screen's ask field (squad mobile-native,
 *  2026-09-24): it fills the top bar with the page's own placeholder, and the
 *  floating pill steps aside wherever one is on the page (x402-design.css,
 *  `body:has([data-ask-door="rail"])`), so the door never covers the data. */
export function AskDoorTrigger({ variant = 'nav' }: { variant?: 'nav' | 'drawer' | 'rail' }) {
  const pathname = usePathname()
  const openDoor = useAskDoor((s) => s.openDoor)
  if (askDoorHidden(pathname)) return null
  return (
    <button
      type="button"
      className={variant === 'drawer' ? 'nav__tab drawer__ask' : variant === 'rail' ? 'nav__ask mkt-frame__ask' : 'nav__ask'}
      onClick={() => openDoor()}
      aria-label="Ask Pantessa"
      aria-haspopup="dialog"
      title="Ask Pantessa — one sentence, guarded build, your wallet signs (⌘K)"
      data-ask-door={variant}
    >
      <span className="nav__ask-mark" aria-hidden="true">
        <PantessaMark size={16} />
      </span>
      <span className={variant === 'rail' ? 'mkt-frame__askword' : undefined}>Ask</span>
      {variant === 'rail' && (
        <span className="mkt-frame__askhint" aria-hidden="true">
          {askDoorPlaceholder(pathname)}
        </span>
      )}
      {variant !== 'drawer' && (
        <kbd className="nav__ask-kbd mono" aria-hidden="true">
          ⌘K
        </kbd>
      )}
    </button>
  )
}

/** The docked pill — a composer-shaped invitation at the bottom of the page.
 *  Below lg it behaves like a native FAB (lib/ask-door askPillStep): away while
 *  the reader scrolls down, back on a scroll up, at rest at the top and the
 *  page end. `data-away` hides it (x402-design.css, phone only), so the page's
 *  foot reserve (`body:has(.askdoor-pill)`) never flickers. */
function AskDoorPill() {
  const pathname = usePathname()
  // The first render (server, hydration) draws the words every one of them
  // agrees on; the symbol's own line follows once hydrated (lib/ask-door
  // askDoorPlaceholderFirst has the production failure this prevents).
  const hydrated = useHydrated()
  const sheetOpen = useAskDoor((s) => s.open)
  const searchOpen = useSymbolSearch((s) => s.open)
  const open = sheetOpen || searchOpen
  const openDoor = useAskDoor((s) => s.openDoor)
  const [fab, setFab] = useState<CtaBarState>({ shown: true, anchorY: 0 })
  // THE PILL YIELDS (squad pre-gtm, FIRSTRUN — DEADENDS F5): a floating pill
  // covers whatever scrolls under it, and on /t that was Ask the chart's own
  // suggestion chips — the chip the guide card tells a stranger to press. A
  // composer on screen (any visible textarea, or anything marked
  // data-ask-door-yield) already IS the door, so the pill steps aside while
  // one is in view and comes back when it leaves. Read on every app scroll
  // and on a slow tick (content mounts without a scroll).
  const [yielding, setYielding] = useState(false)
  useEffect(() => {
    const maxY = () => {
      const sc = getAppScroller()
      return sc instanceof HTMLElement ? sc.scrollHeight - sc.clientHeight : (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight
    }
    const composerInView = () => {
      const vh = window.innerHeight
      for (const el of document.querySelectorAll<HTMLElement>('textarea, .mk-ai--ask input, [data-ask-door-yield]')) {
        if (el.closest('[data-ask-door]')) continue
        const r = el.getBoundingClientRect()
        if (r.width < 2 || r.height < 2) continue
        if (r.bottom > 0 && r.top < vh) return true
      }
      return false
    }
    const read = () => setYielding(composerInView())
    setFab(askPillInitial(appScrollTop(), maxY()))
    read()
    const tick = window.setInterval(read, 1000)
    const off = onAppScroll(() => {
      setFab((prev) => askPillStep(prev, appScrollTop(), maxY()))
      read()
    })
    return () => {
      window.clearInterval(tick)
      off()
    }
  }, [pathname])
  if (askDoorPillHidden(pathname) || open || yielding) return null
  return (
    <button
      type="button"
      className="askdoor-pill"
      onClick={() => openDoor()}
      aria-label="Ask Pantessa"
      title="Ask Pantessa — one sentence, guarded build, your wallet signs"
      data-ask-door="pill"
      aria-haspopup="dialog"
      data-away={fab.shown ? undefined : ''}
    >
      <span className="askdoor-pill__mark" aria-hidden="true">
        <PantessaMark size={22} />
      </span>
      <span className="askdoor-pill__text">{hydrated ? askDoorPlaceholder(pathname) : askDoorPlaceholderFirst(pathname)}</span>
      <span className="askdoor-pill__short">Ask</span>
      <span className="askdoor-pill__mic" aria-hidden="true">
        <Mic className="h-3.5 w-3.5" />
      </span>
      <kbd className="askdoor-pill__kbd mono" aria-hidden="true">
        ⌘K
      </kbd>
    </button>
  )
}

/** The directory's fallback when /api/servers is down — the /i runtime's own. */
const STATIC_SERVERS: McpServer[] = [...FREE_FLEET_FALLBACK, ...CATALOG]

function AskDoorSheet() {
  const pathname = usePathname()
  const router = useRouter()
  const open = useAskDoor((s) => s.open)
  const closeDoor = useAskDoor((s) => s.closeDoor)
  const fire = useAskDoor((s) => s.fire)
  const takeFire = useAskDoor((s) => s.takeFire)
  const setCurrentChatId = useYeetfulStore((s) => s.setCurrentChatId)
  const { address: walletAddress, status: walletStatus } = useAccount()
  const [holdTick, setHoldTick] = useState(0)
  const servers = useYeetfulStore((s) => s.servers)
  const setServers = useYeetfulStore((s) => s.setServers)
  const activeServerIds = useYeetfulStore((s) => s.activeServerIds)
  const setActiveServerIds = useYeetfulStore((s) => s.setActiveServerIds)

  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // Live = an ask was sent; the sheet is the runtime until closed.
  const [prompt, setPrompt] = useState<InjectedPrompt | null>(null)
  const postureRef = useRef<boolean | null>(null)
  const hidden = askDoorHidden(pathname)

  // ⌘K / Ctrl+K toggles the one panel (the search); with an ask running in
  // the sheet it closes the sheet. Esc closes a sheet still waiting to send
  // (a live runtime keeps its build — close it with the button so a stray
  // Esc never loses a sign card).
  useEffect(() => {
    if (hidden) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const s = useAskDoor.getState()
        const search = useSymbolSearch.getState()
        if (s.open) s.closeDoor()
        else if (search.open) search.closeSearch()
        else s.openDoor()
        return
      }
      if (e.key === 'Escape' && useAskDoor.getState().open && !prompt) closeDoor()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden, prompt, closeDoor])

  // A route change closes the door and drops the live runtime (the /t page
  // it navigated to owns the next ask).
  const lastPath = useRef(pathname)
  useEffect(() => {
    if (lastPath.current === pathname) return
    lastPath.current = pathname
    closeDoor()
    setPrompt(null)
  }, [pathname, closeDoor])

  // Open: lock the page scroll. Close: drop the runtime.
  useEffect(() => {
    if (!open) {
      setPrompt(null)
      return
    }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  const send = useCallback(
    (raw: string) => {
      const text = normalizeSpokenAsk(raw).trim()
      if (!text) return
      const href = askDoorNav(text)
      if (href) {
        analytics.askDoor(text, 'nav', pathname)
        closeDoor()
        router.push(href)
        return
      }
      analytics.askDoor(text, 'run', pathname)
      // A page whose asks run in the app (lib/ask-door `handoff`: a symbol
      // page) takes the send: the sheet was only the composer.
      const handoff = useAskDoor.getState().handoff
      if (handoff) {
        closeDoor()
        handoff(text)
        return
      }
      setCurrentChatId(null)
      setPrompt({ text, send: true, at: Date.now() })
    },
    [pathname, router, closeDoor, setCurrentChatId],
  )

  // A surface opened the door WITH an ask to run (openDoor(text, { send:
  // true }) — the search panel's Ask row and chips, the wallet window's flag
  // fixes and its rebalance): send it
  // as the sheet opens. Taken before sending so a re-render can't fire twice.
  // A fired ask may name the MCPs its gate needs (a bridge leg → NEAR
  // Intents). Turn them on FIRST — the same slug→id step the /i runtime
  // does — then send once the set carries them; an unknown slug (a stale
  // directory) releases the send anyway, and the refusal copy says what to
  // add ([[chat-id-load-race]]: a definitive settle, never a hostage ask).
  useEffect(() => {
    if (!open || !fire?.mcps?.length || servers.length > 0) return
    fetch('/api/servers')
      .then((r) => r.json())
      .then((data: McpServer[]) => setServers(data.length > 0 ? data : STATIC_SERVERS))
      .catch(() => setServers(STATIC_SERVERS))
  }, [open, fire, servers.length, setServers])
  useEffect(() => {
    if (!open || !fire || hidden) return
    // A wallet that is KNOWN but still settling (wagmi reads 'connecting'
    // for seconds after a load while the address is already there) would
    // send the ask without it — the runtime answers "connect your wallet",
    // then re-sends on connect. Hold the send for the wallet, up to 10s.
    const elapsed = Date.now() - fire.at
    if (walletAddress && walletStatus !== 'connected' && elapsed < 10_000) {
      const t = setTimeout(() => setHoldTick((n) => n + 1), 10_000 - elapsed)
      return () => clearTimeout(t)
    }
    const want = fire.mcps ?? []
    if (want.length > 0) {
      if (servers.length === 0) return
      const missing = missingAppIds(want, servers, activeServerIds)
      if (missing.length > 0) {
        setActiveServerIds([...activeServerIds, ...missing])
        return
      }
    }
    takeFire()
    send(fire.text)
  }, [open, fire, hidden, takeFire, send, servers, activeServerIds, setActiveServerIds, walletAddress, walletStatus, holdTick])

  // The posture is read once per opening (squad mobile-native, 2026-09-24):
  // a phone gets THE Sheet (components/mobile/Sheet — a tap outside, a swipe
  // down, the back gesture, Escape and its close button all dismiss it, the
  // way every phone panel closes), a desktop keeps the ⌘K palette. A tablet
  // rotating across lg mid-run keeps the posture it opened in: switching
  // would remount the runtime and drop a sign card. Idempotent in render.
  if (!open) postureRef.current = null
  else if (mounted && postureRef.current === null) postureRef.current = isPhoneViewport()

  // Up only for an ask: one running (`prompt`), or one about to (`fire`,
  // held a moment for its apps or a settling wallet).
  const askText = prompt?.text ?? fire?.text ?? ''
  if (!mounted || hidden || !open || !askText) return null

  const live = !!prompt
  const appHref = `/chat?prompt=${encodeURIComponent(askText)}`

  const runtime = live ? (
    <div className="askdoor__runtime">
      <ChatInterface simple injectedPrompt={prompt} />
    </div>
  ) : (
    <p className="askdoor__pending mono" role="status">
      SENDING TO PANTESSA…
    </p>
  )

  if (postureRef.current) {
    return (
      <Sheet
        open
        onClose={closeDoor}
        id="ask"
        size="full"
        className="askdoor-sheet askdoor-sheet--live"
        title={
          <span className="askdoor__sheettitle">
            <PantessaMark size={18} />
            <span className="askdoor__sheetask">{askText}</span>
          </span>
        }
      >
        <div className="askdoor__sheetbody" data-ask-door="sheet" data-live={live ? '1' : '0'}>
          <div className="askdoor__sheetbar">
            {live && <ShareButton signInLane />}
            <SpineLink href={appHref} className="askdoor__app" title="Open the full app">
              Open the app <ArrowUpRight className="h-3.5 w-3.5" />
            </SpineLink>
          </div>
          {runtime}
        </div>
      </Sheet>
    )
  }

  return createPortal(
    <div className="askdoor askdoor--live" data-ask-door="sheet" data-live={live ? '1' : '0'}>
      <button className="askdoor__backdrop" aria-label="Close" onClick={closeDoor} />
      <div className="askdoor__sheet" role="dialog" aria-modal="true" aria-label="Ask Pantessa">
        <header className="askdoor__head">
          <span className="askdoor__brand">
            <PantessaMark size={18} />
            <span className="askdoor__word">pantessa</span>
          </span>
          <span className="askdoor__asktext" title={askText}>
            {askText}
          </span>
          <span className="askdoor__headright">
            {/* Share, just like the app's header: a signed-in owner flips the
                thread public + copies /p/<slug>; a connect-only wallet gets
                the sign-in lane (the SIWE prompt runs in place, the door
                stays open). Only once there's a thread to share. */}
            {live && <ShareButton signInLane />}
            <SpineLink href={appHref} className="askdoor__app" title="Open the full app">
              Open the app <ArrowUpRight className="h-3.5 w-3.5" />
            </SpineLink>
            <button type="button" className="askdoor__close" onClick={closeDoor} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </span>
        </header>
        {runtime}
      </div>
    </div>,
    document.body,
  )
}

/** Mounted once in the root layout: the pill + the sheet. */
export default function AskDoor() {
  return (
    <>
      <AskDoorPill />
      <AskDoorSheet />
    </>
  )
}

// Other surfaces open the panel holding a draft (a symbol page's "Ask about
// X" affordances, a docs example, a landing tile) via the store directly:
//   useAskDoor.getState().openDoor('Buy $20 of ETH')
export { useAskDoor }
