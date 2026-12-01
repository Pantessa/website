// REVIEW PROBE: main's parser on the same sentences (regression check). Deleted after the review.
import { parseTransferSegment as mainParse } from './_review-main-transfer'
import { parseTransferSegment as headParse } from '../lib/transfer-exec'
const A = '0x49c2a8a2cd1d8e1f0f4b2e5d7c3a9b8e6f1d2c3b'
const kind = (r: unknown) => (r === null ? 'null' : typeof r === 'object' && r && 'problem' in r ? 'problem' : `BUILD ${JSON.stringify(r).slice(0, 110)}`)
for (const s of [
  `send 0,005 ETH on base to ${A}`,
  `send 0,500 USDC on base to ${A}`,
  `don't send 5 USDC on base to ${A}`,
  `never send 5 USDC on base to ${A}`,
  `send 5 USDC on base to nate-.eth`,
  `move all my USDC on base to nate-.eth`,
  `send 5 USDC on base to ${A} for lunch`,
  `send 5 USDC on base to ${A} and swap the rest`,
  `send 5 USDC on base to ${A}.eth`,
  `send 5 USDC on base to vitaIik.eth`,
]) console.log(JSON.stringify(s).replaceAll(A, '0xA'), '\n   main:', kind(mainParse(s, { fallbackChainId: null })).replaceAll(A, '0xA'), '\n   head:', kind(headParse(s, { fallbackChainId: null })).replaceAll(A, '0xA'))
