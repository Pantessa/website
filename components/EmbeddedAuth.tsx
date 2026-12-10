'use client'

// The embedded wallet's sign-in, on Privy (2026-12-10; Coinbase's CDP kit
// before). ONE place reads Privy's hooks:
//
//  · it feeds lib/embedded-wallet's bridge, which the wagmi connector reads
//    (the wallet, whether anyone is signed in, create-wallet, sign-out);
//  · it hands the doors what they need through `useEmbeddedAuth()`: send an
//    email code, verify it, start Google, Apple or X, add a method to the
//    account.
//
// One instance on purpose. Privy finishes a Google, Apple or X redirect inside
// `useLoginWithOAuth`: every mounted copy of that hook tries to redeem the
// returned code, and a second redemption fails. So the hook lives here, once,
// and everything else calls `startOAuth` from the context. The same call
// LINKS the provider when someone is already signed in (Privy decides by
// whether a session exists), which is how "Sign-in methods" adds Google.
//
// The site draws its own door (components/CreateAccountButton), so none of
// Privy's own screens are used, and the wallet signs without a Privy prompt
// (`showWalletUIs: false`): the page's own cards are the confirmation, as
// they were with the Coinbase wallet.

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import {
  PrivyProvider,
  useCreateWallet,
  useLinkEmail,
  useLoginWithEmail,
  useLoginWithOAuth,
  usePrivy,
  useWallets,
  type PrivyClientConfig,
} from '@privy-io/react-auth'
import { base } from 'wagmi/chains'
import { WALLET_CHAINS } from '@/lib/wallet-chains'
import { privyAppId, privyClientId, setEmbeddedBridge, type EmbeddedBridgeWallet } from '@/lib/embedded-wallet'

/** The door's names. X is `twitter` at Privy; `startOAuth` translates. */
export type EmbeddedOAuthProvider = 'google' | 'apple' | 'x'

/** How the account signs in, in the shape components/sign-in-methods/words
 *  reads (`methodsOf`). */
export type EmbeddedMethods = {
  email: { email?: string } | null
  google: { email?: string } | null
  apple: { email?: string } | null
  /** X shows a handle, not an address. */
  x: { handle?: string } | null
}

export type EmbeddedOAuthState = { status: 'initial' | 'loading' | 'done' } | { status: 'error'; error: unknown }

export type EmbeddedAuth = {
  /** Privy has started and knows whether anyone is signed in. */
  ready: boolean
  authenticated: boolean
  /** Null while signed out. */
  methods: EmbeddedMethods | null
  /** The account's embedded wallet address, lower case, once known. */
  walletAddress: string | null
  /** Where a Google, Apple or X round trip stands on this page load. */
  oauth: EmbeddedOAuthState
  sendEmailCode(email: string): Promise<void>
  loginWithEmailCode(code: string): Promise<void>
  /** Leaves the page for the provider. Signs in, or, when someone is already
   *  signed in, adds the provider to their account. */
  startOAuth(provider: EmbeddedOAuthProvider): Promise<void>
  sendLinkEmailCode(email: string): Promise<void>
  linkEmailWithCode(code: string): Promise<void>
}

const off = () => Promise.reject(new Error('Email and Google sign-in are not set up on this site.'))
const INERT: EmbeddedAuth = {
  ready: false,
  authenticated: false,
  methods: null,
  walletAddress: null,
  oauth: { status: 'initial' },
  sendEmailCode: off,
  loginWithEmailCode: off,
  startOAuth: off,
  sendLinkEmailCode: off,
  linkEmailWithCode: off,
}

const EmbeddedAuthContext = createContext<EmbeddedAuth>(INERT)

/** The embedded sign-in. Inert (never ready, every call rejects) when the
 *  site has no Privy app ID, so a caller needs no provider check of its own. */
export function useEmbeddedAuth(): EmbeddedAuth {
  return useContext(EmbeddedAuthContext)
}

const PRIVY_CONFIG: PrivyClientConfig = {
  // Only read by Privy's own modal, which the site never opens. Kept in step
  // with the door all the same.
  loginMethods: ['email', 'google', 'apple', 'twitter'],
  embeddedWallets: {
    // Every account made here gets one wallet, an ordinary key pair (EOA).
    ethereum: { createOnLogin: 'users-without-wallets' },
    // No Privy confirmation screens: the page's own cards are the prompt.
    showWalletUIs: false,
  },
  // The wallet signs on every chain the site uses (lib/wallet-chains is the
  // one list wagmi shares). A chain missing here fails at signature time.
  supportedChains: [...WALLET_CHAINS],
  defaultChain: base,
  // Privy is the embedded wallet only. MetaMask, Phantom, WalletConnect and
  // the rest stay with RainbowKit (lib/wagmi.ts); two libraries driving the
  // same wallet is how a phone ends up with two app launches for one tap.
  externalWallets: {
    disableAllExternalWallets: true,
    walletConnect: { enabled: false },
  },
  appearance: { theme: 'dark' },
}

export default function EmbeddedAuthProvider({ children }: { children: ReactNode }) {
  return (
    <PrivyProvider appId={privyAppId} clientId={privyClientId || undefined} config={PRIVY_CONFIG}>
      <EmbeddedAuthBridge>{children}</EmbeddedAuthBridge>
    </PrivyProvider>
  )
}

type LinkedWallet = { type?: string; walletClientType?: string; chainType?: string; address?: string }

function EmbeddedAuthBridge({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, logout } = usePrivy()
  const { wallets } = useWallets()
  const { createWallet } = useCreateWallet()
  const { initOAuth, state: oauthState } = useLoginWithOAuth()
  const { sendCode, loginWithCode } = useLoginWithEmail()
  const linkEmail = useLinkEmail()

  const listed = wallets.find((w) => w.walletClientType === 'privy') ?? null
  const onFile =
    ((user?.linkedAccounts ?? []) as LinkedWallet[]).find(
      (a) => a.type === 'wallet' && a.walletClientType === 'privy' && (a.chainType ?? 'ethereum') === 'ethereum',
    ) ?? null

  // The connector's view of Privy (lib/embedded-wallet). A wallet is only
  // handed over while someone is signed in.
  useEffect(() => {
    const wallet: EmbeddedBridgeWallet | null = ready && authenticated && listed ? listed : null
    setEmbeddedBridge({
      ready,
      authenticated: ready && authenticated,
      wallet,
      hasWalletOnFile: !!onFile || !!listed,
      createWallet: () => createWallet(),
      logout,
    })
  }, [ready, authenticated, listed, onFile, createWallet, logout])

  const emailAddr = user?.email?.address ?? null
  const googleEmail = user?.google ? user.google.email ?? '' : null
  const appleEmail = user?.apple ? user.apple.email ?? '' : null
  const xHandle = user?.twitter ? user.twitter.username ?? '' : null
  const walletAddress = (listed?.address ?? onFile?.address ?? null)?.toLowerCase() ?? null

  const value = useMemo<EmbeddedAuth>(
    () => ({
      ready,
      authenticated: ready && authenticated,
      methods:
        ready && authenticated
          ? {
              email: emailAddr !== null ? { email: emailAddr } : null,
              google: googleEmail !== null ? { email: googleEmail } : null,
              apple: appleEmail !== null ? { email: appleEmail } : null,
              x: xHandle !== null ? { handle: xHandle } : null,
            }
          : null,
      walletAddress: ready && authenticated ? walletAddress : null,
      oauth: oauthState,
      sendEmailCode: (email) => sendCode({ email }),
      loginWithEmailCode: (code) => loginWithCode({ code }),
      startOAuth: (provider) => initOAuth({ provider: provider === 'x' ? 'twitter' : provider }),
      sendLinkEmailCode: (email) => linkEmail.sendCode({ email }),
      linkEmailWithCode: async (code) => {
        await linkEmail.linkWithCode({ code })
      },
    }),
    [ready, authenticated, emailAddr, googleEmail, appleEmail, xHandle, walletAddress, oauthState, sendCode, loginWithCode, initOAuth, linkEmail],
  )

  return <EmbeddedAuthContext.Provider value={value}>{children}</EmbeddedAuthContext.Provider>
}
