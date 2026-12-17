'use client'

// THE TOUR · INTENT ACTIONS — "we do the rest", drawn (2026-12-15; moved
// from under the Charts side to the Intent Actions side's own miniature on
// 2026-12-17). The Ways radar from the symbol page
// (components/markets/asset/ways-radar), fed a made-up wallet
// (./sample-scan), for the intent picked above it. A stranger
// is not connected, so this is the only place they can see the scan before
// they have a wallet here: every chain read, the one that can pay found, the
// line to the asset.
//
// The picture and its motion are the symbol page's own (ways-to-act.css): the
// arm sweeps once when the block is first seen and once more when the order
// changes, then rests on the still. `children` sit under the steps (the
// side's run button). Nothing loops, and a visitor who asked
// for less motion gets the still. The block says it is a sample wallet, twice.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import WaysRadar from '@/components/markets/asset/ways-radar'
import '@/components/markets/asset/ways-to-act.css'
import type { SampleScan as Scan } from './sample-scan'

const SWEEP_S = 1.5

export default function SampleScan({ symbol, scan, out, playKey, children }: { symbol: string; scan: Scan; out: string | null; playKey: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    setMounted(true)
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { threshold: 0.3 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div ref={ref} className={`ti__scan ${mounted ? (seen ? 'wta--play' : 'wta--wait') : ''}`} style={{ '--wta-sweep': `${SWEEP_S}s` } as CSSProperties} data-tour-scan={scan.sample ? 'sample' : 'venue'} data-scan-lead={scan.path[0]}>
      <div className="ti__scantop">
        <div className="ti__scanhead">
          <p className="ta-eyebrow ti__scanlab mono">We do the rest</p>
          {scan.sample && <span className="ta-tag mono">Sample wallet</span>}
        </div>
        {/* The side's own words say what the scan is; here only what is not real. */}
        {scan.sample && <p className="ti__scanwhy">This wallet is made up. Connect yours and the scan reads your own.</p>}
      </div>
      <div className="ti__scanpic">
        <WaysRadar symbol={symbol} nodes={scan.nodes} path={scan.path} canPay={scan.canPay} out={out} playKey={playKey} sweep={SWEEP_S} />
        <p className="ti__scanstatus mono">{scan.status}</p>
      </div>
      <div className="ti__scanend">
        <p className="ti__scansay" aria-live="polite">
          {scan.sentence}
        </p>
        <ol className="wta__steps" key={playKey}>
          {scan.steps.map((s, i) => (
            <li key={s.label} className="wta-step" data-done={s.done ? '1' : undefined} style={{ '--wta-i': i } as CSSProperties}>
              <span className="wta-step__bar" aria-hidden="true">
                <span className="wta-step__fill" />
              </span>
              <span className="wta-step__label mono">
                {s.label}
                {s.done ? ' ✓' : ''}
              </span>
            </li>
          ))}
        </ol>
        {children}
      </div>
    </div>
  )
}
