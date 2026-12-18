---
name: verify
description: Use for non-trivial changes, bug fixes and UI edits in Unica Learning. Skip for read-only questions.
---

# Verify a change

1. Identify the observable result and one plausible failure. For a migration, identify what existing users should still see.
2. In a fresh worktree, run `npm run worktree:deps` with the Node version in the [setup guide](../../../README.md#local-setup). Run `npm run check:plan` to see the scope against `origin/main`, including uncommitted files.
3. Before running synthetic tests or scripts with external side effects, stage only the intended inputs and use the [isolated checks](../../../README.md#isolated-checks). If isolation is unavailable, report the gap instead of contacting a live provider.
4. Exercise the changed path and the failure case. For bugs, reproduce the failure before the fix when possible and check that the same test passes afterward. Run focused tests directly if the local selection misses them, for example `npm test -- src/lib/assessment-v2/placement.test.ts`. Keep expected results independent of the implementation.
5. For UI edits, inspect the changed screen. For a new user-facing feature, redesign or change to a user flow or behaviour, follow the [browser walkthrough](../qa/SKILL.md).
6. Run `npm run verify` on the final diff. Review `git status --short` and `git diff --check` for unintended files or whitespace. Check staged edits with `git diff --cached --check`.

Report the observed result, relevant test or screenshot, and any missing checks. A passing command alone cannot demonstrate a browser flow or grant merge approval.
