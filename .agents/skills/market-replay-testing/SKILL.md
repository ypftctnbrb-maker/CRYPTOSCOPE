---
name: market-replay-testing
description: Build deterministic offline market replay fixtures and regression tests for CRYPTOSCOPE calculations.
---

# Market Replay Testing

1. Maintain an explicit clock and deterministic ordering. Use fixed seeds and pin fixture inputs.
2. Replay duplicate trades, same-time ties, late packets, gaps and reconnect snapshots with asset changes.
3. Compare replay state and deltas to an independent fixture oracle. Cover continuous updates and rapid selection changes.
4. Report fixture tests separately from live checks. Keep the replay offline and bounded.
