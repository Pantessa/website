// The site's web fonts, self-hosted by next/font (squad seo, speed lane, 2026-11-30).
//
// They used to come from one Google Fonts stylesheet in <head>: a request to a
// second host that blocked the first paint of every page, then a third host for
// the files. next/font fetches the same families at BUILD time and serves them
// from this origin with the page's own CSS; the browser never talks to Google.
//
// The family NAMES stay exactly as the stylesheets spell them ('Fraunces',
// 'Geist', 'Geist Mono', 'Archivo', 'Hanken Grotesk', 'Newsreader'): the
// @font-face rules next/font writes carry the plain name, so every
// `font-family: 'Fraunces', …` and the `--font-*` variables in
// app/x402-design.css work unchanged. Instrument Serif was dropped: its only
// use was a fallback behind Fraunces (lib/chart-share).
//
// None is preloaded: each file loads when a rule first asks for it. Measured
// (Lighthouse, mobile): preloading Geist, Geist Mono and Fraunces put ~115 KB of
// fonts ahead of the page's own scripts and the lab LCP on /t got worse, not
// better. All `swap`: text paints at once in the fallback and changes face when
// the file lands.
//
// next/font downloads these from Google while `next build` runs. A build with
// no network fails here rather than shipping a page without its fonts.
import { Archivo, Fraunces, Geist, Geist_Mono, Hanken_Grotesk, Newsreader } from 'next/font/google'

const geist = Geist({ subsets: ['latin'], display: 'swap', preload: false, variable: '--nf-geist' })
const geistMono = Geist_Mono({ subsets: ['latin'], display: 'swap', preload: false, variable: '--nf-geist-mono' })
const fraunces = Fraunces({ subsets: ['latin'], display: 'swap', style: ['normal'], axes: ['opsz'], preload: false, variable: '--nf-fraunces' })
const frauncesItalic = Fraunces({ subsets: ['latin'], display: 'swap', style: ['italic'], axes: ['opsz'], preload: false, variable: '--nf-fraunces-italic' })
const archivo = Archivo({ subsets: ['latin'], display: 'swap', preload: false, variable: '--nf-archivo' })
const hanken = Hanken_Grotesk({ subsets: ['latin'], display: 'swap', preload: false, variable: '--nf-hanken' })
const newsreader = Newsreader({ subsets: ['latin'], display: 'swap', style: ['normal', 'italic'], axes: ['opsz'], preload: false, variable: '--nf-newsreader' })

/** The classes that attach every family's @font-face (and its `--nf-*` variable) to the page. On <body>, never <html>: the theme bootstrap owns <html>'s classes. */
export const FONT_CLASSES = [geist, geistMono, fraunces, frauncesItalic, archivo, hanken, newsreader].map((f) => f.variable).join(' ')
