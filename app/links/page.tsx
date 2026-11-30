import type { Metadata } from 'next'
import { pageMeta } from '@/lib/page-meta'
import Footer from '@/components/Footer'
import LinksBoardView from '@/components/LinksBoardView'
import { creatorPages, linksBoard, liveHouseLinks } from '@/lib/links-board'

// /links — the public leaderboard: intent links ranked by FINISHED flows
// (signed turns in embed_turns — most claimed by default, dollars moved as
// the second tab; never mint-time amounts). In-the-open energy, same ethos
// as /activity: the funnel IS the pitch, and every row is a live link a
// visitor can tap. Asks only — never creators' wallets. The body markup
// lives in LinksBoardView, shared with the chat surface's LINKS view.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TITLE = 'Intent links: a link that builds a trade · Pantessa'
const DESCRIPTION = 'A link that carries an ask. Whoever opens it connects a wallet, Pantessa builds the trade and their own wallet signs. The board below is live.'

export const metadata: Metadata = pageMeta({ path: '/links', title: TITLE, description: DESCRIPTION })

export default async function LinksLeaderboardPage() {
  const board = await linksBoard()
  const onBoard = new Set([...board.byClaims, ...board.byMoved].map((r) => r.slug))
  const [house, pages] = await Promise.all([liveHouseLinks(onBoard), creatorPages()])
  return (
    <>
      <main className="x-main">
        <LinksBoardView board={board} house={house} pages={pages} />
      </main>
      <Footer />
    </>
  )
}
