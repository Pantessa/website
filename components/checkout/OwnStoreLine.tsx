// The last line of a paid receipt (components/checkout/PayOrder) and of the paid thank-you page (app/pay/thanks):
// a question to the reader and one link to the page where a store begins. Drawn by its callers only once the order
// is paid, below everything that is the buyer's or the store's. Text, never a button. Not printed (each sheet hides
// it on paper) and not part of the copied receipt.
//
// The link opens in a new tab, like the receipt's link to the transaction: the receipt stays where it is, and a
// buyer who is being taken back to the store is still taken back.
import { STORE_START_PATH } from '@/lib/checkout/start-path'
import { OWN_STORE } from './own-store'

export default function OwnStoreLine({ className }: { className: string }) {
  return (
    <p className={className} data-cko-own-store>
      {OWN_STORE.ask}{' '}
      <a href={STORE_START_PATH} target="_blank" rel="noopener noreferrer">
        {OWN_STORE.open}
      </a>
    </p>
  )
}
