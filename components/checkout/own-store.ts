// The one line under a finished payment that is for the reader and not about the payment (2026-12-29).
//
// Someone who has just paid from a wallet may take payments too. The line asks, and the link opens the page where a
// store begins. It says nothing about the store that was paid, and promises nothing. Plain strings only: this file
// is safe in a client component and in a pin.
export const OWN_STORE = {
  /** A question about the reader. */
  ask: 'Take payments yourself?',
  /** The link's own words: where it goes. */
  open: 'Open your own store',
} as const
