// Pins for the embedded wallet's wagmi connector (lib/embedded-wallet, Privy
// since 2026-12-10). No Privy and no browser: a stand-in wallet backed by a
// throwaway key is pushed through the same bridge components/EmbeddedAuth
// feeds, and the connector is driven through wagmi's own actions, the way the
// site drives it. What it proves: a first sign-in gets its wallet made, the
// connection is a normal wagmi account whose signature verifies (the site's
// sign-in is exactly that signature), a chain switch survives Privy handing
// out a new provider, and signing out of Privy ends the connection.
//   npx tsx scripts/embedded-wallet-pins.ts
import { createConfig, http } from 'wagmi'
import { connect, disconnect, getAccount, signMessage, signTypedData, switchChain } from 'wagmi/actions'
import { base, mainnet } from 'wagmi/chains'
import { verifyMessage, verifyTypedData, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  EMBEDDED_CONNECTOR_ID,
  awaitEmbeddedWallet,
  embeddedBridge,
  embeddedSignOut,
  embeddedWalletConnector,
  setEmbeddedBridge,
  type Eip1193,
  type EmbeddedBridgeState,
  type EmbeddedBridgeWallet,
} from '../lib/embedded-wallet'

type Check = (name: string, ok: boolean, extra?: string) => void

const OUT: EmbeddedBridgeState = { ready: true, authenticated: false, wallet: null, hasWalletOnFile: false, createWallet: null, logout: null }

export async function embeddedWalletPins(check: Check) {
  const account = privateKeyToAccount(generatePrivateKey())
  const switches: number[][] = []
  /** What Privy hands out: a NEW provider per call, each born on Base. */
  const makeWallet = (): EmbeddedBridgeWallet => ({
    address: account.address,
    async getEthereumProvider(): Promise<Eip1193> {
      let chainId: number = base.id
      const seen: number[] = []
      switches.push(seen)
      return {
        async request({ method, params }) {
          const p = (params ?? []) as unknown[]
          if (method === 'eth_chainId') return `0x${chainId.toString(16)}`
          if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account.address]
          if (method === 'wallet_switchEthereumChain') {
            chainId = Number((p[0] as { chainId: string }).chainId)
            seen.push(chainId)
            return null
          }
          if (method === 'personal_sign') return account.signMessage({ message: { raw: p[0] as Hex } })
          if (method === 'eth_signTypedData_v4') return account.signTypedData(JSON.parse(p[1] as string))
          throw new Error(`stand-in wallet: ${method} not handled`)
        },
      }
    },
  })

  const config = createConfig({
    chains: [base, mainnet],
    connectors: [embeddedWalletConnector()],
    transports: { [base.id]: http(), [mainnet.id]: http() },
    storage: null,
  })
  const connector = config.connectors.find((c) => c.id === EMBEDDED_CONNECTOR_ID)!

  check('embedded connector: registered under its id, with no icon for the wallet picker to list', !!connector && connector.icon === undefined && connector.name === 'Pantessa account')

  // A page load where Privy says nobody is signed in gives up at once.
  setEmbeddedBridge(OUT)
  const t0 = Date.now()
  const none = await awaitEmbeddedWallet(5_000, { reconnect: true })
  check('embedded connector: a reconnect stops the moment Privy says nobody is signed in', none === null && Date.now() - t0 < 500)

  // A first sign-in: signed in, no wallet on file. The connect makes one.
  let created = 0
  let loggedOut = 0
  const signedIn = (wallet: EmbeddedBridgeWallet | null): EmbeddedBridgeState => ({
    ready: true,
    authenticated: true,
    wallet,
    hasWalletOnFile: !!wallet,
    createWallet: async () => {
      created++
      setTimeout(() => setEmbeddedBridge(signedIn(makeWallet())), 30)
    },
    logout: async () => {
      loggedOut++
      setEmbeddedBridge(OUT)
    },
  })
  setEmbeddedBridge(signedIn(null))
  const res = await connect(config, { connector })
  check(
    'embedded connector: a first sign-in has its wallet made once, and connects as that address on Base',
    created === 1 && res.accounts[0] === account.address && res.chainId === base.id && getAccount(config).status === 'connected',
    `created=${created} chain=${res.chainId}`,
  )

  // The site's sign-in is the wallet's own signature over a message.
  const message = 'pantessa.com wants you to sign in with your Ethereum account'
  const sig = await signMessage(config, { message })
  check('embedded connector: personal_sign through wagmi verifies for the account (the session is this signature)', await verifyMessage({ address: account.address, message, signature: sig }))

  const typed = {
    domain: { name: 'Pantessa', version: '1', chainId: base.id },
    types: { Ask: [{ name: 'text', type: 'string' }] },
    primaryType: 'Ask' as const,
    message: { text: 'hello' },
  }
  const typedSig = await signTypedData(config, typed)
  check('embedded connector: typed data through wagmi verifies for the account', await verifyTypedData({ address: account.address, ...typed, signature: typedSig }))

  // A switch moves the wallet, and holds when Privy hands out a new provider.
  await switchChain(config, { chainId: mainnet.id })
  const afterSwitch = getAccount(config).chainId
  setEmbeddedBridge(signedIn(makeWallet()))
  const provider = (await connector.getProvider()) as Eip1193
  const chainNow = Number(await provider.request({ method: 'eth_chainId' }))
  check(
    'embedded connector: a chain switch reaches the wallet and is re-applied to the provider Privy builds next',
    afterSwitch === mainnet.id && chainNow === mainnet.id && switches.at(-1)?.[0] === mainnet.id,
    `wagmi=${afterSwitch} provider=${chainNow}`,
  )
  let refused = false
  try {
    await switchChain(config, { chainId: 999_999 as never })
  } catch {
    refused = true
  }
  check('embedded connector: a chain outside the configured list is refused, not guessed', refused && getAccount(config).chainId === mainnet.id)

  // Signing out of Privy ends the wagmi connection too.
  await embeddedSignOut()
  await new Promise((r) => setTimeout(r, 20))
  check(
    'embedded connector: signing out of Privy disconnects the account, and a second sign-out is a no-op',
    loggedOut === 1 && getAccount(config).status === 'disconnected' && (await embeddedSignOut().then(() => loggedOut === 1)),
    `status=${getAccount(config).status}`,
  )
  let late = ''
  try {
    await provider.request({ method: 'personal_sign', params: ['0x00', account.address] })
  } catch (e) {
    late = e instanceof Error ? e.message : ''
  }
  check('embedded connector: nothing signs once the wallet is gone', /not connected/.test(late) && embeddedBridge().wallet === null)
  await disconnect(config).catch(() => {})
}

if (process.argv[1]?.endsWith('embedded-wallet-pins.ts')) {
  let failed = 0
  embeddedWalletPins((name, ok, extra) => {
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? `  (${extra})` : ''}`)
  }).then(() => process.exit(failed ? 1 : 0))
}
