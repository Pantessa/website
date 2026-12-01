// /app/pair: pair the iPhone app with a code from a signed-in computer
// (squad ios-connect, 2026-11-30). An account page: never indexed.

import type { Metadata } from 'next'
import AppPair from '@/components/app-connect/AppPair'

export const metadata: Metadata = {
  title: 'Pair your iPhone · Pantessa',
  description: 'Pair the Pantessa iPhone app with your account.',
  robots: { index: false, follow: false },
}

export default function AppPairPage() {
  return <AppPair />
}
