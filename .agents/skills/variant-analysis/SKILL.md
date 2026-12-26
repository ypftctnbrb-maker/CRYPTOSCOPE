---
name: variant-analysis
description: Compare local market-data handlers for defensive variants of one confirmed correctness defect.
---

# Variant Analysis

Start from a reproduced data-integrity defect and describe the invariant it violated. Trace equivalent local call paths by units, timestamp and reject behavior. Verify each candidate against the invariant with a minimal offline fixture. Record false positives and intentional differences explicitly.

Read [the CRYPTOSCOPE checks](references/project-use.md) before using this skill. Apply it to the authorized local repository and fixed or synthetic evidence. Use only the already reviewed offline tools required by the current task.

Project-scoped adaptation of the reviewed upstream material. [Pinned upstream skill](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/variant-analysis/skills/variant-analysis/SKILL.md)
