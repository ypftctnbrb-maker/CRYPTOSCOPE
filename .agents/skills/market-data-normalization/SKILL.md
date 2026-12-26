---
name: market-data-normalization
description: Review exchange market identifiers and normalize public market data for CRYPTOSCOPE.
---

# Market Data Normalization

1. Keep venue, native instrument ID, market type, base, quote, contract value, contract currency, and event timestamp in normalized records.
2. Confirm canonical identity with venue evidence and asset ID. Preserve aliases without merging distinct assets sharing a ticker.
3. Validate timestamp units, supported contract units and spot versus perpetual semantics. Reject ambiguous conversions.
4. Reconcile snapshots and incremental events by venue rules. Deduplicate identical event IDs and sort with a deterministic tie-break.

## Exchange API evidence

For each venue, route, market and window, record the UTC date and official documentation URL, documented parameters and units, observed probe and its covered range, and separate evidence of data rights. A probe should check the lower and upper boundaries, pagination, timestamps, size limits and units. Cite unknown or blocked coverage per route. For OKX, require separate evidence before declaring all eight windows verified. For Bybit and Hyperliquid, an empty or short response covers only the tested route and range. Check documented history and archives where access and rights allow.

Official starting points, indexed 2026-12-10. Record the actual documentation read date and probe date in each task.

- [OKX v5](https://www.okx.com/docs-v5/en/)
- [Bybit V5 market](https://bybit-exchange.github.io/docs/v5/market/recent-trade)
- [Hyperliquid Info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) and [archive](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data)
- [MEXC Spot v3](https://mexcdevelop.github.io/apidocs/spot_v3_en/)
- [Bitfinex v2 trades](https://docs.bitfinex.com/reference/rest-public-trades)

## Event time and coverage

Use a shared UTC `asOf` and the half-open event-time window `[asOf-W, asOf)` for all constituents. Deduplicate by source, market type, native instrument, and event ID. Accumulate with exact decimal arithmetic and verify conversion factors, timestamp units and quote basis before combining values. Require full coverage for the declared window, including both boundaries. Record constituent changes separately from value changes. Preserve `null` for missing evidence and `0` for a measured zero. Bound the cache by age and size, and revalidate closed bars when source data can arrive late or be corrected.
