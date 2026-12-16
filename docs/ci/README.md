# CI

CI runs on GitHub's `ubuntu-24.04` runners for the public repository `savar-g/unica-learning`.

## Jobs

- `scope` classifies the change: a `pull_request` runs `pr-unit` (Vitest `--changed`), a `push` to `main` and a `workflow_dispatch` run the full suite. `.github/scripts/pr-scope.mjs` holds the rules.
- `unit` runs the suite as eight shards. `pr-unit` runs the affected files instead.
- `engine` runs `src/lib/workbook-v2/**` as four shards on runners with no browser, database or network after the install.
- `maya-behaviour`, `scan-binding-scale`, `family-zones`, `report-checkout`, `workbook-completed-retry`, `lint-and-types`, `voice-worker`, `assessment-bars`, `staged-build` and `parent-journey` each run their own part.
- `test` is the required check for merge; it needs the jobs above.

The file durations that balance the shards are in `.github/scripts/unit-timings.json`, refreshed from a green run.

## Rules

- Do not retry a test, raise a timeout, or skip a test to meet a speed target. A budget that fails means the work got slower or the machine did, and the two are told apart by the measurement below, never by re-running.
- Never raise a `timeout-minutes`. A job that runs too long gets faster or is split into shards.
- A PR that adds a job, step or slow test says which failure it catches and about how much time it adds, and removes a check that no longer protects anything in the same PR. When neither is possible, it says why and a founder approves the extra time before merge.

## Timing budgets

A timing budget reads `process.cpuUsage()`, which counts processor seconds rather than the clock, so a sibling test file in another fork cannot spend it. It also means the reading follows the runner's CPU clock: the same commit reads up to 1.8 times higher on a slower runner. A budget here is therefore a tripwire, set above the spread between runners rather than at the honest cost, printed with the measurement of the run that failed. Two tests hold one.

### The Maya gate: 150 ms a behaviour

`src/lib/maya-gate/gate.test.ts` budgets 150 ms a behaviour. The whole block took 15,748 to 36,755 ms over 19 runs, 28 to 65 ms a behaviour, and the four runs that failed the old 30,000 ms block limit at 30,094 to 36,755 ms were the runner, not the gate. A 300 ms spin in `runBehaviour` failed it with the number in the message.

### The 120-page book: 90 and 105 ms a page

`src/lib/workbook-v2/checks/book-checks.test.ts` budgets 90 ms a page for the fake typesetter and 105 ms a page for Typst's page images, over the 116 pages of the full-size book that the checks read.

- **The measurement.** 30 readings from 27 CI runs of 2026-12-13 and 2026-12-14, the four attempts of run 49186957382 among them: the fake typesetter read 31.7 to 59.2 ms a page (median 36.8) and Typst's page images 34.0 to 69.9 (median 43.6). The four attempts of the one commit read 33.6, 56.0, 58.6 and 59.2, and its clock time moved with them (8.0 s against 22.5 s), so the 4% agreement the first three attempts showed was one slow runner, not a cost. On one machine, thirteen runs read 30.4 to 34.7 for the fake typesetter and five read 40.1 to 45.5 for the page images.
- **The rule.** Each ceiling is 1.5 times the slowest reading of its own: 88.8 and 104.9, rounded to 90 and 105. That keeps a runner at the slow end green with the same work.
- **The guard.** Five times the work inside `timed` failed both variants with the measurement in the message (142.4 and 184.6 ms a page). Three times failed the page images (112.9) and read 86.4 for the fake typesetter, under its ceiling: a genuine doubling or trebling fails, and a run that reads near the ceiling is the number a person reads to tell work from runner.

A budget is moved by a PR that prints the new reading for at least five CI runs and at least five local runs, says what moved it. A stored baseline that a run is compared against was considered and rejected. The honest cost is not standing still: the median reading went from 18.7 ms a page over 20 runs of 2026-11-29 and 2026-11-30 to 36.8 today, under 398 commits that touched `src/lib/workbook-v2/` (the answer kinds of #1342 to #1360, sixteen themes in #1352, parent pace requests in #1359). A tolerance wide enough not to fail on that growth is 1.8 times as wide as the runner spread, so it would miss a doubling on a fast runner anyway and still flake on a slow one. The same trap takes "twice the slowest reading": twice 59.2 is 118, a ceiling a doubling of today's fast reading (64) never crosses, so the guard would be gone. Growth beyond 1.5 times the slowest reading is a deliberate re-baseline with the numbers above, not a silent failure on `main`.
