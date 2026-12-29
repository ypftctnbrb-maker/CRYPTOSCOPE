---
name: market-data-validation
description: Use for exchange API, CVD, candle and market data changes.
---

Inspect existing data contracts. Validate trade IDs, timestamps, aggressor side, units, deduplication, period boundaries and coverage. Compute signed volume from actual trades, never infer missing trades or reuse one value across periods. Test buy/sell/net reconciliation, gaps and stale data. Keep source provenance internally; respect UI requirements. Report unavailable data explicitly.
