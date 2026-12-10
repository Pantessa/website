import Footer from '@/components/Footer'
import DocsSidebar from '@/components/DocsSidebar'
import DocsHeadingAnchors from '@/components/DocsHeadingAnchors'
import { DocsToc } from '@/components/docs'
import AppFrame from '@/components/app-frame/AppFrame'
import './docs.css'

// ALWAYS APP MODE (2026-12-10, Nate: "same always app mode for docs page can
// we add the left side bar so it's easy to get back and remove the header"):
// the docs stand beside the spine for everyone (components/app-frame/AppFrame),
// the brochure nav is gone here, and the spine's logo is the way home, so the
// rail's own collapse/home header left with it.
//
// Docs shell: FULL-WIDTH (no --maxw cap) with a sticky left rail. Content
// pages are server components — the copy must be crawlable, not hydrated in.
// The page sits in .docs__page; DocsToc ("On this page") is its right column
// at >=1280px and renders nothing on a page with fewer than three h2s.

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppFrame>
      <div className="docs">
        <aside className="docs__rail">
          <p className="docs__railtitle mono">DOCS</p>
          <DocsSidebar />
        </aside>
        <main className="docs__main">
          <div className="docs__page">{children}</div>
          <DocsToc />
        </main>
      </div>
      <DocsHeadingAnchors />
      <Footer />
    </AppFrame>
  )
}
