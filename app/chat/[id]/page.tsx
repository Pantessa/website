import type { Metadata } from 'next'
import ChatWorkspace from '@/components/ChatWorkspace'
import { pageMeta } from '@/lib/page-meta'

// One person's chat: state, never a search result.
export const metadata: Metadata = pageMeta({
  path: '/chat',
  title: 'Pantessa Chat',
  description: 'A chat on Pantessa. Say what should happen; your own wallet signs what it builds.',
  index: false,
})

export default async function ChatByIdPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  return <ChatWorkspace chatId={id} />
}
