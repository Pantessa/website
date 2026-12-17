'use client'

// The answer pack as the last step of a job (lib/crypto-pay/pack-step, 2026-12-17).
//
// components/JobCard draws this under a pay step the runner has offered, which it does only once the wallet holds
// the price (lib/affordability). It is the pay button /pricing draws (components/PayWithUsdc), cut to the one token
// the step pays in: the same call to POST /api/x402/answers, the same single signature, no gas. Nothing here signs,
// settles or names a payee.
//
// `fund={false}`: a job whose swap came up short says what the wallet holds and stops. It does not offer a second job
// from inside the first.
//
// PackStepBack is the line under a PAID step: the way back to the page the pack was bought for, when this browser
// pressed from one (the scan on /x/<handle>/<SYMBOL>). It is a link and nothing else.

import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import PayWithUsdc from '@/components/PayWithUsdc'
import { clearPackReturn, readPackReturn, type PackReturn, type PackStepArtifact } from '@/lib/crypto-pay/pack-step'
import '@/components/pay/pay.css'

export default function PackStepPay({ pack, onPaid }: { pack: PackStepArtifact; onPaid: () => void }) {
  return (
    <div className="packstep" data-pack-step={pack.token} data-pack-step-chain={pack.chainId}>
      <PayWithUsdc open only={pack.token} chainName={pack.token === 'USDC' ? pack.chainName : 'Base'} usdtChain={pack.token === 'USDT' ? pack.chainName : null} fund={false} onPaid={onPaid} />
    </div>
  )
}

export function PackStepBack() {
  // The record is kept for the wallet that pressed: another wallet's way back is not shown.
  const { address } = useAccount()
  // Read after mount: the record lives in this browser, and the server's render knows nothing of it.
  const [back, setBack] = useState<PackReturn | null>(null)
  useEffect(() => {
    setBack(readPackReturn(address))
  }, [address])
  if (!back) return null
  return (
    <a className="packstep__back" data-pack-step-back href={back.href} onClick={() => clearPackReturn()}>
      {back.label}
    </a>
  )
}
