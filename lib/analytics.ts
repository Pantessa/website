// Vercel Web Analytics custom events — one chokepoint so event names stay
// consistent and a tracking failure can never break product UX. Events only
// ship in production (the <Analytics /> mount is prod-gated in app/layout).
//
// Wallet addresses are recorded deliberately (owner directive): they're
// pseudonymous public chain data and double as the user id for funnels.

import { track } from '@vercel/analytics'
import { trackJourney } from '@/lib/journey'
import { noteGuideEvent, type GuideOutcome } from '@/lib/guide'

function send(name: string, props?: Record<string, string | number | boolean>) {
  try {
    track(name, props)
  } catch {
    /* analytics must never throw into the app */
  }
  // The same event, onto the visitor's own timeline (lib/journey.ts): Vercel
  // can count these, but only our log can say which person did it and what
  // they did next. The wallet rides the batch, never the label.
  if (props && 'address' in props) {
    const { address: _address, ...rest } = props
    void _address
    trackJourney('event', name, rest)
  } else trackJourney('event', name, props)
}

export const analytics = {
  /** Wallet connected (wagmi onConnect) — the top of every funnel. */
  walletConnected: (address: string, connector?: string) =>
    send('wallet_connected', { address, connector: connector ?? 'unknown' }),

  /** SIWE verified — the moment a visitor becomes a portal user. */
  signedIn: (address: string) => send('siwe_signed_in', { address }),

  /** The sign-in door (components/CreateAccountButton): it opened, a lane was
   *  picked, it said something went wrong, or the sign-in SDK never came up (the event keeps its old name, `cdp_timeout`, so the journey log reads as one series)
   *  (a blocker kills the email + Google lanes silently). Each of these is a
   *  place a newcomer can stop, and none of them leaves a row anywhere else. */
  signInDoor: (state: 'open' | 'lane' | 'code_sent' | 'error' | 'cdp_timeout', detail?: Record<string, string | boolean>) =>
    send(`signin_door_${state}`, detail),

  /** A SIWE request that did not end in a session: declined in the wallet, or
   *  refused by the server. */
  signInFailed: (reason: string) => send('siwe_failed', { reason: reason.slice(0, 120) }),

  /** Directory engagement: an agent toggled into/out of the runner. */
  agentToggled: (slug: string, active: boolean) =>
    send(active ? 'agent_added' : 'agent_removed', { slug }),

  /** A chat message sent — agents in play + whether the sender is authed.
   *  authed:false turns are the guest-trial lane (first-ask wall work). */
  chatMessage: (agents: number, authed: boolean) => {
    // The guide's `asked` signal (lib/guide): this browser has sent a turn.
    noteGuideEvent('asked')
    send('chat_message_sent', { agents, authed })
  },

  /** An example chip tapped (empty state / splash). sent=true means the tap
   *  ran the turn itself; false means it prefilled (MCP toggle needed). */
  exampleRun: (prompt: string, sent: boolean) =>
    send('example_chip', { prompt: prompt.slice(0, 80), sent }),

  /** A spoken ask (the composer mic). sent=true means the transcript went
   *  straight to the ladder; false means recognition ended with nothing. */
  voiceAsk: (prompt: string, sent: boolean) =>
    send('voice_ask', { prompt: prompt.slice(0, 80), sent }),

  /** The site-wide ask door (components/AskDoor). mode 'run' = the ask ran
   *  in the sheet; 'nav' = a chart/markets ask navigated to /t/<symbol>
   *  with no turn burned. `from` is the page the door was opened on. */
  askDoor: (prompt: string, mode: 'run' | 'nav', from: string) =>
    send('ask_door', { prompt: prompt.slice(0, 80), mode, from: from.slice(0, 80) }),

  /** A wallet-window flag acted on (lib/wallet-flags): which flag, which
   *  action (the label), on which chain. `sent` = the action was an ask
   *  that ran; false = a door inside the window (receive / card / re-read). */
  walletFlag: (kind: string, action: string, chainId: number, sent: boolean) =>
    send('wallet_flag_action', { kind, action: action.slice(0, 60), chainId, sent }),

  /** "Rebalance for me" from the wallet window: the shape sent, how it was
   *  picked (hand-edited, "choose for me", or a preset), on which chain. */
  walletRebalance: (chain: string, picked: 'hand' | 'chosen' | 'preset', tiles: number) =>
    send('wallet_rebalance', { chain, picked, tiles }),

  /** A chat turn that actually paid: settled receipt totals. */
  chatPaid: (totalUsd: number, calls: number, services: string) =>
    send('chat_paid', { totalUsd, calls, services }),

  /** API key minted on the dashboard (no secret material, ever). */
  apiKeyMinted: () => send('api_key_minted'),

  /** EIP-712 grant signature completed. */
  grantSigned: (grantId: string) => send('grant_signed', { grantId }),

  /** Per-agent spend approval flipped. */
  approvalToggled: (slug: string, approved: boolean) =>
    send('agent_approval_toggled', { slug, approved }),

  /** The docs funnel metric: the Claude Code prompt copied. */
  promptCopied: (label: string) => send('docs_prompt_copied', { label }),

  /** THE GUIDE (components/guide, squad front-door): a hint was shown, its
   *  action used (`kind` = which kind of action), dismissed, or the tips
   *  turned off. The label is `guide_<id>_<state>` and nothing else rides it
   *  but the action's kind — never the wallet, never the words — so
   *  /dashboard/admin/flows can say which lessons a stranger met on the way
   *  to their first signature (QA's rule for every lane, R2). */
  guide: (id: string, state: GuideOutcome, kind?: string) =>
    send(`guide_${id}_${state}`, kind ? { kind } : undefined),
}
