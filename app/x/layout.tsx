import type { ReactNode } from 'react'
import AppFrame from '@/components/app-frame/AppFrame'
import '@/components/called/called-record.css'

// /x INSIDE THE APP (2026-12-10): every Called it page stands beside the
// spine (components/app-frame/AppFrame); the X seat lights by path.
export default function CalledLayout({ children }: { children: ReactNode }) {
  return <AppFrame>{children}</AppFrame>
}
