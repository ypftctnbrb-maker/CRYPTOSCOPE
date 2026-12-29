---
name: order-flow-analysis
description: Validate signed volume, cumulative volume delta and order-flow aggregation for CRYPTOSCOPE.
---

# Order Flow Analysis

1. Derive trade direction from the documented venue aggressor convention. Test inversion of maker-side flags explicitly.
2. Normalize trade size and contract multiplier before summing. State whether CVD is in base units or quote notional.
3. Deduplicate by source, market type, native instrument and trade ID. Aggregate in the shared UTC event-time window from `market-data-normalization` and exercise shuffled and delayed events. Require full coverage and account for changes in constituents separately.
4. Preserve gaps and distinguish missing execution data from a measured delta of zero. Compare fixture output to an independent signed sum.
