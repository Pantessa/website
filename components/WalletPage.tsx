'use client'

// The /wallet page body: the window "Wallet details" opens (WalletDetails,
// layout "page") under the page's own header, which says which wallet this
// is and carries the one account action that belongs here, switch or
// disconnect (RainbowKit's modal). Dashboard is the spine's SETTINGS seat.
//
// Connect-to-act (rule 6): a connection is all it takes to look (reads are
// by address, no SIWE), so the disconnected state is the unified door's
// connect-only lane, landing back here.
//
// The boot hold is ChatInterface's (lib/wallet-reconnect + useHydrated): the
// server and the hydration render paint the skeleton; after that a visitor
// with a connection on file keeps the skeleton while wagmi restores it (up
// to 4s), and one with nothing on file gets the door on the first frame. A
// returning wallet never flashes "connect a wallet" before its balances.

import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { useAccountModal } from '@rainbow-me/rainbowkit'
import { ArrowRight, Loader2, Settings2, Wallet } from 'lucide-react'
import { WalletDetails, walletKind } from '@/components/WalletPanel'
import GuideSeat from '@/components/guide/GuideSeat'
import { useAnnouncedWalletName } from '@/lib/use-wallet-name'
import CreateAccountButton from '@/components/CreateAccountButton'
import AuthButton from '@/components/AuthButton'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import { useHydrated } from '@/lib/use-hydrated'
import { bootHoldingFor, initialHoldElapsed } from '@/lib/wallet-reconnect'
import { APP_CHAINS } from '@/lib/chains'
import { WALLET_PAGE_HREF } from '@/lib/wallet-page'
import EmptyDoor from '@/components/guide/EmptyDoor'
import { WALLET_DOOR } from '@/lib/first-run'
import { AskDoorTrigger } from '@/components/AskDoor'
import './wallet-phone.css'

/** "Base, Ethereum, Arbitrum, Optimism and Robinhood Chain" — the chains
 *  /api/wallet reads, in registry order. */
const CHAIN_WORDS = (() => {
  const names = APP_CHAINS.map((c) => c.name)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '')
})()

const PAGE_GRID = 'grid items-start gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]'

/** The page's own shape while wagmi decides, so nothing jumps when the
 *  balances land. */
function Skeleton() {
  return (
    <div aria-hidden className={PAGE_GRID}>
      <div className="space-y-5">
        <div className="h-8 w-80 max-w-full rounded-lg bg-[var(--surf-1)] animate-pulse" />
        <div className="space-y-2">
          <div className="h-3 w-32 rounded bg-[var(--surf-1)] animate-pulse" />
          <div className="h-12 w-60 max-w-full rounded-lg bg-[var(--surf-1)] animate-pulse" />
        </div>
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[52px] rounded-xl border border-[var(--line)] bg-[var(--surf-1)] animate-pulse" />
          ))}
        </div>
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[58px] rounded-xl border border-[var(--line)] bg-[var(--surf-1)] animate-pulse" />
        ))}
      </div>
    </div>
  )
}

/** Nothing connected: the unified door's connect-only lane (rule 6), on the
 *  empty door every spine tab shares (squad pre-gtm): the mark, what this
 *  window shows once a wallet is here, and the one action. */
function ConnectDoor() {
  const cta = 'door__cta'
  return (
    <div data-wallet-door className="mx-auto mt-4 sm:mt-10 max-w-[560px]">
      <EmptyDoor
        id="wallet"
        eyebrow={WALLET_DOOR.eyebrow}
        title={WALLET_DOOR.title}
        body={<>Connect a wallet, or make one with Google or email. This page shows what it holds on {CHAIN_WORDS}.</>}
        lines={WALLET_DOOR.lines}
        primary={{
          kind: 'node',
          node: embeddedEnabled ? (
            <CreateAccountButton
              walletConnectOnly
              redirectTo={WALLET_PAGE_HREF}
              className={cta}
              label={
                <>
                  Connect a wallet <ArrowRight className="w-4 h-4" />
                </>
              }
            />
          ) : (
            <AuthButton redirectTo={WALLET_PAGE_HREF} />
          ),
        }}
      />
    </div>
  )
}

export default function WalletPage() {
  const { address, connector, status: walletStatus } = useAccount()
  const { openAccountModal } = useAccountModal()

  const hydrated = useHydrated()
  const [holdElapsed, setHoldElapsed] = useState(() => initialHoldElapsed(typeof window === 'undefined' ? null : window.localStorage))
  useEffect(() => {
    if (holdElapsed) return
    const t = setTimeout(() => setHoldElapsed(true), 4000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const holding = bootHoldingFor({ hydrated, walletStatus, holdElapsed })

  const announcedName = useAnnouncedWalletName()
  const kind = walletKind(connector?.id, connector?.name, announcedName)
  const showDetails = hydrated && !!address
  const showDoor = hydrated && !address && !holding

  return (
    <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-12 pt-5 sm:pt-8 pb-10 lg:pb-28">
      <div className="mx-auto w-full max-w-[1180px]">
        <header className="flex items-center justify-between gap-4 pb-5 mb-6 border-b border-[var(--line)]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 grid place-items-center rounded-xl bg-black/40 border border-[var(--line)] text-[color:var(--accent)] flex-shrink-0">
              <Wallet className="w-5 h-5" strokeWidth={2.5} />
            </span>
            <div className="min-w-0">
              <div className="mono text-[10.5px] uppercase tracking-[0.16em] text-[color:var(--muted-2)]">Wallet</div>
              <h1 className="text-[19px] font-semibold leading-tight text-[color:var(--fg)] truncate max-sm:whitespace-normal max-sm:line-clamp-2">{showDetails ? kind.label : 'Your wallet'}</h1>
              {showDetails && <div className="mono text-[length:var(--fs-xs)] leading-snug text-[color:var(--muted-2)] sm:truncate">{kind.sub}</div>}
            </div>
          </div>
          {/* Switch or disconnect: RainbowKit's account modal, the right
              place for that (the panel's "Wallet settings", promoted to the
              page's header). RainbowKit only offers the modal once wagmi
              reports "connected", which on a fresh load trails the known
              address by several seconds while every connector settles
              (measured ~9s with the WalletConnect lane lit), so the button
              is there from the first frame and waits, disabled, rather than
              popping in late. */}
          {/* The page's own Ask, in the header like the markets strip's (squad
              mobile-native, 2026-09-24): a screen whose top bar carries the
              door drops the floating pill, which otherwise sat over the
              holdings on a phone (MARKETS' rule keys on data-ask-door="rail"). */}
          <div className="wallethead__acts flex flex-shrink-0 items-center gap-2">
            <span className="wallethead__ask">
              <AskDoorTrigger variant="rail" />
            </span>
            {showDetails && (
              // While it waits it says so ("Connecting…", a spinner, aria-busy)
              // instead of looking dead (pre-gtm FINISH).
              <button
                type="button"
                onClick={openAccountModal}
                disabled={!openAccountModal}
                title={openAccountModal ? 'Switch wallet or disconnect' : 'Connecting your wallet…'}
                aria-label={openAccountModal ? 'Switch wallet or disconnect' : 'Connecting your wallet…'}
                aria-busy={!openAccountModal || undefined}
                data-wallet-switch={openAccountModal ? 'ready' : 'connecting'}
                className="flex-shrink-0 inline-flex items-center justify-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surf-1)] px-3 py-1.5 max-lg:min-h-11 max-lg:min-w-11 text-[length:var(--fs-sm)] text-[color:var(--muted)] hover:text-[color:var(--fg)] hover:border-[var(--line-2)] disabled:cursor-progress transition-colors"
              >
                {openAccountModal ? <Settings2 className="w-3.5 h-3.5" /> : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span className="max-sm:hidden">{openAccountModal ? 'Switch or disconnect' : 'Connecting…'}</span>
              </button>
            )}
          </div>
        </header>
        <GuideSeat surface="wallet" />

        {showDetails && address ? (
          // Keyed by address: an account switch is a fresh look.
          <WalletDetails key={address} address={address} layout="page" />
        ) : showDoor ? (
          <ConnectDoor />
        ) : (
          <Skeleton />
        )}
      </div>
    </main>
  )
}
