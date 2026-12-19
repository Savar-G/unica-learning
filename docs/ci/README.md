# CI budgets

CI runs the full suite on every `main` push, on `workflow_dispatch`, and on high-blast-radius pull requests, and an
affected subset on scoped ones; `.github/scripts/pr-scope.mjs` makes that call in the `scope` job, and the header of
`.github/workflows/ci.yml` summarises it. This file holds the rule for the numbers that decide whether a job may
finish, the layout those rules apply to, and the measurements the current numbers rest on. Sections are dated. Where
this file and `.github/workflows/ci.yml` disagree, the workflow is right.

## The rule

- CI time is a budget. A test or a step is added when it earns its time.
- Never retry, skip, or weaken a test to meet a speed target, and never raise a limit to make a slow run pass.
- A limit sized to the honest cost of the same work is not a speed target. When a step does the same work and
  intermittently exceeds its cap, the cap is wrong: rebalance the work first — shard it, or give a heavy file its
  measured weight in `.github/scripts/unit-timings.json` — and widen it at most to about twice the slowest honest run.
- Never remove a limit. A step that never finishes must still be killed, so every step cap stays inside its job's cap.
  `.github/scripts/engine-ci.test.mjs` fails when a job ceiling rises or a step cap outgrows its job, so a raise is an
  explicit budget review and not a quiet edit.
- When a shard or a step is slow because one file got heavy, say so and fix the assignment instead of hiding it behind
  a bigger number.

## Jobs and shards, 2026-12-14

| job | runs when | shape | job limit |
| --- | --- | --- | ---: |
| `scope` | every run | classifies the diff as `full`, `affected` or `skip` (`.github/scripts/pr-scope.mjs`) | 3 min |
| `unit` | full mode | 8 Vitest shards, balanced by `.github/scripts/unit-timings.json` | 17 min |
| `pr-unit` | affected mode | `vitest --changed` without engine tests, plus the consumer tests a changed doc or asset is read by | 12 min |
| `engine` | full mode, or any PR touching `src/lib/workbook-v2/**` | 4 order-split shards of the engine tests; shard 1 also runs the guardrails and the engine type check | 10 min |
| `maya-behaviour` | full mode, or its paths | `gate.test.ts` and the two word-count files in one step, `--maxWorkers=3` | 8 min |
| `scan-binding-scale` | full mode | 3 machines, one Chromium matrix file each | 12 min |
| `family-zones` | full mode, or its paths | synthetic Postgres 17: window SQL comparison and concurrent quota probes | 8 min |
| `report-checkout` | full mode, or its paths | the checkout migration and its registered database tests on a disposable cluster | 5 min |
| `workbook-completed-retry` | full mode | the Workbook 1 approval fence against Postgres 17 in Docker | 5 min |
| `lint-and-types` | full mode, or code changed | Oxlint; ESLint too in full mode; app type check; CI script self-tests | 8 min |
| `staged-build` | full mode, or its paths | two clean staged production builds compared without external access | 12 min |
| `voice-worker` | full mode, or its paths | the voice worker's own guardrails, lint, type check and tests | 8 min |
| `assessment-bars` | full mode, or its paths | the Assessment v2 launch bars | 8 min |
| `parent-journey` | full mode | advisory pilot: one Grade 4 parent journey in Chromium over a production build and Postgres 17; `test` does not need it | 6 min |
| `test` | always | the required check: every job above that should have run must have passed | 3 min |

The unit test step runs under a 15 min step cap inside the 17 min job, and the engine test step under 6 min inside the
10 min job. Every other step cap sits inside its job cap too, so a step that hangs is killed by its own limit and not
after its job's.

## Why the unit and engine caps are where they are, 2026-12-14

Both were sized at 1.0x the honest work and had already failed on it. The sample of 2026-12-05 to 2026-12-07 (below)
measured the unit test step at a 595 s worst honest run against its 600 s cap, and the engine test step at 236 s against
240 s. Both caps now carry headroom instead of none: the unit test step moves from 600 s to 900 s with its job from 12
to 17 min, and the engine test step from 240 s to 360 s with its job from 8 to 10 min.

The two jobs are sized from different evidence, because `main` changed under them.

**Unit.** The heavy file behind the failures was fixed at the planner.
`src/lib/workbook-v2-bank/freeze-level.test.ts` cost 209 to 311 s of a shard with no weight in
`.github/scripts/unit-timings.json`, so the planner charged it 2 s and filled its shard as if it were free. The file has
since been split by behaviour (#1637), and the three files it became carry their own measured weights:
`freeze-level-moves.test.ts` 156 s, `freeze-level-links.test.ts` 132 s, `freeze-level.test.ts` 81 s. With today's
timing table the balanced planner puts 719 s of estimated worker-seconds on every one of the eight unit shards, up from
594 s per shard in the sample, over 1,158 test files.

The measurements from the 58 full-mode `ci.yml` runs of 2026-12-13 to 2026-12-14 say the same thing. Across 374 unit
shard test steps: p50 278 s, p95 419 s, max 534 s, and four steps over 480 s. No step failed on the 600 s cap they
ran under, and the worst sat 66 s below it, so 900 s is about 1.7x the worst honest run rather than a speed target.

53 of the 1,158 unit files still fall back to the 2 s default, so a new heavy file will drift a shard again: measure
the file and add its weight rather than the cap.

**Engine.** The engine job has run four order-split shards since #1612 rather than the three of the sample week, and
that alone moved its worst shard well down: 176 s on shard 2/4 instead of the 236 s shard 3/3 took with three shards.
Over 185 engine test steps from the same 58 runs of 2026-12-13 to 2026-12-14, the job measured p50 103 s, p95 142 s and
max 176 s against its 240 s cap. The step cap moves to 360 s, about twice the worst honest run and still clear of the
1.8x run-to-run variance the 12-07 sample saw on one shard (74 s of file time on one run, 134 s on another), and the
job cap to 10 min, which leaves shard 1's Typst fixtures and its ~100 s scan conformance step room inside the job.

None of the 84 engine files has a weight, and the engine step is the only one not on the balanced planner:
`--shard=N/4` splits by file order, so the shard that draws `build/build-book.test.ts` carries far more than the
others. Giving the engine files weights is the fix if that shard starts to sit at its cap.

## Measured step durations, 2026-12-13 to 2026-12-14

From the `jobs` endpoint for the 58 full-mode `ci.yml` runs of those two days: 374 unit-shard step observations and 185
engine step observations from successful jobs. This is the sample the caps above are sized from, and it is the
four-shard engine layout that `ci.yml` runs today.

| step | n | p50 | p95 | max |
| --- | ---: | ---: | ---: | ---: |
| `unit (1/8)` test step | 47 | 280 s | 405 s | 459 s |
| `unit (2/8)` test step | 46 | 255 s | 381 s | 402 s |
| `unit (3/8)` test step | 46 | 286 s | 460 s | 494 s |
| `unit (4/8)` test step | 47 | 267 s | 397 s | 402 s |
| `unit (5/8)` test step | 47 | 259 s | 366 s | 384 s |
| `unit (6/8)` test step | 46 | 279 s | 424 s | 534 s |
| `unit (7/8)` test step | 47 | 266 s | 395 s | 408 s |
| `unit (8/8)` test step | 48 | 294 s | 435 s | 444 s |
| all unit shards | 374 | 278 s | 419 s | 534 s |
| `engine (1/4)` Engine tests | 47 | 76 s | 109 s | 115 s |
| `engine (2/4)` Engine tests | 46 | 115 s | 166 s | 176 s |
| `engine (3/4)` Engine tests | 46 | 81 s | 120 s | 121 s |
| `engine (4/4)` Engine tests | 46 | 104 s | 135 s | 138 s |
| all engine shards | 185 | 103 s | 142 s | 176 s |

## Measured step durations, 2026-12-05 to 2026-12-07

From the `jobs` endpoint for 109 `ci.yml` runs, 55 of them in full mode: 710 unit-shard step observations and 299
engine step observations from successful jobs, plus the five step-timeout failures of that week from their
`attempts/1`. The caps in the table are the ones `ci.yml` carried during the sample; the engine rows are from the
three-shard layout of that week, before #1612.

| step | n | p50 | p95 | max | step cap then |
| --- | ---: | ---: | ---: | ---: | ---: |
| `unit (1/8)` test step | 89 | 255 s | 423 s | 595 s | 600 s |
| `unit (2/8)` test step | 88 | 296 s | 473 s | 571 s | 600 s |
| `unit (3/8)` test step | 87 | 280 s | 422 s | 586 s | 600 s |
| `unit (4/8)` test step | 90 | 238 s | 545 s | 575 s | 600 s |
| `unit (5/8)` test step | 86 | 276 s | 465 s | 585 s | 600 s |
| `unit (6/8)` test step | 90 | 256 s | 437 s | 595 s | 600 s |
| `unit (7/8)` test step | 90 | 223 s | 334 s | 349 s | 600 s |
| `unit (8/8)` test step | 90 | 256 s | 456 s | 583 s | 600 s |
| all unit shards | 710 | 258 s | 446 s | 595 s | 600 s |
| `engine (1/3)` Engine tests | 98 | 40 s | 54 s | 56 s | 240 s |
| `engine (2/3)` Engine tests | 101 | 65 s | 104 s | 104 s | 240 s |
| `engine (3/3)` Engine tests | 100 | 162 s | 227 s | 236 s | 240 s |

Four `ci.yml` runs failed on a step timeout in the week to 2026-12-06 and passed when the same commit was re-run:
`Engine tests` at 4 minutes twice (runs 47694060144, 47698894913) and once more on 2026-12-07 (47753423703), and the
unit shard at 10 minutes (47678362212). The three engine failures were killed at 243, 244 and 247 s, all on shard 3/3,
where the honest run already reached 236 s. A fifth failure shape was found while measuring, and it was not a flake:
three `main` pushes on 2026-12-06 (47657155684, 47660483100, 47662864843) each ended with unit shard 5/8 killed at
610-613 s.

## Budgets inside tests

A test that times its own work keeps its budget next to that work:

- `src/lib/maya-gate/gate.test.ts`: 150 ms a behaviour over 564 behaviours, 4.1x the 36 ms median. Over the 19 first
  attempts read on 2026-11-17 the block ran 15.7 to 36.8 s, median 20.6 s; the four failures measured 30.1 to 36.8 s,
  1.5x the median, not a regression. The 240 s hook around it is a hang guard, not the speed gate.
- `src/lib/workbook-v2/checks/book-checks.test.ts`: 90 ms a page for Typst's page images and 55 ms a page for the fake
  typesetter, about twice the slowest of the 23 and 20 runs measured on 2026-11-29 and 2026-11-30. The 60 s and 120 s
  hooks are hang guards.
