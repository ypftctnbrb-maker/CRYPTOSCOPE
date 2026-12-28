# Universal coin profiles — continuation checkpoint

Base: a99a42bb09ba3a753f9193727403742333509a60 (published Site v73).
Owner goal: one expandable profile mechanism for every visible catalogue asset; no manual per-coin jobs or synthetic data; preserve CVD, charts, appearance and stablecoin filter.

## First slice (2026-12-29 MSK)

- Seed: preserved approved owner catalogue, 873 visible cards after stablecoin filter.
- Exact provider identity: 574/873 (66%); 299 unmatched (261 Hyperliquid, 17 Binance, 21 Aster). Do not use a ticker alone as an identity.
- CoinGecko /coins/markets, six batches of up to 100 verified IDs, anonymous existing free route, 6 HTTP 200: 570 distinct responses; 4 verified IDs returned no row. The displayed per-row observation times span 2026-12-24T19:01:59Z to 2026-12-28T22:48:54Z. Mark old rows stale.
- 570 volume, price, market cap and circulating supply, 569 FDV and total supply, 321 maximum supply fields. Null remains null.
- Live on-demand refreshed metadata: /coins/{exact-id}, confirmed direct SOL sample HTTP 200; Russian description missing in sample, use the existing bounded translator on a short source description only. HTTPS resource links labelled as CoinGecko metadata; no automatic fetching of arbitrary linked URLs.
- Source endpoint documentation: https://docs.coingecko.com/reference/coins-markets and https://docs.coingecko.com/reference/coins-id.
- Existing five curated milestones retained. Other dates and real onchain numeric data not yet populated; no fabricated placeholder values. Existing Russian news feed filtered conservatively; broader exact asset association is a later stage.

Focused tests: node --test tests/behavior-coin-profiles.mjs tests/behavior-preview-market.mjs tests/behavior-asset-catalogue.mjs tests/project-information.cjs — 39 passed, 0 failed. Tests include exact IDs, bounded batches, unsupported identities, malformed URLs, timestamp expiry, source attribution and stablecoin regressions.
 
## Resume, in order (do not duplicate)
1. Publish/test universal disclosure and batch metadata on actual site, including a non-pilot verified coin and an unmatched coin. Preserve pilot cards.
2. Expand exact identity mapping only with documented venue-specific links/contract matches. Recompute distinct coverage from active catalogue; do not make probabilistic joins on ticker.
3. Identify free/license-compatible event and unlock data sources, define timestamp/source/coverage contract and cache. Confirm XRP event refresh and add verifiable asset matching, do not claim all dates exist.
4. Extend asset-specific translated headlines and real onchain coverage with bounded shared loaders. Measure field coverage, missing reasons, mobile regression and repeated openings.
5. Final report and disable the continuation schedule when achieved. No merge or GitHub Pages deploy without owner approval.

## Stage 2 — exact identity expansion (2026-12-29 MSK)

Stage 1 deployed Site v74, source HEAD 5019dba06f2126cc5412640bfce8d8b1240b52f7. Live browser: 873 assets, 50/50 row disclosure controls on page 1. SOL opened, CoinGecko market values and machine-translated Russian summary appeared with timestamps and official resource links. ADHD unmatched opened and showed missing values, no ticker-only lookup. Publication remains v74 until next verified data batch, to avoid churn.

Base GitHub branch confirmed at 5019dba06f2126cc5412640bfce8d8b1240b52f7; Issue #128 checked. Skills applied: financial-data-validation, market-data-normalization, cryptoscope-handoff, context-optimizer, project-memory.

Provider public docs read on 2026-12-29: https://docs.coingecko.com/demo/reference/exchanges-id-tickers (base/target, coin_id, trade URL, ticker retrieval time). Live queries on 2026-12-29 MSK: CoinGecko /exchanges/list 200; /exchanges/hyperliquid/tickers?page=1 200 empty (futures), /exchanges/hyperliquid-spot/tickers?page=1 200 with 81 rows, /exchanges/aster-spot/tickers?page=1 200 with 32 rows, /exchanges/binance/tickers?page=1 200 with 100 rows. Hyperliquid POST /info spotMeta 200, 528 tokens/363 pairs; Aster GET /api/v3/exchangeInfo 200, 80 symbols. CoinGecko /coins/list?include_platform=true returned HTTP 429; stopped provider requests, did not paginate or retry in a loop. Binance coverage is first page only; no claim of exhaustive matching. Existing approved free route/attribution retained; no new API account or paid plan.

Nine incremental matches from exact native market and provider trade URL (7 Hyperliquid, 1 Aster, 1 Binance). Hyperliquid pair uniquely resolved in live spotMeta and both token IDs match the preserved seed; Aster base contract independently matched live exchangeInfo; Binance exact trade URL and base/quote match the preserved native pair. Existing mappings not replaced; four wrapped/duplicate-ID candidates deferred pending independent supply-identity evidence. Provider IDs and proof fields in assets/coin-profile-identities.json; profile-only resolution cannot modify catalogue grouping, price, capitalization, chart or CVD identity. For future live markets, pair/base/quote/token IDs must still match. No new market snapshots claimed: 570 cached markets remain, supplemental identities may query on demand after quota recovers.

Measured against identical owner catalogue seed (searchAssets owner=true, hideStablecoins=true, limit=Infinity): 873 rows unchanged, 574 -> 583 profile IDs (66.78%); 290 remaining. These numbers refer to the preserved seed, not all live listings. Supplemental tokenomics data retrieval and mobile verification deferred to next published slice.

Validation: node --test tests/behavior-coin-profiles.mjs tests/behavior-asset-catalogue.mjs tests/behavior-preview-market.mjs tests/project-information.cjs — 40 PASS / 0 FAIL, exit 0. node --check assets/coin-profiles.mjs && node --check assets/instruments.mjs — exit 0. Tests reject a changed native ID, token ID, quote, inactive/derivative market, contract mismatch and conflicting provider IDs, preserve pre-existing identity. No physical mobile Safari test yet.

Next: continue stage 2 only when provider quota is restored: one bounded coins/list include_platform query, exact chain contract comparison (no symbol-only), then fetch new verified market rows in batches. If this remains limited, leave missing values and move to event/unlock source discovery without redoing completed matches. Publish only tested cumulative changes to existing Site; retain v74 until next verified release.

## Stage 3 — unlock calendar (2026-12-29 MSK)

Base 4bbec7a0b4fa918e5a8217dca667087ad5803c09; same branch. Source selection: DefiLlama and CMC documented unlock endpoints require paid plans, rejected (https://api-docs.defillama.com/, https://coinmarketcap.com/api/documentation/pro-api-reference/cryptocurrency). TokenUnlocks anonymous JSON explicitly free with linkback, daily update (https://tokenunlocks.org/api/). GET /api/unlocks.json 200 (45,285 bytes, 277 events across 23 provider IDs), /api/tokens.json 200 (558 tracked tokens), /api/token/centrifuge-2.json and /api/token/limitless-3.json both 200. CORS HEAD /api/unlocks.json 200, Access-Control-Allow-Origin: *, public max-age 3600. Source update 2026-12-28T08:10:04.206Z. Provider schedules describe tracked contracts only; not independently verified chain-wide, not a forecast of sales.

Crossmatched the already retrieved live CoinGecko market rows with exact provider ID, symbol, project name and CoinGecko image URL: 205 consistent IDs (7 schedule, 198 supply only). 41 upcoming discrete dates across two verified catalogue IDs, CFG (next 13 Jan 2027, 25,000 CFG) and LMTS (22 Jan 2027, ~6,944,444.46 LMTS); both confirmed against per-token JSON. Provider excludes linear vesting from discrete events; do not infer zero or complete emissions. Links: https://tokenunlocks.org/token/centrifuge-2/ and https://tokenunlocks.org/token/limitless-3/. Not claiming independent verification of every vesting contract. XRP existing escrow independently rechecked in both prior sources: 1 billion XRP becomes releasable 1 Jan 2027 00:00 UTC, XRPL #109304759 at 28 Dec 2026 22:35 UTC; source observation updated. No other pilot milestones changed.

Implemented shared daily-source loader, one in-flight request per browser, six-hour attempt interval, stale >48h, expired >72h, future date-only and strict identity filtering, reject conflicting duplicates, safely retain fallback. Snapshot only copies source factual field subset and linkback. Exact endpoint added to owner-connect CSP only; isolated mode remains self-only; no generic relay. Tests: node --test tests/behavior-coin-profiles.mjs tests/behavior-asset-catalogue.mjs tests/behavior-preview-market.mjs tests/project-information.cjs — 42 PASS 0 FAIL, exit 0. Syntax checks of coin-unlocks, coin-profiles and Worker passed. Site remains v74 until cumulative changes packaged and live tested. Next: broader official event feeds and free onchain measurements; identity quota check deferred rather than repeated, new IDs need market coverage. Domain migration separately requested and must not interrupt this goal.
