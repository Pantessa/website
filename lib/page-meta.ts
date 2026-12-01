// ─────────────────────────────────────────────────────────────────────────
//  ONE way to write a route's metadata (squad seo, lane meta, 2026-11-30).
//
//  Next REPLACES a parent's `openGraph` / `twitter` / `alternates` object with
//  the page's (no deep merge). A page that set no `openGraph` inherited the
//  root layout's, whose `og:url` is the site root, so `/markets` told every
//  scraper it was `/`; a page that set its own `openGraph` without `url` had
//  no `og:url` at all, and most public pages had no canonical. This helper
//  writes them together so they cannot drift:
//
//    pageMeta({ path, title, description })  → indexable page:
//      canonical = og:url = SITE_URL + path, og + twitter title/description
//    pageMeta({ ..., index: false })         → state-only / private page:
//      `noindex, follow`, no canonical, no og:url
//
//  Length budget (what a results page shows without cutting): title ≤ 60,
//  description ≤ 155. Static copy is written to fit (scripts/seo-meta-pins.ts
//  pins it); `clip()` is for strings built from data (a name, a server's own
//  description), never for copy we write.
// ─────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next'
import { SITE_URL, absoluteUrl } from '@/lib/site-url'

export const TITLE_MAX = 60
export const DESCRIPTION_MAX = 155

/** One card shape that both og:image and twitter:image accept. */
type Images = { url: string; width?: number; height?: number; alt?: string; type?: string }[]

export type PageMetaInput = {
  /** Site-relative path of THIS page, no query: `/markets`, `/i/stake-eth`. */
  path: string
  title: string
  description: string
  /** false → `noindex, follow` and no canonical. Default true. */
  index?: boolean
  /** Social card. Omit to keep the route's file-based opengraph-image. */
  images?: Images
  /** og:type. Default 'website'. */
  type?: 'website' | 'article' | 'profile'
  /** Social title/description when they should differ from the search ones. */
  socialTitle?: string
  socialDescription?: string
  /** 'summary' for a small card. Default 'summary_large_image'. */
  card?: 'summary' | 'summary_large_image'
}

/** Cut a data-built string to `max` characters at a word boundary, with "…". */
export function clip(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.—–-]+$/, '')}…`
}

export function pageMeta(input: PageMetaInput): Metadata {
  const { path, title, description, index = true, images, type = 'website', card = 'summary_large_image' } = input
  const socialTitle = input.socialTitle ?? title
  const socialDescription = input.socialDescription ?? description
  if (!index) {
    return {
      title,
      description,
      robots: { index: false, follow: true },
      openGraph: { title: socialTitle, description: socialDescription, siteName: 'Pantessa', type, ...(images ? { images } : {}) },
      twitter: { card, title: socialTitle, description: socialDescription, ...(images ? { images } : {}) },
    }
  }
  // The home is the bare origin (what the sitemap and every earlier canonical said).
  const url = path === '/' ? SITE_URL : absoluteUrl(path)
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title: socialTitle, description: socialDescription, url, siteName: 'Pantessa', type, ...(images ? { images } : {}) },
    twitter: { card, title: socialTitle, description: socialDescription, ...(images ? { images } : {}) },
  }
}
