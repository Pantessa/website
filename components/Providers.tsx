'use client'

import { useState, type ReactNode } from 'react'
import { WagmiProvider } from 'wagmi'
import TrackWallet from '@/components/TrackWallet'
import AccountSwitchBanner from '@/components/AccountSwitchBanner'
import SignatureWaitTakeover from '@/components/SignatureWaitTakeover'
import WalletAppHandoff from '@/components/WalletAppHandoff'
import EmbeddedOAuthReturn from '@/components/EmbeddedOAuthReturn'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit'
import '@rainbow-me/rainbowkit/styles.css'
import { wagmiConfig } from '@/lib/wagmi'
import { embeddedEnabled } from '@/lib/embedded-wallet'
import EmbeddedAuthProvider from '@/components/EmbeddedAuth'
import { SessionProvider } from '@/lib/session'
import { ToastProvider } from '@/lib/toast'

export default function Providers({ children }: { children: ReactNode }) {
  // one QueryClient per mount; useState ensures it isn't recreated on re-renders
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  const tree = (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={darkTheme({
            accentColor: '#ffffff',
            accentColorForeground: '#09090b',
            borderRadius: 'large',
            overlayBlur: 'small',
          })}
          modalSize="compact"
        >
          <SessionProvider>
            <TrackWallet />
            {/* Prompts a one-click re-sign when the user switches MetaMask
                accounts (self-suppresses on /embed). */}
            <AccountSwitchBanner />
            {/* The waiting-for-signature takeover, site-wide: whenever a SIWE
                round-trip is in flight, the card with the loading animation
                covers the page so an open MetaMask request never reads as a
                stall (self-suppresses on /embed and /i — /i mounts its own). */}
            <SignatureWaitTakeover />
            {/* On a phone the wallet lives in another app, and the browser
                drops the jump to it unless a tap is carrying the page — so a
                signature that fires from an effect leaves MetaMask sitting on
                the request with nothing on screen. This is the tap
                (lib/wallet-handoff; self-suppresses on /embed). */}
            <WalletAppHandoff />
            {/* Resumes a Google sign-in after the provider's redirect: connects
                the embedded wallet, signs in, lands where the door said. */}
            {embeddedEnabled && <EmbeddedOAuthReturn />}
            <ToastProvider>{children}</ToastProvider>
          </SessionProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )

  // Privy (the embedded wallet's sign-in) wraps the tree so the wagmi
  // connector, the door and the account pages all read one instance. Only
  // mounted when the app ID is configured; otherwise the app runs on
  // extension and WalletConnect wallets alone.
  return embeddedEnabled ? <EmbeddedAuthProvider>{tree}</EmbeddedAuthProvider> : tree
}
