# Assessment v2 launch bars (UNI-311)

`npm run assessment:bars` checks the placement engine (`src/lib/assessment-v2`, spec UNI-305) against the UNI-305 launch bars. It is the `assessment-bars` CI job. It exits 1 when any bar fails.

## What it runs

- **Ladder:** the invented ladder of the planning prototype (`placement_sim_v15`), in `src/lib/assessment-v2-sim/ladder.ts`. It has 12 levels of 20 topics in groups of 7, 7 and 6, with key topics 6, 13 and 19. Each topic builds on the same topic one level down and on the key topic of the group before. Every topic is tested. A26 swaps in the real frozen levels.
- **Engine:** the real `start`, `next`, `answer` and `result`. One `start` seals the ladder, and every simulated test shares it.
- **Child model** (`child.ts`): a sharp frontier `f` on the ladder. A frontier drawn off the ladder is drawn again, never clipped. Right chances:
  - topics below `f`: 93% in Levels 1 to 6 and 87% from Level 7, minus the slip (0.03 for `slip-prone`);
  - `f` and the next 2 topics: 55%;
  - higher topics: 10%.
  The true start is the first topic below 75%. A Grade g child on track is in Level g.
- **Cells:** 20,000 children for each band (`G3-7`, `G8-12`, `G12`), child type (8; no `ahead-1-3` in `G12`) and seed (1 to 5). Each Clear-in-error cell has 20,000 Grade 12 children 1 to 3 topics short of the top, for each seed. That is 120 cells and 2,400,000 tests. Each cell has its own random stream (`Random.stream(seed, "<band>/<type>")`), so the order of the cells does not change the numbers.

## Bars

Each cell is checked on its own, so one failing seed fails the run (`bars.ts`):

| Bar | Limit |
|---|---|
| Start at most 1 topic above the true start | ≥ 90% |
| Start 3 or more topics above it | ≤ 6% |
| Start no more than 3 topics below it | ≥ 89% (on-track types, behind types); ≥ 86% `ahead-1-3`; ≥ 83% `slip-prone` |
| Median questions | ≤ 33 on-track types; ≤ 38 others |
| 95th percentile of questions (numpy interpolation) | ≤ 44 |
| Early sign | ≤ 25% |
| Clear in error | ≤ 10% |
| Question ceiling | no 16th question on a key topic, no 9th on another topic, no test that throws |

The run also checks:

- the fixed answer sequences `descent`, `climb` and `climb-known-key`, which must give their UNI-305 results (`checks.ts`);
- 2,000 random children with uneven per-topic accuracy, which must keep the engine's rules (`fuzzFailures`). Every tenth result is checked again after a round trip through JSON.

Every run prints the six stated limits of UNI-305, pass or fail.

## Speed

On 12 threads (Windows dev PC), the full run takes **24.4 s**. Worker threads take one cell at a time (`scripts/assessment-bars.ts`). One thread runs a simulated test in about 56 µs. Before UNI-311, the engine replayed every answer on each `next` and copied the ladder on each `start`, which cost 5.5 ms a test.

The engine stays pure. It now:

- freezes the states it returns;
- shares a ladder that an earlier `start` checked;
- remembers the run of the latest frozen state (`run-cache.ts`), so the next answer continues from there.

A state read back from JSON is replayed in full, as before, and gives the same result.

Options: `--children=`, `--seeds=1,2`, `--workers=`, `--fuzz=`. CI uses the defaults.
