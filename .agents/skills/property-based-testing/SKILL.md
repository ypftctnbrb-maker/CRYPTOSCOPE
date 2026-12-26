---
name: property-based-testing
description: Check mathematical and market-data invariants with bounded seeded property tests and independent offline oracles.
---

# Property Based Testing

State the invariant and one counterexample before designing the generator. Generate valid boundary cases and invalid cases separately. Prefer independent oracle equality, metamorphic relations or round-trip equality over assertions that merely repeat the code under test. Fix a seed for the regression suite and retain the minimized counterexample.

Read [the CRYPTOSCOPE checks](references/project-use.md) before using this skill. Apply it to the authorized local repository and fixed or synthetic evidence. Use only the already reviewed offline tools required by the current task.

Project-scoped adaptation of the reviewed upstream material. [Pinned upstream skill](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/SKILL.md)
