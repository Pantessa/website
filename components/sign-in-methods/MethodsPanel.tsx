// The sign-in methods block as it looks, with no sign-in SDK in it: SignInMethods
// feeds it, and scripts/sign-in-methods-shot.tsx renders each state of it
// to see them without a real sign-in (decision 3). Its CSS is imported by
// SignInMethods, so node can import this file.

import type { FormEvent, Ref } from 'react'
import { Check, Loader2, Mail } from 'lucide-react'
import { Card } from '@/lib/dashboard-ui'
import { LINK_WARNING, METHOD_LABEL, linkConfirmWords, type MethodId } from './words'

export type MethodsNote = { kind: 'ok' | 'err'; text: string } | null
export type EmailStep = 'closed' | 'address' | 'code'

export type MethodsView =
  | { state: 'external' }
  | { state: 'loading' }
  | {
      state: 'ready'
      rows: MethodId[]
      has: Record<MethodId, { on: boolean; detail: string | null }>
      busy: MethodId | null
      note: MethodsNote
      emailStep: EmailStep
      email: string
      otp: string
      /** The method whose Add was pressed once and waits for the second press. */
      confirm?: MethodId | null
    }

export type MethodsHandlers = {
  onAdd: (id: MethodId) => void
  /** Second press: the link really starts. */
  onConfirm: (id: MethodId) => void
  onCancel: () => void
  onEmail: (v: string) => void
  onOtp: (v: string) => void
  onSendCode: (e: FormEvent) => void
  onVerify: (e: FormEvent) => void
  fieldRef?: Ref<HTMLInputElement>
}

const NOOP: MethodsHandlers = { onAdd: () => {}, onConfirm: () => {}, onCancel: () => {}, onEmail: () => {}, onOtp: () => {}, onSendCode: () => {}, onVerify: () => {} }

export function MethodsPanel({ view, on = NOOP }: { view: MethodsView; on?: MethodsHandlers }) {
  if (view.state === 'external') {
    return (
      <Card className="mt-6">
        <div id="sign-in-methods" className="scroll-mt-24" data-signin-methods="external">
          <p className="text-sm font-semibold text-[color:var(--fg)]">Sign-in methods</p>
          <p className="text-xs text-[color:var(--muted-2)] mt-1">
            You sign in with your own wallet. Email, Google, Apple and X sign-in are for accounts made here.
          </p>
        </div>
      </Card>
    )
  }
  return (
    <Card className="mt-6">
      <div id="sign-in-methods" className="scroll-mt-24" data-signin-methods={view.state === 'loading' ? 'loading' : 'embedded'}>
        <p className="text-sm font-semibold text-[color:var(--fg)]">Sign-in methods</p>
        <p className="text-xs text-[color:var(--muted-2)] mt-1">
          Each one opens this same wallet, here and in the iPhone app. Add the ones you use.
        </p>
        {view.state === 'loading' ? (
          <p className="mt-3 text-xs text-[color:var(--muted)] flex items-center gap-2" role="status">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Checking your sign-in methods…
          </p>
        ) : (
          <>
            <p className="mt-3 text-xs text-[color:var(--fg)]" data-signin-methods-warning="">
              {LINK_WARNING}
            </p>
            <ul className="mt-3 divide-y divide-[var(--line)] border-y border-[var(--line)]">
              {view.rows.map((id) => {
                const m = view.has[id]
                return (
                  <li key={id} className="flex items-center justify-between gap-3 py-2.5 min-h-[52px]" data-signin-method={id} data-on={m.on ? '1' : '0'}>
                    <span className="min-w-0">
                      <span className="block text-sm text-[color:var(--fg)]">{METHOD_LABEL[id]}</span>
                      <span className="block text-xs text-[color:var(--muted-2)] truncate">{m.on ? m.detail ?? 'On' : 'Not added'}</span>
                    </span>
                    {m.on ? (
                      <span className="flex items-center gap-1 text-xs text-[color:var(--up)]">
                        <Check className="w-4 h-4" aria-hidden /> On
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="signin-methods__add"
                        disabled={view.busy !== null}
                        aria-busy={view.busy === id}
                        onClick={() => on.onAdd(id)}
                      >
                        {view.busy === id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                        Add {METHOD_LABEL[id]}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
            {view.confirm && (
              <div className="mt-3" role="group" aria-label={`Add ${METHOD_LABEL[view.confirm]}`} data-signin-confirm={view.confirm}>
                <p className="text-xs text-[color:var(--fg)]">{linkConfirmWords(view.confirm)}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="signin-methods__add" disabled={view.busy !== null} onClick={() => on.onConfirm(view.confirm!)}>
                    Yes, add {METHOD_LABEL[view.confirm]}
                  </button>
                  <button type="button" className="signin-methods__add" disabled={view.busy !== null} onClick={on.onCancel}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {view.emailStep === 'address' && (
              <form onSubmit={on.onSendCode} className="mt-3 flex gap-2">
                <label className="sr-only" htmlFor="sim-email">Email</label>
                <input
                  ref={on.fieldRef}
                  id="sim-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={view.email}
                  onChange={(e) => on.onEmail(e.target.value)}
                  className="signin-methods__input"
                />
                <button type="submit" className="signin-methods__add" disabled={view.busy !== null}>
                  {view.busy === 'email' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Mail className="w-4 h-4" aria-hidden />}
                  Send code
                </button>
              </form>
            )}
            {view.emailStep === 'code' && (
              <form onSubmit={on.onVerify} className="mt-3 flex gap-2">
                <label className="sr-only" htmlFor="sim-otp">Code from your email</label>
                <input
                  ref={on.fieldRef}
                  id="sim-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6-digit code"
                  value={view.otp}
                  onChange={(e) => on.onOtp(e.target.value.replace(/\D/g, ''))}
                  className="signin-methods__input"
                />
                <button type="submit" className="signin-methods__add" disabled={view.busy !== null}>
                  {view.busy === 'email' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                  Add email
                </button>
              </form>
            )}
            {view.note && (
              <p
                className={view.note.kind === 'err' ? 'mt-3 text-xs text-[color:var(--sell)]' : 'mt-3 text-xs text-[color:var(--fg)]'}
                role={view.note.kind === 'err' ? 'alert' : 'status'}
              >
                {view.note.text}
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  )
}
