import { describe, expect, it } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "./rules";
import { Search, type Asking } from "./steps";
import type { Ladder } from "./types";

// Rule 4 of UNI-307 (a probe reuses a key topic's verdict) has no path through the public engine yet: step 3 only
// checks key topics of a level already probed. Later steps (A03-A05) may check a topic before its level is probed,
// so the Search is driven directly here.
const ladder: Ladder = [1, 2].map((n) => ({
  id: `lv${n}`,
  name: String(n),
  groups: ["a", "b", "c"].map((name) => ({
    id: `lv${n}.${name}`,
    topics: [1, 2, 3].map((t) => ({
      id: `lv${n}.${name}${t}`,
      key: t === 3,
      tested: true,
      buildsOn: [],
      questions: [],
    })),
  })),
}));

/** Runs `asking` to the end, answering each topic by `child`; returns the topics asked and the value. */
function drive<T>(asking: Asking<T>, child: (topicId: string) => boolean) {
  const asked: string[] = [];
  let step = asking.next();
  while (!step.done) {
    asked.push(step.value);
    step = asking.next(child(step.value));
  }
  return { asked, value: step.value };
}

describe("probe after key-topic checks", () => {
  it("uses a mastered verdict in place of asking that key topic", () => {
    const search = new Search(ladder, DEFAULT_PLACEMENT_RULES);
    for (const key of ["lv1.a3", "lv1.b3"]) expect(drive(search.check(key), () => true).value).toBe(true);
    expect(drive(search.probe(1), () => true)).toEqual({ asked: ["lv1.c3"], value: true });
  });

  it("fails the level with no fresh check when its one miss is a key topic already failed", () => {
    const search = new Search(ladder, DEFAULT_PLACEMENT_RULES);
    expect(drive(search.check("lv1.a3"), () => false)).toEqual({ asked: ["lv1.a3", "lv1.a3"], value: false });
    expect(drive(search.probe(1), () => true)).toEqual({ asked: ["lv1.b3", "lv1.c3"], value: false });
    expect(search.outcomes).toEqual([{ levelId: "lv1", passed: false, by: "probe" }]);
  });

  it("fails at the second miss when the first is a key topic already failed", () => {
    const search = new Search(ladder, DEFAULT_PLACEMENT_RULES);
    drive(search.check("lv1.a3"), () => false);
    expect(drive(search.probe(1), () => false)).toEqual({ asked: ["lv1.b3"], value: false });
  });

  it("still gives a fresh check when the one miss is a probe answer", () => {
    const search = new Search(ladder, DEFAULT_PLACEMENT_RULES);
    drive(search.check("lv1.a3"), () => true);
    const run = drive(search.probe(1), (topicId) => topicId !== "lv1.b3");
    expect(run.asked).toEqual(["lv1.b3", "lv1.c3", "lv1.b3", "lv1.b3"]);
    expect(run.value).toBe(false);
  });
});
