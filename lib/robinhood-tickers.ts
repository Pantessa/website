// Robinhood Chain's tokenized equities — a STATIC snapshot of the Uniswap
// official token list for chain 4663 (https://tokens.uniswap.org), taken
// 2026-09-10, refreshed 2026-10-13 (203 entries, PONS listed since; cbBTC dropped
// — it is a coin and charts as BTC).
// 2026-11-19 (the Anthropic listing): the live list reads Robinhood's own
// stock-token registry behind the Uniswap list (lib/token-list
// ROBINHOOD_REGISTRY_URL), which carried ten equities the Uniswap list had
// not caught up with. Added here by hand from the registry, each with a quote
// on Robinhood's feed that day: ANT, BMNR, DIS, GDX, JPM, MCD, PYPL, SKHY,
// UBER, V (212 entries). A registry-only listing is added the same way: the
// one-liner below reads the Uniswap list alone.
// 2026-10-13 (squad polish, QA-X2): every 4663 listing that is a COIN (cbBTC, PONS —
// CoinGecko `pons`; no Robinhood instrument, no Yahoo data) is named in
// ROBINHOOD_CHAIN_COINS below and stays out of the stock set; the snapshot keeps it.
// 2026-12-17: PONS and CASHCAT chart as their Hyperliquid perp (ROBINHOOD_COIN_PERPS below).
// 2026-12-17: twelve more equities from Robinhood's registry, each with a quote on Robinhood's
// feed that day: CMG, DASH, DKNG, DPZ, HAS, KO, MNST, PEP, SBUX, SONY, SPOT, TTEQ (224 entries).
// DASH is DoorDash: the stock keeps the ticker, so the venue's Dash coin perp no longer charts
// under it (lib/hl-guardian-fence HL_STOCK_TICKER_COLLISIONS, the ZETA rule). DKNG's xyz perp
// becomes its perp twin, DKNGPERP.
//
// Why a static copy exists next to the live list (lib/token-list.ts): the
// chart resolver (lib/charts.ts) is PURE and CLIENT-SAFE — it decides,
// synchronously, whether a row grows the chart button and whether the
// candles proxy may touch a symbol. The live list is server-warmed and
// async, so the browser can't consult it. The harness pins the live warmed
// list against this snapshot (every live stock must be here), so a new
// listing fails a gate instead of silently staying chartless.
//
// Regenerate (paste the output over the table below):
//   node -e "fetch('https://tokens.uniswap.org').then(r=>r.json()).then(j=>console.log(j.tokens.filter(t=>t.chainId===4663&&!['cbBTC','PONS'].includes(t.symbol)).sort((a,b)=>a.symbol.localeCompare(b.symbol)).map(t=>'  ['+JSON.stringify(t.symbol)+', '+JSON.stringify(t.name)+'],').join('\n')))"

import { perpTwinStem } from '@/lib/hl-dex'

/** [ticker, company name] for every listed equity, A→Z. */
export const ROBINHOOD_TICKERS: ReadonlyArray<readonly [string, string]> = [
  ["AAOI", "Applied Optoelectronics"],
  ["AAPL", "Apple"],
  ["ABCL", "AbCellera Biologics Inc."],
  ["ADBE", "Adobe Inc."],
  ["AEHR", "Aehr Test Systems"],
  ["AEIS", "Advanced Energy Industries Inc."],
  ["ALAB", "Astera Labs Inc."],
  ["AMAT", "Applied Materials"],
  ["AMBA", "Ambarella Inc."],
  ["AMC", "AMC Entertainment Holdings Inc."],
  ["AMD", "AMD"],
  ["AMKR", "Amkor Technology Inc."],
  ["AMZN", "Amazon"],
  ["ANET", "Arista Networks"],
  ["ANT", "Anthropic"],
  ["APLD", "Applied Digital"],
  ["APP", "Applovin Corporation"],
  ["ARM", "Arm Holdings plc"],
  ["ASML", "ASML Holding NV"],
  ["ASTS", "AST SpaceMobile"],
  ["AUR", "Aurora Innovation Inc."],
  ["AVAV", "AeroVironment Inc."],
  ["AVGO", "Broadcom"],
  ["AXON", "Axon Enterprise Inc."],
  ["AXTI", "AXT Inc"],
  ["BA", "Boeing"],
  ["BABA", "Alibaba"],
  ["BB", "BlackBerry Limited"],
  ["BE", "Bloom Energy"],
  ["BMNR", "BitMine Immersion Technologies"],
  ["BND", "Vanguard Total Bond Market ETF"],
  ["BULL", "Webull Corporation"],
  ["CASHCAT", "Cash Cat"],
  ["CBRS", "Cerebras Systems"],
  ["CCL", "Carnival Corporation"],
  ["CEG", "Constellation Energy Corporation"],
  ["CELH", "Celsius"],
  ["CIEN", "Ciena Corporation"],
  ["CLOV", "Clover Health Investments Corp."],
  ["CLS", "Celestica Inc."],
  ["CLSK", "CleanSpark"],
  ["CMG", "Chipotle"],
  ["COHR", "Coherent Corp."],
  ["COIN", "Coinbase"],
  ["COST", "Costco"],
  ["CRCL", "Circle Internet Group"],
  ["CRDO", "Credo Technology Group Holding Ltd"],
  ["CRM", "Salesforce Inc."],
  ["CRWD", "CrowdStrike Holdings"],
  ["CRWV", "CoreWeave"],
  ["CSCO", "Cisco Systems Inc."],
  ["CTSH", "Cognizant Technology Solutions Class A"],
  ["CVNA", "Carvana Co."],
  ["DASH", "DoorDash"],
  ["DDOG", "Datadog"],
  ["DELL", "Dell"],
  ["DIS", "Disney"],
  ["DJT", "Trump Media & Technology Group Corp."],
  ["DKNG", "DraftKings"],
  ["DOCN", "DigitalOcean Holdings Inc."],
  ["DPZ", "Domino's Pizza"],
  ["DRAM", "Roundhill Memory ETF"],
  ["ELF", "e.l.f. Beauty"],
  ["EWT", "iShares MSCI Taiwan ETF"],
  ["EWY", "iShares MSCI South Korea fund"],
  ["F", "Ford Motor"],
  ["FICO", "Fair Isaac Corporation"],
  ["FIG", "Figma Inc."],
  ["FISV", "Fiserv Inc."],
  ["FIX", "Comfort Systems USA Inc."],
  ["FLNC", "Fluence Energy"],
  ["FLY", "Firefly Aerospace Inc."],
  ["FTNT", "Fortinet Inc."],
  ["FUTU", "Futu Holdings"],
  ["GDX", "VanEck Gold Miners ETF"],
  ["GE", "GE Aerospace"],
  ["GEV", "GE Vernova Inc."],
  ["GLD", "SPDR Gold Shares"],
  ["GLW", "Corning"],
  ["GLXY", "Galaxy Digital Inc."],
  ["GME", "GameStop"],
  ["GOOGL", "Alphabet Class A"],
  ["HAS", "Hasbro"],
  ["HII", "Huntington Ingalls Industries Inc."],
  ["HIMS", "Hims & Hers Health Inc."],
  ["HPE", "Hewlett Packard Enterprise Company"],
  ["HWM", "Howmet Aerospace Inc."],
  ["IBM", "International Business Machines"],
  ["IBRX", "ImmunityBio Inc."],
  ["INDA", "iShares MSCI India ETF"],
  ["INFQ", "Infleqtion Inc."],
  ["INOD", "Innodata"],
  ["INTC", "Intel"],
  ["INTU", "Intuit"],
  ["IONQ", "IonQ"],
  ["IREN", "IREN Limited"],
  ["JBL", "Jabil Inc."],
  ["JNJ", "Johnson & Johnson"],
  ["JOBY", "Joby Aviation Inc."],
  ["JPM", "JPMorgan Chase"],
  ["KLAC", "KLA Corporation"],
  ["KO", "Coca-Cola"],
  ["KSS", "Kohl's Corporation"],
  ["KTOS", "Kratos Defense & Security Solutions Inc."],
  ["LHX", "L3Harris Technologies Inc."],
  ["LITE", "Lumentum"],
  ["LLY", "Eli Lilly"],
  ["LMT", "Lockheed Martin Corp."],
  ["LRCX", "Lam Research Corporation"],
  ["LULU", "Lululemon"],
  ["LUNR", "Intuitive Machines"],
  ["MCD", "McDonald's"],
  ["MDB", "MongoDB"],
  ["META", "Meta Platforms"],
  ["MNST", "Monster Beverage"],
  ["MOD", "Modine Manufacturing Co"],
  ["MPWR", "Monolithic Power Systems Inc."],
  ["MRNA", "Moderna Inc."],
  ["MRVL", "Marvell Technology"],
  ["MSFT", "Microsoft"],
  ["MSTR", "Strategy Inc."],
  ["MTSI", "MACOM Technology Solutions Holdings Inc."],
  ["MU", "Micron Technology"],
  ["MXL", "MaxLinear"],
  ["NASA", "Tema Space Innovators ETF"],
  ["NAVN", "Navan Inc."],
  ["NBIS", "Nebius Group"],
  ["NET", "Cloudflare Inc."],
  ["NFLX", "Netflix"],
  ["NNE", "Nano Nuclear Energy"],
  ["NOK", "Nokia"],
  ["NOW", "ServiceNow"],
  ["NU", "Nu"],
  ["NVDA", "NVIDIA"],
  ["NVTS", "Navitas Semiconductor"],
  ["OKLO", "Oklo Inc."],
  ["ON", "ON Semiconductor Corporation"],
  ["ONTO", "Onto Innovation Inc."],
  ["ORCL", "Oracle"],
  ["OUST", "Ouster Inc."],
  ["P", "Everpure"],
  ["PANW", "Palo Alto Networks Inc."],
  ["PATH", "UiPath Inc."],
  ["PENG", "Penguin Solutions"],
  ["PEP", "PepsiCo"],
  ["PFE", "Pfizer Inc."],
  ["PL", "Planet Labs PBC"],
  ["PLTR", "Palantir Technologies"],
  ["POET", "POET Technologies"],
  ["PONS", "Pons"],
  ["POWL", "Powell Industries Inc."],
  ["PR", "Permian Resources"],
  ["PWR", "Quanta Services Inc."],
  ["PYPL", "PayPal"],
  ["QBTS", "D-Wave Quantum"],
  ["QCOM", "Qualcomm"],
  ["QNT", "Quantinuum Inc."],
  ["QQQ", "Invesco QQQ"],
  ["QUBT", "Quantum Computing"],
  ["RBLX", "Roblox"],
  ["RCAT", "Red Cat Holdings Inc."],
  ["RDDT", "Reddit"],
  ["RDW", "Redwire"],
  ["RGTI", "Rigetti Computing"],
  ["RIVN", "Rivian Automotive"],
  ["RKLB", "Rocket Lab Corporation"],
  ["RUN", "Sunrun Inc."],
  ["RVI", "RVI"],
  ["SATS", "EchoStar"],
  ["SBUX", "Starbucks"],
  ["SCHD", "Schwab US Dividend Equity ETF"],
  ["SGOV", "iShares 0-3 Month Treasury Bond ETF"],
  ["SHOP", "Shopify"],
  ["SHY", "iShares 1-3 Year Treasury Bond ETF"],
  ["SIMO", "Silicon Motion Technology Corporation"],
  ["SKHY", "SK hynix"],
  ["SLS", "SELLAS Life Sciences Group Inc."],
  ["SLV", "iShares Silver Trust"],
  ["SMCI", "Super Micro Computer"],
  ["SMH", "VanEck Semiconductor ETF"],
  ["SMR", "NuScale Power Corporation"],
  ["SNAP", "Snap Inc."],
  ["SNDK", "Sandisk Corporation"],
  ["SNOW", "Snowflake Inc."],
  ["SOFI", "SoFi Technologies"],
  ["SONY", "Sony"],
  ["SOUN", "SoundHound AI Inc"],
  ["SOXX", "iShares Semiconductor ETF"],
  ["SPCX", "Space Exploration Technologies Corp"],
  ["SPMO", "Invesco S&P 500 Momentum ETF"],
  ["SPOT", "Spotify"],
  ["SPY", "SPDR S&P 500 ETF Trust"],
  ["TE", "T1 Energy Inc."],
  ["TEAM", "Atlassian Corporation"],
  ["TEM", "Tempus AI Inc."],
  ["TER", "Teradyne Inc."],
  ["TSEM", "Tower Semiconductor"],
  ["TSLA", "Tesla"],
  ["TSM", "Taiwan Semiconductor Manufacturing"],
  ["TTD", "The Trade Desk Inc."],
  ["TTEQ", "T. Rowe Price Technology ETF"],
  ["TTWO", "Take-Two Interactive Software"],
  ["UBER", "Uber"],
  ["UMC", "United Microelectronics"],
  ["UNH", "UnitedHealth Group Incorporated"],
  ["UPS", "UPS"],
  ["USAR", "USA Rare Earth"],
  ["USO", "United States Oil Fund"],
  ["V", "Visa"],
  ["VICR", "Vicor Corporation"],
  ["VRT", "Vertiv Holdings Co"],
  ["VSAT", "ViaSat Inc."],
  ["VST", "Vistra Corp."],
  ["VTI", "Vanguard Total Stock Market ETF"],
  ["WDAY", "Workday"],
  ["WDC", "Western Digital Corporation"],
  ["WULF", "TeraWulf Inc."],
  ["WYFI", "WhiteFiber Inc."],
  ["XLK", "Technology Select Sector SPDR ETF"],
  ["XNDU", "Xanadu Quantum"],
  ["XOM", "Exxon Mobil"],
  ["ZETA", "Zeta Global Holdings Corp."],
  ["ZM", "Zoom"],
  ["ZS", "Zscaler"],
]

/** Ticker → company name. */
export const ROBINHOOD_TICKER_NAMES: Readonly<Record<string, string>> = Object.fromEntries(ROBINHOOD_TICKERS)

/** The company a stock's perp twin names (`ANTPERP` → "Anthropic"; lib/charts,
 *  "The perp twin"), or null. Read AFTER a symbol's own name: a listing that
 *  really is called something-PERP keeps it. */
export function perpTwinCompany(symbol: string): string | null {
  const stem = perpTwinStem(symbol)
  return stem ? (ROBINHOOD_TICKER_NAMES[stem] ?? null) : null
}

/** The ticker set, for membership checks. */
export const ROBINHOOD_TICKER_SET: ReadonlySet<string> = new Set(ROBINHOOD_TICKERS.map(([s]) => s))

/** Robinhood Chain listings that are COINS, not equities (exact symbols as
 *  the list spells them). They are read as balances like any token but are
 *  never a stock: no stock chips, no stock chart, not in the snapshot.
 *  Add a symbol here when the live list gains a non-equity (the harness's
 *  "every live 4663 stock listing" checks go red until it is named). */
// 2026-11-17 (harness-zero): the live list gained SFI ("Spice") and W0G ("Wrapped 0G") — coins, not equities.
// 2026-12-17: CASHCAT ("Cash Cat") joins the set. It is a coin, not an equity: no Robinhood instrument, no Yahoo
// data, listed by CoinGecko under the chain's meme coins at the address the Uniswap list carries.
export const ROBINHOOD_CHAIN_COINS: ReadonlySet<string> = new Set(['cbBTC', 'CASHCAT', 'PONS', 'SFI', 'W0G'])

/** Robinhood Chain coins that chart and trade as their Hyperliquid perp
 *  (Nate, 2026-12-17: "add the robinhood assets to track like $PONS").
 *  The venue's main book lists a perp under the same ticker and it is the
 *  SAME asset: measured 2026-12-17, the perp's mark against the coin's
 *  on-chain price was PONS 0.1429 vs 0.1402 and CASHCAT 0.04857 vs 0.04846.
 *  That is what separates these from SATS and ZETA, where the venue's coin
 *  only shares the letters with a stock and so never charts under its name.
 *
 *  Named one by one, never derived from ROBINHOOD_CHAIN_COINS: a coin joins
 *  only after its perp's price has been compared with the coin's own, or a
 *  different asset wearing the same letters would take the page.
 *
 *  What this opens: the chart, the quote and the perp order (lib/charts
 *  hlChartTableFrom). What it does NOT open: a swap of the token on Robinhood
 *  Chain. That path still reads the snapshot above, finds no tape for the
 *  coin and builds nothing (lib/stock-tape). */
export const ROBINHOOD_COIN_PERPS: ReadonlySet<string> = new Set(['CASHCAT', 'PONS'])
