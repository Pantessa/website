'use client'

// The privacy question, for visitors in the EEA, the UK and Switzerland only
// (lib/consent-rules has the rule and the list of what the answer covers).
//
// One sentence and two buttons of the same size. Either press closes it and
// is remembered for a year; it is not a dialog, takes no focus and covers no
// control (it sits in the ask pill's seat, which steps aside while it is up;
// on a page that is its own composer, the chat and an intent link, the bottom
// edge is taken, so it sits under the top bar instead).
// Until Agree is pressed nothing optional runs, so ignoring it is a "no".
//
// PrivacyChoiceItem / PrivacyChoiceControl put the question back on the
// screen from the footer and the privacy page: a choice has to be as easy to
// change as it was to make.

import { useEffect, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { askDoorHidden } from '@/lib/ask-door'
import './privacy-ask.css'
import { closeConsentPrompt, consentAsked, consentChoice, loadConsentRegion, reopenConsent, setConsent, subscribeConsent, useConsent, useConsentPromptOpen } from '@/lib/consent'

export const PRIVACY_ASK_TEXT = 'May Pantessa record how you use this site and remember the link that brought you here? No ads. Nothing sold.'

export default function PrivacyAsk() {
  const open = useConsentPromptOpen()
  const state = useConsent()
  const pathname = usePathname() ?? ''

  useEffect(() => {
    loadConsentRegion()
  }, [])

  if (!open) return null
  // Reopened by someone who already answered: say what the answer was, and
  // let them leave it as it is.
  const settled = state === 'granted' || state === 'denied'
  return (
    <aside className="pask" role="region" aria-label="Privacy choice" data-seat={askDoorHidden(pathname) ? 'top' : undefined}>
      <p className="pask__text">
        {PRIVACY_ASK_TEXT}{' '}
        <Link className="pask__more" href="/docs/privacy#cookies">
          Details
        </Link>
      </p>
      <div className="pask__acts">
        <button type="button" className="pask__btn" data-on={state === 'denied' ? '' : undefined} onClick={() => setConsent('no')}>
          Decline
        </button>
        <button type="button" className="pask__btn pask__btn--yes" data-on={state === 'granted' ? '' : undefined} onClick={() => setConsent('yes')}>
          Agree
        </button>
        {settled && (
          <button type="button" className="pask__close" aria-label="Close, keep my choice" onClick={closeConsentPrompt}>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="square" />
            </svg>
          </button>
        )}
      </div>
    </aside>
  )
}

const serverNull = () => null
const serverFalse = () => false

/** Shown to a visitor who was asked, or who has an answer on this device. */
function useHasChoiceToMake(): boolean {
  return useSyncExternalStore(subscribeConsent, () => consentAsked() === true || consentChoice() !== null, serverFalse)
}

/** The footer's "Privacy choices" row. Renders nothing for a visitor who is
 *  not asked and never answered. */
export function PrivacyChoiceItem() {
  const show = useHasChoiceToMake()
  if (!show) return null
  return (
    <li>
      <button type="button" className="footer__choice" onClick={reopenConsent}>
        Privacy choices
      </button>
    </li>
  )
}

/** The privacy page's control: what this device answered, and a way to
 *  change it. Open to every visitor, asked or not. */
export function PrivacyChoiceControl() {
  const choice = useSyncExternalStore(subscribeConsent, consentChoice, serverNull)
  const state = useConsent()
  const now =
    choice === 'yes' ? 'You agreed on this device.'
    : choice === 'no' ? 'You declined on this device.'
    : state === 'ask' ? 'You have not answered yet, so none of it is running.'
    : state === 'denied' ? 'Your browser sends a do-not-track signal, so none of it is running.'
    : 'You have not been asked on this device.'
  return (
    <p className="pask-control">
      <span>{now}</span>{' '}
      <button type="button" className="pask-control__btn" onClick={reopenConsent}>
        {choice ? 'Change my choice' : 'Choose'}
      </button>
    </p>
  )
}
