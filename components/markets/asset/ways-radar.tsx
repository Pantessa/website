// The Ways picture: a radar (squad asset-page, lane `ways`, 2026-12-08).
//
// The asset is a cut tile in the centre. The places the money could come from
// sit on a thin ring, each a two-tone cut tile with its number beside it. A
// violet arm sweeps the ring once, each tile answers as the arm meets it, and
// a hard line then runs from the one that pays to the asset (through the chain
// the buy settles on when the money has to move). SVG and CSS only: the still
// is the markup, the motion is ways-to-act.css, and prefers-reduced-motion
// gets the still.
//
// It draws what ways-plan hands it and nothing else: no number is made here.
//
// A node the plan marks with `pick` is a button: pressing it (mouse, touch,
// Enter or Space) hands its key to `onPick`, and the plan is made again from
// that chain. The node keeps its seat and its focus; only the line, the tick
// and the words move.

import { useId } from 'react'
import type { WayNode } from './ways-plan'

const W = 360
const H = 320
const CX = 180
const CY = 150
const RX = 124
const RY = 102
const TILE = 30
const CORE = 62

/** Where N nodes sit on the ring, in degrees (0 = right, -90 = top). No layout puts a
 *  node straight above the centre: its words sit under its tile, where the line would run. */
const ANGLES: Record<number, number[]> = {
  1: [180],
  2: [180, 0],
  3: [-150, -30, 90],
  4: [-146, -34, 34, 146],
  5: [-126, -54, 18, 90, 162],
  6: [-120, -60, 0, 60, 120, 180],
  // Five chains and the card (2026-12-09).
  7: [-116, -64, -13, 38, 90, 142, 193],
}
export const RADAR_MAX_NODES = 7

/** The brand tile's two tones, by chain (the film's set; green and red stay the market's). */
const TONES: Record<number, [string, string]> = {
  8453: ['#9466FF', '#5A31CC'],
  1: ['#5B8CFF', '#2A52D8'],
  42161: ['#2AD4FF', '#0B8CC6'],
  10: ['#FF5C93', '#C72A62'],
  4663: ['#FF48C4', '#BD1C8E'],
  1337: ['#2AD4FF', '#0B8CC6'],
  0: ['#E6E9F2', '#7C8499'],
}
const tonesOf = (chainId: number): [string, string] => TONES[chainId] ?? ['#9466FF', '#5A31CC']

const rad = (d: number) => (d * Math.PI) / 180
const pt = (n: number[]) => n.map((v) => v.toFixed(1)).join(',')

/** A square with the top-left and bottom-right corners cut, centred on (x, y). */
const cutSquare = (x: number, y: number, s: number, cut = s * 0.22): string => {
  const l = x - s / 2
  const t = y - s / 2
  return [pt([l + cut, t]), pt([l + s, t]), pt([l + s, t + s - cut]), pt([l + s - cut, t + s]), pt([l, t + s]), pt([l, t + cut])].join(' ')
}

/** The brand tile's two halves (brand-kit tiles): a lit half and a shaded half, split on the diagonal. */
function tileHalves(x: number, y: number, s: number): [string, string] {
  const l = x - s / 2
  const t = y - s / 2
  const c = (s * 16) / 72
  const h = s * 0.045
  return [
    [pt([l + c, t]), pt([l + s - h, t]), pt([l, t + s - h]), pt([l, t + c])].join(' '),
    [pt([l + s, t + h]), pt([l + s, t + s - c]), pt([l + s - c, t + s]), pt([l + h, t + s])].join(' '),
  ]
}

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
  const clipId = `wta-clip-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const nodes = all.slice(0, RADAR_MAX_NODES)
  const angles = ANGLES[nodes.length] ?? []
  const placed = nodes.map((n, i) => {
    const a = angles[i] ?? 0
    return { ...n, a, x: CX + RX * Math.cos(rad(a)), y: CY + RY * Math.sin(rad(a)) }
  })
  const lead = placed.find((p) => p.key === path[0]) ?? null
  // The arm starts just past the lead and ends on it, so the one that pays answers last.
  const from = lead ? lead.a : -90
  const delayOf = (a: number) => {
    const turn = (((a - from) % 360) + 360) % 360
    return ((turn === 0 ? 360 : turn) / 360) * sweep
  }
  const stops = path.map((k) => placed.find((p) => p.key === k)).filter((p): p is (typeof placed)[number] => !!p)
  // The line stops at the centre tile's edge, not under it.
  const edge = (p: { x: number; y: number }) => {
    const dx = CX - p.x
    const dy = CY - p.y
    const k = 1 - (CORE / 2 + 5) / Math.max(Math.abs(dx), Math.abs(dy), 1)
    return { x: p.x + dx * k, y: p.y + dy * k }
  }
  // One stop: a straight line to the asset. Two: the money first rides the ring
  // to the chain the buy runs on (the shorter way round), then drops in.
  // When another node sits on that stretch of ring (a pressed chain keeps its
  // seat, so it may not be a neighbour), the line goes straight in instead:
  // it never runs through a third chain's tile.
  const last = stops[stops.length - 1]
  let line: string | null = null
  if (last) {
    const first = stops[0]
    const arc = (a: number) => (((a - first.a) % 360) + 360) % 360
    const turn = arc(last.a)
    const clockwise = turn <= 180
    const crossed = placed.some((p) => p.key !== first.key && p.key !== last.key && (clockwise ? arc(p.a) > 0 && arc(p.a) < turn : arc(p.a) > turn))
    if (stops.length > 1 && !crossed) {
      const e = edge(last)
      line = `M ${pt([first.x, first.y])} A ${RX} ${RY} 0 0 ${clockwise ? 1 : 0} ${pt([last.x, last.y])} L ${pt([e.x, e.y])}`
    } else {
      const e = edge(first)
      line = `M ${pt([first.x, first.y])} L ${pt([e.x, e.y])}`
    }
  }
  const canPick = !!onPick && nodes.some((n) => n.pick)
  const symSize = symbol.length <= 3 ? 20 : symbol.length === 4 ? 16 : symbol.length === 5 ? 13 : 10.5

  return (
    // With a node to press, the picture is a group of buttons, not one image: a screen reader must reach them.
    <svg className="wta-radar" viewBox={`0 0 ${W} ${H}`} role={canPick ? 'group' : 'img'} aria-label={describe(symbol, nodes, path)} data-nodes={nodes.length} data-pay={canPay ? '1' : undefined}>
      <ellipse className="wta-ring" cx={CX} cy={CY} rx={RX} ry={RY} />
      <ellipse className="wta-ring wta-ring--in" cx={CX} cy={CY} rx={RX * 0.56} ry={RY * 0.56} />
      <clipPath id={clipId}>
        <ellipse cx={CX} cy={CY} rx={RX + 16} ry={RY + 16} />
      </clipPath>
      <g key={playKey} style={{ ['--wta-sweep' as string]: `${sweep}s` }}>
        <g clipPath={`url(#${clipId})`} aria-hidden="true">
          <g className="wta-arm" style={{ ['--wta-from' as string]: `${from}deg`, transformOrigin: `${CX}px ${CY}px` }}>
            <polygon className="wta-arm__wedge" points={wedge()} />
            <line className="wta-arm__line" x1={CX} y1={CY} x2={CX + 210} y2={CY} />
          </g>
        </g>
        {/* After a press the line is a new element, so it draws again from the pressed node. */}
        {line && <path key={quick ? line : 'line'} className={`wta-line ${canPay ? 'wta-line--pay' : ''}`} d={line} pathLength={1} />}
        {placed.map((p) => {
          const [lit, shade] = tileHalves(p.x, p.y, TILE)
          const [c0, c1] = tonesOf(p.chainId)
          const onPath = path.includes(p.key)
          const isLead = lead?.key === p.key
          const flat = p.tone === 'nothing' || p.tone === 'unread'
          // The words sit on the tile's outer side, so a line to the centre never runs through them.
          const above = p.y < CY - 8
          const ty = above ? p.y - TILE / 2 - (p.word ? 32 : 20) : p.y + TILE / 2 + 14
          // The tick sits on the corner away from both the words and the line.
          const by = above ? p.y + TILE / 2 + 1 : p.y - TILE / 2 - 1
          const bx = p.x < CX ? p.x - TILE / 2 - 1 : p.x + TILE / 2 + 1
          const quiet = !onPath && p.tone !== 'pays' && (p.tone !== 'venue' || path.length > 0)
          // A node the story can start from is a button; the one it starts from now is the pressed one.
          const pick = onPick && p.pick ? p.pick : null
          const press = pick && !isLead ? () => onPick?.(p.key) : undefined
          // The press takes the tile and its words, a finger's width at any size.
          const hitTop = above ? ty - 13 : p.y - TILE / 2 - 6
          const hitBottom = above ? p.y + TILE / 2 + 6 : ty + (p.word ? 31 : 19)
          return (
            <g
              key={p.key}
              className="wta-node"
              data-tone={p.tone}
              data-lead={isLead ? '1' : undefined}
              data-quiet={quiet ? '1' : undefined}
              data-pick={pick ? p.key : undefined}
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
              {pick && <rect className="wta-hit" x={p.x - 52} y={hitTop} width={104} height={hitBottom - hitTop} />}
              <g className="wta-node__in">
                <rect className="wta-ping" x={p.x - TILE / 2 - 3} y={p.y - TILE / 2 - 3} width={TILE + 6} height={TILE + 6} aria-hidden="true" />
                {/* The ground under the tile, so the line meets its edge and never shows through the split. */}
                <polygon className="wta-tile-ground" points={cutSquare(p.x, p.y, TILE + 3)} />
                {/* A hairline seat round a tile that can be pressed: it is there for a finger, which has no hover. */}
                {pick && <polygon className="wta-seat" points={cutSquare(p.x, p.y, TILE + 7)} aria-hidden="true" />}
                {flat ? (
                  <polygon className={`wta-tile-flat ${p.tone === 'unread' ? 'wta-tile-flat--unread' : ''}`} points={cutSquare(p.x, p.y, TILE)} />
                ) : (
                  <>
                    <polygon points={lit} fill={c0} />
                    <polygon points={shade} fill={c1} />
                  </>
                )}
                {isLead && canPay && (
                  <g className="wta-check" aria-hidden="true">
                    <polygon points={cutSquare(bx, by, 15, 3.4)} />
                    <polyline points={`${pt([bx - 4, by + 0.4])} ${pt([bx - 1.2, by + 3.2])} ${pt([bx + 4, by - 3])}`} />
                  </g>
                )}
                <text className="wta-node__title" x={p.x} y={ty} textAnchor="middle">
                  {p.title}
                </text>
                <text className="wta-node__value" x={p.x} y={ty + 13} textAnchor="middle">
                  {p.value}
                </text>
                {p.word && (
                  <text className="wta-node__word" x={p.x} y={ty + 25} textAnchor="middle">
                    {p.word}
                  </text>
                )}
              </g>
            </g>
          )
        })}
      </g>
      <polygon className="wta-core" points={cutSquare(CX, CY, CORE, 13)} />
      <text className="wta-core__sym" x={CX} y={CY} textAnchor="middle" dominantBaseline="central" style={{ fontSize: symSize }}>
        {symbol}
      </text>
      {out && (
        <text key={`out:${playKey}`} className="wta-core__out" x={CX} y={CY + CORE / 2 + 15} textAnchor="middle">
          {out}
        </text>
      )}
    </svg>
  )
}

/** A flat wedge trailing the arm (the arm points right at 0 degrees and turns clockwise). */
function wedge(): string {
  const pts = [pt([CX, CY])]
  for (let d = -42; d <= 0; d += 6) pts.push(pt([CX + 210 * Math.cos(rad(d)), CY + 210 * Math.sin(rad(d))]))
  return pts.join(' ')
}

/** The picture in words, for a screen reader. */
function describe(symbol: string, nodes: WayNode[], path: string[]): string {
  const parts = nodes.map((n) => `${n.title}: ${n.value}${n.word ? `, ${n.word.toLowerCase()}` : ''}`)
  const lead = nodes.find((n) => n.key === path[0])
  return `${symbol} in the centre. ${parts.join('. ')}.${lead ? ` The line runs from ${lead.title} to ${symbol}.` : ''}`
}
