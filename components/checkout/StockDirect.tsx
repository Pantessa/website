'use client'

// Pay an order with the shares themselves (lib/checkout/stock-direct, 2026-12-19): the button the list of ways to pay
// draws when share rows are picked and the shop takes shares as they are.
//
// This component decides NOTHING about the payment. It tells the server which rows are picked; the server reads the
// wallet and each share's price, and answers with exactly what to send and where (the order's own payout address,
// from its row). One holding is one transfer. Several are an approval of Permit2 for each exact amount, one
// signature, and ONE transaction that moves them all or none: there is no step after which the shop holds a part.
// Then the page tells the server which transaction it sent, and the server reads the chain.
import { useEffect, useRef, useState } from 'react'
import { encodeFunctionData, erc20Abi } from 'viem'
import { useAccount, usePublicClient, useSendTransaction, useSignTypedData, useSwitchChain } from 'wagmi'
import { batchCalldata } from '@/lib/checkout/stock-direct'
import { reportWalletRefusal, walletErrorWords, isReportableWalletError } from '@/lib/wallet-refusal'

interface PlanLeg {
  symbol: string
  token: `0x${string}`
  atoms: string
  amount: string
  usd: number
}
type SendPlan =
  | { kind: 'transfer'; chainId: number; legs: PlanLeg[]; tx: { to: `0x${string}`; data: `0x${string}` } }
  | {
      kind: 'batch'
      chainId: number
      legs: PlanLeg[]
      permit2: `0x${string}`
      typed: { domain: { name: string; chainId: number; verifyingContract: `0x${string}` }; types: Record<string, { name: string; type: string }[]>; primaryType: 'PermitBatchTransferFrom'; message: { permitted: { token: `0x${string}`; amount: string }[]; spender: `0x${string}`; nonce: string; deadline: string } }
      transferDetails: { to: `0x${string}`; requestedAmount: string }[]
    }
interface Answer {
  status?: string
  reason?: string
  plan?: SendPlan
  expiresAt?: string
  redirect?: string
}

const sentKey = (orderId: string) => `pantessa.cko.sent.${orderId}`
const remember = (orderId: string, hash: string) => {
  try {
    window.sessionStorage.setItem(sentKey(orderId), hash)
  } catch {
    // The server looks for the transfer by itself too.
  }
}
const recall = (orderId: string): string | null => {
  try {
    return window.sessionStorage.getItem(sentKey(orderId))
  } catch {
    return null
  }
}

export default function StockDirect({ orderId, payer, merchant, selected, noticeSeen, disabled, label, className = 'btn btn--solid cko__pay', onPaid, onQuoted, onRefused }: { orderId: string; payer: `0x${string}`; merchant: string; selected: string[]; noticeSeen: boolean; disabled?: boolean; label: string; className?: string; /** The shares arrived and the server read them on chain: the transaction this wallet sent, for the receipt. */ onPaid: (txHash?: string) => void; /** The server priced the pick: what the wallet is about to be asked to send, for the list's step line. Display only. */ onQuoted?: (legs: { symbol: string; amount: string; usd: number }[]) => void; /** The server refused to price the pick while the order is still open: its sentence, for a list that reads the wallet again. */ onRefused?: (said: string) => void }) {
  const { chainId: walletChainId, connector } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const { sendTransactionAsync } = useSendTransaction()
  const { signTypedDataAsync } = useSignTypedData()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const inFlight = useRef(false)
  const path = `/api/checkout/orders/${orderId}/stock`
  const [stockChainId, setStockChainId] = useState(4663)
  const client = usePublicClient({ chainId: stockChainId })

  const post = async (body: Record<string, unknown>): Promise<{ http: number; data: Answer }> => {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { http: res.status, data: ((await res.json().catch(() => ({}))) as Answer) ?? {} }
  }

  // Tell the server which transaction was sent, until it has read it from the chain.
  const claim = async (txHash: string) => {
    setSent(txHash)
    for (let i = 0; i < 24; i++) {
      setBusy('Confirming on Robinhood Chain...')
      const { data } = await post({ txHash }).catch(() => ({ data: { status: 'pending' } as Answer }))
      if (data.status === 'paid') {
        onPaid(txHash)
        return
      }
      if (data.status !== 'pending') {
        setNote(data.reason ?? 'The payment could not be confirmed. Do not send again: write to hello@pantessa.com with the order id.')
        return
      }
      await new Promise((r) => setTimeout(r, 5000))
    }
    setNote('Your shares were sent, and the order is still being confirmed. Do not send again: this page updates by itself.')
  }

  // A transfer this tab already sent (a reload in the middle): pick the confirmation up again, never send twice.
  useEffect(() => {
    const before = recall(orderId)
    if (!before || inFlight.current) return
    inFlight.current = true
    void claim(before).finally(() => {
      inFlight.current = false
      setBusy(null)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per order
  }, [orderId])

  const send = async () => {
    if (inFlight.current || sent) return
    inFlight.current = true
    setNote(null)
    let moved = false
    try {
      setBusy('Pricing your shares...')
      const { data } = await post({ payer, select: selected, stockNoticeSeen: noticeSeen })
      const plan = data.plan
      if (data.status !== 'quoted' || !plan) {
        const said = data.reason ?? 'The shares could not be priced just now. Nothing was sent.'
        // Refused with the order still open (the price moved, the gas is gone, the store changed its mind): the list on
        // screen is older than this answer, so it is read again and carries the sentence. Nothing was sent either way.
        if (onRefused && (data.status === 'short' || data.status === 'refused' || data.status === 'unread')) onRefused(said)
        else setNote(said)
        return
      }
      // The step line shows these numbers from here on: the ones the wallet is asked to send.
      onQuoted?.(plan.legs.map((l) => ({ symbol: l.symbol, amount: l.amount, usd: l.usd })))
      setStockChainId(plan.chainId)
      const lapsed = () => !!data.expiresAt && new Date(data.expiresAt).getTime() - Date.now() < 45_000
      if (walletChainId !== plan.chainId) {
        setBusy('Switch your wallet to Robinhood Chain...')
        await switchChainAsync({ chainId: plan.chainId })
      }
      let hash: `0x${string}`
      if (plan.kind === 'transfer') {
        const leg = plan.legs[0]
        setBusy(`Confirm in your wallet: send ${leg.amount} ${leg.symbol}, worth $${leg.usd.toFixed(2)} at the price just read...`)
        hash = await sendTransactionAsync({ to: plan.tx.to, data: plan.tx.data, chainId: plan.chainId })
      } else {
        if (!client) {
          setNote('Robinhood Chain could not be read from this page. Nothing was sent.')
          return
        }
        // An approval for each exact amount. Nothing reaches the store in these steps.
        for (const leg of plan.legs) {
          const allowed = await client.readContract({ address: leg.token, abi: erc20Abi, functionName: 'allowance', args: [payer, plan.permit2] })
          if (allowed >= BigInt(leg.atoms)) continue
          setBusy(`Approve ${leg.amount} ${leg.symbol} in your wallet. Nothing is sent yet...`)
          const approval = await sendTransactionAsync({ to: leg.token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [plan.permit2, BigInt(leg.atoms)] }), chainId: plan.chainId })
          setBusy(`Waiting for the ${leg.symbol} approval...`)
          const done = await client.waitForTransactionReceipt({ hash: approval, timeout: 90_000 })
          if (done.status !== 'success') {
            setNote(`The ${leg.symbol} approval did not go through. Nothing was sent to ${merchant}.`)
            return
          }
        }
        if (lapsed()) {
          setNote(`Too little time is left on this order. Nothing was sent to ${merchant}. Go back and start again.`)
          return
        }
        setBusy('Sign the payment in your wallet. Nothing is sent yet...')
        const signature = await signTypedDataAsync({ domain: plan.typed.domain, types: plan.typed.types, primaryType: plan.typed.primaryType, message: { ...plan.typed.message, permitted: plan.typed.message.permitted.map((p) => ({ token: p.token, amount: BigInt(p.amount) })), nonce: BigInt(plan.typed.message.nonce), deadline: BigInt(plan.typed.message.deadline) } })
        setBusy('Confirm the payment in your wallet: all the shares move together in one transaction...')
        hash = await sendTransactionAsync({ to: plan.permit2, data: batchCalldata(plan, payer, signature), chainId: plan.chainId })
      }
      moved = true
      remember(orderId, hash)
      await claim(hash)
    } catch (e) {
      const words = walletErrorWords(e)
      if (moved) {
        setNote('Your shares were sent, and the order is still being confirmed. Do not send again: this page updates by itself.')
        return
      }
      reportWalletRefusal({ wallet: payer, artifact: 'tx', ask: `Pay order ${orderId} with shares (checkout, Robinhood Chain)`, detail: words, connector: connector?.id ?? connector?.name, chainId: walletChainId })
      setNote(isReportableWalletError(words) ? `Your wallet could not do this on Robinhood Chain. Nothing was sent to ${merchant}, and your shares are still in your wallet. Check that the wallet can use Robinhood Chain and holds a little ETH there for gas, then press again, or pick another way to pay.` : `You did not confirm, so nothing was sent to ${merchant}. Your shares are still in your wallet. Press the button to try again, or pick another way to pay.`)
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  return (
    <>
      <button type="button" className={className} data-cko-stock-send disabled={disabled || busy !== null || !!sent} onClick={() => void send()}>
        {busy ?? (sent ? 'Sent. Confirming...' : label)}
      </button>
      {note ? (
        <p className="cko__note mono" role="status" data-cko-stock-note>
          {note}
        </p>
      ) : null}
    </>
  )
}
