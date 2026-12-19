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
import WaysToPay, { type WaysWords } from './WaysToPay'
import StockDirect from './StockDirect'

const ORDER_WORDS: Omit<WaysWords, 'lastStep'> = {
  reading: 'Reading what else this wallet can pay with...',
  failed: 'The other ways to pay could not be read just now. Nothing was charged.',
  nothingHead: 'less than this order needs.',
  nothingTail: 'Nothing was charged. Add USDC on Base to this wallet, or connect another, then press Pay again.',
  directCost: () => '1 signature, no gas',
  thing: 'this order',
  sumTail: ' Starting holds this price for up to 45 minutes from when the order was made.',
  startLabel: 'Convert and pay',
  shortTail: 'Pick more, or add USDC on Base. Nothing was charged.',
  startFailed: 'The conversion could not be started. Nothing was charged and nothing was sold.',
}

export default function FundOrder({ orderId, payer, merchant, onStarted, onPaid, children }: { orderId: string; payer: `0x${string}`; merchant: string; onStarted?: () => void; /** Shares were sent and the server read them on chain. */ onPaid?: () => void; children?: ReactNode }) {
  const router = useRouter()
  return (
    <WaysToPay
      endpoint={`/api/checkout/orders/${orderId}/fund`}
      payer={payer}
      // The checkout layout: the picked way named above the button, then a few other ways, the rest behind "Show all".
      focused
      words={{ ...ORDER_WORDS, lastStep: (a) => `Pay ${a.amountUsdc} USDC to ${merchant}`, sendTo: `straight to ${merchant}`, sendLabel: 'Send shares and pay' }}
      // A shop that takes shares as they are: the picked shares go to it in one transaction (./StockDirect).
      send={({ selected, noticeSeen, frozen, label, className }) => <StockDirect orderId={orderId} payer={payer} merchant={merchant} selected={selected} noticeSeen={noticeSeen} disabled={frozen} label={label} className={className} onPaid={() => onPaid?.()} />}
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
