---
name: patching-bugs
description: Record comparable RED and GREEN evidence for a narrowly scoped local correctness fix.
---

# Patching Bugs

Use the existing CRYPTOSCOPE debugging skill to localize the defect. Lock a single observable behavior and run the same command on the base and candidate with the same inputs. Record failures, positive controls and execution status before sending the result. Avoid editing unrelated code or weakening the check to obtain a pass.

Read [the CRYPTOSCOPE checks](references/project-use.md) before using this skill. Apply it to the authorized local repository and fixed or synthetic evidence. Use only the already reviewed offline tools required by the current task.

Project-scoped adaptation of the reviewed upstream material. [Pinned upstream skill](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/patching-bugs/skills/patching-bugs/SKILL.md)
