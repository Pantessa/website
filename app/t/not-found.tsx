import Footer from '@/components/Footer'
import MarketsShell from '@/components/markets/shell/MarketsShell'
import UnknownSymbol from '@/components/markets/seo/UnknownSymbol'

// The 404 for /t/<symbol> (squad seo, 2026-11-30). app/t/[symbol]/layout.tsx
// answers `notFound()` for a symbol nothing lists; this is what that 404
// shows: the same honest page the address showed when it answered 200 —
// "We don't list X", search, and one pick from each family, in the markets
// shell — now with the status code a crawler needs. Next adds the noindex.
export default function SymbolNotFound() {
  return (
    <MarketsShell sym>
      <UnknownSymbol />
      <div className="mkt-frame__foot">
        <Footer />
      </div>
    </MarketsShell>
  )
}
