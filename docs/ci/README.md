# CI budgets

CI runs the full suite on every `main` push, on `workflow_dispatch`, and on high-blast-radius pull requests, and an
affected subset on scoped ones; `.github/scripts/pr-scope.mjs` makes that call in the `scope` job. This file holds the
rule for the numbers that decide whether a job may finish, the layout those rules apply to, and the measurements the
current numbers rest on. Sections are dated. Where this file and `.github/workflows/ci.yml` disagree, the workflow is
right.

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

## Jobs and shards, 2026-12-07

| job | runs when | shape | job limit |
| --- | --- | --- | ---: |
| `scope` | every run | classifies the diff as `full`, `affected` or `skip` | 3 min |
| `unit` | full mode | 8 Vitest shards, balanced by `.github/scripts/unit-timings.json` | 12 min |
| `pr-unit` | affected mode | `vitest --changed` without engine tests, plus the consumer tests a changed doc or asset is read by | 12 min |
| `engine` | full mode, or any PR touching `src/lib/workbook-v2/**` | 3 order-split shards of the engine tests; shard 1 also runs the guardrails and the engine type check | 8 min |
| `scan-binding-scale` | full mode | 3 machines, one Chromium matrix file each | 12 min |
| `maya-behaviour` | full mode, or its paths | `gate.test.ts` and the two word-count files in one step, `--maxWorkers=3` | 8 min |
| `family-zones` | full mode, or its paths | synthetic Postgres 17: window SQL comparison and concurrent quota probes | 8 min |
| `lint-and-types` | full mode, or code changed | Oxlint; ESLint too in full mode; app type check; CI script self-tests | 8 min |
| `voice-worker` | full mode, or its paths | the voice worker's own guardrails, lint, type check and tests | 8 min |
| `assessment-bars` | full mode, or its paths | the Assessment v2 launch bars | 8 min |
| `test` | always | the required check: every job above must have run and passed | 3 min |

## Measured step durations, 2026-12-05 to 2026-12-07

From the `jobs` endpoint for 109 `ci.yml` runs, 55 of them in full mode: 710 unit-shard step observations and 299
engine step observations from successful jobs, plus the five step-timeout failures of that week from their
`attempts/1`. The caps in the table are the ones `ci.yml` carried during the sample.

| step | n | p50 | p95 | max | step cap |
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

The three engine failures of the week were killed at 243, 244 and 247 s, all on shard 3/3, whose honest run already
reached 236 s: the cap was 1.0x the slowest honest run. Every unit-shard step over 500 s in the sample contained
`src/lib/workbook-v2-bank/freeze-level.test.ts`, which cost 209 to 311 s of that shard's wall clock (23 observations,
median 265 s) but had no entry in `.github/scripts/unit-timings.json`, so the planner charged it the 2 s default and
filled its shard as if the file were free. The fix belonged in the assignment, not the cap. 211 of the 1,135 test
files still have no weight of their own and fall back to that default, so a new heavy file will drift a shard again:
measure the file and add its weight.

The engine step is the only one not on the balanced planner (`--shard=N/3` splits by file order), so shard 3/3 carries
the heavy engine files and its median is about four times shard 1's. None of the 46 engine files has a weight yet.

## Budgets inside tests

A test that times its own work keeps its budget next to that work:

- `src/lib/maya-gate/gate.test.ts`: 150 ms a behaviour over 564 behaviours, 4.1x the 36 ms median. Over the 19 first
  attempts read on 2026-11-17 the block ran 15.7 to 36.8 s, median 20.6 s; the four failures measured 30.1 to 36.8 s,
  1.5x the median, not a regression. The 240 s hook around it is a hang guard, not the speed gate.
- `src/lib/workbook-v2/checks/book-checks.test.ts`: 90 ms a page for Typst's page images and 55 ms a page for the fake
  typesetter, about twice the slowest of the 23 and 20 runs measured on 2026-11-29 and 2026-11-30. The 60 s and 120 s
  hooks are hang guards.
