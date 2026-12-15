// AN ARRIVAL WITH NO WALLET (2026-12-15, Nate, on the hero's Aave tile: "if
// the user presses this, we should take them to the app page with the aave
// mcp enabled, but inside the chat we would then give them a button that
// says 'connect wallet to get started'").
//
// A press on the landing's hero no longer opens the sign-in door over the
// landing. The visitor goes to the app with the ask's apps on, and the chat
// shows their sentence with one button under it. The button is the chat's own
// connect gate (meta.connectWallet, components/ChatInterface): it opens the
// unified door on its connect-only lane and the sentence runs when a wallet
// lands. Nothing is sent to the server before that.
//
// Pure and client-safe: the words and the message. Pinned by
// scripts/hero-mosaic-pins.ts.

/** The button under the sentence (Nate's words). */
export const ARRIVAL_CONNECT_LABEL = 'Connect wallet to get started'

/** The line above the button. */
export const ARRIVAL_CONNECT_REPLY = 'Connect a wallet and this builds for you to sign. Nothing moves until you sign it.'

/** The two messages the chat shows for a walletless arrival: the visitor's
 *  own sentence, then the connect gate that re-runs it. */
export function arrivalConnectMessages(ask: string): [{ role: 'user'; content: string }, { role: 'assistant'; content: string; meta: { connectWallet: true; connectAsk: string; connectLabel: string } }] {
  const text = ask.trim()
  return [
    { role: 'user', content: text },
    { role: 'assistant', content: ARRIVAL_CONNECT_REPLY, meta: { connectWallet: true, connectAsk: text, connectLabel: ARRIVAL_CONNECT_LABEL } },
  ]
}
