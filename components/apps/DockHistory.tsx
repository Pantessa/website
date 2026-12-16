'use client'

// PAST CHATS, IN THE CHAT (2026-12-16, Nate: "put chats back in so users can
// see their past chats … so if a user wants to start back on an old chat
// they can"). The desktop column's CHATS seat went on 12-10 because it opened
// the same /chat as APPS; the list went with it. It comes back where the
// conversation is, not as a seat:
//   · a button in the dock's header opens the list over the thread
//     (DockHistoryButton + DockHistory), and
//   · the dock's empty state offers the newest few (DockRecent), so a
//     returning visitor sees the way back before pressing anything.
// The rows are the store's chats (lib/store: the signed-in wallet's from the
// DB, plus this tab's own). Opening one goes through the thread's address
// exactly as the drawer's row does (components/ChatsRailTab), so ChatWorkspace
// loads its messages and turns its apps back on. A phone keeps its CHATS
// screen; nothing here replaces it.

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Globe, History, Loader2, SquarePen, Trash2 } from 'lucide-react'
import { usePathname } from '@/lib/page-path'
import { useYeetfulStore } from '@/lib/store'
import { useAppsUi } from '@/lib/apps-page-ui'
import { chatHrefFor, isDbChatId } from '@/lib/chat-ids'
import { RECENT_CHATS, chatTime, chatTitle, chatWhen, chatWhenLong, recentChats, sortedChats } from '@/lib/chat-history'
import { useSession } from '@/lib/session'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import CreateAccountButton from '@/components/CreateAccountButton'
import { CHATS_DOOR } from '@/lib/first-run'
import './apps.css'
import './dock.css'

/** Open a past chat, start a new one, delete one: the drawer's own moves
 *  (components/ChatsRailTab), with the list put away first. */
function useChatMoves() {
  const router = useRouter()
  const pathname = usePathname()
  const setCurrentChatId = useYeetfulStore((s) => s.setCurrentChatId)
  const deleteChat = useYeetfulStore((s) => s.deleteChat)
  const setHistoryOpen = useAppsUi((s) => s.setHistoryOpen)

  // A thread's row opens it at its address (lib/chat-ids chatHrefFor). A
  // LOCAL thread has none: it lives on the bare /chat, so it is selected
  // here and the bare page keeps it (ChatWorkspace).
  const open = (id: string) => {
    setHistoryOpen(false)
    if (!isDbChatId(id)) setCurrentChatId(id)
    const href = chatHrefFor(id)
    if (pathname !== href) router.push(href)
  }
  const fresh = () => {
    setHistoryOpen(false)
    setCurrentChatId(null)
    if (pathname !== '/chat') router.push('/chat')
  }
  const remove = (id: string) => {
    const wasCurrent = useYeetfulStore.getState().currentChatId === id
    deleteChat(id)
    if (wasCurrent && pathname !== '/chat') router.push('/chat')
  }
  return { open, fresh, remove }
}

/** The header's door to the list. Always there: with nothing kept yet, the
 *  list says how a chat gets kept. */
export function DockHistoryButton() {
  const open = useAppsUi((s) => s.historyOpen)
  const setHistoryOpen = useAppsUi((s) => s.setHistoryOpen)
  return (
    <button
      type="button"
      className="apg-dock__btn"
      onClick={() => setHistoryOpen(!open)}
      aria-label="Past chats"
      aria-expanded={open}
      aria-controls="apgd-hist"
      title="Past chats"
      data-dock-history-open=""
    >
      <History width={16} height={16} aria-hidden />
    </button>
  )
}

/** The list of past chats, over the dock's thread. Renders nothing while it
 *  is put away, so the chat under it is untouched. */
export function DockHistory() {
  const open = useAppsUi((s) => s.historyOpen)
  return open ? <HistoryPanel /> : null
}

function HistoryPanel() {
  const chats = useYeetfulStore((s) => s.chats)
  const chatsLoading = useYeetfulStore((s) => s.chatsLoading)
  const currentChatId = useYeetfulStore((s) => s.currentChatId)
  const setHistoryOpen = useAppsUi((s) => s.setHistoryOpen)
  const { address, needsSignIn, signIn, signingIn } = useSession()
  const moves = useChatMoves()
  const rows = sortedChats(chats)
  const now = Date.now()
  // Kept = on this wallet, on every device. Anything else lives in this tab.
  const kept = !!address && !needsSignIn

  // The list takes the keyboard while it is up, and gives it back to the
  // button that opened it.
  const backRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    backRef.current?.focus()
    return () => {
      const b = document.querySelector<HTMLButtonElement>('[data-chat-dock="open"] [data-dock-history-open]')
      if (b && (!document.activeElement || document.activeElement === document.body)) b.focus()
    }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // A dialog over the page (the sign-in door) owns Escape while it is open.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      e.preventDefault()
      setHistoryOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHistoryOpen])
  // Whatever else moves the conversation (an arrival, a page button's new
  // thread) puts the list away: the thread it moved to must be seen.
  const openedOn = useRef(currentChatId)
  useEffect(() => {
    if (currentChatId !== openedOn.current && currentChatId !== null) setHistoryOpen(false)
    openedOn.current = currentChatId
  }, [currentChatId, setHistoryOpen])

  const signInAct = needsSignIn ? (
    <button type="button" className="apg-btn apg-btn--strong" onClick={() => void signIn()} disabled={signingIn} data-dock-history-signin="">
      {signingIn ? 'Signing in…' : 'Sign in to keep them'}
    </button>
  ) : !address && embeddedEnabled ? (
    // Rule 6: the unified door, no redirectTo on a working page.
    <CreateAccountButton className="apg-btn apg-btn--strong" label="Sign in to keep them" />
  ) : null

  return (
    <section id="apgd-hist" className="apgd-hist" aria-label="Past chats" data-dock-history="">
      <header className="apgd-hist__head">
        <button ref={backRef} type="button" className="apg-dock__btn" onClick={() => setHistoryOpen(false)} aria-label="Back to the chat" title="Back to the chat" data-dock-history-close="">
          <ArrowLeft width={16} height={16} aria-hidden />
        </button>
        <span className="apg-eyebrow apgd-hist__title">
          Your chats
          {rows.length > 0 && <span className="apgd-hist__count">{rows.length}</span>}
        </span>
        <button type="button" className="apg-btn apgd-hist__new" onClick={moves.fresh} data-dock-history-new="">
          <SquarePen width={14} height={14} aria-hidden />
          New chat
        </button>
      </header>

      <div className="apgd-hist__body">
        {chatsLoading && rows.length === 0 && (
          <p className="apgd-hist__note" role="status">
            <Loader2 width={14} height={14} className="animate-spin" aria-hidden /> Loading your chats
          </p>
        )}

        {!chatsLoading && rows.length === 0 && (
          <div className="apgd-hist__empty" data-dock-history-empty="">
            <p className="apgd-hist__lead">{kept ? 'No chats yet.' : CHATS_DOOR.title}</p>
            <p className="apgd-hist__note">{kept ? 'Your first ask starts one. It is kept here, on this wallet, on every device.' : CHATS_DOOR.body}</p>
            {signInAct}
          </div>
        )}

        {rows.length > 0 && (
          <ul className="apgd-chats" data-dock-history-list="">
            {rows.map((c) => {
              const current = c.id === currentChatId
              const title = chatTitle(c.title)
              const when = chatWhen(c.updatedAt ?? c.createdAt, now)
              return (
                <li key={c.id} className="apgd-chat" data-current={current ? '' : undefined}>
                  <button
                    type="button"
                    className="apgd-chat__open"
                    onClick={() => moves.open(c.id)}
                    aria-current={current ? 'true' : undefined}
                    title={`${title}${chatTime(c) ? ` · ${chatWhenLong(c.updatedAt ?? c.createdAt)}` : ''}`}
                    data-dock-history-row={c.id}
                  >
                    <span className="apgd-chat__title">{title}</span>
                    {c.isPublic && <Globe width={12} height={12} className="apgd-chat__pub" aria-label="Shared publicly" />}
                    <span className="apgd-chat__when">{current ? 'open' : when}</span>
                  </button>
                  <button type="button" className="apgd-chat__del" onClick={() => moves.remove(c.id)} aria-label={`Delete the chat ${title}`} title="Delete this chat" data-dock-history-delete="">
                    <Trash2 width={14} height={14} aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {/* A connected wallet that has not signed in: these threads live in
            this tab only (the store does not persist them). Say so, once. */}
        {rows.length > 0 && !kept && (
          <div className="apgd-hist__keep" data-dock-history-keep="">
            <p className="apgd-hist__note">These chats last until this tab closes. Sign in and they stay with your wallet, on every device.</p>
            {signInAct}
          </div>
        )}
      </div>
    </section>
  )
}

/** The newest past chats, under the dock's empty state: the way back to an
 *  old thread, in sight before a first message. Nothing with no past chat. */
export function DockRecent({ phone }: { /** The phone's conversation: "All chats" is its CHATS screen. */ phone?: boolean }) {
  const chats = useYeetfulStore((s) => s.chats)
  const currentChatId = useYeetfulStore((s) => s.currentChatId)
  const setPhoneScreen = useYeetfulStore((s) => s.setPhoneScreen)
  const setHistoryOpen = useAppsUi((s) => s.setHistoryOpen)
  const moves = useChatMoves()
  const others = chats.filter((c) => c.id !== currentChatId).length
  const rows = recentChats(chats, currentChatId)
  if (rows.length === 0) return null
  const now = Date.now()
  return (
    <div className="apgd-recent" data-dock-recent="">
      <div className="apgd-recent__head">
        <span className="apg-eyebrow">Recent chats</span>
        {others > RECENT_CHATS && (
          <button type="button" className="apgd-recent__all" onClick={() => (phone ? setPhoneScreen('history') : setHistoryOpen(true))} data-dock-recent-all="">
            All {others} chats
          </button>
        )}
      </div>
      <ul className="apgd-chats">
        {rows.map((c) => {
          const title = chatTitle(c.title)
          return (
            <li key={c.id} className="apgd-chat">
              <button type="button" className="apgd-chat__open" onClick={() => moves.open(c.id)} title={`${title}${chatTime(c) ? ` · ${chatWhenLong(c.updatedAt ?? c.createdAt)}` : ''}`} data-dock-recent-row={c.id}>
                <span className="apgd-chat__title">{title}</span>
                <span className="apgd-chat__when">{chatWhen(c.updatedAt ?? c.createdAt, now)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
