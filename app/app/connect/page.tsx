// /app/connect: where the iPhone app sends a person to sign in (squad
// ios-connect, 2026-11-30). It shows inside iOS's sign-in sheet. The page is
// its query (challenge, state, name), so it is never indexed and never cached
// as one static shell: the client part reads the query.

import { Suspense } from 'react'
import type { Metadata } from 'next'
import AppConnect from '@/components/app-connect/AppConnect'

export const metadata: Metadata = {
  title: 'Connect this iPhone · Pantessa',
  description: 'Connect the Pantessa iPhone app to your account.',
  robots: { index: false, follow: false },
}

export default function AppConnectPage() {
  return (
    <Suspense fallback={null}>
      <AppConnect />
    </Suspense>
  )
}
