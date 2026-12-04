---
name: market-data-normalization
description: Review exchange market identifiers and normalize public market data for CRYPTOSCOPE.
---

# Market Data Normalization

1. Keep venue, native instrument ID, market type, base, quote, contract value, contract currency, and event timestamp in normalized records.
2. Confirm canonical identity with venue evidence and asset ID. Preserve aliases without merging distinct assets sharing a ticker.
3. Validate timestamp units, supported contract units and spot versus perpetual semantics. Reject ambiguous conversions.
4. Reconcile snapshots and incremental events by venue rules. Deduplicate identical event IDs and sort with a deterministic tie-break.
