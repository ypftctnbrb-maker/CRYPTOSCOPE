---
name: differential-review
description: Review local CRYPTOSCOPE diffs defensively for data-contract regressions, change impact, and coverage gaps.
---

# Differential Review

Pin the base and head. Compare only the actual changed paths, then trace callers to bound their impact. Verify modified behavior by a controlled baseline and candidate test. Identify confidence, evidence and residual limitations for each finding.

Read [the CRYPTOSCOPE checks](references/project-use.md) before using this skill. Apply it to the authorized local repository and fixed or synthetic evidence. Use only the already reviewed offline tools required by the current task.

Project-scoped adaptation of the reviewed upstream material. [Pinned upstream skill](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/differential-review/skills/differential-review/SKILL.md)
