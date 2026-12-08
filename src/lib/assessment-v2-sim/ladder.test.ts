import { describe, expect, it } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import { Random, drawChild, levelsOf, rightChance, scaledTopics, trueStart } from "./child";
import { fixedSequenceFailures, fuzzFailures } from "./checks";
import { INVENTED, LEVELS, SimLadder, TOP, buildsOn, launchLadder, topicId } from "./ladder";
import { REAL_LADDER } from "./real-ladder";
import { realLevel } from "./real-ladder.fixtures";
import { runCell, simSetup, takeTest } from "./simulate";

/** Levels 3 to 6 frozen: 18, 20, 22 and 24 topics, with untested topics and links across and inside the levels. */
const overlay = new SimLadder({
  version: 1,
  levels: [
    realLevel("3", { topics: 18, keys: [6, 12, 18], untested: [2, 17], links: { 4: ["3-1"], 8: ["3-6", "2-20"] } }),
    realLevel("4", { topics: 20, keys: [7, 13, 20], untested: [20 - 1], links: { 1: ["3-18"], 8: ["4-7", "3-12"] } }),
    realLevel("5", { topics: 22, keys: [7, 15, 22], untested: [3, 4, 5], links: { 6: ["5-2"], 16: ["4-16", "5-15"] } }),
    realLevel("6", { topics: 24, keys: [8, 16, 24], untested: [24 - 1, 24 - 2], links: { 1: ["5-22"] } }),
  ],
});
const topicsOf = (sim: SimLadder, name: string) => sim.ladder[Number(name) - 1].groups.flatMap((g) => g.topics);

describe("the invented ladder (no level frozen)", () => {
  it("is the UNI-305 prototype's ladder: 12 levels of 20 topics, key topics 6, 13 and 19, the prototype's links", () => {
    expect(INVENTED.top).toBe(TOP);
    expect(INVENTED.realLevels).toEqual([]);
    for (let t = 0; t < TOP; t++) {
      const topic = INVENTED.ladder[INVENTED.levelOf(t)].groups.flatMap((g) => g.topics)[t % 20];
      expect(topic.id).toBe(topicId(t));
      expect(topic.buildsOn).toEqual(buildsOn(t).map(topicId));
      expect(topic.tested).toBe(true);
    }
    expect(INVENTED.sources.every((s) => !s.real && s.topics === 20 && s.keyTopics.join() === "7,14,20" && s.droppedLinks === 0)).toBe(true);
  });

  it("is the launch ladder while real-ladder.json has no level", () => {
    if (REAL_LADDER.levels.length > 0) return;
    expect(launchLadder().ladder).toEqual(INVENTED.ladder);
  });
});

describe("real structure overlaid on the invented ladder", () => {
  it("puts each frozen level's groups, codes and tested flags in its place, and keeps the other levels invented", () => {
    expect(overlay.realLevels).toEqual(["3", "4", "5", "6"]);
    expect(overlay.top).toBe(8 * 20 + 18 + 20 + 22 + 24);
    expect(overlay.ladder.map((level) => level.name)).toEqual(Array.from({ length: LEVELS }, (_, i) => String(i + 1)));
    const five = overlay.ladder[4];
    expect(five.groups.map((g) => g.topics.length)).toEqual([7, 8, 7]);
    expect(five.groups.flatMap((g) => g.topics).filter((t) => t.key).map((t) => t.id)).toEqual(["5-7", "5-15", "5-22"]);
    expect(topicsOf(overlay, "5").filter((t) => !t.tested).map((t) => t.id)).toEqual(["5-3", "5-4", "5-5"]);
    expect(topicsOf(overlay, "2").map((t) => t.id)).toEqual(Array.from({ length: 20 }, (_, i) => `L2.t${i}`));
    expect(topicsOf(overlay, "7")[0].id).toBe("L7.t0");
    expect(overlay.first(2)).toBe(40);
    expect(overlay.first(3)).toBe(58);
    expect(overlay.topicsIn(5)).toBe(24);
    expect(overlay.levelOf(57)).toBe(2);
    expect(overlay.levelOf(58)).toBe(3);
    expect(overlay.topicIndex("4-1")).toBe(58);
    expect(overlay.isKey(overlay.topicIndex("6-8"))).toBe(true);
    expect(() => overlay.topicIndex("L3.t0")).toThrow(/not on the simulation ladder/);
  });

  it("gives a tested topic one question more than the ceiling allows, and an untested topic none", () => {
    const [untested, key, other] = ["5-3", "5-7", "5-6"].map((id) => topicsOf(overlay, "5").find((t) => t.id === id)!);
    expect(untested.questions).toEqual([]);
    expect(key.questions).toHaveLength(16);
    expect(other.questions).toHaveLength(9);
  });

  it("keeps the real builds-on links between frozen levels and leaves out links to a level that is still invented", () => {
    const link = (id: string) => overlay.ladder.flatMap((l) => l.groups.flatMap((g) => g.topics)).find((t) => t.id === id)!.buildsOn;
    expect(link("3-8")).toEqual(["3-6"]);
    expect(link("4-1")).toEqual(["3-18"]);
    expect(link("5-16")).toEqual(["4-16", "5-15"]);
    expect(overlay.sources[2]).toMatchObject({ name: "3", real: true, topics: 18, keyTopics: [6, 12, 18], tested: 16, links: 2, droppedLinks: 1 });
  });

  it("links an invented level above a frozen one to it: the same place, walked down past untested topics, and its last key topic", () => {
    const seven = topicsOf(overlay, "7");
    expect(seven[0].buildsOn).toEqual(["6-1", "6-24"]);
    expect(seven[19].buildsOn).toEqual(["6-20", "L7.t13"]);
    // An untested topic is never a link: the same-place link walks down to the nearest tested topic.
    const tall = new SimLadder({ version: 1, levels: [realLevel("6", { topics: 24, keys: [8, 16, 24], untested: [18, 19, 20] })] });
    expect(topicsOf(tall, "7")[18].buildsOn).toEqual(["6-17", "L7.t13"]);
    // A level below the frozen ones keeps its invented links.
    expect(topicsOf(overlay, "2")[7].buildsOn).toEqual(["L1.t7", "L2.t6"]);
  });

  it("runs on the real engine: no ceiling broken, no test that throws, no broken rule", () => {
    const setup = simSetup(DEFAULT_PLACEMENT_RULES, overlay);
    for (const kind of ["on-track", "behind-2-3", "ahead-1-3", "slip-prone"] as const) {
      const stats = runCell({ band: "G3-7", kind, seed: 3, children: 60 }, setup);
      expect(stats.errors, stats.firstError).toBe(0);
      expect(stats.overCeiling).toBe(0);
    }
    expect(fuzzFailures(setup, 40, 11)).toEqual([]);
    const taken = takeTest(setup, 5, 1, (t) => t < overlay.topicIndex("5-10"));
    expect(taken.result.status).toBe("placed");
    expect(taken.result.start?.topicId).toMatch(/^5-/);
  });

  it("keeps the fixed answer sequences on the invented ladder, where they are pinned", () => {
    expect(() => fixedSequenceFailures(simSetup(DEFAULT_PLACEMENT_RULES, overlay))).toThrow(/pinned on the invented ladder/);
  });
});

describe("children on a ladder with real levels", () => {
  it("scales a type's topic range to the level's topic count, and keeps it on a level of 20", () => {
    expect(scaledTopics([0, 8], 20)).toEqual([0, 8]);
    expect(scaledTopics([13, 19], 20)).toEqual([13, 19]);
    expect(scaledTopics([0, 19], 24)).toEqual([0, 23]);
    expect(scaledTopics([13, 19], 24)).toEqual([15, 23]);
    expect(scaledTopics([0, 8], 18)).toEqual([0, 7]);
    expect(scaledTopics([8, 14], 2)).toEqual([0, 0]);
  });

  it("draws the same children as before on the invented ladder", () => {
    for (let seed = 0; seed < 200; seed++) {
      expect(drawChild("behind-1", "G3-7", new Random(seed), INVENTED)).toEqual(drawChild("behind-1", "G3-7", new Random(seed)));
    }
  });

  it("draws frontiers inside the drawn level, with the mastered chance of the level the topic is on", () => {
    for (let seed = 0; seed < 300; seed++) {
      const child = drawChild("on-track-late", "G3-7", new Random(seed), overlay);
      const level = overlay.levelOf(child.frontier);
      expect(level).toBe(child.grade - 1);
      const [low, high] = scaledTopics([13, 19], overlay.topicsIn(level));
      expect(child.frontier - overlay.first(level)).toBeGreaterThanOrEqual(low);
      expect(child.frontier - overlay.first(level)).toBeLessThanOrEqual(high);
      expect(trueStart((t) => rightChance(child, t, overlay), overlay.top)).toBe(child.frontier);
    }
    const sharp = { grade: 8, frontier: overlay.top - 1, slip: 0 };
    expect(rightChance(sharp, overlay.first(6) - 1, overlay)).toBeCloseTo(0.93, 10);
    expect(rightChance(sharp, overlay.first(6), overlay)).toBeCloseTo(0.87, 10);
  });

  it("names the levels a type's children are on: behind-1 in Grades 3-7 is on Levels 2 to 6", () => {
    expect(levelsOf("behind-1", "G3-7")).toEqual([2, 6]);
    expect(levelsOf("behind-4+", "G3-7")).toEqual([1, 3]);
    expect(levelsOf("ahead-1-3", "G8-12")).toEqual([9, 12]);
    expect(levelsOf("on-track", "G12")).toEqual([12, 12]);
  });
});
