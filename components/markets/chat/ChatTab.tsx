'use client'

// Chat — the symbol page's open room (/t/<SYMBOL>?tab=chat, 2026-12-07).
//
// One room per market. Anyone reads it with no account; a signed-in visitor
// writes. A signed-out press on Send opens the unified sign-in door in place
// (rule 6: no redirect, the visitor stays on this tab) and HOLDS the message,
// which sends the moment a session lands (components/community/useIdentityDoor).
//
// Every message is a text node: no markdown, no HTML, and a URL is never a
// link. An author is a short 0x or the @handle the wallet claimed. The room
// re-reads every few seconds while the tab is on screen and stops while the
// page is hidden.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Link2, Send } from 'lucide-react'
import { shownError } from '@/lib/fetch-words'
import { useSession } from '@/lib/session'
import type { ChartPair } from '@/lib/charts'
import { CHAT_BODY_MAX, canRemoveChat, mergeChat, type ChatMessage } from '@/lib/symbol-chat-shared'
import { useIdentityDoor } from '@/components/community/useIdentityDoor'
import '../comm.css'
import './symbol-chat.css'

export const CHAT_POLL_MS = 5_000

const clock = (at: number) => {
  const d = new Date(at)
  const today = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return today ? time : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

export default function ChatTab({ symbol, pair }: { symbol: string; pair: ChartPair }) {
  const sym = pair.symbol || symbol
  const { address } = useSession()
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [admin, setAdmin] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  // Follow the newest message unless the reader has scrolled up to read.
  const pinnedRef = useRef(true)
  const door = useIdentityDoor({ onDropped: () => setSending(false) })

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/symbol-chat?symbol=${encodeURIComponent(sym)}`, { cache: 'no-store' })
      const d = (await r.json().catch(() => ({}))) as { messages?: ChatMessage[]; admin?: boolean; error?: string }
      if (!r.ok) throw new Error(d.error ?? '')
      // The read is the room's newest page: it replaces what is shown, so a removed message leaves.
      setMessages((shown) => mergeChat(shown ?? [], d.messages ?? [], { replace: true }))
      setAdmin(d.admin === true)
      setErr(null)
    } catch (e) {
      setErr(shownError(e, 'The chat', 'The chart and the other tabs still work.'))
    }
  }, [sym])

  // Read on arrival, again when a sign-in lands (the admin flag is the session's), then every few seconds while the page is visible.
  useEffect(() => {
    void load()
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, CHAT_POLL_MS)
    const onShow = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [load, address])

  const count = messages?.length ?? 0
  const lastId = messages?.[count - 1]?.id ?? null
  useEffect(() => {
    const el = listRef.current
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight
  }, [lastId])

  const post = useCallback(
    async (text: string) => {
      setSending(true)
      setNote(null)
      try {
        const r = await fetch('/api/symbol-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: sym, body: text }) })
        const d = (await r.json().catch(() => ({}))) as { message?: ChatMessage; error?: string }
        if (!r.ok || !d.message) throw new Error(d.error ?? '')
        pinnedRef.current = true
        setMessages((shown) => mergeChat(shown ?? [], [d.message!]))
        setDraft((now) => (now.trim() === text ? '' : now))
      } catch (e) {
        setNote(shownError(e, 'The chat'))
      } finally {
        setSending(false)
      }
    },
    [sym],
  )

  const send = () => {
    const text = draft.trim()
    if (!text || sending) return
    if (address) void post(text)
    else {
      // Held behind the door: the words stay in the box until they are sent.
      setSending(true)
      door.hold(() => void post(text))
    }
  }

  const remove = async (m: ChatMessage) => {
    setNote(null)
    try {
      const r = await fetch(`/api/symbol-chat?id=${encodeURIComponent(m.id)}`, { method: 'DELETE' })
      const d = (await r.json().catch(() => ({}))) as { error?: string }
      if (!r.ok && r.status !== 404) throw new Error(d.error ?? '')
      setMessages((shown) => (shown ?? []).filter((x) => x.id !== m.id))
    } catch (e) {
      setNote(shownError(e, 'The chat'))
    }
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/t/${sym}?tab=chat`)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setNote('The link did not copy. It is this page’s address.')
    }
  }

  return (
    <section className="symchat" aria-label={`${sym} chat`}>
      <div className="mkc__head">
        <span className="mkc__eyebrow">{sym} chat · open to everyone</span>
        <button type="button" className="mkc__ghost" onClick={() => void copyLink()} data-journey="Asset chat: copy link">
          {copied ? <Check className="inline h-3 w-3" aria-hidden /> : <Link2 className="inline h-3 w-3" aria-hidden />} {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>

      <div
        ref={listRef}
        className="symchat__list"
        role="log"
        aria-live="polite"
        aria-label={`Messages about ${sym}`}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        {messages === null && !err && <p className="mkc__note symchat__status">Loading…</p>}
        {messages && count === 0 && !err && <p className="symchat__empty">No messages about {sym} yet. Say what you see on the chart.</p>}
        {messages?.map((m) => (
          <div key={m.id} className={m.author === address ? 'symchat__msg is-mine' : 'symchat__msg'}>
            <div className="symchat__meta">
              <span className="symchat__author">{m.authorLabel}</span>
              <time dateTime={new Date(m.at).toISOString()}>{clock(m.at)}</time>
              {canRemoveChat(m, address, admin) && (
                <button type="button" className="symchat__remove" onClick={() => void remove(m)} title="Take this message down for everyone">
                  Remove
                </button>
              )}
            </div>
            <p className="symchat__body">{m.body}</p>
          </div>
        ))}
      </div>

      {err && (
        <p className="mkc__err">
          {err}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}

      <form
        className="symchat__compose"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Message the ${sym} chat`}
          maxLength={CHAT_BODY_MAX}
          aria-label={`Message the ${sym} chat`}
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" className="symchat__send" disabled={sending || !draft.trim()} data-journey="Asset chat: send">
          <Send className="h-3.5 w-3.5" aria-hidden />
          {sending ? (address ? 'Sending…' : 'Waiting for sign-in…') : address ? 'Send' : 'Sign in to send'}
        </button>
      </form>
      {note ? <p className="mkc__err">{note}</p> : <p className="mkc__note">Plain text, {CHAT_BODY_MAX} characters. Everyone can read this room. Nothing here is advice.</p>}
      {door.door}
    </section>
  )
}
