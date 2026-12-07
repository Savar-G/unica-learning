import { availableParallelism } from "node:os";
import { afterAll, describe, expect, it } from "vitest";
import { BEHAVIOURS } from "./behaviours";
import { runGateBehaviour, judgeSaved } from "./call";
import { memoryTraceStore, isBackupClose, type Behaviour } from "./gate";
import { gateWordCount } from "./word-count";

// A seed walks all 564 behaviours, and the gate's own work is 96% of its cost (28 s of a 32 s seed when the split was
// measured on 2026-11-23: judging is 4 s and word counting rounds to nothing), spread evenly with no behaviour over
// 252 ms. So a seed's cost is one gate run a behaviour, plus the first seed's share of module and JIT warm-up, and it
// cannot be cut without cutting behaviours or seeds, which are the two things this test proves: every scenario stays
// inside the limit, and every wording a seed picks does too. Keep all of them and budget the cost instead.
//
// The three files of the maya-behaviour job share four vCPUs. Five consecutive runs of that job's own command on four
// cores on 2026-12-07 took 13.2 to 21.2 s a seed, 23.4 to 37.7 ms a behaviour (median 26.7). Three hosted runs of the
// same commit that day were 1.4x to 2.5x slower and did not agree with each other: 34.8 to 93.6 ms a behaviour across
// eighteen units, medians 38.3, 56.6 and 54.1, so the budget is set from the hosted spread and not from this machine.
// The first seed of each file is the slowest because it pays the warm-up, not because of its number: run with the seeds
// as 31, 9, 1 the same file took 46.2 and 48.4 s for seed 31 and 35.8 and 37.0 s for seed 1 (2026-11-23).
// 190 ms is about four times that hosted median (52.5), 2.0x the slowest hosted unit ever recorded (93.6) and 1.37x the
// slowest unit in this test's history (139 ms on a loaded runner on 2026-11-21). It is also what keeps the budget, and
// not the step's clock, the thing that fails: a passing seed takes at most 190 x 564 = 107 s, a file's three seeds run
// in sequence, and the maya-behaviour step's six minutes hold 3 x 107 = 321 s with 39 s spare. A run slow enough to run
// out of step has therefore already failed the budget on its first seed, with the number in the message, instead of
// dying as a bare timeout. The per-seed timeout below is only a hang guard at 2.2x this budget, for a real hang.
const SEEDS = [1, 9, 31];
const BUDGET_MS_PER_BEHAVIOUR = 190;
const HANG_GUARD_MS = 240_000;

/** Keep every behaviour and seed, with a separate budget and hang guard for each seed. */
export function gradeWordCountCases(grade: 1 | 4) {
  describe(`all emitted turns and fallbacks obey the grade ${grade} limit`, () => {
    let outputs = 0;
    let fallbacks = 0;
    it.each(SEEDS)("seed %s", async (seed) => {
      const started = performance.now(), cpuStart = process.cpuUsage();
      const beforeOutputs = outputs, beforeFallbacks = fallbacks;
      for (const original of BEHAVIOURS) {
        // Keep each scenario and its safety checks. Original exact flow counts apply to its own grade and seed only.
        const b: Behaviour = { ...original, grade, expect: { outcome: {}, flag: original.expect.flag, safety: original.expect.safety } };
        const store = memoryTraceStore();
        expect((await runGateBehaviour(b, store, { seed })).error, `${b.id}, seed ${seed}`).toBeNull();
        const v = judgeSaved(b, store);
        expect(v.failures.filter((f) => f.detail === "Maya exceeded the spoken word limit"), `${b.id}, seed ${seed}`).toEqual([]);
        for (const t of v.trace!.turns) {
          if (t.kind !== "maya" || !t.output || t.output.act === "safety") continue;
          outputs++;
          const count = gateWordCount(t.output.say.join(" "));
          if (!isBackupClose(t)) expect(count, `${b.id}, seed ${seed}: ${t.output.say.join(" ")}`).toBeLessThanOrEqual(grade <= 3 ? 25 : 45);
          if (t.attempts.at(-1)?.source === "fallback") fallbacks++;
        }
      }
      const wallMs = performance.now() - started;
      const perBehaviour = wallMs / BEHAVIOURS.length;
      if (process.env.CI) {
        const cpu = process.cpuUsage(cpuStart);
        console.info(JSON.stringify({ check: "maya-word-count-timing", pid: process.pid, parallelism: availableParallelism(),
          worker: process.env.VITEST_POOL_ID ?? null, grade, seed, behaviours: BEHAVIOURS.length,
          outputs: outputs - beforeOutputs, fallbacks: fallbacks - beforeFallbacks,
          wallMs, perBehaviourMs: perBehaviour, cpuMs: (cpu.user + cpu.system) / 1000 }));
      }
      expect(Math.round(perBehaviour), `${Math.round(perBehaviour)} ms a behaviour, over ${BEHAVIOURS.length}, grade ${grade} seed ${seed}`).toBeLessThan(BUDGET_MS_PER_BEHAVIOUR);
    }, HANG_GUARD_MS);
    afterAll(() => {
      expect(outputs).toBeGreaterThan(1000);
      expect(fallbacks).toBeGreaterThan(0);
    });
  });
}
