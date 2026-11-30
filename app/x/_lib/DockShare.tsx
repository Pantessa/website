'use client'

// The docked "Share" on a record and on one call (/x/<handle>/<SYM>[?call=]).
// An anchor to the page's share section first (it works with no script); on a
// phone with a share sheet the press opens the sheet instead (dock-share.ts
// says when). The words are handed in whole from the server: the same post
// the share row's "Post on X" sends. Nothing here composes a word.
import type { ReactNode } from 'react'
import type { SharePost } from '@/lib/share-posts'
import { afterSheet, dockShareMode } from './dock-share'

export default function DockShare({ post, className, journey, children }: { post: SharePost; className: string; journey: string; children: ReactNode }) {
  return (
    <a
      href="#share"
      className={className}
      data-journey={journey}
      onClick={(e) => {
        const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
        const coarse = typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches === true
        if (dockShareMode({ canShare, coarse }) !== 'sheet') return
        e.preventDefault()
        navigator.share({ title: post.title, text: post.text, url: post.url }).then(
          () => undefined,
          (err: unknown) => {
            if (afterSheet(err) === 'section') document.getElementById('share')?.scrollIntoView({ block: 'start' })
          },
        )
      }}
    >
      {children}
    </a>
  )
}
