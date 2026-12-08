// The words of /desk. One file, so the page, its metadata and /llms.txt say the same
// sentences, and the harness can pin them. Plain words, no promises: what an agent can do
// here, and who signs.

import { SITE_URL } from '@/lib/site-url'

export const DESK_PATH = '/desk'
export const DESK_TITLE = 'Agent desk: let your AI agent trade · Pantessa'
export const DESK_DESCRIPTION = 'Connect any AI agent over MCP. It sends one sentence, Pantessa builds and checks the trade, and a wallet signs it. No key to start.'

/** The desk's MCP endpoint (Streamable HTTP). The registry manifest names the same URL. */
export const DESK_MCP_URL = `${SITE_URL}/api/broker/mcp`

/** The sentence the page teaches with. */
export const DESK_EXAMPLE_ASK = 'Buy $12 worth of AAPL on Robinhood chain'

/** Sentences the live box offers. Each is one the desk's own parser claims. */
export const DESK_ASK_CHIPS = [DESK_EXAMPLE_ASK, 'Swap $5 of ETH to USDC on Base', 'Buy $20 of TSLA']

export const DESK_HERO = {
  eyebrow: 'AGENT DESK · MCP',
  h1: 'Give your agent a trading desk.',
  sub: 'Your agent sends one sentence. Pantessa builds the trade, checks it, and hands it to a wallet to sign: a person’s, or the agent’s own. No account and no key to start.',
}

export type DeskSnippet = { id: string; tab: string; note: string; code: string }

export const DESK_SNIPPETS: DeskSnippet[] = [
  {
    id: 'claude',
    tab: 'Claude Code',
    note: 'One command. Then ask Claude to call broker_capabilities.',
    code: `claude mcp add --transport http pantessa-desk ${DESK_MCP_URL}`,
  },
  {
    id: 'config',
    tab: 'Any MCP client',
    note: 'Cursor and most clients read this shape. Some name the key differently; the URL is the same.',
    code: `{
  "mcpServers": {
    "pantessa-desk": { "url": "${DESK_MCP_URL}" }
  }
}`,
  },
  {
    id: 'sdk',
    tab: 'TypeScript',
    note: 'npm install pantessa viem. The agent signs each step with its own key.',
    code: `import { openAndExecute, driveJob } from 'pantessa/desk'
import { privateKeyToAccount } from 'viem/accounts'

const signer = privateKeyToAccount(process.env.AGENT_KEY as \`0x\${string}\`)
const base = '${SITE_URL}'

const { jobId, token } = await openAndExecute({
  base,
  ask: '${DESK_EXAMPLE_ASK}',
  signer,
  agentKey: process.env.DESK_KEY!,
})

await driveJob({
  base, jobId, token, signer,
  onLeg: (leg) => console.log(\`step \${leg.seq} · \${leg.kind} · \${leg.summary}\`),
})`,
  },
  {
    id: 'http',
    tab: 'Plain HTTP',
    note: 'No SDK, no session. One POST per tool call.',
    code: `curl -s ${DESK_MCP_URL} \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"broker_open","arguments":{"ask":"${DESK_EXAMPLE_ASK}"}}}'`,
  },
]

export type DeskActor = 'agent' | 'desk' | 'person' | 'chain'
export type DeskStepCopy = { tool: string | null; who: DeskActor; title: string; body: string }

export const DESK_ACTOR_LABEL: Record<DeskActor, string> = { agent: 'AGENT', desk: 'DESK', person: 'PERSON', chain: 'CHAIN' }

export const DESK_LANES: { id: 'human' | 'agent'; title: string; lede: string; steps: DeskStepCopy[] }[] = [
  {
    id: 'human',
    title: 'A person signs',
    lede: 'The agent proposes. Its person holds the wallet and signs through a link.',
    steps: [
      { tool: 'broker_open', who: 'agent', title: 'Send the sentence', body: 'The desk answers with which builder takes it and which apps it uses. Pass the person’s wallet address and it also checks the money is there.' },
      { tool: 'broker_choose', who: 'agent', title: 'Pick a route, if offered', body: 'When the wallet is short on one chain, the desk offers ways to fund it. Choosing one rewrites the sentence and the desk quotes again.' },
      { tool: 'broker_handoff', who: 'desk', title: 'Get a sign link', body: 'The desk returns a pantessa.com/i/ link. It carries the sentence, never a transaction.' },
      { tool: null, who: 'person', title: 'The person signs', body: 'They open the link and connect their wallet. Pantessa builds the trade from the sentence, checks it, and their wallet signs.' },
      { tool: 'broker_status', who: 'agent', title: 'Hear back', body: 'Opened, connected, built, signed, settled. Poll for it, or pass a callback URL and get a webhook.' },
    ],
  },
  {
    id: 'agent',
    title: 'The agent signs',
    lede: 'The agent holds the money and the key. No person in the loop, so the rules are tighter.',
    steps: [
      { tool: 'broker_open', who: 'agent', title: 'Send the sentence, with an identity', body: 'Pass agent_key and the agent’s own wallet. The desk binds the intent to that identity.' },
      { tool: 'broker_execute', who: 'agent', title: 'Prove the wallet', body: 'One signed message, no gas. The desk recovers the signer, then turns the sentence into ordered steps: fund, wait, buy.' },
      { tool: 'broker_next', who: 'desk', title: 'Take the next step', body: 'A fixed builder wrote it and a guard checked it before it was offered. One step at a time.' },
      { tool: null, who: 'agent', title: 'Sign and send it', body: 'With the agent’s own key. Pantessa never holds a key and never signs.' },
      { tool: 'broker_done', who: 'chain', title: 'Report it; get the next step', body: 'For a transaction on a chain, the desk reads the receipt: the agent’s wallet sent it and it went through. When the next step waits on money arriving, the desk reads that from the chain too.' },
    ],
  },
]

/** What holds on every trade. `${cap}` is filled from lib/broker-policy. Each line is one the
 *  code supports as written: say less before saying more than the desk does. */
export const DESK_RULES = [
  ['No model writes a transaction.', 'Fixed builders write every one, and each build is checked before it is offered.'],
  ['Pantessa never holds a key.', 'Only a wallet signature moves money: the person’s, or the agent’s own.'],
  ['A sign link carries no transaction.', 'The trade is built again from the sentence on the signing side.'],
  ['The agent-signed path has a ceiling.', 'A sentence that asks for more than ${cap} is refused there. Hand a larger one to a person.'],
  ['A reported result is not taken on trust.', 'A transaction the agent says it sent is looked up on its chain: the right wallet sent it, and it went through.'],
] as const

/** What the desk builds today. Each line is one broker_capabilities also reports. */
export const DESK_BUILDS = [
  ['Stock tokens', 'Buy AAPL, TSLA, NVDA and others on Robinhood Chain. When the money sits on Base, Ethereum or Arbitrum, the desk plans the move across.'],
  ['Swaps', 'Uniswap and CoW Swap, including limit orders. Ask in dollars: “swap $5 of ETH”.'],
  ['Position protection', 'A stop-loss or take-profit on a Hyperliquid position, watched every minute.'],
  ['Cross-chain moves', 'Through NEAR Intents, and bridging to Robinhood Chain.'],
  ['Lending and staking', 'Aave and Lido.'],
  ['Votes and NFTs', 'Snapshot votes, NFT transfers and Seaport listings.'],
] as const

/** Shown only while the desk's own pricing block says free (lib/broker-pricing). */
export const DESK_COST_FREE = 'The desk is free to call. Pantessa’s fee is taken inside the trade that gets signed.'

/** What the live box keeps. */
export const DESK_ASK_KEPT = 'A sentence sent from this box is stored, marked as a test from this page.'
