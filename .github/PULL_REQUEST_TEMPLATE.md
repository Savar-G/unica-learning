<!--
Write everything above <details> for a human skimming this PR in 10 seconds:
- Title: plain English describing the outcome (no feat:/fix:/ci: prefixes, file paths, or symbol names).
- Opening summary: 1–2 plain-English sentences on what changed and why (no "## Summary" heading, no file/function names).
- Before / After table: plain-English behavior changes. For UI PRs, if you can capture screenshots (e.g. Aside captures in .design/experiments/<slug>/ linked via media.githubusercontent.com, or pasted on GitHub), put them right here in the table; if not, plain text is fine. Add a leading "Surface" column when multiple screens change.
- Preview link & "Before merging" line: include only when relevant; delete otherwise.
- No "Generated with..." or agent signature banners outside <details>.
- Delete all HTML comments before opening the PR.
-->

<!-- 1–2 plain-English sentences about what changed and why. -->

<!-- Optional: Preview or prototype link (delete this line if none). -->

| Before | After |
| --- | --- |
| <!-- Previous behavior (plain English, or screenshot if UI PR and available) --> | <!-- New behavior (plain English, or screenshot if UI PR and available) --> |

<!-- Optional — delete if none: stacked base PR, env vars to set, live migration, flag to keep off, or customer copy needing sign-off. -->
**Before merging:** <!-- ... -->

<details>
<summary>Technical details</summary>

### What changed
<!-- Concise implementation summary, key files, migrations, or follow-ups. -->

### Checks & unverified gaps
<!-- Give the result of npm run verify and the evidence for the changed behaviour. For user-facing changes, include desktop and mobile walkthrough results and flag pending human approval above. List skipped checks and remaining gaps. -->

### Refs
<!-- Fixes UNI-... / Refs UNI-... / Stacked on #... -->

</details>
