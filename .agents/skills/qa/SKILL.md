---
name: qa
description: Independently test new features, redesigns and changed user journeys in Unica Learning on desktop and mobile. Capture the changed outcome and surface issues needing human review.
---

# Browser walkthrough

## Assign one independent tester

For implementation work, send one tester a fresh conversation without inherited history. Give them only this skill, the user's goal and observable acceptance criteria, the build identifier, a safe starting URL, synthetic fixtures, constraints and any design reference. Withhold implementation details, diffs, test scripts, selectors, suggested steps, prior clips and suspected failures. Preserve the user's actual browser permissions.

If assigned as the tester, do the walkthrough yourself. Do not delegate, edit the checkout or inspect implementation and tests before reporting observations. If independent testing is unavailable, do the same checks and disclose the gap. For standalone QA, test the requested target directly.

## Test the outcome

1. The implementer starts the app using the [local setup](../../../README.md#local-setup) and `npm run dev` when needed. A local URL can still reach production. Confirm the backend, email and payment fixtures before signing in or submitting data. If unsafe, limit checks to safe screens and report the gap.
2. Start from the normal UI in clean desktop and mobile sessions (for example 1440 × 900 and 390 × 844). Complete the task independently. Check one way the interface might falsely signal success, such as progress lost after reload or a duplicate after retry.
3. Exercise a relevant failure and recovery. Check keyboard navigation, mobile controls, clipping, overflow and lost input. Record the route, viewport, build, expected and observed results and blocked checks. Distinguish viewport emulation from physical device coverage.
4. Return findings and local evidence paths to the implementer. Close your sessions. The implementer fixes in-scope problems and requests a retest of affected journeys against the final build. Keep the tester read-only.

## Capture during verification

- For a repeatable interaction bug, the implementer records the failing regression check before editing and reruns that same check after the fix. Use the automatic recording helper when configured. Keep the scenario, fixture, viewport and expected result fixed. Assert the lasting outcome. A setup error or an already passing test cannot establish a failure. Preserve the original clip across retries. If a baseline is unavailable, label the result as final-only.
- Prefer the browser's tab recorder when permitted. Finish setup and sign-in off camera. Show the changed action and pause on the outcome. Check playback and privacy. Keep clips unedited, local and outside git. Never replay irreversible actions for evidence.
- Independent QA still explores the final build. Reuse existing proof in the reply if it shows the same outcome. Capture extra footage only for distinct behaviour, surprising results or a decision. For static changes use a screenshot. When recording is blocked, explain why and use safe screenshots where possible.

## Human review

Lead with blockers, unexpected behaviour, unanswered decisions and coverage gaps. Show the shortest useful evidence with a sentence on what to watch for. For a fixed bug, pair the original failure with the passing result. Omit duplicate views, failed attempts superseded by a fix and routine logs. Summarize passing coverage in one line. Keep full findings available locally.

Get explicit human approval of the walkthrough before merging. If the flow changes after approval, show the affected steps again.
