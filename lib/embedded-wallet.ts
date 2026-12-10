import { createConnector } from 'wagmi'
import { getAddress, numberToHex, SwitchChainError, type Address } from 'viem'

/**
 * The embedded wallet: the "create an account" path, on Privy since
 * 2026-12-10 (it was Coinbase's CDP wallet kit before).
 *
 * A newcomer with no extension signs in with Google or an email code and gets
 * a wallet only they can sign with. Once connected it is a normal wagmi
 * account, so the rest of the app (the signed-message sign-in, typed data,
 * transactions) treats it exactly like MetaMask. Nothing on the server knows
 * about Privy: the session is still the wallet's own signature.
 *
 * The app ID is a public identifier, exposed to the browser. Set
 * NEXT_PUBLIC_PRIVY_APP_ID (and NEXT_PUBLIC_PRIVY_CLIENT_ID when the site has
 * its own app client in Privy's dashboard). When the app ID is absent the
 * connector is omitted and the site runs on wallet connections alone, the
 * same defensive pattern as the WalletConnect guard in lib/wagmi.ts.
 *
 * This file holds no React. Privy's SDK only hands out the wallet through
 * hooks, so components/EmbeddedAuth.tsx reads the hooks and pushes what it
 * sees into the bridge below; the connector reads the bridge.
 */
export const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? ''
export const privyClientId = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID ?? ''
export const embeddedEnabled = privyAppId.length > 0

/** The wagmi connector id of the embedded wallet. Our own doors find the
 *  connector by this id; nothing lists it in the wallet picker. */
export const EMBEDDED_CONNECTOR_ID = 'privy-embedded-wallet'

/** How long a sign-in the visitor just finished waits for its wallet. A new
 *  account's wallet is made on first sign-in, which takes a few seconds. */
export const EMBEDDED_CONNECT_WAIT_MS = 30_000
/** How long a page load waits for Privy to say whether this browser is
 *  still signed in, before the reconnect gives up on this lane. */
export const EMBEDDED_RECONNECT_WAIT_MS = 8_000

export type Eip1193 = {
  request(args: { method: string; params?: unknown }): Promise<unknown>
  on?(event: string, fn: (...args: unknown[]) => void): void
  removeListener?(event: string, fn: (...args: unknown[]) => void): void
}

/** What the connector needs of Privy's wallet object. */
export type EmbeddedBridgeWallet = {
  address: string
  getEthereumProvider(): Promise<Eip1193>
}

export type EmbeddedBridgeState = {
  /** Privy has finished starting and knows whether anyone is signed in. */
  ready: boolean
  authenticated: boolean
  /** The signed-in person's embedded wallet, once Privy lists it. */
  wallet: EmbeddedBridgeWallet | null
  /** The account already has an embedded wallet on file (it may not be
   *  listed yet). False means a first sign-in that still needs one made. */
  hasWalletOnFile: boolean
  createWallet: (() => Promise<unknown>) | null
  logout: (() => Promise<void>) | null
}

const INITIAL: EmbeddedBridgeState = {
  ready: false,
  authenticated: false,
  wallet: null,
  hasWalletOnFile: false,
  createWallet: null,
  logout: null,
}

let bridge: EmbeddedBridgeState = INITIAL
const bridgeListeners = new Set<(s: EmbeddedBridgeState) => void>()

export function embeddedBridge(): EmbeddedBridgeState {
  return bridge
}
export function setEmbeddedBridge(next: EmbeddedBridgeState) {
  bridge = next
  bridgeListeners.forEach((fn) => fn(next))
}
export function subscribeEmbeddedBridge(fn: (s: EmbeddedBridgeState) => void): () => void {
  bridgeListeners.add(fn)
  return () => {
    bridgeListeners.delete(fn)
  }
}

/** Resolves on the next bridge change, or after `ms`, whichever is first. */
function nextBridgeChange(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeEmbeddedBridge(() => {
      clearTimeout(timer)
      off()
      resolve()
    })
    const timer = setTimeout(() => {
      off()
      resolve()
    }, ms)
  })
}

/**
 * Wait for the embedded wallet.
 *
 * `reconnect` (a page load): give up the moment Privy says nobody is signed
 * in. Otherwise (a sign-in the visitor just finished): keep waiting, because
 * the sign-in call can resolve a beat before Privy's state says so, and make
 * the wallet if this is a first sign-in and Privy has not made one itself.
 */
export async function awaitEmbeddedWallet(ms: number, opts: { reconnect?: boolean } = {}): Promise<EmbeddedBridgeWallet | null> {
  const deadline = Date.now() + ms
  let creating = false
  for (;;) {
    const s = bridge
    if (s.wallet) return s.wallet
    if (s.ready && !s.authenticated && opts.reconnect) return null
    if (s.ready && s.authenticated && !s.hasWalletOnFile && s.createWallet && !creating) {
      creating = true
      // "Already has a wallet" lands here when Privy's own create-on-login
      // won the race; the loop then picks the wallet up when it is listed.
      void s.createWallet().catch(() => {})
    }
    const left = deadline - Date.now()
    if (left <= 0) return null
    await nextBridgeChange(Math.min(left, 500))
  }
}

/** Sign out of Privy itself. Disconnecting the wagmi connector alone leaves
 *  the browser signed in to Privy, so the next "Sign in" would silently
 *  resume the old account and the connector would come back on reload. */
export async function embeddedSignOut(): Promise<void> {
  const s = bridge
  if (!s.authenticated || !s.logout) return
  await s.logout()
}

/**
 * Whether this browser shows any sign of an embedded-wallet session, read
 * without waiting on Privy. wagmi's page-load reconnect asks every connector
 * in turn and holds the "connected" status until the last one has answered,
 * so this lane must not make a MetaMask visitor wait for Privy to start.
 */
export function embeddedSessionHint(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  if (!storage) return false
  try {
    if (storage.getItem('wagmi.recentConnectorId') === JSON.stringify(EMBEDDED_CONNECTOR_ID)) return true
    return !!storage.getItem('privy:token') || !!storage.getItem('privy:refresh_token')
  } catch {
    return false
  }
}

type ProviderEvent = 'accountsChanged' | 'chainChanged' | 'disconnect'
type Listener = (...args: unknown[]) => void

/**
 * The embedded-wallet wagmi connector. Driven ONLY by our own sign-in door
 * through `useConnect({ connector })`, never the wallet-select modal: it
 * carries no `icon`, so RainbowKit's isEIP6963Connector check (name + uid +
 * a data:image icon) never lists it as a wallet.
 *
 * wagmi gets ONE provider object for the life of the page. Privy builds a new
 * provider whenever its own state changes, each holding its own chain, so the
 * object below forwards to the current one and re-applies the chain the app
 * last switched to.
 *
 * An EOA, not a smart account: every signature stays in the page, which the
 * paid chat and the typed-data flows depend on (the same reason
 * `coinbaseWallet.preference = 'eoaOnly'` in lib/wagmi.ts).
 */
export function embeddedWalletConnector() {
  return createConnector<Eip1193>((config) => {
    let connected = false
    let lastAddress: string | null = null
    let currentChainId: number = config.chains[0].id
    let unsubscribe: (() => void) | null = null
    let built: { wallet: EmbeddedBridgeWallet; provider: Eip1193 } | null = null

    const providerListeners = new Map<ProviderEvent, Set<Listener>>()
    const emitProvider = (event: ProviderEvent, ...args: unknown[]) =>
      providerListeners.get(event)?.forEach((fn) => fn(...args))

    /** Privy's provider for the wallet the bridge holds now, on our chain. */
    async function underlying(): Promise<Eip1193> {
      const wallet = bridge.wallet
      if (!wallet) throw Object.assign(new Error('Your account wallet is not connected.'), { code: 4900 })
      if (built && built.wallet === wallet) return built.provider
      const provider = await wallet.getEthereumProvider()
      const hex = (await provider.request({ method: 'eth_chainId' })) as string
      if (Number(hex) !== currentChainId) {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: numberToHex(currentChainId) }] })
      }
      built = { wallet, provider }
      return provider
    }

    const provider: Eip1193 = {
      async request(args) {
        return (await underlying()).request(args)
      },
      on(event, fn) {
        const e = event as ProviderEvent
        if (!providerListeners.has(e)) providerListeners.set(e, new Set())
        providerListeners.get(e)!.add(fn)
      },
      removeListener(event, fn) {
        providerListeners.get(event as ProviderEvent)?.delete(fn)
      },
    }

    return {
      id: EMBEDDED_CONNECTOR_ID,
      name: 'Pantessa account',
      type: 'privyEmbedded' as const,

      async setup() {
        if (unsubscribe) return
        unsubscribe = subscribeEmbeddedBridge((s) => {
          if (!connected) return
          // Signed out of Privy (here or in another tab), or the wallet went
          // away: the connection is over.
          if (s.ready && (!s.authenticated || !s.wallet)) {
            this.onDisconnect()
            return
          }
          if (s.wallet && s.wallet.address.toLowerCase() !== lastAddress) {
            this.onAccountsChanged([s.wallet.address])
          }
        })
      },

      async connect({ chainId, isReconnecting, withCapabilities } = {}) {
        const wallet = await awaitEmbeddedWallet(
          isReconnecting ? EMBEDDED_RECONNECT_WAIT_MS : EMBEDDED_CONNECT_WAIT_MS,
          { reconnect: !!isReconnecting },
        )
        if (!wallet) throw new Error('Your account wallet is not ready yet. Try again in a moment.')
        const address = getAddress(wallet.address)
        await underlying()
        if (chainId !== undefined && chainId !== currentChainId) {
          await this.switchChain?.({ chainId }).catch(() => null)
        }
        connected = true
        lastAddress = address.toLowerCase()
        return {
          accounts: (withCapabilities ? [{ address, capabilities: {} }] : [address]) as never,
          chainId: currentChainId,
        }
      },

      async disconnect() {
        connected = false
        lastAddress = null
        built = null
      },

      async getAccounts() {
        const wallet = bridge.wallet
        return wallet ? [getAddress(wallet.address)] : []
      },

      async getChainId() {
        return currentChainId
      },

      async getProvider() {
        return provider
      },

      async isAuthorized() {
        if (!embeddedEnabled || typeof window === 'undefined') return false
        if (bridge.wallet) return true
        if (bridge.ready && !bridge.authenticated) return false
        let storage: Storage | null = null
        try {
          storage = window.localStorage
        } catch {
          storage = null
        }
        if (!embeddedSessionHint(storage)) return false
        return (await awaitEmbeddedWallet(EMBEDDED_RECONNECT_WAIT_MS, { reconnect: true })) !== null
      },

      async switchChain({ chainId }) {
        const chain = config.chains.find((c) => c.id === chainId)
        if (!chain) throw new SwitchChainError(new Error(`Chain ${chainId} is not configured`))
        const inner = await underlying()
        await inner.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: numberToHex(chainId) }] })
        currentChainId = chainId
        config.emitter.emit('change', { chainId })
        emitProvider('chainChanged', numberToHex(chainId))
        return chain
      },

      onAccountsChanged(accounts) {
        if (accounts.length === 0) {
          this.onDisconnect()
          return
        }
        const next = accounts.map((a) => getAddress(a)) as Address[]
        lastAddress = next[0].toLowerCase()
        config.emitter.emit('change', { accounts: next })
        emitProvider('accountsChanged', next)
      },

      onChainChanged(chainIdStr) {
        const n = Number(chainIdStr)
        if (!Number.isSafeInteger(n) || n <= 0) return
        currentChainId = n
        config.emitter.emit('change', { chainId: n })
        emitProvider('chainChanged', numberToHex(n))
      },

      onDisconnect() {
        connected = false
        lastAddress = null
        built = null
        config.emitter.emit('disconnect')
        emitProvider('disconnect')
      },
    }
  })
}
