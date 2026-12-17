'use client'

// The app spine: the product's constant across chat and dashboard. On
// desktop (≥lg) it's a persistent icon COLUMN — brand seat on top, the
// workspace destinations (markets, apps, jobs, links, wallet, history, docs)
// as labeled icons, the way out to settings (the dashboard) pinned at the
// bottom. Below lg the SAME destinations render as a fixed bottom TAB BAR —
// the phone-native shape of the same spine. One component, one badge poll,
// two postures. There is no new-chat seat (2026-09-11, Nate: adding fresh
// MCPs is not a big thing anymore): the CHATS drawer leads with New Chat.
// The brand seat goes home to the market home `/` (2026-11-09).
//
// It is also the app's door: a signed-out visitor on a surface that mounts
// it is sent home, except on the public markets surface, where looking needs
// no wallet (the gate below, lib/app-entry).
//
// It replaces the drawer's own tab strip, the toolbar's reopen chips + NEW
// button, and the rail's pinned Dashboard row on every breakpoint. Mounted
// by surface shells (ChatWorkspace + the dashboard layout), NEVER by
// ChatInterface — so /embed and /i can't inherit it. The MARKETS surface
// (/markets + /t/<symbol>, 2026-09-11) mounts it too: there the brochure
// nav is gone, the spine IS the navigation, and the MARKETS seat wears the
// active state. The WALLET page (/wallet, 2026-09-11) is the same shape: its
// seat sits right under LINKS in both postures and lights on its own page.
//
// Click grammar (lg and up): a tab icon opens the drawer on that tab;
// clicking the tab you're already looking at collapses the drawer. From the
// dashboard a tab icon is a shortcut INTO chat, landing with that drawer tab
// open.
//
// Below lg A TAB IS A PLACE, NEVER A POP-UP (squad mobile-native,
// 2026-09-24, Nate: "when you click a bottom nav the drawer pops out
// automatically but does not feel like the right flow"). lib/phone-nav
// decides what every tap does: APPS / JOBS / LINKS / TEAM show their screen
// over the conversation (store.phoneScreen, components/phone), CHATS is the
// conversation's own seat (lit in a conversation; tapped there it shows the
// chat list), the lit seat tapped again scrolls its screen to the top, MORE
// is a Sheet (scrim, Escape, swipe), and off /chat a seat navigates in with
// its screen showing. No drawer opens on a phone, ever.
//
// The destination lives in the URL (`?tab=<name>`, lib/app-tab-url): the
// spine reads it on arrival and mirrors every change back, so a reload keeps
// you where you were instead of dropping you on Apps, and any destination is
// linkable. Mirroring uses replaceState — the back button stays the way OFF
// the page, not a tab-undo.

import { useCallback, useEffect, useState, useRef, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { usePathname } from '@/lib/page-path'
import { BookOpen, Boxes, Newspaper, CandlestickChart, ChartColumn, Ellipsis, Flame, Link2, ListChecks, MessageSquare, Settings, Trophy, Users, Wallet } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BLOG_HREF, CALLED_HREF, COMMUNITY_HREF, homeHrefFor, isBlogPath, isCalledPath, isCommunityPath, isDocsPath, isPublicAppPath } from '@/lib/app-entry'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { DEFAULT_TAB, parseTabParam, syncTabParam, tabUrl } from '@/lib/app-tab-url'
import { PHONE_MQ } from '@/lib/phone-shell'
import { scrollAppToTop } from '@/lib/app-scroller'
import { ARRIVAL_SCREEN, moreLit as moreLitFor, phoneScreenFromSearch, phoneTap, seatForScreen, tabForScreen, type PhoneSeat } from '@/lib/phone-nav'
import { useYeetfulStore, type RailTab } from '@/lib/store'
import Sheet, { SHEET_ROW } from '@/components/mobile/Sheet'
import { rememberSignInReturn, signedOutJustNow, useSession } from '@/lib/session'
import { useRunningWork } from '@/lib/use-running-work'
import { rosterEnabledClient } from '@/lib/roster-client'
import { WALLET_PAGE_HREF } from '@/lib/wallet-page'
import { ANALYTICS_HREF, LEADERBOARD_HREF } from '@/lib/progress'
import { isAdminAddress } from '@/lib/admin'
import { YeetfulMark } from '@/components/Logo'
import SpineLink from '@/components/SpineLink'
import SpineGuideDot from '@/components/guide/SpineGuideDot'
import { CreateAccountModal } from '@/components/CreateAccountButton'

type SpineTab = { tab: RailTab; label: string; title: string; Icon: typeof Boxes }

// The drawer tabs, in two runs around the WALLET page seat, which sits right
// under LINKS (2026-09-14, Nate: "make wallet higher just below Links").
const TABS_ABOVE_WALLET: SpineTab[] = [
  // APPS, not MCPS (2026-09-11, Nate). Only the words changed: the tab id
  // stays 'mcps', the ?tab= name every deep link and the store carry.
  { tab: 'mcps', label: 'APPS', title: 'Your apps — pick the MCPs this chat can use', Icon: Boxes },
  { tab: 'jobs', label: 'JOBS', title: 'Jobs and recurring buys running on this wallet', Icon: ListChecks },
  { tab: 'links', label: 'LINKS', title: 'Your intent links — mint and share from here', Icon: Link2 },
]
const TABS_BELOW_WALLET: SpineTab[] = [
  // THE ROSTER (R1) — invisible until the owner flips NEXT_PUBLIC_ROSTER_ENABLED
  // (prod ships dark; the API is separately fail-closed behind ROSTER_ENABLED).
  ...(rosterEnabledClient()
    ? [{ tab: 'team' as RailTab, label: 'TEAM', title: "Your wallet's staff — mandate slots, hire and fire agents", Icon: Users }]
    : []),
  { tab: 'chats', label: 'CHATS', title: 'Your chat history', Icon: MessageSquare },
]
const TABS = [...TABS_ABOVE_WALLET, ...TABS_BELOW_WALLET]

// NO CHATS SEAT IN THE COLUMN (2026-12-10, Nate: "remove chats as this is
// the same as app"). APPS opens the same /chat. The tab id stays known, so
// ?tab=chats still opens the history drawer, and the PHONE bar keeps its
// CHATS seat: on a phone it is the only way back to the conversation.
const DESKTOP_HIDDEN_TABS: ReadonlySet<RailTab> = new Set<RailTab>(['chats'])

// COMMUNITY AND LEADERS ARE HIDDEN FOR NOW (2026-12-10, Nate: "hide leaders
// and community for now as there is nothing there yet"). Only the seats go:
// /community, /g/* and /leaderboard still open for anyone with the address.
// Flip these to bring a seat back in the column, the bar and MORE.
const SHOW_COMMUNITY_SEAT = false
const SHOW_LEADERS_SEAT = false

// THE X SEAT (2026-12-10, Nate: "put our X page … inside the app … handle
// with x logo on the side left"; labelled SCAN since 2026-12-17). /x, /x/<handle> and /x/<handle>/<SYMBOL>
// sit inside the app frame (app/x/layout.tsx) and light this seat by PATH,
// like COMMUNITY. Public: a plain link, never a door.
const CALLED_TITLE = 'Called it: type any X handle and see every market call they made, judged'
function XLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden fill="currentColor" className={className}>
      <path d="M18.9 2H22l-7.3 8.3L23 22h-6.8l-5.3-6.9L4.8 22H1.7l7.8-8.9L0 2h7l4.8 6.3L18.9 2zm-1.2 18h1.9L6.4 3.9H4.4L17.7 20z" />
    </svg>
  )
}

// Drawer tabs the PHONE bar folds behind MORE (see the capacity note in the
// component). The desktop column has room for every seat.
// FIVE SEATS ON A PHONE (squad mobile-sleek, 2026-11-24): MARKETS · JOBS ·
// WALLET · CHATS · MORE. APPS (the chat's app drawer) rides in MORE below sm
// with the two admin-only seats, LINKS and TEAM; each leads where it always did.
const PHONE_MORE_TABS: ReadonlySet<RailTab> = new Set<RailTab>(['mcps', 'links', 'team'])
// What a folded seat is called in the MORE sheet.
const PHONE_MORE_COPY: Partial<Record<RailTab, { name: string; line: string }>> = {
  mcps: { name: 'Apps', line: 'The apps this chat can use' },
  links: { name: 'Links', line: 'Your intent links: mint and share' },
  team: { name: 'Team', line: 'Your wallet\u2019s staff' },
}

// ADMIN-ONLY SEATS (2026-11-19, Nate: "hide Links and analytics for non admin
// until we can get our numbers up, also team as no one needs that right now,
// but keep the pages"). Only the SEATS go: /links, /analytics, ?tab=links and
// ?tab=team still open for anyone with the address. To turn a seat back on,
// take it out of this set (ANALYTICS: set SHOW_ANALYTICS_SEAT_TO_ALL).
export const ADMIN_ONLY_TABS: ReadonlySet<RailTab> = new Set<RailTab>(['links', 'team'])
const SHOW_ANALYTICS_SEAT_TO_ALL = false

const WALLET_TITLE = 'Wallet — balances on every chain, gas, send and receive'
// THE PUBLIC PROGRESS PAGES (2026-10-15, Nate: "a leaderboard, and analytics
// tab for the public pages … showing progress and encourage link sharing and
// money moved by users and the overall system"). Two destination PAGES, public
// like MARKETS and DOCS, seated under CHATS and above DOCS in the column; on a
// phone they fold behind MORE (the bar is full at 375px).
const LEADERBOARD_TITLE = 'Leaderboard — the links, creators and wallets that moved the most money'
const ANALYTICS_TITLE = 'Analytics — money moved, links shared and new wallets, in the open'
// THE COMMUNITY (squad community, 2026-11-09, Nate: "like reddit, where sharing
// chart ideas videos, lines is easy to join like a telegram channel and easy
// to share with prove on trades"). A public destination PAGE, seated directly
// above LEADERS; on a phone it folds behind MORE with them. It lights by PATH
// (/community and every room under /g/, lib/app-entry isCommunityPath), not by the
// `surface` prop: a room page mounts the markets frame and still lights it.
const COMMUNITY_TITLE = 'Community: chart ideas, videos and trades with proof, and the rooms that share them'

export default function AppSpine({ surface = 'chat' }: { surface?: 'chat' | 'dashboard' | 'markets' | 'wallet' | 'leaderboard' | 'analytics' }) {
  const router = useRouter()
  const { railTab, setRailTab, mainView, setMainView, mcpRailOpen, setMcpRailOpen, phoneScreen, setPhoneScreen } = useYeetfulStore()
  const onDashboard = surface === 'dashboard'
  const onWallet = surface === 'wallet'
  const onLeaderboard = surface === 'leaderboard'
  const onAnalytics = surface === 'analytics'
  // Off the chat, a tab icon is a shortcut INTO chat (landing with that
  // drawer tab open) and the URL mirror stays off — the page owns its URL.
  const offChat = surface !== 'chat'

  // The live connected wallet (NOT the SIWE session — under connect-to-act a
  // visitor runs on connect alone), so the reset below fires at the moment the
  // user actually names themselves.
  const { walletAddress, signedOut, connectAndSignIn, status: sessionStatus } = useSession()
  // The admin-only seats (ADMIN_ONLY_TABS above) show for an admin wallet.
  const admin = isAdminAddress(walletAddress)
  const seatShown = (t: SpineTab) => admin || !ADMIN_ONLY_TABS.has(t.tab)
  const tabsAboveWallet = TABS_ABOVE_WALLET.filter(seatShown)
  const tabsBelowWallet = TABS_BELOW_WALLET.filter(seatShown)
  const showAnalytics = admin || SHOW_ANALYTICS_SEAT_TO_ALL

  // SIGNED OUT → HOME (2026-09-11, Nate: "if the user is inside markets, or
  // App or anytime the left side bar is there and they are not logged in,
  // let's take them to the root home page"). The spine is the signed-in app,
  // so the gate rides the spine: a surface that mounts it (/chat, /wallet)
  // sends a visitor with no wallet and no session to the home page, where the
  // pitch and the sign-in door are. `signedOut` waits for the session, and
  // for wagmi to find a wallet this browser connected before (lib/app-entry),
  // so a returning user is never bounced mid-hydration, and a connected
  // wallet without SIWE stays (connect to act). The dashboard's layout runs
  // its own stricter gate before the spine ever mounts there.
  //
  // The markets surface is the exception (2026-09-14, Nate: "I don't think
  // the user should have to connect wallet to view the charts and market,
  // but only on an action item"): /markets and /t/<symbol> are public
  // (lib/app-entry isPublicAppPath). A signed-out visitor stays and looks, an
  // action there asks for a wallet (lib/use-connect-to-act), and the seats
  // below that lead into the signed-in app open the sign-in door.
  // replace, not push: Back must not land on a page that bounces again.
  //
  // A visitor who ARRIVED signed out was trying to open this page, so it is
  // remembered on the way home (lib/session rememberSignInReturn): a sign-in
  // on the landing lands back here instead of on Markets (2026-09-16, Nate:
  // "keep them running on their task"). Somebody who just signed out here
  // leaves nothing to come back to (lib/session signedOutJustNow).
  const pathname = usePathname()
  const publicPage = isPublicAppPath(pathname)
  // The community rides the markets frame, so the path decides which of the
  // two seats is lit (never both).
  const onCommunity = isCommunityPath(pathname)
  const onCalled = isCalledPath(pathname)
  // The docs and the blog ride the app frame too (2026-12-10): lit by path.
  const onDocs = isDocsPath(pathname)
  const onBlog = isBlogPath(pathname)
  const onMarkets = surface === 'markets' && !onCommunity && !onCalled && !onDocs && !onBlog
  // THE SIGNED-IN HOME (2026-11-19): the logo and MARKETS go to /markets, the
  // index without the hero and the brochure, once there is a session or a
  // wallet; a stranger's home is still `/` (lib/app-entry homeHrefFor).
  const homeHref = homeHrefFor({ authed: sessionStatus === 'authed', walletAddress })
  useEffect(() => {
    if (!signedOut || publicPage) return
    if (!signedOutJustNow()) rememberSignInReturn(pathname + window.location.search)
    router.replace('/')
  }, [signedOut, publicPage, pathname, router])

  // A seat that leads into the signed-in app, pressed by a signed-out visitor
  // on a public page: the sign-in door, aimed at that destination (the seats
  // that are links do the same through SpineLink). True when it opened.
  const [doorTo, setDoorTo] = useState<string | null>(null)
  const openDoorFor = (href: string): boolean => {
    if (!signedOut) return false
    if (embeddedEnabled) setDoorTo(href)
    else connectAndSignIn(href)
    return true
  }

  // THE one running-work poll on first-party surfaces: the column and the
  // bar render from this single mount, and the drawer/toolbar instances are
  // gone. It runs while someone is here: a signed-out visitor on a public
  // page has no work to show, and every read would answer 401.
  const { badgeCount } = useRunningWork(!signedOut)

  // Which posture is live — the URL names one destination, but the desktop
  // drawer (persisted open state) and the phone's screen are separate
  // state, so the mirror below has to know which one counts.
  const [isNarrow, setIsNarrow] = useState(false)
  useEffect(() => {
    const mql = window.matchMedia(PHONE_MQ)
    const on = (e: MediaQueryListEvent) => setIsNarrow(e.matches)
    setIsNarrow(mql.matches)
    mql.addEventListener('change', on)
    return () => mql.removeEventListener('change', on)
  }, [])

  // THE PHONE BAR'S CAPACITY. The full set doesn't fit a phone: ten seats at
  // 375px are 37.5px apiece, and SETTINGS (50px of 10px mono) runs straight
  // into DOCS. Below sm the bar keeps MARKETS through CHATS and folds TEAM
  // (while the roster is on), DOCS and SETTINGS behind MORE, the tab bar's
  // standard answer. From sm up every seat has room and MORE goes away.
  // MORE is a Sheet (components/mobile/Sheet): closed by default, opened by
  // its seat, closed by a tap outside (the scrim), Escape, its close button,
  // its own seat, and (SHELL) a swipe down or the back gesture.
  const [moreOpen, setMoreOpen] = useState(false)

  // URL → spine. `?tab=<name>` (lib/app-tab-url) opens the drawer on that
  // destination: it's how a reload comes back to where you were, how
  // /dashboard/links redirects into the studio, and how the storefront's
  // "hire from the Team tab" door lands the visitor IN the hire flow. Read
  // off location, not useSearchParams — AppSpine mounts outside any Suspense
  // boundary, and reading the hook there would opt every chat route out of
  // static rendering. Unknown or flag-hidden tab names aren't in TABS and do
  // nothing (the roster stays invisible while it ships dark).
  const applyTabFromUrl = useCallback(
    (search: string, { resetWhenAbsent }: { resetWhenAbsent: boolean }): RailTab | null => {
      const tab = parseTabParam(search)
      const known = tab && TABS.some((t) => t.tab === tab) ? tab : null
      const phone = window.matchMedia(PHONE_MQ).matches
      if (!known) {
        // Back/forward off a destination returns to the resting spine; on
        // ARRIVAL we leave the desktop store alone, so a tab picked before
        // the navigation (the dashboard's shortcut into chat) survives the
        // hop. The phone is stricter: a /chat URL that names no screen IS
        // the conversation (lib/phone-nav ARRIVAL_SCREEN) — every off-chat
        // seat that wants a screen writes it into the URL, so a bare
        // arrival never inherits the screen a previous visit left open.
        if (resetWhenAbsent) {
          setRailTab(DEFAULT_TAB)
          setMainView('chat')
        }
        if (phone) setPhoneScreen(ARRIVAL_SCREEN)
        return null
      }
      if (phone) {
        // The screen, never the desktop pair: mainView 'links' would render
        // the board under the screen (ChatInterface's linksMode).
        setPhoneScreen(phoneScreenFromSearch(search))
        return known
      }
      setRailTab(known)
      setMainView(known === 'links' ? 'links' : 'chat')
      setMcpRailOpen(true)
      return known
    },
    [setRailTab, setMainView, setMcpRailOpen, setPhoneScreen],
  )

  const deepLinkedRef = useRef(false)
  useEffect(() => {
    if (offChat) return
    // Only a destination we actually APPLIED counts as a deep link — a
    // flag-hidden tab name changed nothing, so it must not eat the
    // wallet-arrival reset below.
    if (applyTabFromUrl(window.location.search, { resetWhenAbsent: false })) {
      deepLinkedRef.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Back/forward across destinations. The spine's own clicks use
  // replaceState (see syncTabParam), so this only fires for real
  // navigations — a pushed deep link, or leaving and returning to a chat.
  useEffect(() => {
    if (offChat) return
    const onPop = () => applyTabFromUrl(window.location.search, { resetWhenAbsent: true })
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [offChat, applyTabFromUrl])

  // A WALLET ARRIVING IS A FIRST LOOK — lead with the MCP set.
  //
  // railTab is already session-only (store v6), so a fresh load leads with
  // MCPs. But a turn that births a standing intent flips the rail to Jobs
  // (ChatInterface), and two of the empty state's starter chips do exactly
  // that ("DCA $10 into AAPL weekly", "Protect my Hyperliquid position") —
  // so a newcomer who taps one and THEN connects to sign meets Jobs as their
  // first view of the rail. Connecting (or switching to another account) is a
  // new person's first look: snap back to MCPs, the composable set that IS
  // the product's front door. An already-connected user who arms a job still
  // gets carried to Jobs — their address didn't change.
  //
  // The ?tab= deep link wins over the auto-reconnect that follows it.
  const lastWalletRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = lastWalletRef.current
    lastWalletRef.current = walletAddress
    if (!walletAddress || walletAddress === prev) return
    if (deepLinkedRef.current) {
      deepLinkedRef.current = false
      return
    }
    setRailTab('mcps')
    setMainView('chat')
  }, [walletAddress, setRailTab, setMainView])

  // The dashboard's floating rail-reopen pill, the mobile page paddings and
  // the markets and wallet pages' docked ask pill key off the spine's
  // presence — flag it on the document element.
  useEffect(() => {
    if (!offChat) return
    document.documentElement.setAttribute('data-spine', '1')
    return () => document.documentElement.removeAttribute('data-spine')
  }, [offChat])

  // LINKS is a destination, not just a drawer: picking it renders the
  // public /links board in the chat's MAIN screen (LinksWorkspace); picking
  // any other tab returns the main screen to the conversation. The collapse
  // gesture (clicking the tab you're on) is also the way back.
  const mainViewFor = (tab: RailTab): 'chat' | 'links' => (tab === 'links' ? 'links' : 'chat')

  // Spine → URL. The destination the address bar should name. Desktop: the
  // lit tab while the drawer is open, and LINKS whenever the board owns the
  // main screen; a collapsed drawer on the default tab is just the
  // conversation, so the param comes off — /chat and /chat?tab=mcps restore
  // identically, and shared chat links stay clean. Phone: the screen
  // (lib/phone-nav), written explicitly even for APPS — it is a distinct
  // place there, and a reload on it must come back to it; the conversation
  // writes none.
  const urlTab: RailTab | null = isNarrow
    ? tabForScreen(phoneScreen)
    : mainView === 'links' && railTab === 'links'
      ? 'links'
      : mcpRailOpen
        ? railTab
        : null

  // Every setRailTab in the app funnels through this one write — the spine's
  // clicks, the auto-flip to Jobs when a turn births a standing intent, the
  // rail's own "open the studio". Skips the first run: on arrival the URL is
  // already the truth (applyTabFromUrl is mid-flight), and writing from
  // not-yet-applied state would wipe the very param we're restoring.
  const mirroredRef = useRef(false)
  useEffect(() => {
    if (offChat) return
    if (!mirroredRef.current) {
      mirroredRef.current = true
      return
    }
    syncTabParam(urlTab, { explicit: isNarrow })
  }, [urlTab, offChat, isNarrow])

  // Desktop: the drawer is the in-flow panel (persisted open state).
  const pickDesktop = (tab: RailTab) => {
    if (offChat) {
      const href = tabUrl(tab, '/chat', '')
      // The chat is public to look at (lib/app-entry, 2026-10-13: "click apps
      // without needing to sign into the wallet"): no door on the way in.
      if (!isPublicAppPath(href) && openDoorFor(href)) return
      setRailTab(tab)
      setMainView(mainViewFor(tab))
      setMcpRailOpen(true)
      router.push(href)
      return
    }
    if (railTab === tab && mcpRailOpen) {
      // Lit LINKS tab with the board already gone (a send flipped the main
      // screen back to the thread): the click means "show me the board
      // again", not collapse. Every other lit-tab click stays a collapse.
      if (tab === 'links' && mainView !== 'links') {
        setMainView('links')
      } else {
        setMcpRailOpen(false)
        setMainView('chat')
      }
    } else {
      setRailTab(tab)
      setMainView(mainViewFor(tab))
      setMcpRailOpen(true)
    }
  }

  // Phone: a tab is a place. lib/phone-nav decides; this executes.
  const pickPhone = (seat: PhoneSeat) => {
    const action = phoneTap({ surface, screen: phoneScreen, seat, pathname })
    switch (action.kind) {
      case 'sheet':
        setMoreOpen(true)
        return
      case 'top':
        scrollAppToTop('smooth')
        return
      case 'screen':
        setPhoneScreen(action.screen)
        return
      case 'navigate':
        if (!isPublicAppPath(action.href) && openDoorFor(action.href)) return
        // The arriving /chat shows the screen at once; the URL names it too,
        // so a reload agrees.
        if (action.href.startsWith('/chat')) setPhoneScreen(action.screen ?? ARRIVAL_SCREEN)
        router.push(action.href)
        return
    }
  }
  // The page seats stay links (a real href for crawlers, the harness and a
  // long-press); a tap on the LIT one at its root scrolls to the top instead
  // of re-navigating.
  const pageSeatClick = (seat: PhoneSeat) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if (!window.matchMedia(PHONE_MQ).matches) return
    if (phoneTap({ surface, screen: phoneScreen, seat, pathname }).kind !== 'top') return
    e.preventDefault()
    scrollAppToTop('smooth')
  }

  const jobsBadge = badgeCount > 0 && (
    <span className="absolute -top-0.5 right-0 mono text-[9px] leading-4 px-1 rounded-sm bg-amber-500/15 text-amber-400 ring-1 ring-[var(--surf-1)]">
      {badgeCount > 99 ? '99+' : badgeCount}
    </span>
  )

  // On the phone bar the count hangs off the icon's top-right corner on the
  // bar's own ground, so it never sits on the icon (it did at two digits).
  const jobsBadgePhone = badgeCount > 0 && (
    <span className="absolute -top-1.5 left-[calc(100%-5px)] mono text-[9px] leading-[14px] px-1 rounded-sm bg-[var(--bg)] text-amber-400 ring-1 ring-amber-500/40">
      {badgeCount > 99 ? '99+' : badgeCount}
    </span>
  )

  // A drawer tab's seat, one per posture. Both postures render the tabs in
  // two runs (TABS_ABOVE_WALLET, TABS_BELOW_WALLET) with the WALLET page seat
  // between them.
  const desktopTab = ({ tab, label, title, Icon }: SpineTab) => {
    const selected = !offChat && railTab === tab && mcpRailOpen
    return (
      <button
        key={tab}
        onClick={() => pickDesktop(tab)}
        title={title}
        aria-label={label}
        aria-pressed={selected}
        className={cn(
          'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
          selected
            ? 'bg-[var(--surf-2)] text-white'
            : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
        )}
      >
        {/* The notch: the accent tick that says "you are here". */}
        {selected && (
          <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
        )}
        <span className="relative"><Icon className="w-[18px] h-[18px]" />{(tab === 'jobs' || tab === 'links') && <SpineGuideDot tab={tab} />}</span>
        <span className="mono text-[9px] font-medium tracking-wide">{label}</span>
        {tab === 'jobs' && jobsBadge}
      </button>
    )
  }

  // ONE seat anatomy for the bar (every seat is a ≥48px target with press
  // feedback; a landscape phone gets the compact row posture: 40px seats,
  // icon beside label).
  const PHONE_SEAT =
    'relative flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 select-none touch-manipulation transition-colors active:bg-[var(--surf-1)] [@media(orientation:landscape)_and_(max-height:480px)]:min-h-[40px] [@media(orientation:landscape)_and_(max-height:480px)]:flex-row [@media(orientation:landscape)_and_(max-height:480px)]:gap-1.5'
  const mobileTab = ({ tab, label, title, Icon }: SpineTab) => {
    // Lit = this seat's place is showing (CHATS: the conversation or its list).
    const selected = !offChat && seatForScreen(phoneScreen) === tab
    return (
      <button
        key={tab}
        onClick={() => pickPhone(tab)}
        title={title}
        aria-label={label}
        aria-pressed={selected}
        className={cn(
          PHONE_SEAT,
          // Folded behind MORE below sm (the capacity note above).
          PHONE_MORE_TABS.has(tab) && 'max-sm:hidden',
          selected ? 'text-white' : 'text-[color:var(--muted)]',
        )}
      >
        {selected && (
          <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
        )}
        <span className="relative">
          <Icon className="w-[18px] h-[18px]" />
          {tab === 'jobs' && jobsBadgePhone}
          {(tab === 'jobs' || tab === 'links') && <SpineGuideDot tab={tab} />}
        </span>
        <span className="mono text-[10px] font-medium tracking-wide">{label}</span>
      </button>
    )
  }

  // What MORE holds on a phone, and whether it wears the "you are here" tick
  // (the settings page, or the TEAM screen showing over the chat).
  const moreTabs = TABS.filter((t) => PHONE_MORE_TABS.has(t.tab) && seatShown(t))
  // MORE is only drawn below sm, where the folded seats are hidden: it wears
  // the tick for them there (a folded screen showing over the chat).
  const foldedLit = !offChat && PHONE_MORE_TABS.has(seatForScreen(phoneScreen) as RailTab)
  const moreLit = moreLitFor(surface, phoneScreen) || onCommunity || onDocs || onBlog || foldedLit
  // The one sheet-row class (components/mobile/Sheet SHEET_ROW, polish R1):
  // every lane's sheet list wears it, so MORE is the reference.
  const moreItem = SHEET_ROW

  return (
    <>
      {/* ── Desktop: the column ── */}
      <aside
        className={cn(
          'max-lg:hidden flex-shrink-0 w-14 flex flex-col items-center border-r border-[var(--line)] bg-[var(--surf-1)]',
          // Chat's shell is height-constrained (h-dvh flex), so the spine
          // just fills it; the dashboard, markets and wallet PAGES scroll,
          // so it rides sticky.
          offChat ? 'sticky top-0 h-dvh self-start' : 'h-full',
        )}
        aria-label="Workspace"
      >
        {/* Brand seat — the logo goes home, signed in or out: `/` is the
            market home (2026-11-09, Nate: "when signed in, if the user
            clicks the logo it should go back to the main market home page,
            not the apps page"; it used to open /chat, which lands on APPS).
            `/` is public, so a logo is never a sign-in wall (2026-10-06). */}
        <Link
          href={homeHref}
          title="Pantessa — home"
          aria-label="Pantessa home"
          className="grid place-items-center w-full h-14 flex-shrink-0 border-b border-[var(--line)] text-white hover:bg-[var(--surf-2)] transition-colors"
        >
          <YeetfulMark size={25} />
        </Link>

        <div className="flex flex-col items-center gap-1 pt-2 w-full px-1">
          {/* MARKETS is a destination PAGE (/markets → /t/<symbol>), not a
              drawer tab — it sits first among the seats because the chart
              that executes is the front door (2026-09-11). */}
          <Link
            href={homeHref}
            title="Markets — stocks 24/7, spot, perps; the chart that executes"
            aria-label="MARKETS"
            aria-current={onMarkets ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onMarkets
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onMarkets && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <CandlestickChart className="w-[18px] h-[18px]" />
            <span className="mono text-[9px] font-medium tracking-wide">MARKETS</span>
          </Link>

          {/* APPS sits above SCAN in the column (2026-12-17, Nate: "move apps
              above X Handle and rename Handle to Scan"). JOBS and LINKS stay
              below it. The phone bar folds APPS into MORE, so only its label
              changes there. */}
          {tabsAboveWallet.filter((t) => t.tab === 'mcps').map(desktopTab)}

          <Link
            href={CALLED_HREF}
            title={CALLED_TITLE}
            aria-label="SCAN"
            aria-current={onCalled ? 'page' : undefined}
            data-seat="called"
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onCalled
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onCalled && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <XLogo className="w-4 h-4 my-px" />
            <span className="mono text-[9px] font-medium tracking-wide">SCAN</span>
          </Link>

          {tabsAboveWallet.filter((t) => t.tab !== 'mcps').map(desktopTab)}

          {/* WALLET is a destination PAGE (/wallet: the "Wallet details"
              window given the whole screen). It came in above DOCS
              (2026-09-11) and moved up under LINKS (2026-09-14, Nate: "make
              wallet higher just below Links"). It wears the active state on
              its own page. */}
          <SpineLink
            href={WALLET_PAGE_HREF}
            title={WALLET_TITLE}
            aria-label="WALLET"
            aria-current={onWallet ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onWallet
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onWallet && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <span className="relative"><Wallet className="w-[18px] h-[18px]" /><SpineGuideDot tab="wallet" /></span>
            <span className="mono text-[9px] font-medium tracking-wide">WALLET</span>
          </SpineLink>

          {tabsBelowWallet.filter((t) => !DESKTOP_HIDDEN_TABS.has(t.tab)).map(desktopTab)}

          {/* LEADERS + ANALYTICS are public destination PAGES (2026-10-15):
              the system's progress in the open, seated under the personal
              work and above DOCS. Plain links — the pages are public, so
              there is no door to open. Each lights on its own page. */}
          {/* COMMUNITY (2026-11-09): the feed and the rooms, public, directly
              above LEADERS. A plain link; lit on /community and every room. */}
          {SHOW_COMMUNITY_SEAT && (
          <Link
            href={COMMUNITY_HREF}
            title={COMMUNITY_TITLE}
            aria-label="COMMUNITY"
            aria-current={onCommunity ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onCommunity
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onCommunity && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <Flame className="w-[18px] h-[18px]" />
            <span className="mono text-[8px] font-medium tracking-normal">COMMUNITY</span>
          </Link>
          )}
          {SHOW_LEADERS_SEAT && (
          <Link
            href={LEADERBOARD_HREF}
            title={LEADERBOARD_TITLE}
            aria-label="LEADERS"
            aria-current={onLeaderboard ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onLeaderboard
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onLeaderboard && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <Trophy className="w-[18px] h-[18px]" />
            <span className="mono text-[9px] font-medium tracking-wide">LEADERS</span>
          </Link>
          )}
          {showAnalytics && (
          <Link
            href={ANALYTICS_HREF}
            title={ANALYTICS_TITLE}
            aria-label="ANALYTICS"
            aria-current={onAnalytics ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onAnalytics
                ? 'bg-[var(--surf-2)] text-white'
                : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onAnalytics && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <ChartColumn className="w-[18px] h-[18px]" />
            <span className="mono text-[9px] font-medium tracking-wide">ANALYTICS</span>
          </Link>
          )}

          {/* DOCS is a destination PAGE, seated under CHATS (2026-09-11,
              Nate) — the docs left the brochure nav's reach once the nav
              left the app. */}
          <Link
            href="/docs"
            title="Docs — how Pantessa builds, guards and signs"
            aria-label="DOCS"
            aria-current={onDocs ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onDocs ? 'bg-[var(--surf-2)] text-white' : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onDocs && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <BookOpen className="w-[18px] h-[18px]" />
            <span className="mono text-[9px] font-medium tracking-wide">DOCS</span>
          </Link>
          {/* BLOG (2026-12-10, Nate: "we can [add] blog to the left panel as well"): public, a plain link, under DOCS. */}
          <Link
            href={BLOG_HREF}
            title="Blog — notes from Pantessa"
            aria-label="BLOG"
            aria-current={onBlog ? 'page' : undefined}
            className={cn(
              'relative w-12 flex flex-col items-center gap-0.5 py-1.5 rounded-lg transition-colors',
              onBlog ? 'bg-[var(--surf-2)] text-white' : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
            )}
          >
            {onBlog && (
              <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
            )}
            <Newspaper className="w-[18px] h-[18px]" />
            <span className="mono text-[9px] font-medium tracking-wide">BLOG</span>
          </Link>
        </div>

        <div className="flex-1" />

        {/* The labeled way out. The dashboard is settings now — the links
            studio moved into the spine's LINKS tab — so the seat says so and
            wears a gear. On the dashboard it wears the active state. */}
        <SpineLink
          href="/dashboard"
          title="Settings — creator page, keys, billing, account"
          aria-label="Settings"
          className={cn(
            'relative w-12 flex flex-col items-center gap-0.5 py-1.5 mb-2 rounded-lg transition-colors',
            onDashboard
              ? 'bg-[var(--surf-2)] text-white'
              : 'text-[color:var(--muted)] hover:text-white hover:bg-[var(--surf-2)]',
          )}
        >
          {onDashboard && (
            <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-[var(--accent)]" />
          )}
          <Settings className="w-[18px] h-[18px]" />
          <span className="mono text-[9px] font-medium tracking-wide">SETTINGS</span>
        </SpineLink>
      </aside>

      {/* ── Phone: the bar. Fixed over the phone screens (z-45) so the seats
          stay reachable; modals (z-70) and sheets (z-90) cover it. The
          surface shells reserve its height (the frame, lib/phone-shell). ── */}
      <nav
        data-spine-bar=""
        className="lg:hidden fixed inset-x-0 bottom-0 z-50 flex items-stretch border-t border-[var(--line)] bg-[var(--bg)] pb-[env(safe-area-inset-bottom)]"
        aria-label="Workspace"
      >
        <Link
          href={homeHref}
          title="Markets — stocks 24/7, spot, perps; the chart that executes"
          aria-label="MARKETS"
          aria-current={onMarkets ? 'page' : undefined}
          onClick={pageSeatClick('markets')}
          className={cn(PHONE_SEAT, onMarkets ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onMarkets && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <CandlestickChart className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">MARKETS</span>
        </Link>
        <Link
          href={CALLED_HREF}
          title={CALLED_TITLE}
          aria-label="SCAN"
          aria-current={onCalled ? 'page' : undefined}
          data-seat="called"
          className={cn(PHONE_SEAT, onCalled ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onCalled && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <XLogo className="w-4 h-4 my-px" />
          <span className="mono text-[10px] font-medium tracking-wide">SCAN</span>
        </Link>
        {tabsAboveWallet.map(mobileTab)}
        <SpineLink
          href={WALLET_PAGE_HREF}
          title={WALLET_TITLE}
          aria-label="WALLET"
          aria-current={onWallet ? 'page' : undefined}
          onClick={pageSeatClick('wallet')}
          className={cn(PHONE_SEAT, onWallet ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onWallet && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <span className="relative"><Wallet className="w-[18px] h-[18px]" /><SpineGuideDot tab="wallet" /></span>
          <span className="mono text-[10px] font-medium tracking-wide">WALLET</span>
        </SpineLink>
        {tabsBelowWallet.map(mobileTab)}
        {SHOW_COMMUNITY_SEAT && (
        <Link
          href={COMMUNITY_HREF}
          title={COMMUNITY_TITLE}
          aria-label="COMMUNITY"
          aria-current={onCommunity ? 'page' : undefined}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onCommunity ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onCommunity && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <Flame className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">COMMUNITY</span>
        </Link>
        )}
        {SHOW_LEADERS_SEAT && (
        <Link
          href={LEADERBOARD_HREF}
          title={LEADERBOARD_TITLE}
          aria-label="LEADERS"
          aria-current={onLeaderboard ? 'page' : undefined}
          onClick={pageSeatClick('leaderboard')}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onLeaderboard ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onLeaderboard && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <Trophy className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">LEADERS</span>
        </Link>
        )}
        {showAnalytics && (
        <Link
          href={ANALYTICS_HREF}
          title={ANALYTICS_TITLE}
          aria-label="ANALYTICS"
          aria-current={onAnalytics ? 'page' : undefined}
          onClick={pageSeatClick('analytics')}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onAnalytics ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onAnalytics && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <ChartColumn className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">ANALYTICS</span>
        </Link>
        )}
        <Link
          href="/docs"
          title="Docs — how Pantessa builds, guards and signs"
          aria-label="DOCS"
          aria-current={onDocs ? 'page' : undefined}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onDocs ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onDocs && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <BookOpen className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">DOCS</span>
        </Link>
        <Link
          href={BLOG_HREF}
          title="Blog — notes from Pantessa"
          aria-label="BLOG"
          aria-current={onBlog ? 'page' : undefined}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onBlog ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onBlog && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <Newspaper className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">BLOG</span>
        </Link>
        <SpineLink
          href="/dashboard"
          title="Settings — creator page, keys, billing, account"
          aria-label="Settings"
          onClick={pageSeatClick('settings')}
          className={cn(PHONE_SEAT, 'max-sm:hidden', onDashboard ? 'text-white' : 'text-[color:var(--muted)]')}
        >
          {onDashboard && (
            <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
          )}
          <Settings className="w-[18px] h-[18px]" />
          <span className="mono text-[10px] font-medium tracking-wide">SETTINGS</span>
        </SpineLink>
        {/* MORE — phones only (below sm). TEAM, DOCS and SETTINGS ride here
            so the seats before it keep legible labels at 375px. It opens a
            Sheet (D3): a scrim closes it, so does Escape, a swipe, the back
            gesture and this seat again. */}
        <div className="relative flex-1 flex sm:hidden">
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            title="More — docs, blog and settings"
            aria-label="More"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            data-sheet-open="more"
            className={cn(PHONE_SEAT, moreLit || moreOpen ? 'text-white' : 'text-[color:var(--muted)]')}
          >
            {moreLit && (
              <span aria-hidden className="absolute -top-px inset-x-2 h-0.5 bg-[var(--accent)]" />
            )}
            <Ellipsis className="w-[18px] h-[18px]" />
            <span className="mono text-[10px] font-medium tracking-wide">MORE</span>
          </button>
        </div>
      </nav>
      <Sheet id="more" open={moreOpen} onClose={() => setMoreOpen(false)} title="More" size="auto">
        <div role="menu" aria-label="More destinations" className="p-2 pb-3">
          {moreTabs.map((t) => (
            <button
              key={t.tab}
              type="button"
              role="menuitem"
              aria-current={!offChat && seatForScreen(phoneScreen) === t.tab ? 'page' : undefined}
              onClick={() => {
                setMoreOpen(false)
                pickPhone(t.tab)
              }}
              className={moreItem}
            >
              <t.Icon className="w-[18px] h-[18px] flex-shrink-0" />
              <span className="min-w-0">
                <span className="block text-[15px] font-medium text-[color:var(--fg)]">{PHONE_MORE_COPY[t.tab]?.name ?? t.label}</span>
                <span className="block text-[12px] truncate">{PHONE_MORE_COPY[t.tab]?.line ?? t.title}</span>
              </span>
            </button>
          ))}
          {SHOW_COMMUNITY_SEAT && (
          <Link href={COMMUNITY_HREF} role="menuitem" aria-current={onCommunity ? 'page' : undefined} onClick={() => setMoreOpen(false)} className={moreItem}>
            <Flame className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Community</span>
              <span className="block text-[12px] truncate">Chart ideas, videos and trades with proof</span>
            </span>
          </Link>
          )}
          {SHOW_LEADERS_SEAT && (
          <Link href={LEADERBOARD_HREF} role="menuitem" aria-current={onLeaderboard ? 'page' : undefined} onClick={() => setMoreOpen(false)} className={moreItem}>
            <Trophy className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Leaderboard</span>
              <span className="block text-[12px] truncate">Who moved the money</span>
            </span>
          </Link>
          )}
          {showAnalytics && (
          <Link href={ANALYTICS_HREF} role="menuitem" aria-current={onAnalytics ? 'page' : undefined} onClick={() => setMoreOpen(false)} className={moreItem}>
            <ChartColumn className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Analytics</span>
              <span className="block text-[12px] truncate">The whole system, in the open</span>
            </span>
          </Link>
          )}
          <Link href="/docs" role="menuitem" aria-current={onDocs ? 'page' : undefined} onClick={() => setMoreOpen(false)} className={moreItem}>
            <BookOpen className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Docs</span>
              <span className="block text-[12px] truncate">How Pantessa builds, guards and signs</span>
            </span>
          </Link>
          <Link href={BLOG_HREF} role="menuitem" aria-current={onBlog ? 'page' : undefined} onClick={() => setMoreOpen(false)} className={moreItem}>
            <Newspaper className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Blog</span>
              <span className="block text-[12px] truncate">Notes from Pantessa</span>
            </span>
          </Link>
          <Link
            href="/dashboard"
            role="menuitem"
            aria-current={onDashboard ? 'page' : undefined}
            onClick={(e) => {
              setMoreOpen(false)
              // The sheet unmounts as it closes, so a door can't live in it
              // (a SpineLink's would go with it): a signed-out visitor gets
              // the spine's own door.
              const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
              if (plain && openDoorFor('/dashboard')) e.preventDefault()
            }}
            className={moreItem}
          >
            <Settings className="w-[18px] h-[18px] flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-[color:var(--fg)]">Settings</span>
              <span className="block text-[12px] truncate">Creator page, keys, billing, account</span>
            </span>
          </Link>
        </div>
      </Sheet>
      {/* Where the open door leads, readable by a drive (the modal keeps its
          redirectTo to itself): the squad's proof that a signed-out visitor's
          seat tap opens the door AIMED at that seat's target. */}
      {doorTo && <span hidden data-spine-door-to={doorTo} />}
      {doorTo && <CreateAccountModal onClose={() => setDoorTo(null)} redirectTo={doorTo} />}
    </>
  )
}
