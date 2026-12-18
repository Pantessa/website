// The ask door — "ask Pantessa from anywhere" (2026-09-11).
//
// The product's thesis is one sentence in, a guarded transaction out. Until
// now that sentence could only be typed on /chat, on an intent link, or on a
// symbol page's Trade tab; the rest of the site was a brochure you had to
// leave. The door is the site-wide composer: a docked pill on every page, an
// Ask button in the nav, ⌘K anywhere — and the ask RUNS where you are, in a
// sheet, through the same ChatInterface the /i runtime mounts in `simple`
// mode. Your wallet signs; nothing else moves. (A symbol page is the one
// exception since 2026-11-16: its asks run in the app — see `handoff`.)
//
// This module is the door's state (a tiny zustand store any surface can open
// with a prefill) plus the two pure helpers the harness pins:
//   • askDoorNav — chart / markets asks are READS the client already owns:
//     "show me the ETH chart" navigates to /t/ETH, zero turns burned.
//   • askDoorChips — the suggestion row is context-aware: on /t/<sym> it is
//     that symbol's real trade asks (the chip IS the contract), elsewhere the
//     curated example prompts.

import { create } from 'zustand'
import { chartPairFor, isLookOnlySymbol, needsLiveHlTable, normalizeChartSymbol, parseChartAsk } from '@/lib/charts'
import { parseMarketsNavAsk } from '@/lib/markets'
import { EXAMPLE_PROMPTS } from '@/lib/examples'
import { tradeAsks } from '@/lib/trade-asks'
import { ctaBarStep, type CtaBarState } from '@/lib/cta-bar'
import { useSymbolSearch } from '@/lib/symbol-search'

/** A page whose asks run in the app takes the door's SENDS (see `handoff`). */
export type AskHandoff = (text: string, opts?: { mcps?: string[] }) => void

export interface AskDoorChip {
  label: string
  ask: string
}

interface AskDoorState {
  /** The sheet is up: an ask is running in it (or about to). */
  open: boolean
  /** An ask a surface handed over to RUN, not to draft — a wallet flag's
   *  "Fix gas on Arbitrum", a "Rebalance for me" shape. The sheet sends it
   *  the moment it opens (the chip-send contract: the click is the send,
   *  the wallet signature is the gate). `at` makes a repeat of the same
   *  text a fresh handoff. */
  fire: { text: string; at: number; mcps?: string[] } | null
  /** Open the door. ONE PANEL (2026-12-10, Nate: "anytime ask pops up should
   *  be the same search"): the door's composer IS the search panel
   *  (components/markets/search), on every page. Without `send` this opens
   *  that panel, holding `draft` when one is given; with `send: true` the
   *  text runs in the sheet instead. `mcps` names the slugs the ask's gate
   *  needs on — the sheet turns them on first. */
  openDoor: (draft?: string, opts?: { send?: boolean; mcps?: string[] }) => void
  closeDoor: () => void
  /** The sheet took the pending ask. */
  takeFire: () => void
  /** MK2/AI: the symbol brief's chips (the model's picks from OUR menu,
   *  ladder-approved server-side) for the symbol page they were written
   *  on. The door's suggestion row merges them in on /t/<sym>. */
  briefChips: { symbol: string; chips: AskDoorChip[] } | null
  setBriefChips: (v: { symbol: string; chips: AskDoorChip[] } | null) => void
  /** A page whose asks run in the APP (2026-11-16: /t/<sym>, Nate: "let's
   *  not direct AI chat buys or questions to an embed, let's send them to the
   *  app page"). While it is mounted the door still OPENS here as a composer
   *  (⌘K, the pill, the rail's Ask, a draft), but nothing runs in the sheet:
   *  every send (the composer's, a chip's, an `openDoor(…, { send: true })`
   *  from any surface on the page) goes to the page's handoff, which carries
   *  it to /chat with the apps it needs. Cleared on unmount; the sheet runs
   *  asks again. (It replaces `dock`, 2026-09-24, which landed the door in
   *  Ask the chart's inline order ticket.) */
  handoff: AskHandoff | null
  setHandoff: (handoff: AskHandoff | null) => void
}

export const useAskDoor = create<AskDoorState>()((set, get) => ({
  open: false,
  fire: null,
  openDoor: (draft, opts) => {
    const handoff = get().handoff
    if (handoff && opts?.send && typeof draft === 'string' && draft.trim()) {
      set({ open: false })
      handoff(draft.trim(), opts.mcps?.length ? { mcps: opts.mcps } : undefined)
      return
    }
    if (opts?.send && typeof draft === 'string' && draft.trim()) {
      set({ open: true, fire: { text: draft.trim(), at: Date.now(), ...(opts.mcps?.length ? { mcps: opts.mcps } : {}) } })
      return
    }
    useSymbolSearch.getState().openSearch(typeof draft === 'string' ? draft : '')
  },
  closeDoor: () => set({ open: false, fire: null }),
  takeFire: () => set({ fire: null }),
  briefChips: null,
  setBriefChips: (briefChips) => set({ briefChips }),
  handoff: null,
  setHandoff: (handoff) => set({ handoff }),
}))

/** Routes the door never renders on: the chat IS the composer, the embed and
 *  the intent-link runtime own their whole viewport. Pure — pinned. */
export function askDoorHidden(pathname: string): boolean {
  return pathname === '/chat' || pathname.startsWith('/chat/') || pathname.startsWith('/embed') || pathname.startsWith('/i/') || pathname.startsWith('/app/') || pathname.startsWith('/pay/')
}

/** Routes with no search panel and no `/` key: a surface that owns its whole
 *  viewport inside someone else's page or app. Pure. */
export function searchPanelHidden(pathname: string): boolean {
  return pathname.startsWith('/embed') || pathname.startsWith('/i/') || pathname.startsWith('/app/') || pathname.startsWith('/tg')
}

/** The docked pill additionally steps aside where a composer already lives
 *  (the dashboard's DashAskBar). ⌘K still opens the door there. */
export function askDoorPillHidden(pathname: string): boolean {
  // /x is the share landing (squad called-it): a stranger's first screen has one door, "Plot a handle", and the pill floated over its chart.
  return askDoorHidden(pathname) || pathname.startsWith('/dashboard') || pathname === '/x' || pathname.startsWith('/x/')
}

/**
 * A navigation ask → its href, else null. Chart asks land on the symbol page
 * (the chart, the tabs and the order panel — a strictly better answer than
 * the chat overlay for a visitor who isn't in the chat); markets-nav asks
 * likewise. A money verb never matches (parseChartAsk refuses it), so
 * "buy $5 of ETH" stays an action ask. Chartless tokens fall through to the
 * runtime, which refuses them by name.
 */
export function askDoorNav(text: string): string | null {
  const nav = parseMarketsNavAsk(text)
  if (nav) return nav.href
  const chart = parseChartAsk(text)
  if (chart?.pair) return `/t/${chart.pair.symbol}`
  return null
}

/** The symbol a pathname is about (/t/<sym>), when it is a charted one. */
export function askDoorSymbol(pathname: string): string | null {
  const m = pathname.match(/^\/t\/([^/?#]+)/)
  if (!m) return null
  const pair = chartPairFor(normalizeChartSymbol(decodeURIComponent(m[1])))
  return pair?.symbol ?? null
}

/** Context-aware suggestion chips for the door. `brief` (MK2/AI) adds the
 *  symbol brief's chips on that symbol's page — after the trade asks,
 *  deduped by sentence, never on another symbol's page. Without it the
 *  row is byte-identical to before (the SSR pins). */
export function askDoorChips(pathname: string, brief?: { symbol: string; chips: AskDoorChip[] } | null): AskDoorChip[] {
  const sym = askDoorSymbol(pathname)
  if (sym) {
    const pair = chartPairFor(sym)
    if (pair) {
      const asks = tradeAsks(pair).map((a) => ({ label: a.label, ask: a.ask }))
      const seen = new Set(asks.map((a) => a.ask))
      const extra = brief && brief.symbol === sym ? brief.chips.filter((c) => !seen.has(c.ask)).slice(0, 4) : []
      // "What's going on with X" is the read every trader asks first — a
      // planner turn with the venue's own data behind it.
      return [...asks, ...extra, { label: `Why is ${sym} moving?`, ask: `What is moving ${sym} right now — price, 24h change, and the news behind it?` }]
    }
  }
  return EXAMPLE_PROMPTS.map((p) => ({ label: p.label, ask: p.prompt }))
}

/** The composer placeholder: names the symbol on a symbol page. */
export function askDoorPlaceholder(pathname: string): string {
  const sym = askDoorSymbol(pathname)
  // A look-only index (lib/charts): the bar never suggests buying what nothing here trades.
  if (sym && isLookOnlySymbol(sym)) return `Ask anything about ${sym} — why it is moving, its levels, an alert…`
  return sym ? `Ask anything about ${sym} — buy it, protect it, chart it…` : 'Ask Pantessa — swaps, stocks, stop-losses, anything…'
}

/**
 * The pill's words on its FIRST render: the server's, and the browser's while
 * it hydrates. The same as askDoorPlaceholder, except on the page of a market
 * only the venue's live listing knows (`/t/TTWOPERP`, `/t/GOLD`, `/t/ZK`):
 * there it is the plain line. The pill sits in the root layout and is drawn
 * before the page has the listing, so a cold server wrote "Ask Pantessa…"
 * while the browser, handed the listing by the symbol layout, wanted "Ask
 * anything about TTWOPERP…": React #418 and the whole page redrawn, on every
 * load of every such page in production (2026-12-08). A cold server, a warm
 * one and a hydrating browser all agree on this line; the pill names the
 * symbol once it has hydrated.
 */
export function askDoorPlaceholderFirst(pathname: string): string {
  const sym = askDoorSymbol(pathname)
  if (sym && needsLiveHlTable(chartPairFor(sym))) return askDoorPlaceholder('/')
  return askDoorPlaceholder(pathname)
}

// ── The pill as a native FAB on a document-scrolling page (squad
// mobile-native, 2026-09-24, round 2). On a brochure page the pill is the
// phone's only visible Ask (the nav's lives in its drawer), and QA measured it
// over text at 10 of 14 scroll positions on /. A native FAB steps away while
// you read DOWN and comes back when you scroll UP, and it rests at the top
// (arrival) and at the page end (the page-foot reserve keeps the last line
// clear there). The direction, jitter and anchor are PAGES' landing CTA-bar
// rule (lib/cta-bar), reused, with no hero band. Pure: the harness pins it.

/** The pill's state after the page scrolled to `y`, of `maxY` scrollable px. */
export function askPillStep(prev: CtaBarState, y: number, maxY: number): CtaBarState {
  if (y <= 2 || y >= maxY - 2) return { shown: true, anchorY: y }
  return ctaBarStep(prev, y, 0)
}

/** On arrival: shown at the top or the end, away anywhere else (a restored
 *  scroll lands mid-page; the next scroll up brings it back). */
export function askPillInitial(y: number, maxY: number): CtaBarState {
  return { shown: y <= 2 || y >= maxY - 2, anchorY: y }
}
