---
name: cryptoscope-handoff
description: Transfer a CRYPTOSCOPE issue, draft PR, release check or unfinished investigation to the next maintainer with verified GitHub references and reproducible evidence.
---

Use the Issue or PR that the task authorizes. For a private handoff draft, write it to a temporary file. Link existing evidence instead of duplicating logs, screenshots or specifications.

Include the repository and task number, working branch, exact base and HEAD SHAs, and the scope decision. List commands actually run with exit codes and the environment used. Mark fixtures, live results and read-only observations distinctly. Describe each blocker or unverified acceptance criterion with the next authorized check it needs.

Use canonical GitHub URLs and distinguish a draft PR from a release. Redact secrets, credentials, session identifiers and private personal data. Add queue markers only as directed by the current task. Before sending, verify the intended destination and any references that can change.

For RED/GREEN, run the same regression on the exact base and the verified candidate. Record both commands and exits, the checkout SHA and tree SHA, and the diff from the verified tree to the final tree. Identify evidence-only files added after verification. Recheck affected tests after any later implementation change.

Inspect the exact PR and read GitHub Actions checks with `gh pr checks` and `gh run view --job <job-id> --log`. Compare the job checkout SHA to the expected PR head or merge ref. Identify the executed commands, test output and disposition for relevant `.js`, `.mjs`, `.cjs` and `.html` paths. A syntax or grep match is evidence for that check only. Claims about runtime coverage require runner output from the test that exercised it. Record skipped, failed or absent coverage and leave workflow files unchanged. Review final diffs for changes to public-data rights, transport boundaries, TLS, credentials and unintended publishing.
