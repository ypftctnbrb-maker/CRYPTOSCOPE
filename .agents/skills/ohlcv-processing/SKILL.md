---
name: ohlcv-processing
description: Validate calendar OHLCV rollups, provenance and gaps on a single verified feed.
---

# Ohlcv Processing

Require strictly ordered unique UTC candle starts and validate OHLC envelopes before aggregation. Roll up complete child observations in calendar intervals. Keep missing bars absent and mark the current incomplete period. Keep each source separate.

Read [the CRYPTOSCOPE checks](references/project-use.md) before using this skill. Apply it to the authorized local repository and fixed or synthetic evidence. Use only the already reviewed offline tools required by the current task.

Project-scoped adaptation of the reviewed upstream material. [Pinned upstream skill](https://github.com/agiprolabs/claude-trading-skills/blob/981e1d736cdc02bdc1c55c74ec9224e956414706/skills/ohlcv-processing/SKILL.md)
