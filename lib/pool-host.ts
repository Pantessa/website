// The pool data host (GeckoTerminal's public API) and the ONE lane every call
// to it leaves through. No key, and about ten calls a minute for the whole
// server, so the calls go out one at a time, CALL_GAP_MS apart, whoever asks:
// the chart's pool feed (lib/pool-feed-server) and the Robinhood Chain coins
// (lib/robinhood-coins-server) share this budget and can never race it.
// Server-only.

const HOST = 'https://api.geckoterminal.com/api/v2'
const HOST_TIMEOUT_MS = 9_000
const CALL_GAP_MS = 1_300

let lane: Promise<unknown> = Promise.resolve()
let lastCallAt = 0
let calls = 0

/** One call at a time, CALL_GAP_MS apart. */
function inLane<T>(job: () => Promise<T>): Promise<T> {
  const run = lane.then(async () => {
    const wait = lastCallAt + CALL_GAP_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastCallAt = Date.now()
    calls++
    return job()
  })
  lane = run.catch(() => undefined)
  return run
}

/** GET a path on the data host (`/networks/base/pools/0x…/ohlcv/hour?…`) through the lane. Throws when it refuses. */
export function poolHostGet(path: string): Promise<unknown> {
  return inLane(async () => {
    const res = await fetch(`${HOST}${path}`, { headers: { accept: 'application/json;version=20230302' }, cache: 'no-store', signal: AbortSignal.timeout(HOST_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`pool data host ${res.status}`)
    return res.json()
  })
}

/** How many calls this process has sent to the data host (a pin counts through it). */
export function poolHostCalls(): number {
  return calls
}
