'use client'

// The frame of Pantessa Checkout's hosted pages (/pay/<order>, /pay/l/<link>; squad simplify, 2026-12-18).
//
// A buyer came from a merchant's site to pay one thing, so these pages carry no app navigation (components/Navigation
// returns null on /pay/). One slim top line: the Pantessa mark, small, linking home, and the wallet chip. Below it one
// centred column (the page's own section). Every state of both pages (open, paid, expired, failed, no such order or
// link) wears this same frame.
//
// The chip: a connected wallet shows its short address and opens the wallet's own account sheet (copy, disconnect);
// nobody connected gets "Connect wallet", which opens the unified door on its connect-only lanes (rule 6: connect to
// act, no sign-in is asked here; the payment signature is the proof).
import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { useAccountModal } from '@rainbow-me/rainbowkit'
import { useAccount } from 'wagmi'
import { Logo } from '@/components/Logo'
import { useConnectToAct } from '@/lib/use-connect-to-act'
import './checkout.css'

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

function WalletChip() {
  const { address, isConnected } = useAccount()
  const { openAccountModal } = useAccountModal()
  // Wallet state exists only in the browser: the chip is drawn after mount, in a seat of the same size before.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const { act, door } = useConnectToAct({
    // Connecting is the whole action: the page's own Pay button does the rest.
    run: () => {},
    // Read on press, never while rendering: this pay page.
    redirectFor: () => (typeof window === 'undefined' ? '/' : window.location.pathname),
  })
  if (!mounted) return <span className="ckof__chip ckof__chip--seat" aria-hidden />
  if (isConnected && address) {
    return (
      <button type="button" className="ckof__chip mono" onClick={() => openAccountModal?.()} title={address} data-cko-chip="connected">
        <span className="ckof__dot" aria-hidden />
        {short(address)}
      </button>
    )
  }
  return (
    <>
      <button type="button" className="ckof__chip" onClick={() => act('connect')} data-cko-chip="none">
        Connect wallet
      </button>
      {door}
    </>
  )
}

export default function PayFrame({ children }: { children: ReactNode }) {
  return (
    <div className="ckof">
      <header className="ckof__top">
        <Link href="/" className="ckof__home" aria-label="Pantessa home" title="Pantessa home">
          <Logo size={16} />
        </Link>
        <WalletChip />
      </header>
      <main className="ckof__main">{children}</main>
    </div>
  )
}
