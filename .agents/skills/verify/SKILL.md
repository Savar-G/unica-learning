---
name: verify
description: Use for non-trivial changes, bug fixes and UI edits in Unica Learning. Skip for read-only questions.
---

# Verify a change

1. Start before editing. Identify the observable result and one plausible failure. For a migration, identify what existing users should still see.
2. In a fresh worktree, run `npm run worktree:deps` with the Node version in the [setup guide](../../../README.md#local-setup). Run `npm run check:plan` to see the scope against `origin/main`, including uncommitted files.
3. Before running synthetic tests or scripts with external side effects, stage only the intended inputs and use the [isolated checks](../../../README.md#isolated-checks). If isolation is unavailable, report the gap instead of contacting a live provider.
4. Exercise the changed path and the failure case. For bugs, reproduce the failure before the fix when possible and check that the same test passes afterward. For repeatable UI bugs, capture the failure and fix during those runs using the [walkthrough capture steps](../qa/SKILL.md#capture-during-verification). Run focused tests directly if the local selection misses them, for example `npm test -- src/lib/assessment-v2/placement.test.ts`. Keep expected results independent of the implementation.
5. For UI edits, inspect the changed screen. For a new user-facing feature, redesign or change to a user flow or behaviour, assign a fresh tester the [browser walkthrough](../qa/SKILL.md). Give them the intended outcome and safe target without your implementation or reproduction steps. Prefer short recordings for interactions. Use a screenshot for static edits like copy or spacing. Skip visual evidence when nothing visible changed.
6. Run `npm run verify` on the final diff. Review `git status --short` and `git diff --check` for unintended files or whitespace. Check staged edits with `git diff --cached --check`.

Report by exception. Lead with any decision, defect or gap. Embed the verified before and after clips for a reproduced UI bug, or the single most useful clip or screenshot for other visible changes. Include one viewing cue and a one-line check summary. Carry the tester's distinct findings into the final reply. A passing command alone cannot demonstrate a browser flow or grant merge approval.
