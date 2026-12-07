# CI budgets

The workflow's two-tier model (full runs on `main` and high-blast-radius PRs, affected runs on scoped PRs) is described
in the comments at the top of `.github/workflows/ci.yml`. This file holds the rule for the numbers that decide whether a
job is allowed to finish, and the measurements behind the current ones.

## The rule

- CI time is a budget. A test or a step is added when it earns its time.
- Never retry, skip, or weaken a test to meet a speed target, and never raise a limit to make a slow run pass.
- A limit that sits on the honest cost of the same work is a different thing from a speed target. When the same step
  does the same work and intermittently exceeds its cap, the cap is sized wrong: rebalance the work onto more shards if
  one shard is far slower than its siblings, and otherwise size the cap at about twice the slowest honest run.
- Never remove a limit. A step that never finishes must still be killed, so every step cap stays inside its job's cap
  and the job cap stays at a stated ceiling. `.github/scripts/engine-ci.test.mjs` fails when a job ceiling rises or a
  step cap outgrows its job, so a raise is an explicit budget review and not a quiet edit.
- When a shard or a step is slow because one file got heavy, say so and fix the assignment instead of hiding it behind a
  bigger number.

## The job-level limits: 2026-12-07

Four `ci.yml` runs failed on a step timeout in the week to 2026-12-06 and passed when the same commit was re-run:
`Engine tests` at 4 minutes twice (runs 47694060144, 47698894913) and once more on 2026-12-07 (47753423703), and the
unit shard at 10 minutes (47678362212). A fifth failure shape was found while measuring, and it was not a flake: three
`main` pushes on 2026-12-06 (47657155684, 47660483100, 47662864843) each ended with unit shard 5/8 killed at 610-613 s.

The sample is the `jobs` endpoint for 109 `ci.yml` runs from 2026-12-05 to 2026-12-07, using each job's step
`started_at` and `completed_at`: 55 runs reached full mode, giving 710 unit-shard step observations and 299 engine-test
step observations from successful jobs, plus the five failures above from their `attempts/1`.

| step | n | p50 | p95 | max | cap before | cap now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `unit (1/8)` test step | 89 | 255 s | 423 s | 595 s | 600 s | 900 s |
| `unit (2/8)` test step | 88 | 296 s | 473 s | 571 s | 600 s | 900 s |
| `unit (3/8)` test step | 87 | 280 s | 422 s | 586 s | 600 s | 900 s |
| `unit (4/8)` test step | 90 | 238 s | 545 s | 575 s | 600 s | 900 s |
| `unit (5/8)` test step | 86 | 276 s | 465 s | 585 s | 600 s | 900 s |
| `unit (6/8)` test step | 90 | 256 s | 437 s | 595 s | 600 s | 900 s |
| `unit (7/8)` test step | 90 | 223 s | 334 s | 349 s | 600 s | 900 s |
| `unit (8/8)` test step | 90 | 256 s | 456 s | 583 s | 600 s | 900 s |
| all unit shards | 710 | 258 s | 446 s | 595 s | 600 s | 900 s |
| `engine (1/3)` Engine tests | 98 | 40 s | 54 s | 56 s | 240 s | 480 s |
| `engine (2/3)` Engine tests | 101 | 65 s | 104 s | 104 s | 240 s | 480 s |
| `engine (3/3)` Engine tests | 100 | 162 s | 227 s | 236 s | 240 s | 480 s |

The three engine failures were killed at 243, 244 and 247 s, all on shard 3/3, where the honest run already reached
236 s. The cap was 1.0x the slowest honest run, so nothing about the work had to change for it to fail.

### Why the unit shards were at the cap

Every unit shard step over 500 s in the sample contained `src/lib/workbook-v2-bank/freeze-level.test.ts`, which took
209 to 311 s of that shard's wall clock (23 observations, median 265 s) for its 52 tests. The file had no entry in
`.github/scripts/unit-timings.json`, so the duration-balanced planner charged it the 2 s default and filled its shard as
if the file were free. A shard without it peaks at about 450 s; the shard that draws it landed at 540-613 s.

The fix is the assignment, not the cap: the file now carries a 265 s weight, which is one line in the timing table and
leaves every shard's plan at 594 s of estimated worker-seconds. 211 of the 1,135 test files in the tree still have no
weight of their own and fall back to the 2 s default, so a new heavy file will drift a shard again. When that happens, measure the file and add its weight rather than the cap.

The unit cap still moved, from 600 s to 900 s: the post-rebalance shard is expected near 450 s from the plan's own
worker-seconds at the observed wall ratio, the worst honest shard measured 595 s, and the same file set has been
measured 1.8x slower on a loaded runner (engine shard 3: 74 s of file time on one run, 134 s on another). 900 s covers
1.5x the worst honest observation. The job caps move with their steps: unit 12 to 17 minutes, engine 8 to 12.

### Engine shards are still uneven

The engine step is the only one not on the balanced planner: `npm test -- src/lib/workbook-v2/ --shard=N/3` splits by
file order, and shard 3/3 gets the heavy engine files (`build/build-book.test.ts` 26-46 s, `build/check-bank.test.ts`
13-27 s, `layout/templates.test.ts` 12-21 s, `shapes/shapes.test.ts` 8-15 s). Its median is four times shard 1's. None
of the 46 engine files has a weight, so the balanced planner cannot help until they do; the cap was raised in the
meantime rather than guessed at.
