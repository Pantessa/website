// What /pay/l/<id> reads, once per request: the page, its title and its preview image all ask this.
// It only READS the stored link and its store. Nothing is asked of the store and no order is made here.
import { cache } from 'react'
import { findLink, linkState } from '@/lib/checkout/links'
import { linkFacts } from '@/lib/checkout/link-open'
import { publicLink } from '@/lib/checkout/link-spec'
import { findMerchant } from '@/lib/checkout/pay'

export const readPayLink = cache(async (id: string) => {
  const link = await findLink(id).catch(() => null)
  const store = link ? await findMerchant(link.merchantId).catch(() => null) : null
  if (!link || !store) return null
  const state = await linkState(link, store).catch(() => 'open' as const)
  return { view: publicLink(link, store.name, state), facts: linkFacts(link, store) }
})
