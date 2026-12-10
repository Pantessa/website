import type { ReactNode } from 'react'
import AppFrame from '@/components/app-frame/AppFrame'

// /blog INSIDE THE APP (2026-12-10, Nate: "we can [add] blog to the left
// panel as well"): the index and every post stand beside the spine
// (components/app-frame/AppFrame); the BLOG seat lights by path.
export default function BlogLayout({ children }: { children: ReactNode }) {
  return <AppFrame>{children}</AppFrame>
}
