'use client'

// Vercel Web Analytics, minus the machines. Its own bot filter passed the
// 2026-11 daily crawl (residential IPs, 2023 browsers, Lightpanda), and page
// views went from ~30 a day to ~1,500, every one of them counted as a
// person. Each page view and custom event goes through beforeSend, which
// drops it when the browser says it is driven (navigator.webdriver) or its
// user agent reads as automated (lib/bot-ua, the journey log's same rule).
//
// It is optional, so it waits for the privacy choice (lib/consent): the
// script is not loaded until the visitor is known to be outside the asked
// region or has agreed, and an event is dropped the moment that stops being
// true (a visitor who agreed and then changed their mind).

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'
import { useEffect, useState } from 'react'
import { isAutomatedUa } from '@/lib/bot-ua'
import { consentAllows, useConsent } from '@/lib/consent'

function dropMachines(event: BeforeSendEvent): BeforeSendEvent | null {
  if (!consentAllows()) return null
  try {
    if (navigator.webdriver === true) return null
    if (isAutomatedUa(navigator.userAgent)) return null
  } catch {
    // a browser that cannot answer is counted, as before
  }
  return event
}

export default function SiteAnalytics() {
  const state = useConsent()
  // Once loaded the script stays (it cannot be unloaded); beforeSend is what
  // silences it after a change of mind.
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (state === 'granted') setLoaded(true)
  }, [state])
  if (!loaded) return null
  return <Analytics beforeSend={dropMachines} />
}
