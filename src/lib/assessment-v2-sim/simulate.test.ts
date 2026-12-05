import { describe, expect, it } from "vitest";
import { buildsOn, inventedLadder, topicId } from "./ladder";
import { CLEAR_IN_ERROR, cellsFor, runCell, simSetup, takeTest } from "./simulate";

const setup = simSetup();

describe("invented ladder", () => {
  it("has 12 levels of 20 topics in groups of 7, 7 and 6, ending at the key topics 6, 13 and 19", () => {
    const ladder = inventedLadder();
    expect(ladder).toHaveLength(12);
    expect(ladder[4].groups.map((g) => g.topics.length)).toEqual([7, 7, 6]);
    expect(ladder[4].groups.flatMap((g) => g.topics).filter((t) => t.key).map((t) => t.id)).toEqual(["L5.t6", "L5.t13", "L5.t19"]);
  });

  it("links each topic to the same topic one level down and to the key topic of the group before", () => {
    expect(buildsOn(0)).toEqual([]);
    expect(buildsOn(10).map(topicId)).toEqual(["L1.t6"]);
    expect(buildsOn(43).map(topicId)).toEqual(["L2.t3", "L2.t19"]);
    expect(buildsOn(50).map(topicId)).toEqual(["L2.t10", "L3.t6"]);
    expect(buildsOn(59).map(topicId)).toEqual(["L2.t19", "L3.t13"]);
  });
});

describe("cells", () => {
  it("runs 23 band and type pairs (no ahead children in Grade 12) and the Clear-in-error check, for each seed", () => {
    const cells = cellsFor(20000, [1, 2, 3, 4, 5]);
    expect(cells).toHaveLength(5 * 24);
    expect(cells.filter((c) => c.seed === 1 && c.kind !== CLEAR_IN_ERROR)).toHaveLength(23);
    expect(cells.some((c) => c.band === "G12" && c.kind === "ahead-1-3")).toBe(false);
    expect(cells.filter((c) => c.kind === CLEAR_IN_ERROR).map((c) => [c.band, c.seed])).toEqual([1, 2, 3, 4, 5].map((s) => ["G12", s]));
    expect(cells.every((c) => c.children === 20000)).toBe(true);
  });

  it("gives the same counts for the same seed, whatever else ran before", () => {
    const cell = { band: "G3-7", kind: "behind-2-3", seed: 2, children: 60 } as const;
    const first = runCell(cell, setup);
    runCell({ ...cell, kind: "on-track" }, setup);
    expect(runCell(cell, setup)).toEqual(first);
    expect(runCell({ ...cell, seed: 3 }, setup)).not.toEqual(first);
  });

  it("counts every child once in the question counts", () => {
    const stats = runCell({ band: "G12", kind: CLEAR_IN_ERROR, seed: 1, children: 50 }, setup);
    expect(stats.questions.reduce((sum, n) => sum + n, 0)).toBe(50);
    expect(stats.errors).toBe(0);
  });
});

describe("a simulated test", () => {
  it("runs on the real engine and reads the start as a topic number", () => {
    const taken = takeTest(setup, 6, 1, (t) => t < 103);
    expect(taken.result.status).toBe("placed");
    expect(taken.start).toBe(103);
    expect(taken.questions).toBe(taken.asked.length);
  });

  it("reads a Clear as the top", () => {
    expect(takeTest(setup, 12, 1, () => true).start).toBe(240);
  });
});
