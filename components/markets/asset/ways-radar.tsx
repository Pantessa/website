// The Ways picture: a dial (2026-12-18; it was a radar of colour tiles, squad
// asset-page lane `ways`, 2026-12-08. Nate: "a bit too cartoonish, looking for
// sleek and elegant", and picked the dial).
//
// One hairline circle with the asset set in the middle. Each place the money
// could come from owns a slot on the circle and draws an ARC in it: the arc's
// length is how much of the order that holding covers (`cover`, from the plan),
// so "not enough" is a short arc and "can pay" is a full one. A node with no
// balance to compare (a venue's quote, the card) draws its whole slot. The one
// that pays is the only green thing; a thin spoke runs from it to the asset
// (along an inner track to the chain the buy settles on when the money has to
// move). A hairline arm turns once and each arc draws as the arm meets it.
// SVG and CSS only: the still is the markup, the motion is ways-to-act.css,
// and prefers-reduced-motion gets the still.
//
// It draws what ways-plan hands it and nothing else: no number is made here.
//
// A node the plan marks with `pick` is a button: pressing it (mouse, touch,
// Enter or Space) hands its key to `onPick`, and the plan is made again from
// that chain. The node keeps its seat and its focus; only the spoke, the green
// and the words move.

import type { WayNode } from './ways-plan'

const W = 360
const H = 272
const CX = 180
const CY = 136
/** The dial. */
const R = 68
/** The inner track the money rides to the chain the buy runs on. */
const TRACK = R - 9
/** Where the spoke stops, clear of the words in the middle. */
const HUB = 38
/** Where a node's words start, outside the dial. */
const LABEL = R + 14

/** Where N nodes sit on the dial, in degrees (0 = right, -90 = top). The words
 *  sit outside the circle and the spoke inside it, so any seat is free. */
const ANGLES: Record<number, number[]> = {
  1: [-90],
  2: [-142, -38],
  3: [-150, -30, 90],
  4: [-146, -34, 34, 146],
  5: [-126, -54, 18, 90, 162],
  6: [-120, -60, 0, 60, 120, 180],
  // Five chains and the card (2026-12-09).
  7: [-116, -64, -13, 38, 90, 142, 193],
}
export const RADAR_MAX_NODES = 7

const rad = (d: number) => (d * Math.PI) / 180
const at = (a: number, r: number) => ({ x: CX + r * Math.cos(rad(a)), y: CY + r * Math.sin(rad(a)) })
const f = (n: number) => n.toFixed(1)
/** An arc of radius r from a0 to a1 degrees, clockwise unless told otherwise. */
const arcPath = (a0: number, a1: number, r: number, clockwise = true): string => {
  const p0 = at(a0, r)
  const p1 = at(a1, r)
  const span = clockwise ? a1 - a0 : a0 - a1
  return `M ${f(p0.x)} ${f(p0.y)} A ${r} ${r} 0 ${((span % 360) + 360) % 360 > 180 ? 1 : 0} ${clockwise ? 1 : 0} ${f(p1.x)} ${f(p1.y)}`
}

/** A line of words is squeezed to its room instead of running off the picture (the widths are estimates, per character). */
const fit = (text: string, perChar: number, room: number): { textLength?: number; lengthAdjust?: 'spacingAndGlyphs' } =>
  text.length * perChar > room ? { textLength: Math.max(24, Math.floor(room)), lengthAdjust: 'spacingAndGlyphs' } : {}

export interface RadarProps {
  symbol: string
  nodes: WayNode[]
  /** Node keys the line runs through, the paying one first. */
  path: string[]
  canPay: boolean
  /** What the line delivers, under the asset ("0.0005330 BTC"); null for none. */
  out?: string | null
  /** Remounts the moving parts, so the sweep plays again. */
  playKey: string
  /** The sweep's length, seconds. */
  sweep?: number
  /** A node the plan lets the story start from was pressed (its key). */
  onPick?: (key: string) => void
  /** The last change was a press: the line is drawn again from the pressed node, without the sweep. */
  quick?: boolean
}

export default function WaysRadar({ symbol, nodes: all, path, canPay, out, playKey, sweep = 1.5, onPick, quick = false }: RadarProps) {
  const nodes = all.slice(0, RADAR_MAX_NODES)
  const angles = ANGLES[nodes.length] ?? []
  // Each node's slot on the dial: a full arc fills it, and a gap is left to the next.
  const slot = Math.min(56, 360 / Math.max(nodes.length, 1) - 14)
  const placed = nodes.map((n, i) => ({ ...n, a: angles[i] ?? 0 }))
  const lead = placed.find((p) => p.key === path[0]) ?? null
  // The arm starts just past the lead and ends on it, so the one that pays answers last.
  const from = lead ? lead.a : -90
  const delayOf = (a: number) => {
    const turn = (((a - from) % 360) + 360) % 360
    return ((turn === 0 ? 360 : turn) / 360) * sweep
  }
  const stops = path.map((k) => placed.find((p) => p.key === k)).filter((p): p is (typeof placed)[number] => !!p)
  // One stop: a spoke from its arc to the asset. Two: the money first rides the
  // inner track to the chain the buy runs on (the shorter way round), then goes in.
  // The track is inside every arc and outside the words, so it crosses nothing.
  const last = stops[stops.length - 1]
  let line: string | null = null
  if (last) {
    const first = stops[0]
    const hub = at(last.a, HUB)
    if (stops.length > 1) {
      const turn = (((last.a - first.a) % 360) + 360) % 360
      const start = at(first.a, R - 3)
      line = `M ${f(start.x)} ${f(start.y)} L ${arcPath(first.a, last.a, TRACK, turn <= 180).slice(2)} L ${f(hub.x)} ${f(hub.y)}`
    } else {
      const start = at(first.a, R - 3)
      line = `M ${f(start.x)} ${f(start.y)} L ${f(hub.x)} ${f(hub.y)}`
    }
  }
  const canPick = !!onPick && nodes.some((n) => n.pick)
  const symSize = symbol.length <= 3 ? 26 : symbol.length === 4 ? 22 : symbol.length === 5 ? 18 : 15
  const arm = at(0, R + 10)

  return (
    // With a node to press, the picture is a group of buttons, not one image: a screen reader must reach them.
    <svg className="wta-radar" viewBox={`0 0 ${W} ${H}`} role={canPick ? 'group' : 'img'} aria-label={describe(symbol, nodes, path)} data-nodes={nodes.length} data-pay={canPay ? '1' : undefined}>
      <circle className="wta-ring" cx={CX} cy={CY} r={R} />
      <g key={playKey} style={{ ['--wta-sweep' as string]: `${sweep}s` }}>
        <g className="wta-arm" aria-hidden="true" style={{ ['--wta-from' as string]: `${from}deg`, transformOrigin: `${CX}px ${CY}px` }}>
          <line className="wta-arm__line" x1={CX + R - 10} y1={CY} x2={arm.x} y2={arm.y} />
        </g>
        {/* After a press the line is a new element, so it draws again from the pressed node. */}
        {line && <path key={quick ? line : 'line'} className={`wta-line ${canPay ? 'wta-line--pay' : ''}`} d={line} pathLength={1} />}
        {placed.map((p) => {
          const isLead = lead?.key === p.key
          const onPath = path.includes(p.key)
          // How much of its slot the arc fills: the share of the order the holding covers; a node with no balance to compare fills it.
          const share = p.tone === 'nothing' ? 0 : p.cover == null ? 1 : Math.max(0, Math.min(1, p.cover))
          const a0 = p.a - slot / 2
          const a1 = a0 + Math.max(3, slot * share)
          // The card and a chain that could not be read are dashed: no balance stands behind the arc.
          const dashed = p.tone === 'unread' || (p.chainId === 0 && !isLead)
          const quiet = !onPath && p.tone !== 'pays' && (p.tone !== 'venue' || path.length > 0)
          // The words sit outside the dial, on the node's own side.
          const cos = Math.cos(rad(p.a))
          const sin = Math.sin(rad(p.a))
          const mid = Math.abs(cos) < 0.2
          const anchor = mid ? 'middle' : cos < 0 ? 'end' : 'start'
          const lx = CX + LABEL * cos
          const lines = p.word ? 3 : 2
          const block = (lines - 1) * 13
          const ly = mid ? (sin < 0 ? CY - LABEL - block + 2 : CY + LABEL + 8) : CY + LABEL * sin - block / 2 + 4
          const room = mid ? 2 * Math.min(lx, W - lx) - 8 : (cos < 0 ? lx : W - lx) - 4
          // A node the story can start from is a button; the one it starts from now is the pressed one.
          const pick = onPick && p.pick ? p.pick : null
          const press = pick && !isLead ? () => onPick?.(p.key) : undefined
          // The press takes the words and the arc beside them, a finger's width at any size.
          const hitW = Math.min(room + 4, 112)
          const hitX = mid ? lx - hitW / 2 : cos < 0 ? lx - hitW : lx - 18
          return (
            <g
              key={p.key}
              className="wta-node"
              data-tone={p.tone}
              data-lead={isLead ? '1' : undefined}
              data-quiet={quiet ? '1' : undefined}
              data-pick={pick ? p.key : undefined}
              data-pay={isLead && canPay ? '1' : undefined}
              role={pick ? 'button' : undefined}
              tabIndex={pick ? 0 : undefined}
              aria-pressed={pick ? isLead : undefined}
              aria-label={pick ? `${pick}. ${p.value}${p.word ? `, ${p.word.toLowerCase()}` : ''}` : undefined}
              onClick={press}
              onKeyDown={
                press
                  ? (e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      press()
                    }
                  : undefined
              }
              style={{ ['--wta-d' as string]: `${delayOf(p.a).toFixed(2)}s` }}
            >
              {pick && !isLead && <title>{pick}</title>}
              {pick && <rect className="wta-hit" x={hitX} y={ly - 16} width={hitW + (mid ? 0 : 18)} height={block + 28} />}
              <g className="wta-node__in">
                {/* A hairline outside the slot of a node that can be pressed: it is there for a finger, which has no hover. */}
                {pick && <path className="wta-seat" d={arcPath(a0, p.a + slot / 2, R + 5)} aria-hidden="true" />}
                <path className={`wta-arc ${dashed ? 'wta-arc--dashed' : ''}`} d={arcPath(a0, a1, R)} pathLength={dashed ? undefined : 1} />
                <text className="wta-node__title" x={lx} y={ly} textAnchor={anchor} {...fit(p.title, 6.4, room)}>
                  {p.title}
                </text>
                <text className="wta-node__value" x={lx} y={ly + 13} textAnchor={anchor} {...fit(p.value, 6.4, room)}>
                  {p.value}
                </text>
                {p.word && (
                  <text className="wta-node__word" x={lx} y={ly + 26} textAnchor={anchor} {...fit(p.word, 6, room)}>
                    {p.word}
                  </text>
                )}
              </g>
            </g>
          )
        })}
      </g>
      <text className="wta-core__sym" x={CX} y={out ? CY - 4 : CY + 1} textAnchor="middle" dominantBaseline="central" style={{ fontSize: symSize }}>
        {symbol}
      </text>
      {out && (
        <text key={`out:${playKey}`} className="wta-core__out" x={CX} y={CY + 22} textAnchor="middle" {...fit(out, 6.1, 96)}>
          {out}
        </text>
      )}
    </svg>
  )
}

/** The picture in words, for a screen reader. */
function describe(symbol: string, nodes: WayNode[], path: string[]): string {
  const parts = nodes.map((n) => `${n.title}: ${n.value}${n.word ? `, ${n.word.toLowerCase()}` : ''}`)
  const lead = nodes.find((n) => n.key === path[0])
  return `${symbol} in the centre. ${parts.join('. ')}.${lead ? ` The line runs from ${lead.title} to ${symbol}.` : ''}`
}
