// The "already plotted" rail's end cap (pure: the pins import it).
//
// The rail scrolls sideways. Where it runs past the box, a hard-edged cap
// stands at its right end, flat on the ground colour with one hairline, and
// says how many handles are still to the right ("+3"). The chip under the cap
// is cut at the cap's edge, a clean boundary with its reason printed on it,
// never mid-word with nothing said. Scrolled to the end, the cap goes.

/** The cap's width in CSS px (the rule in called-record.css draws it at this width: its square and 8px of ground before it). */
export const RAIL_CAP_W = 56

/**
 * How many chips are not wholly in view to the left of the cap.
 * `chips` are each chip's [left, right] in the same frame as `railRight`.
 * `atEnd` = the rail is scrolled to its end (or does not scroll): nothing is hidden.
 */
export function chipsPastCap(chips: readonly (readonly [number, number])[], railRight: number, atEnd: boolean, cap = RAIL_CAP_W): number {
  if (atEnd) return 0
  const edge = railRight - cap
  return chips.filter(([, right]) => right > edge + 0.5).length
}
