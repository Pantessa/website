import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import ChatWorkspace from '@/components/ChatWorkspace'

// /chat gets its own social card: deep links into the chat (?prompt= asks,
// shared-receipt handoffs, splash chips) are pasted around constantly, and
// without this they fell back to the generic site card. One sentence per
// surface (STORY.md): say what should happen; sign what it builds.

const TITLE = 'Pantessa Chat — say what should happen. Sign what it builds.'
const DESCRIPTION = 'One composer for every app: swaps, stop-losses, fund-then-act jobs. Pantessa turns the sentence into checked transactions; your wallet is the only signer.'

export const metadata: Metadata = pageMeta({ path: '/chat', title: TITLE, description: DESCRIPTION, index: false })

export default function ChatPage() {
  return <ChatWorkspace />
}
