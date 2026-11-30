// What the docked "Share" does when it is pressed (pure: the pins import it).
//
// The anchor's href is the page's own share section (#share), so with no
// script, or where the browser has no share sheet, the press scrolls there as
// it always did. On a phone (a coarse pointer and no hover) whose browser has
// a share sheet (`navigator.share`, a secure context only), the same press
// opens the sheet with the page's link and the record's own share words, the
// ones the "Post on X" button already uses. A desk keeps the section: its
// dock hides this press anyway, and a desk's share sheet is not the natural
// place to share from.

export type DockShareMode = 'sheet' | 'section'

export function dockShareMode(env: { canShare: boolean; coarse: boolean }): DockShareMode {
  return env.canShare && env.coarse ? 'sheet' : 'section'
}

/** After the sheet was asked for: a visitor who closed it is left where they are; any other failure falls back to the section. */
export function afterSheet(error: unknown): 'stay' | 'section' {
  if (!error) return 'stay'
  const name = typeof error === 'object' && error && 'name' in error ? String((error as { name: unknown }).name) : ''
  return name === 'AbortError' ? 'stay' : 'section'
}
