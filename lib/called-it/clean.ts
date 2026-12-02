// What X hands us that we did not write, cleaned at the one place it enters
// (review R16; squad called-it, lane FIX). Pure, no imports: the mappers, the
// store and the browser may all use it.

/** Control characters and the bidi overrides/isolates that reorder whatever shares a line (U+200E/F, U+202A-E, U+2066-9). */
const UNSAFE_NAME = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
export const NAME_MAX = 64

/** A display name as we show it: no control or bidi characters, trimmed, at most NAME_MAX. Empty → `fallback`. */
export function cleanName(raw: unknown, fallback: string, max = NAME_MAX): string {
  if (typeof raw !== 'string') return fallback
  const v = raw.replace(UNSAFE_NAME, '').trim().slice(0, max).trim()
  return v || fallback
}

/** Post text stays X's own words; only NUL goes (Postgres refuses it, and a whole chunk of 500 posts with it). */
export function stripNul(s: string): string {
  return s.includes('\u0000') ? s.replace(/\u0000/g, '') : s
}

// ── X's asset ids (smart cashtags) ───────────────────────────────────────
//
// Measured on stored records, 2026-12-01: where an author picks the exact asset for a cashtag, X's API hands the
// post's text back with the asset's ID in the cashtag's place (`ethereum:native`, `bitcoin:native`,
// `ethereum:0x<40 hex>`), in the same post as plain cashtags (`$BTC`). The id is X's plumbing, not the author's
// words: a reader of the post sees the cashtag. So everything that READS a post's words (the labeler's prompt, the
// quote check, the record) reads them through postWords, and the stored text stays exactly what X returned.

/** An asset id as X's API writes one: `<chain or coin>:native` or `<chain>:0x<address>`, standing alone. */
const ASSET_ID_SOURCE = '(?<![A-Za-z0-9_$#@/.:-])([a-z][a-z0-9-]{1,30}):(native|0x[0-9a-fA-F]{40})(?![A-Za-z0-9])'

/**
 * The cashtag a NATIVE id stands for, where the id can mean one asset only. The first four were read off real
 * posts; the rest are the same spelling for chains whose own coin has one ticker. An id not listed here (a
 * contract address, a coin this table does not know) is never guessed at.
 */
const NATIVE_TICKER: Readonly<Record<string, string>> = {
  ethereum: 'ETH',
  bitcoin: 'BTC',
  zcash: 'ZEC',
  hyperliquid: 'HYPE',
  solana: 'SOL',
  dogecoin: 'DOGE',
  litecoin: 'LTC',
  monero: 'XMR',
  cardano: 'ADA',
}

/**
 * A post's words as its reader sees them: each asset id this file can name becomes its cashtag (`ethereum:native`
 * → `$ETH`). Nothing else changes, and an id it cannot name stays as X wrote it. Pure: text with no id comes back
 * untouched, and running it twice changes nothing more.
 */
export function postWords(text: string): string {
  if (!text.includes(':')) return text
  return text.replace(new RegExp(ASSET_ID_SOURCE, 'g'), (whole, chain: string, ref: string) => {
    const ticker = ref === 'native' && Object.hasOwn(NATIVE_TICKER, chain) ? NATIVE_TICKER[chain] : undefined
    return ticker ? `$${ticker}` : whole
  })
}

/** The text still holds an asset id after postWords: one this file cannot name. */
export function carriesAssetId(text: string): boolean {
  return text.includes(':') && new RegExp(ASSET_ID_SOURCE).test(postWords(text))
}

/** The stretches of a text between its asset ids, trimmed, empty ones dropped. A text with no id is one stretch. */
export function wordsAroundAssetIds(text: string): string[] {
  // The pattern has two groups, so split returns [stretch, chain, ref, stretch, ...]: every third piece is words.
  return text
    .split(new RegExp(ASSET_ID_SOURCE))
    .filter((_, i) => i % 3 === 0)
    .map((s) => s.trim())
    .filter(Boolean)
}
