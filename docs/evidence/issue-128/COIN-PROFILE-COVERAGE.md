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
