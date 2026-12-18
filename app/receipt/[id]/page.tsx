import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import Footer from '@/components/Footer'
import ReceiptActions from '@/components/pay/ReceiptActions'
import { emailEnabled } from '@/lib/email'
import { pageMeta } from '@/lib/page-meta'
import { readReceipt, receiptLines, shortWallet } from '@/lib/crypto-pay/receipt'
import './receipt.css'

/** /receipt/<id> (2026-12-18): what a wallet sees after it pays in USDC or USDT, and the address its receipt keeps.
 * The id is the payment row's own, so the page is found only by whoever was handed the link; everything on it is
 * already public on the chain. Never indexed. The payer can have it mailed from here (components/pay/ReceiptActions);
 * the address they type is not stored. */

export const dynamic = 'force-dynamic'

export const metadata: Metadata = pageMeta({ path: '/receipt', title: 'Receipt · Pantessa', description: 'The receipt of a payment made on Pantessa.', index: false })

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const receipt = await readReceipt(id)
  if (!receipt) notFound()
  const count = receipt.answers.toLocaleString('en-US')

  return (
    <>
      <main className="x-main">
        <section className="receipt" data-receipt={receipt.id}>
          <span className="receipt__eyebrow mono">PAID</span>
          <h1 className="receipt__h1">Payment received</h1>
          <p className="receipt__lead">
            <strong>{count} answers</strong> were added to <span className="mono">{shortWallet(receipt.payer)}</span>. They never expire.
          </p>
          <p className="receipt__sub">Sign in with the same wallet to use them, in chat or on a Called it scan.</p>
          {receipt.test ? <p className="receipt__test">This was a test payment. No money moved.</p> : null}

          <dl className="receipt__rows">
            {receiptLines(receipt).map((l) => (
              <div className="receipt__row" key={l.label}>
                <dt>{l.label}</dt>
                <dd className={l.mono ? 'mono' : undefined}>
                  {l.href ? (
                    <a href={l.href} target="_blank" rel="noopener noreferrer">
                      {l.value}
                    </a>
                  ) : (
                    l.value
                  )}
                </dd>
              </div>
            ))}
          </dl>

          <ReceiptActions id={receipt.id} mail={emailEnabled()} />

          <p className="receipt__fine">
            This page is the receipt. Keep its address, or have it mailed above. A question about this payment? Write to{' '}
            <a href={`mailto:hello@pantessa.com?subject=Receipt%20${receipt.id}`}>hello@pantessa.com</a> with the receipt number. See{' '}
            <Link href="/pricing">pricing</Link>.
          </p>
        </section>
      </main>
      <Footer />
    </>
  )
}
