import { expect, it } from "vitest";
import { DEFAULT_PLACEMENT_RULES, start } from "@/lib/assessment-v2";
import { launchLadder } from "./ladder";
import { takeTest } from "./simulate";

const sim = launchLadder();
const rules = { ...DEFAULT_PLACEMENT_RULES, liveLevels: { lower: 3, upper: 8 } };
const { ladder } = start({ ladder: sim.ladder.slice(2, 8), rules, grade: 4, seed: 442 });
const setup = { sim, rules, ladder };

it.each(ladder)("measures isolated gaps on Level $name against a no-slip control", (level) => {
  expect(sim.realLevels).toContain(level.name);
  const grade = Number(level.name) + 1;
  const topics = level.groups.flatMap((group) => group.topics);
  const last = sim.topicIndex(topics.at(-1)!.id);
  const firstKey = topics.findIndex((topic) => topic.key);

  for (const frontier of [last + 1, last]) {
    const run = (gap?: number) => takeTest(setup, grade, 442, (t) => t < frontier && t !== gap);
    const control = run();
    expect(control.start).toBe(level === ladder.at(-1) && frontier > last ? sim.top : frontier);
    expect(control.result.gapTopics).toEqual([]);
    for (const [index, topic] of topics.entries()) {
      const target = sim.topicIndex(topic.id);
      if (!topic.tested || target >= frontier) continue;
      const trial = run(target);
      const asked = trial.asked.some((q) => q.topicId === topic.id);
      const listed = trial.result.gapTopics.some((gap) => gap.topicId === topic.id);
      const missed = trial.start > target && !listed;
      if (!asked) {
        expect(trial.state.answers).toEqual(control.state.answers);
        expect(trial.result).toEqual(control.result);
      } else {
        expect(missed, topic.id).toBe(false);
      }
      if (topic.key) expect(asked, topic.id).toBe(true);
      if (process.env.GAP_COVERAGE) {
        console.log("coverage", JSON.stringify({
          level: level.name, target: topic.id, kind: topic.key ? "key" : index < firstKey ? "before" : "between",
          throughLevel: frontier > last, asked, listed, missed,
          control: control.result.start?.topicId ?? control.result.status, controlLength: control.questions,
          start: trial.result.start?.topicId ?? trial.result.status, length: trial.questions,
        }));
      }
    }
  }
});
