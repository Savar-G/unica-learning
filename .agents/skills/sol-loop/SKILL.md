---
name: sol-loop
description: Review a change with GPT Astra and Gemini Neon in rounds until both approve. Use for every non-trivial PR, or when the user says "sol loop".
---

# sol-loop

Two reviewers from different model families check the same commit for two
things: is it sound, and can it be simpler? Fix, then re-review until both
approve. Cap: 5 rounds.

Run it on every non-trivial change. Skip it when the diff is only copy, docs,
comments, or formatting.

Keep fixes as small as possible and push back on scope creep.

## Reviewers

- The latest GPT Astra at high effort.
- The latest Gemini Neon at high effort.

Use both every round, unless the user names others. In T3 Code, find them with
`orchestrator_capabilities` and start each review as a new `delegate_task`
(`role: "review"`, `mode: "async"`). Outside T3, use any route that runs these
exact models.

If one cannot run, or fails twice, stop and tell the user which one. Do not
swap in another model. A timeout, error, or missing reply is not approval.

## 1. Freeze the change

Check `git status --short` and keep unrelated changes out of scope (stop and
ask if they overlap). Run the relevant checks and fix what this change breaks.
Commit on the working branch, never the default branch, and note the head SHA.
Find the base: `git merge-base HEAD origin/<base-branch>` after `git fetch
origin`.

If the user asked for no commits, review the uncommitted diff and leave it
untouched while the reviewers run.

## 2. Round 1: two blind reviews

Send both reviewers this brief at the same time. Do not tell either one what
the other found. Do not edit the code until both reply.

```
Review only. Do not edit, commit, push, comment on PRs, or start subagents.
Repo: <abs path>
Base: <sha>  Head: <sha> (diff with `git diff <base> <head> [-- <paths>]`)
Intent: <1-2 sentences>
Out of scope: <scope>
Checks: <results; note missing or pre-failing>

Confirm HEAD is the head SHA, then read the diff and the surrounding code.
1. Sound: find real bugs, broken callers, and mismatches with the intent.
2. Simple: find code, guards, options, or tests the intent does not need, and
   places where less code does the same job. Name the exact edit.
Skip style. Ask for a test only if you name the realistic regression and why
existing checks miss it.

Severity:
blocker = the intended case is wrong
should = a real bug that callers will hit
simplify = same behavior, clearly less or clearer code, worth a change now
nit = everything else, including rare cases and matters of taste

Approve when no blocker, should, or simplify item is open. Do not hold
approval for nits.
Reply format:
VERDICT: APPROVE or CHANGES
1 [blocker|should|simplify|nit] <file>:<line> <issue>. Fix: <suggestion>
```

## 3. Handle findings

Give each finding a stable ID: `A1` for Astra, `N1` for Neon. Merge duplicates
but keep both IDs. Verify each finding and its severity yourself. Rare cases
and bare "add a test" asks are nits no matter how they are labeled.

- **Agree:** make the smallest fix and prove it works. Prefer deleting or
  narrowing code over adding helpers, caches, or options. Keep a permanent test
  only if it clears the repo's testing bar.
- **Simplify:** make the edit only if behavior stays the same and the code ends
  up smaller or clearer. Otherwise reject it with the reason.
- **Disagree:** reply with evidence (`file:line`, test, or output).
- **Nit or out of scope:** decline in one line and note it as a follow-up.

Re-run the checks and `git diff --shortstat <base>`, then commit. If review
fixes made the diff meaningfully bigger, stop and ask the user.

## 4. Rounds 2 to 5

Start another round while either reviewer has an open blocker, should, or
simplify item, or when code changed after an approval. Edits to only docs,
comments, or formatting do not need a new round.

Send both reviewers, including one that already approved:

- the round 1 brief with the new head SHA
- every finding from both reviewers, marked `fixed`, `disagree` or `declined`,
  with evidence
- the diff since the last round

Ask them to check only open items and changed code, mark each open ID
`resolved` or `still open: <reason>`, and give a new verdict.

## 5. Stop

- **Approved:** both reviewers approve the same final commit, and you have no
  concern of your own.
- **Not approved:** round 5 ends with an item open, or an item is still disputed
  after two replies. Show the user both sides in 2-3 lines each and let them
  decide. Reaching the cap is not approval.

Do not push during the loop, unless a reviewer on another machine needs the
commit and the user already asked for a PR. Push after approval only if asked.
Approval here is not permission to merge.

On a PR, add above the model blurb:

`Reviewed with sol-loop: <N> rounds with <Astra name> and <Neon name>. Verdict: <both approved | not approved: open items>. Confirmed findings: Astra only <n>, Neon only <n>, both <n>.`

Summarize: rounds, models, diff size before and after, what changed, declined
findings, and whether you pushed.
