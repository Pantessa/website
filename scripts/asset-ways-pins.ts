// asset-ways pins (squad asset-page, lane ways, 2026-12-08): the honesty rules of the Ways picture, pure.
// A chain whose read failed is unread, never nothing; a chain pays only when the plan gave it a row;
// every button carries a row's own ask; no wallet draws no balance. Run: npx tsx scripts/asset-ways-pins.ts
import { readFileSync } from 'node:fs'
import { coinWalletChains, stockWalletChains } from '../components/markets/asset/ways-wallet'
import { CARD_NODE_KEY, wayModes, wayPlan } from '../components/markets/asset/ways-plan'
import { optionForPlan, optionsBesidePicture } from '../components/markets/asset/ways-chat-rules'
import { clarifyOf } from '../lib/clarify'
import { coinFundRoutes, stockFundRoutes } from '../lib/fund-routes'


type Check = (name: string, ok: boolean, extra?: string) => void
const wp3Pick = (w: { nodes: { pick: string | null }[] }): boolean => w.nodes.every((n) => n.pick === null)

/** The ways pins in the harness's (check) shape; the CLI below prints them. */
export function assetWaysPins(check: Check): void {
  const ok = (name: string, cond: boolean, extra?: unknown) => check(`asset-ways: ${name}`, cond, cond ? undefined : JSON.stringify(extra))
  const src = (chainId: number, chainWord: string, token: string, usd: number) => ({ chainId, chainWord, token, balance: usd, usd })

  // A coin: Base (the buy's chain) failed to read, Arbitrum holds $6 USDC, Optimism has USDC and no gas, Ethereum nothing.
  const scan = { sources: [src(42161, 'Arbitrum', 'USDC', 6.1)], stranded: [src(10, 'Optimism', 'USDC', 40)], failedChains: ['Base'] }
  const plan = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan })
  const chains = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan, routes: plan.routes })
  const by = Object.fromEntries(chains.map((c) => [c.name, c]))
  ok('a failed chain is unread, never nothing', by.Base.status === 'unread' && by.Base.usd === null, by.Base)
  ok('a holding under the size is short', by.Arbitrum.status === 'short' && by.Arbitrum.token === 'USDC', by.Arbitrum)
  ok('USDC with no gas is stuck', by.Optimism.status === 'stuck', by.Optimism)
  ok('a read chain with neither token is nothing', by.Ethereum.status === 'nothing', by.Ethereum)
  ok('no chain pays unless the plan gave it a row', chains.every((c) => c.status !== 'pays') && plan.routes.length === 0)

  const buy = { id: 'spot:uniswap:8453:buy', kind: 'spot', venue: 'uniswap', chainId: 8453, label: 'Buy on Base', ask: 'Buy $20 of BTC on Base', side: 'buy', fee: 'swap', feeBps: 20, quote: { kind: 'price', value: 1, label: '$1' }, best: true, ticket: { out: '0.0004 BTC' } } as never
  const body = { symbol: 'BTC', amountUsd: 20, ...plan, chains, updatedAt: '', cached: false }
  const wp = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body })!
  ok('short wallet: quiet button, the row\'s own ask, no green line', wp.primaryQuiet && wp.primary?.ask === 'Buy $20 of BTC on Base' && !wp.canPay && wp.path.length === 0, wp)
  ok('the unread chain says could not read', wp.nodes.find((n) => n.title === 'Base')?.value === 'could not read' && /Could not read Base/.test(wp.sentence), wp.sentence)
  ok('no em dash or arrow in a sentence', !/[—→]/.test(wp.sentence))

  // Rows: Arbitrum covers it.
  const scan2 = { sources: [src(42161, 'Arbitrum', 'USDC', 60), src(8453, 'Base', 'ETH', 5)], stranded: [], failedChains: [] }
  const plan2 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan2 })
  const chains2 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan2, routes: plan2.routes })
  const wp2 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan2, chains: chains2 } })!
  ok('bridge: the button sends the funding row\'s own ask', wp2.primary?.ask === plan2.routes[0].ask && wp2.canPay && wp2.path.join() === 'chain:42161,chain:8453', [wp2.primary, wp2.path])
  ok('bridge: the settle chain sits first, the payer second', wp2.nodes[0].title === 'Base' && wp2.nodes[1].title === 'Arbitrum')

  // Enough ETH on the buy's own chain (squad asset-page, lane polish): the funding plan makes no row from it
  // (it counts USDC there, and rows only from other chains), so it never pays in the picture, and the words say why.
  const scan4 = { sources: [src(42161, 'Arbitrum', 'USDC', 60), src(8453, 'Base', 'ETH', 4428)], stranded: [], failedChains: [] }
  const plan4 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan4 })
  const chains4 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan4, routes: plan4.routes })
  const wp4 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan4, chains: chains4 } })!
  ok('ETH on the buy\'s chain: the plan gives it no row, so it does not pay', plan4.routes.every((r) => r.chainId !== 8453) && chains4.find((c) => c.settle)?.status === 'idle', chains4)
  ok('ETH on the buy\'s chain, another chain pays: the sentence says it is left alone and why', /Your \$4,428 of ETH on Base is left alone: the buy on Base pays in USDC, not ETH\./.test(wp4.sentence) && wp4.nodes[0].word === 'RUNS HERE · NOT SPENT', [wp4.sentence, wp4.nodes[0]])
  const scan5 = { sources: [src(8453, 'Base', 'ETH', 4428)], stranded: [], failedChains: [] }
  const plan5 = coinFundRoutes({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan5 })
  const chains5 = coinWalletChains({ sym: 'BTC', usd: 20, destChainId: 8453, scan: scan5, routes: plan5.routes })
  const wp5 = wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan5, chains: chains5 } })!
  ok('only ETH on the buy\'s chain: never "no chain covers it", the token is the reason, the button stays quiet', !/No one chain/.test(wp5.sentence) && /is more than \$20, but the buy on Base pays in USDC/.test(wp5.sentence) && wp5.primaryQuiet && !wp5.canPay && wp5.nodes.find((n) => n.title === 'Base')?.word === 'NOT USDC', [wp5.sentence, wp5.nodes])

  // A press in the picture (2026-12-08, "if they click Ethereum, it works from that point"): the buy's own chain
  // pays, two other chains could. The story starts from the pressed chain with that chain's own row; nobody moves.
  const scan6 = { sources: [src(8453, 'Base', 'USDC', 31.26), src(1, 'Ethereum', 'USDC', 598), src(10, 'Optimism', 'USDC', 135), src(42161, 'Arbitrum', 'USDC', 3)], stranded: [], failedChains: [] }
  const plan6 = coinFundRoutes({ sym: 'BTC', usd: 12, destChainId: 8453, scan: scan6 })
  const chains6 = coinWalletChains({ sym: 'BTC', usd: 12, destChainId: 8453, scan: scan6, routes: plan6.routes })
  const read6 = { kind: 'read' as const, body: { ...body, amountUsd: 12, ...plan6, chains: chains6 } }
  const ethRow = plan6.routes.find((r) => r.chainId === 1)!
  const wp6 = wayPlan('market', 'BTC', 12, [buy], read6)!
  const wp6e = wayPlan('market', 'BTC', 12, [buy], read6, 'chain:1')!
  const picks = (w: typeof wp6) => w.nodes.filter((n) => n.pick).map((n) => n.title).join()
  ok('pick: every chain that can pay is a press, a short one is not', picks(wp6) === 'Base,Ethereum,Optimism' && wp6.nodes.find((n) => n.title === 'Ethereum')?.pick === 'Pay from Ethereum' && wp6.nodes.find((n) => n.title === 'Arbitrum')?.pick === null, wp6.nodes)
  ok('pick: with no press the buy\'s own chain leads', wp6.path.join() === 'chain:8453' && wp6.primary?.ask === 'Buy $20 of BTC on Base', [wp6.path, wp6.primary])
  ok('pick: a pressed chain leads with its own funding row', wp6e.path[0] === 'chain:1' && wp6e.primary?.ask === ethRow.ask && wp6e.primary.route === ethRow.id && wp6e.canPay && /^Your \$598 of USDC on Ethereum pays for it\./.test(wp6e.sentence) && /with your USDC on Ethereum$/.test(wp6e.primary.label), [wp6e.path, wp6e.primary, wp6e.sentence])
  ok('pick: a press never moves a node, and the passed-over chain stays a press away', wp6e.nodes.map((n) => n.key).join() === wp6.nodes.map((n) => n.key).join() && wp6e.nodes[0].word === 'CAN PAY' && wp6e.nodes[0].pick === 'Pay from Base', wp6e.nodes)
  ok('pick: pressing the buy\'s own chain is the plan with no press', JSON.stringify(wayPlan('market', 'BTC', 12, [buy], read6, 'chain:8453')) === JSON.stringify(wp6))
  ok('pick: a chain that cannot pay, or is not there, is no choice', JSON.stringify(wayPlan('market', 'BTC', 12, [buy], read6, 'chain:42161')) === JSON.stringify(wp6) && JSON.stringify(wayPlan('market', 'BTC', 12, [buy], read6, 'chain:999')) === JSON.stringify(wp6))
  // The buy's own chain does not pay: the seats are the best plan's ([settle, best payer, rest]) whoever is pressed.
  const scan7 = { sources: [src(1, 'Ethereum', 'USDC', 598), src(10, 'Optimism', 'USDC', 135)], stranded: [], failedChains: [] }
  const plan7 = coinFundRoutes({ sym: 'BTC', usd: 12, destChainId: 8453, scan: scan7 })
  const read7 = { kind: 'read' as const, body: { ...body, amountUsd: 12, ...plan7, chains: coinWalletChains({ sym: 'BTC', usd: 12, destChainId: 8453, scan: scan7, routes: plan7.routes }) } }
  const wp7 = wayPlan('market', 'BTC', 12, [buy], read7)!
  const wp7o = wayPlan('market', 'BTC', 12, [buy], read7, 'chain:10')!
  ok('pick: among bridging chains the pressed one pays, in the same seats', wp7.path[0] !== 'chain:10' && wp7o.path.join() === 'chain:10,chain:8453' && wp7o.primary?.ask === plan7.routes.find((r) => r.chainId === 10)!.ask && wp7o.nodes.map((n) => n.key).join() === wp7.nodes.map((n) => n.key).join() && wp7o.nodes[0].word === 'THE BUY RUNS HERE', [wp7.path, wp7o.path, wp7o.nodes])
  ok('pick: one chain that can pay is nothing to choose', wayPlan('market', 'BTC', 20, [buy], { kind: 'read', body: { ...body, ...plan2, chains: chains2 } })!.nodes.every((n) => n.pick === null))
  // Nobody connected: a press buys on that chain with that chain's own row, and the better quote is still named.
  const buyArb = { ...(buy as object), id: 'spot:uniswap:42161:buy', chainId: 42161, label: 'Buy on Arbitrum', ask: 'Buy $20 of BTC on Arbitrum', best: false, ticket: { out: '0.00039 BTC' } } as never
  const wp8 = wayPlan('market', 'BTC', 20, [buy, buyArb], { kind: 'none' }, 'chain:42161')!
  ok('pick, no wallet: the pressed chain\'s own buy, the best quote named beside it', wp8.primary?.ask === 'Buy $20 of BTC on Arbitrum' && wp8.path.join() === 'chain:42161' && /The most BTC for \$20 right now is on Base\./.test(wp8.sentence) && wp8.facts[0].v === '0.00039 BTC' && wp8.nodes.every((n) => n.pick), [wp8.primary, wp8.sentence, wp8.facts])
  ok('pick, no wallet: one place to buy is nothing to choose', wp3Pick(wayPlan('market', 'BTC', 20, [buy], { kind: 'none' })!))
  const lim = (chainId: number, name: string) => ({ ...(buy as object), id: `limit:cow:${chainId}:buy`, kind: 'limit', venue: 'cow', chainId, ask: `Limit buy $20 of BTC on ${name}`, best: false }) as never
  const wp9 = wayPlan('limit', 'BTC', 20, [buy, lim(8453, 'Base'), lim(1, 'Ethereum')], { kind: 'none' }, 'chain:1')!
  ok('pick, limit: the order rests on the pressed chain', wp9.primary?.ask === 'Limit buy $20 of BTC on Ethereum' && wp9.path.join() === 'chain:1' && wp9.nodes.find((n) => n.key === 'chain:1')?.word === 'RESTS HERE' && wayPlan('limit', 'BTC', 20, [buy, lim(8453, 'Base'), lim(1, 'Ethereum')], { kind: 'none' })!.path.join() === 'chain:8453', [wp9.primary, wp9.path])

  // No wallet: no balance anywhere.
  const wp3 = wayPlan('market', 'BTC', 20, [buy], { kind: 'none' })!
  ok('no wallet: nodes carry quotes, never a balance', wp3.nodes.every((n) => n.tone === 'venue') && !/\$\d+ (USDC|ETH)/.test(JSON.stringify(wp3.nodes)), wp3.nodes)
  ok('modes: only what the rows hold', wayModes([buy]).join() === 'market')

  // A stock: covered on Robinhood Chain; an origin holding more than the size is idle, not "not enough".
  const o = (chainId: number, word: string, token: string, usd: number) => ({ chainId, word, token, usd, gasEth: 1, spendable: true })
  const sscan = { hasGas: true, origins: [o(8453, 'Base', 'ETH', 4000)], gaslessOrigins: [], failedOrigins: ['Optimism'] }
  const sp = stockFundRoutes({ sym: 'ANT', buyUsd: 20, holdingUsd: 60, scan: sscan })
  const sc = stockWalletChains({ buyUsd: 20, needUsd: 20, holdingUsd: 60, scan: sscan, routes: sp.routes })
  ok('stock covered: home pays, a rich origin is idle, a failed origin is unread', sc[0].status === 'pays' && sc.find((c) => c.name === 'Base')?.status === 'idle' && sc.find((c) => c.name === 'Optimism')?.status === 'unread', sc)

  // The preview wallet exists only outside production, and the component opens no wallet itself.
  const data = readFileSync(new URL('../components/markets/asset/ways-data.ts', import.meta.url), 'utf8')
  const comp = readFileSync(new URL('../components/markets/asset/WaysToAct.tsx', import.meta.url), 'utf8')
  const radar = readFileSync(new URL('../components/markets/asset/ways-radar.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../components/markets/asset/ways-to-act.css', import.meta.url), 'utf8')
  ok('preview wallet: read only behind NODE_ENV, twice', (data.match(/process\.env\.NODE_ENV === 'production'/g) ?? []).length >= 2 && /if \(process\.env\.NODE_ENV === 'production'\) return\n\s+const v = new URLSearchParams/.test(data))
  ok('acting goes through onAsk only: no wallet modal, no connect hook, no builder', !/useConnectModal|openConnectModal|useConnect\b|wagmi|sendTransaction|signMessage/.test(comp + radar + data))
  ok('every button carries data-ask and sends that ask', /data-ask=\{a\.ask\}/.test(comp) && /onAsk\(a\.ask\)/.test(comp))
  ok('the full table is one press away', /<RouteTable symbol=\{symbol\} pair=\{pair\} onAsk=\{onAsk\}/.test(comp) && /data-routes-all/.test(comp))
  ok('the stylesheet is flat: no gradient, shadow blur, filter or infinite loop', !/gradient\(|blur\(|drop-shadow|infinite/.test(css) && !/box-shadow:(?! inset 0 -1px 0)/.test(css))
  // A node to press is a real button: a role, a tab stop, the keyboard, a hit area that takes a press; it sends only its key.
  ok('pick: a node the plan marks is a button for a mouse, a finger and a keyboard', /role=\{pick \? 'button' : undefined\}/.test(radar) && /tabIndex=\{pick \? 0 : undefined\}/.test(radar) && /aria-pressed=\{pick \? isLead : undefined\}/.test(radar) && /e\.key !== 'Enter' && e\.key !== ' '/.test(radar) && /className="wta-hit"/.test(radar) && /\.wta-hit \{[^}]*pointer-events: all/.test(css) && /className="wta-seat"/.test(radar) && /:focus-visible \.wta-seat/.test(css))
  ok('pick: the picture is not one image when it holds buttons', /role=\{canPick \? 'group' : 'img'\}/.test(radar))
  ok('pick: a press only chooses; the plan is made again from it and nothing is sent', /onPick=\{pickNode\}/.test(comp) && /wayPlan\(mode, sym, usd, routes, buyShut \? \{ kind: 'none' \} : wallet, pick\)/.test(comp) && !/onAsk/.test(radar) && (comp.match(/onAsk\(/g) ?? []).length === 1)
  // ── The card beside the chains, and the picture inside a chat turn (2026-12-09) ──
  const cardRow = { id: 'fund:card', kind: 'fund', venue: 'card', chainId: 8453, label: 'Buy with card', ask: 'Buy $20 of BTC on Base with a card', side: 'buy', fee: 'swap', feeBps: 20 } as never
  const withCard = wayPlan('market', 'BTC', 20, [buy, cardRow], { kind: 'none' })!
  const noCard = wayPlan('market', 'BTC', 20, [buy], { kind: 'none' })!
  const cardNode = withCard.nodes[withCard.nodes.length - 1]
  ok('card: one more place on the market ring when the card row is there, last, never on the line', cardNode.key === CARD_NODE_KEY && !!cardNode.pick && !withCard.path.includes(CARD_NODE_KEY) && withCard.primary?.ask === noCard.primary?.ask, withCard)
  ok('card: no card row, no card node', noCard.nodes.every((n) => n.key !== CARD_NODE_KEY), noCard.nodes)
  ok('card: the press opens the Card way in, it sends nothing', /if \(key === CARD_NODE_KEY\) \{\n\s+if \(modes\.includes\('card'\)\) setPicked\('card'\)\n\s+return/.test(comp))
  const opts = [
    { label: 'Just enough (~$25 from Ethereum)', resume: 'Fund robinhood chain with $25 from ethereum, then buy $25 of ANT' },
    { label: 'Use Optimism instead (~$25)', resume: 'Fund robinhood chain with $25 from optimism, then buy $25 of ANT' },
    { label: 'Pay with a card or bank instead', resume: 'Buy $25 of ANT with a card' },
    { label: 'Not now', resume: 'Never mind — leave my USDC where it is.' },
  ]
  const node = (key: string, title: string) => ({ key, chainId: 1, title, value: '', word: '', tone: 'pays' as const, pick: null })
  const fromOp = { mode: 'market' as const, nodes: [node('chain:4663', 'Robinhood Chain'), node('chain:10', 'Optimism')], path: ['chain:10', 'chain:4663'] }
  ok('chat: the button sends the turn\'s own option for the chain the line starts on', optionForPlan(fromOp, opts)?.resume === opts[1].resume && optionForPlan({ ...fromOp, path: ['chain:8453'], nodes: [node('chain:8453', 'Base')] }, opts) === null)
  ok('chat: the card way in sends the card option', optionForPlan({ mode: 'card', nodes: [], path: [] }, opts)?.resume === 'Buy $25 of ANT with a card')
  ok('chat: an option the picture does not draw stays a button', optionsBesidePicture(opts).map((o) => o.label).join() === 'Not now' && optionsBesidePicture([opts[0], { label: 'All my Ethereum USDC ($40)', resume: 'Fund robinhood chain with $40 from ethereum, then buy $25 of ANT' }]).map((o) => o.label).join() === 'All my Ethereum USDC ($40)')
  const cw = clarifyOf({ question: 'Fund it from another chain?', options: opts, ways: { symbol: 'ant', usd: 25 } })
  ok('chat: the hint is a plain ticker and a sane size, or it is dropped', cw?.ways?.symbol === 'ANT' && cw.ways.usd === 25 && !clarifyOf({ question: 'q', options: opts, ways: { symbol: '<x>', usd: 25 } })?.ways && !clarifyOf({ question: 'q', options: opts, ways: { symbol: 'ANT', usd: -1 } })?.ways && !clarifyOf({ question: 'q', options: opts })?.ways)
  const inChat = readFileSync(new URL('../components/markets/asset/WaysInChat.tsx', import.meta.url), 'utf8')
  const chips = readFileSync(new URL('../components/ClarifyChips.tsx', import.meta.url), 'utf8')
  ok('chat: the size is the turn\'s (no presets, no box) and acting is onPick alone', !/ROUTE_USD_PRESETS|<input|useOrderSize/.test(inChat) && !/useConnectModal|wagmi|sendTransaction|signMessage|fetch\(/.test(inChat) && /onClick=\{\(\) => onPick\(ask\)\}/.test(inChat))
  ok('chat: the option list is the fallback, and a link reads the link fee', /fallback=\{list\}/.test(chips) && /linkFeePct=\{onLink \? LINK_FEE_PCT : undefined\}/.test(chips) && /if \(!usable \|\| !plan\) \{\n\s+if \(!reading\) return <>\{fallback\}<\/>/.test(inChat))
  const chatRoute = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')
  ok('chat: the funding offer carries the hint and the card option only behind the open card door', /onrampEnabled\(\)\s*\n\s*\? \{ label: 'Pay with a card or bank instead', resume: cardBuyResume\(/.test(chatRoute) && /ways: \{ symbol: buySym, usd: buyUsd \}/.test(chatRoute))
  ok('motion only for a visitor who has not asked for less', /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*\.wta--play \.wta-arm/.test(css) && !/^\.wta--play/m.test(css.split('@media (prefers-reduced-motion: no-preference)')[0]))
}

if (process.argv[1]?.endsWith('asset-ways-pins.ts')) {
  let bad = 0
  assetWaysPins((name, cond, extra) => { if (!cond) bad++; console.log(`${cond ? 'ok ' : 'BAD'} ${name}`, cond ? '' : extra ?? '') })
  console.log(bad === 0 ? 'all asset-ways pins green' : `${bad} asset-ways pins FAILED`)
  process.exit(bad ? 1 : 0)
}
