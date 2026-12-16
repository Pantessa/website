'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAccount } from 'wagmi'
import ChatInterface from '@/components/ChatInterface'
import ChatRail from '@/components/ChatRail'
import AppSpine from '@/components/AppSpine'
import ChatSignInGate from '@/components/ChatSignInGate'
import RouterEngineWindow from '@/components/RouterEngineWindow'
import PhoneScreens from '@/components/phone/PhoneScreens'
import AppsPage from '@/components/apps/AppsPage'
import { appsViewOn } from '@/lib/apps-page'
import { useAppsUi } from '@/lib/apps-page-ui'
import { useAppShellMode } from '@/components/AppShell'
import { useYeetfulStore, McpServer } from '@/lib/store'
import { PHONE_MQ } from '@/lib/phone-shell'
import { CATALOG } from '@/lib/mcp-data'
import { FREE_FLEET_FALLBACK, DEFAULT_CHAT_FLEET_SLUGS } from '@/lib/free-fleet'
import { resolveAppIds } from '@/lib/ask-apps'
import { isDbChatId } from '@/lib/chat-ids'

// Free fleet leads the static fallback so the MCP rail's default (free) view
// is never empty when /api/servers is down.
const STATIC_SERVERS: McpServer[] = [...FREE_FLEET_FALLBACK, ...CATALOG]

/**
 * The chat workspace shell (sidebar + interface), shared by /chat and
 * /chat/[id]. When a `chatId` is present we select + lazy-load that chat and
 * restore its active agents; the bare /chat route is a fresh "new chat" surface.
 */
export default function ChatWorkspace({ chatId }: { chatId?: string }) {
  const {
    servers,
    setServers,
    setCurrentChatId,
    loadChat,
    setActiveServerIds,
    activeServerIds,
    walletSets,
    saveWalletSet,
    authedAddress,
    loadWalletSet,
    linkSetActive,
    clearActiveServers,
    phoneScreen,
    setPhoneScreen,
    railTab,
    mainView,
    setMainView,
    mcpRailOpen,
  } = useYeetfulStore()
  const { address } = useAccount()
  const router = useRouter()

  // A deep link like /chat?mcps=uniswap-free,snapshot-free preselects a working
  // set so the landing "Try it live" (and any shared combo link) lands the user
  // in chat with those MCP cards already loaded. Comma-separated slugs — same
  // convention as /embed?mcps=. Applied once, only on the bare /chat surface
  // (an existing chat restores its own agents).
  const appliedMcpParam = useRef(false)

  // ?prompt= PREFILLS the composer (never auto-sends — a URL must not fire a
  // money action; the user reads it and presses enter). Pairs with ?mcps= so
  // the landing's power examples land ready to run: read once on mount into
  // the same injectedPrompt contract the embed's postMessage prompt uses.
  const [urlPrompt, setUrlPrompt] = useState<{ text: string; send: boolean; at: number } | null>(null)
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('prompt')
    const text = raw?.trim().slice(0, 2000)
    if (!text) return
    setUrlPrompt({ text, send: false, at: Date.now() })
    // Beside the apps page the dock may be closed (its state persists): an
    // ask that came in the address lands in the dock, so open it.
    useAppsUi.getState().setChatOpen(true)
  }, [])

  // Load the MCP directory once (DB-backed, static fallback).
  useEffect(() => {
    if (servers.length === 0) {
      fetch('/api/servers')
        .then((r) => r.json())
        .then((data: McpServer[]) => {
          setServers(data.length > 0 ? data : STATIC_SERVERS)
        })
        .catch(() => setServers(STATIC_SERVERS))
    }
  }, [servers.length, setServers])

  // Follow the route: select the chat, load its messages, restore its agents.
  // `authedAddress` is a dependency on purpose: on a direct load of /chat/[id]
  // this effect fires BEFORE the SIWE session has hydrated, so loadChat bails
  // without fetching (it needs the session cookie's owner). When the session
  // resolves, the re-run performs the real fetch — without it the chat's
  // messages never load and the splash hold spins the loader forever.
  useEffect(() => {
    if (!chatId) {
      // The bare /chat is a NEW chat for a signed-in visitor (a DB thread's
      // id is dropped here), but a LOCAL thread has no other address: it
      // lives on this page (lib/chat-ids chatHrefFor), so the one on screen
      // stays — the rail's New Chat starts a fresh one by hand, the rail's
      // row re-selects it from anywhere, and the sign-in that KEEPS it
      // (lib/store adoptLocalChat, re-running this effect through
      // authedAddress) finds it still current instead of a blank page.
      const { currentChatId: cur, chats } = useYeetfulStore.getState()
      if (!cur || isDbChatId(cur) || !chats.some((c) => c.id === cur)) setCurrentChatId(null)
      return
    }
    setCurrentChatId(chatId)
    void loadChat(chatId).then((chat) => {
      if (chat) {
        // The chat's own apps come back with it. A chat that recorded none
        // keeps the apps on screen: beside the apps page an empty set is a
        // blank page ("Pick an app to start") under a thread that just
        // opened (2026-12-16, past chats in the dock).
        if (chat.activeServerIds.length > 0) setActiveServerIds(chat.activeServerIds)
      } else if (useYeetfulStore.getState().authedAddress) {
        // Signed in and the chat definitively isn't loadable (deleted, or
        // another wallet's): a dead id would otherwise hold the chat loader
        // forever — fall back to a fresh chat.
        router.replace('/chat')
      }
    })
  }, [chatId, authedAddress, setCurrentChatId, loadChat, setActiveServerIds, router])

  // Apply the ?mcps= working set once the directory has loaded (need slug→id).
  useEffect(() => {
    if (chatId || appliedMcpParam.current || servers.length === 0) return
    const raw = new URLSearchParams(window.location.search).get('mcps')
    if (!raw) return
    const slugs = raw.split(',').map((s) => s.trim()).filter(Boolean)
    // Through the app families: the route's own "Add Aave with this ask
    // ready" door links name `aave-free`, and prod's Aave row is `aave`.
    const ids = resolveAppIds(slugs, servers)
    if (ids.length) {
      appliedMcpParam.current = true
      setActiveServerIds(ids)
    }
  }, [chatId, servers, setActiveServerIds])

  // Brand-new visitor on the bare /chat surface with an empty working set: seed
  // the default fleet (Uniswap + Snapshot + Hyperliquid) so the connected-wallet
  // splash has MCPs to build dashboards from the moment they land, instead of an
  // empty state. Defers to a ?mcps= deep link (handled above) and never clobbers
  // an existing selection — returning users keep their persisted set. Needs the
  // directory loaded for slug→id.
  // An intent link's composed set (/i) is the LINK's: on the bare /chat it
  // is cleared first, so the wallet's cached set or the default fleet leads
  // the first look instead of "Your 1 MCP" (QA O-5). Runs before the seed
  // below (same deps, declared earlier) and never on an open chat/deep link.
  useEffect(() => {
    if (chatId || servers.length === 0 || !linkSetActive) return
    if (new URLSearchParams(window.location.search).get('mcps')) return
    clearActiveServers()
  }, [chatId, servers.length, linkSetActive, clearActiveServers])
  useEffect(() => {
    if (chatId || appliedMcpParam.current || servers.length === 0) return
    // Read live: a walletless arrival (ChatInterface showArrivalConnect) turns
    // its apps on in a child effect of this same commit, and this render's
    // own count is still 0 then. The seed would replace the arrival's apps.
    if (activeServerIds.length > 0 || useYeetfulStore.getState().activeServerIds.length > 0) return
    if (new URLSearchParams(window.location.search).get('mcps')) return
    const seed = DEFAULT_CHAT_FLEET_SLUGS
      .map((slug) => servers.find((s) => s.slug === slug)?.id)
      .filter((id): id is string => !!id)
    if (seed.length) setActiveServerIds(seed)
  }, [chatId, servers, activeServerIds.length, setActiveServerIds])

  // Per-wallet working-set cache: when a wallet connects on the bare /chat
  // surface, restore the MCP set it had last session (wins over the default
  // fleet; defers to an open chat's own set and to a ?mcps= deep link). Once
  // restored, every change writes through — so next login looks like the last
  // session. The restoredFor ref both dedupes the restore per address and
  // gates the write-through: saving before the restore ran would clobber the
  // cache with the pre-hydration set.
  const restoredFor = useRef<string | null>(null)
  useEffect(() => {
    if (!address || servers.length === 0) return
    if (restoredFor.current === address) return
    if (chatId || new URLSearchParams(window.location.search).get('mcps')) {
      // An open chat / deep link owns the set — skip the restore but unlock
      // the write-through, so this session still updates the wallet's cache.
      restoredFor.current = address
      return
    }
    restoredFor.current = address
    const cached = walletSets[address.toLowerCase()]
    // Only ids still present in the loaded directory — a stale cached row
    // (deleted custom MCP) must not leave a ghost id in the working set.
    const valid = (cached ?? []).filter((id) => servers.some((s) => s.id === id))
    if (valid.length) setActiveServerIds(valid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, servers, chatId, setActiveServerIds])

  useEffect(() => {
    if (!address || restoredFor.current !== address) return
    if (activeServerIds.length === 0) return // never cache "nothing" — usually just pre-seed
    saveWalletSet(address, activeServerIds)
  }, [address, activeServerIds, saveWalletSet])

  // DB-backed restore for signed-in users: the working set follows the wallet
  // across devices (walletSets above is same-browser only). Runs once the SIWE
  // session hydrates — later than the local restore, so a non-empty DB copy
  // wins over the local cache (it's the freshest cross-device truth). On an
  // open chat / deep link we still load (that unlocks the store's DB
  // write-through, so this session keeps the DB copy fresh) but don't apply.
  const dbRestoredFor = useRef<string | null>(null)
  useEffect(() => {
    if (!authedAddress || servers.length === 0) return
    if (dbRestoredFor.current === authedAddress) return
    dbRestoredFor.current = authedAddress
    const routeOwnsSet = !!chatId || !!new URLSearchParams(window.location.search).get('mcps')
    const loadStartedAt = Date.now()
    void loadWalletSet().then((ids) => {
      if (!ids || routeOwnsSet) return
      // Same stale-id guard as the local restore: only ids still in the
      // loaded directory make it into the working set.
      const valid = ids.filter((id) => servers.some((s) => s.id === id))
      // A /markets chip that turned its apps on while the copy was loading
      // keeps them: the chip's thread already runs on them (store.chipApps).
      const chip = useYeetfulStore.getState().chipApps
      const kept = chip && chip.at >= loadStartedAt ? chip.ids.filter((id) => servers.some((s) => s.id === id)) : []
      if (valid.length) setActiveServerIds([...new Set([...valid, ...kept])])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authedAddress, servers, chatId, loadWalletSet, setActiveServerIds])

  // Logged in, the top nav is gone (AppShell) — reclaim its 4rem so chat fills
  // the whole viewport.
  const { chrome } = useAppShellMode()

  // THE PHONE POSTURE (squad mobile-native, 2026-09-24). Below lg a tab is a
  // place: the store's phoneScreen says what the main area shows, and the
  // screens (components/phone) lie over the conversation. Read after mount —
  // the breakpoint is unknowable server-side, and the server render is the
  // conversation in both postures.
  const [isNarrow, setIsNarrow] = useState(false)
  useEffect(() => {
    const mql = window.matchMedia(PHONE_MQ)
    const on = (e: MediaQueryListEvent) => setIsNarrow(e.matches)
    setIsNarrow(mql.matches)
    mql.addEventListener('change', on)
    return () => mql.removeEventListener('change', on)
  }, [])

  // Belt: "show the links studio" written as the desktop pair (railTab +
  // mainView 'links' — what a window resized down from the desktop drawer
  // carries) becomes the LINKS screen; mainView goes back to 'chat' so
  // ChatInterface never renders the board under the screen. (The retired
  // overlay flag `mobileMcpRailOpen` is gone from the store since round 2:
  // every caller asks for a screen — ChatInterface's openRail, the phone top
  // bar's doors, MintLinkModal's openLinksStudio — so nothing can open a
  // drawer over the page below lg.)
  useEffect(() => {
    if (!isNarrow || mainView !== 'links' || railTab !== 'links') return
    setMainView('chat')
    setPhoneScreen('links')
  }, [isNarrow, mainView, railTab, setMainView, setPhoneScreen])

  // THE APPS PAGE (squad apps-page, 2026-11-17): on a desktop, with a wallet,
  // the lit APPS tab is a PLACE — the selected apps as the page, the chat
  // docked beside it in its own column. The conversation below is the SAME
  // ChatInterface at the SAME tree position in both postures (a remount
  // would drop the thread's state); only its wrapper changes shape. A page
  // button hands its ask to the chat through lib/apps-page-ui; the newest of
  // that and the URL's ?prompt= is what the chat receives.
  const appsView = appsViewOn({ narrow: isNarrow, railTab, railOpen: mcpRailOpen, mainView })
  const appsChatOpen = useAppsUi((s) => s.chatOpen)
  const appsAsk = useAppsUi((s) => s.ask)
  // On a phone the apps page is the APPS screen (components/apps/AppsPhone):
  // its asks reach the same conversation, so they ride below lg too.
  const injected = (appsView || isNarrow) && appsAsk && (!urlPrompt || appsAsk.at > urlPrompt.at) ? appsAsk : urlPrompt
  const dockHidden = appsView && !appsChatOpen
  // A phone's APPS screen is the same page (components/apps/AppsPhone), so its
  // conversation is "beside the apps" as well: no card grid above the thread.
  const besideApps = appsView || isNarrow

  const screenUp = isNarrow && phoneScreen !== 'chat'
  // A screen rising over the composer takes the keyboard with it.
  useEffect(() => {
    if (!screenUp) return
    const el = document.activeElement
    if (el instanceof HTMLElement && el !== document.body) el.blur()
  }, [screenUp])

  return (
    // `data-app-frame` is the phone frame contract (lib/phone-shell,
    // app/native-shell.css): below lg this is the viewport-sized column whose
    // ONE scroller carries `data-app-scroll` — the conversation's thread
    // (ChatInterface) or the screen showing over it — and whose LAST ROW is
    // the spine's tab bar, in flow (AppSpine must stay a direct child). The
    // old hand reserve for a fixed bar (max-lg:pb-[48px+safe area]) is gone:
    // the scroller's bottom edge IS the bar's top edge.
    <div data-app-frame="" className={`relative flex ${chrome ? 'h-dvh' : 'h-[calc(100dvh-4rem)]'}`}>
      {/* The spine (desktop): brand seat + workspace destinations + the way
          out to the dashboard. Mounted by the SHELL, not ChatInterface, so
          /embed and /i can never inherit it. */}
      <AppSpine />
      {/* The drawer (lg and up): the spine's contextual panel — working set,
          running work, links, history. Below lg it renders nothing (the same
          bodies are the phone screens below), and its wrapper leaves the
          frame's column so nothing in-flow stacks above the content. */}
      <div className="relative flex-shrink-0 max-lg:hidden">
        <ChatRail />
      </div>
      {/* min-h-0: inside the phone frame (a 100dvh column) this is the flex
          child that holds the ONE scroller, so it must be allowed to shrink.
          data-phone-screen names what the main area shows below lg (the
          squad's drive contract: chat | history | apps | jobs | links | team). */}
      <main
        className={`relative flex-1 min-w-0 min-h-0 flex ${appsView ? 'flex-row' : 'flex-col'}`}
        data-phone-screen={isNarrow ? phoneScreen : undefined}
        data-apps-view={appsView ? '' : undefined}
      >
        {/* The phone screen showing over the conversation. It mounts BEFORE
            ChatInterface so its scroller is the first `data-app-scroll` on
            the page while it shows (lib/app-scroller). */}
        {screenUp && <PhoneScreens screen={phoneScreen} />}
        {/* The conversation keeps its state under a screen; inert so nothing
            behind the screen can take a tap or the focus. */}
        {/* The page beside the chat. Mounted BEFORE the conversation's wrapper
            and as its own slot, so the wrapper keeps its position in the
            tree whether or not the page is showing. */}
        {appsView && <AppsPage address={address} />}
        <div
          className={appsView ? 'apg-dock' : 'flex-1 min-h-0 flex flex-col'}
          data-chat-dock={appsView ? (dockHidden ? 'closed' : 'open') : undefined}
          hidden={dockHidden || undefined}
          inert={screenUp || dockHidden || undefined}
          aria-hidden={screenUp || dockHidden || undefined}
        >
          <ChatInterface injectedPrompt={injected} beside={besideApps ? 'apps' : undefined} />
        </div>
      </main>
      {/* Beside the apps page the dock is the right column: the engine's
          strip would squeeze the page for a feature that is off. */}
      {!appsView && <RouterEngineWindow />}
      <ChatSignInGate />
    </div>
  )
}
