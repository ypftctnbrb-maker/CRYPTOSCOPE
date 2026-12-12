# CRYPTOSCOPE contributor instructions

Check the Issue, owner decisions and exact base SHA before editing. Keep 4.0 work in its candidate branch. Do not merge, publish production Pages, alter workflows or secrets, or introduce paid data without explicit owner approval.

Use the existing public exchange adapters. Leave missing values missing, preserve source, units, date and coverage, and avoid exact visual claims without the source mockup. Split verification into what ran, what was read and what remains unverified. Include commands, exit codes, base and head hashes, and the diff in draft review.

Start with the [spec](docs/cryptoscope-4/MASTER_SPEC.md), [roadmap](docs/cryptoscope-4/ROADMAP.md) and [acceptance](docs/cryptoscope-4/ACCEPTANCE.md).

## Project skills

Before implementation or diagnosis, read the relevant checked-in skill in `.agents/skills` if the task matches a row below. Use native selection when project skill discovery is available. Read the listed local file directly when discovery is unavailable. A task spanning two rows may use both. Use a local reference only when needed for the case.

| Task | Read |
| --- | --- |
| Exchange API contracts, rights, time windows, and source coverage | [.agents/skills/market-data-normalization/SKILL.md](.agents/skills/market-data-normalization/SKILL.md) |
| Failed data flows, retries, or regression diagnosis | [.agents/skills/cryptoscope-debugging/SKILL.md](.agents/skills/cryptoscope-debugging/SKILL.md) |
| CVD, financial formulas, units, or numeric precision | [.agents/skills/cryptoscope-math/SKILL.md](.agents/skills/cryptoscope-math/SKILL.md) |
| Market replay, delayed events, collisions, or asset changes | [.agents/skills/market-replay-testing/SKILL.md](.agents/skills/market-replay-testing/SKILL.md) |
| Asset price, capitalization, and CoinGecko validation | [.agents/skills/financial-data-validation/SKILL.md](.agents/skills/financial-data-validation/SKILL.md) |
| RED/GREEN evidence, draft PR review, and Actions log inspection | [.agents/skills/cryptoscope-handoff/SKILL.md](.agents/skills/cryptoscope-handoff/SKILL.md) |
| Frozen visual and desktop or mobile browser acceptance | [.agents/skills/cryptoscope-browser-checks/SKILL.md](.agents/skills/cryptoscope-browser-checks/SKILL.md) |

Keep the owner’s scope and permissions in force. Record the skills actually applied and the verification that used them.
