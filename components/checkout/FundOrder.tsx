'use client'

// Pay with anything you hold (Pantessa Checkout step 3, lib/checkout/funding, 2026-12-18).
//
// The pay page draws this for a connected wallet as THE LIST OF WAYS TO PAY: components/checkout/WaysToPay, which the
// link landing shares, with an order's words. The server (POST /api/checkout/orders/<id>/fund) reads the wallet and
// composes the plan; this sends only the wallet's address and which rows are picked. `children` is the order's own
// Pay button, drawn when USDC on Base is the way picked.
//
// "Convert and pay" asks the server to start (the order's hold is extended once) and hands the server's own sentence
// to Pantessa's chat, which runs it as one job: each conversion signed in the wallet and delivered to the same wallet,
// then the order's payment as the last step. Nothing is built or sent from here.
import { type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ARRIVAL_APP_HREF, writeArrivalIntent } from '@/lib/arrival-intent'
import { askAppSlugs } from '@/lib/ask-apps'
import WaysToPay, { type WaysAnswer, type WaysWords } from './WaysToPay'
import StockDirect from './StockDirect'

const ORDER_WORDS: Omit<WaysWords, 'lastStep'> = {
  reading: 'Reading what else this wallet can pay with...',
  failed: 'The other ways to pay could not be read just now. Nothing was charged.',
  nothingHead: 'less than this order needs.',
  nothingTail: 'Nothing was charged. Add USDC on Base to this wallet, or connect another, then press Pay again.',
  // Said exactly: what is held, what is missing, and the two things that fix it.
  nothing: (a: WaysAnswer) => {
    const rows = a.sources ?? []
    // The USDC on Base this wallet holds, from its own row too: a plan that sends shares carries none (its heldUsd is 0).
    const held = Math.max(a.plan?.heldUsd ?? 0, rows.filter((s) => s.kind === 'direct').reduce((n, s) => n + s.balance, 0))
    const need = Number(a.amountUsdc ?? 0)
    const missing = Math.max(0, need - held).toFixed(2)
    const convertible = rows.some((s) => s.kind !== 'direct' && !s.unavailable)
    // Something is held that cannot be used yet (shares with no ETH for gas beside them, say): its reason is under it.
    const blocked = rows.some((s) => s.kind !== 'direct' && !!s.unavailable)
    const usdcWay = `Add ${missing} USDC on Base to this wallet (press the wallet chip at the top to copy its address), or connect another wallet. Then press Pay: the wallet is read again.`
    // Shares that lack only gas, by the server's own reason on each row (it lists share rows only with its stocks
    // switch on). When they are worth what this order needs, the wallet is not short of money: it is short of gas.
    const dry = rows.filter((s) => s.kind === 'stock' && !!s.unavailable && /for gas/.test(s.unavailable) && s.valueUsd > 0)
    const dryUsd = dry.reduce((n, s) => n + s.valueUsd, 0)
    const sends = dry.length > 0 && dry.every((s) => s.direct)
    if (!convertible && dry.length > 0 && dryUsd >= (sends ? need - held : (a.neededUsd ?? Infinity))) {
      const chain = dry[0].chain
      return {
        head: 'Your shares could pay for this. They only lack a little ETH for gas.',
        body: `This wallet holds about $${dryUsd.toFixed(2)} of shares on ${chain}, and this order is $${need.toFixed(2)}. ${sends ? 'Sending' : 'Selling'} shares costs a small network fee, paid in ETH on ${chain}, and this wallet holds too little ETH there. Nothing was sent and nothing was charged. To pay with your shares, send a little ETH to this wallet on ${chain} (press the wallet chip at the top to copy its address), then reload this page. Or pay in USDC: this wallet holds ${held.toFixed(2)} USDC on Base and this order needs ${need.toFixed(2)}. Add ${missing} USDC on Base, then press Pay: the wallet is read again. The shares are listed under the button.`,
      }
    }
    return {
      head: `This wallet is ${missing} USDC short.`,
      body: `It holds ${held.toFixed(2)} USDC on Base and this order needs ${need.toFixed(2)}. ${convertible ? (a.direct ? `What else it holds is worth about $${(a.mostUsd ?? 0).toFixed(2)} at the prices just read, and $${(a.neededUsd ?? 0).toFixed(2)} is needed.` : `What else it holds comes to about $${(a.mostUsd ?? 0).toFixed(2)} once converted, and $${(a.neededUsd ?? 0).toFixed(2)} is needed.`) : 'Nothing else it holds can be converted to cover that.'} Nothing was charged. ${usdcWay}${blocked ? ' What it holds and cannot use yet is listed under the button, each with its reason.' : ''}`,
    }
  },
  directCost: () => '1 signature, no gas',
  thing: 'this order',
  sumTail: ' Starting holds this price for up to 45 minutes from when the order was made. The next screen walks you through the steps, and you approve each one in your wallet. Every step is delivered to your own wallet, so if one fails your money is still in your wallet and nothing was paid.',
  startLabel: 'Convert and pay',
  sellLabel: 'Sell shares and pay',
  // Which of the two things a share row is. Drawn only on share rows, which the server lists only with its stocks switch on.
  rowSold: 'Sold for USDC in your own wallet. The store receives USDC.',
  rowShares: 'Shares as they are. The store receives the shares.',
  shortTail: 'Pick more, or add USDC on Base. Nothing was charged.',
  startFailed: 'The conversion could not be started. Nothing was charged and nothing was sold.',
}

export default function FundOrder({ orderId, payer, merchant, onStarted, onPaid, onWays, children }: { orderId: string; payer: `0x${string}`; merchant: string; onStarted?: () => void; /** Shares were sent and the server read them on chain: the transaction, for the receipt. */ onPaid?: (txHash?: string) => void; /** How many other holdings could pay, once the wallet was read (0 when none can). */ onWays?: (n: number) => void; children?: ReactNode }) {
  const router = useRouter()
  return (
    <WaysToPay
      endpoint={`/api/checkout/orders/${orderId}/fund`}
      payer={payer}
      // The checkout layout: the picked way named above the button, then a few other ways, the rest behind "Show all".
      focused
      words={{ ...ORDER_WORDS, lastStep: (a) => `Pay ${a.amountUsdc} USDC to ${merchant}`, sendTo: `straight to ${merchant}`, sendLabel: 'Send shares and pay', planSold: `Sold for USDC in your own wallet. ${merchant} receives USDC, not shares.`, planShares: `Shares as they are. Nothing is sold: ${merchant} receives the shares themselves.` }}
      // A store that takes shares as they are: the picked shares go to it in one transaction (./StockDirect).
      send={({ selected, noticeSeen, frozen, label, className, onQuoted, onRefused }) => <StockDirect orderId={orderId} payer={payer} merchant={merchant} selected={selected} noticeSeen={noticeSeen} disabled={frozen} label={label} className={className} onPaid={(tx) => onPaid?.(tx)} onQuoted={onQuoted} onRefused={onRefused} />}
      onAnswer={(a) => {
        if (a?.sources) onWays?.(a.coverable === false ? 0 : a.sources.filter((s) => s.kind !== 'direct' && !s.unavailable).length)
      }}
      onAsk={(ask) => {
        onStarted?.()
        const handed = writeArrivalIntent({ text: ask, from: `/pay/${orderId}`, mcps: askAppSlugs(ask) })
        router.push(handed ? ARRIVAL_APP_HREF : `${ARRIVAL_APP_HREF}?prompt=${encodeURIComponent(ask)}`)
      }}
    >
      {children}
    </WaysToPay>
  )
}
