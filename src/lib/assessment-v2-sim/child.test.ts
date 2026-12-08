import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BANDS, CHILD_TYPES, Random, TYPE_SHAPES, drawChild, rightChance, trueStart, type SimChild } from "./child";
import { TOP } from "./ladder";

const child = (frontier: number, slip = 0): SimChild => ({ grade: 6, frontier, slip });

describe("child model (placement_sim_v15)", () => {
  it.each([
    ["below the frontier, Levels 1-6", child(130), 0, 0.93],
    ["below the frontier, last topic of Level 6", child(130), 119, 0.93],
    ["below the frontier, first topic of Level 7", child(130), 120, 0.87],
    ["below the frontier, Level 7 and up", child(130), 129, 0.87],
    ["below the frontier with a slip", child(130, 0.03), 50, 0.9],
    ["below the frontier with a slip, Level 7", child(130, 0.03), 125, 0.84],
    ["at the frontier", child(130), 130, 0.55],
    ["two above the frontier", child(130), 132, 0.55],
    ["three above the frontier", child(130), 133, 0.1],
    ["far above the frontier", child(10), 239, 0.1],
  ])("right chance %s", (_name, who, t, chance) => {
    expect(rightChance(who, t)).toBeCloseTo(chance, 10);
  });

  it("the true start is the frontier, for every frontier and slip", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: TOP - 1 }), fc.constantFrom(0, 0.03), (frontier, slip) => {
        expect(trueStart((t) => rightChance(child(frontier, slip), t))).toBe(frontier);
      }),
    );
  });

  it("the true start is the top when no topic is below 75%", () => {
    expect(trueStart(() => 0.75)).toBe(TOP);
  });
});

describe("child types", () => {
  it("has the eight UNI-305 types with their level offsets, topics and slip", () => {
    expect(TYPE_SHAPES).toEqual({
      "on-track": { levels: [0, 0], topics: [0, 8], slip: 0 },
      "on-track-mid": { levels: [0, 0], topics: [8, 14], slip: 0 },
      "on-track-late": { levels: [0, 0], topics: [13, 19], slip: 0 },
      "behind-1": { levels: [-1, -1], topics: [0, 19], slip: 0 },
      "behind-2-3": { levels: [-3, -2], topics: [0, 19], slip: 0 },
      "behind-4+": { levels: [-6, -4], topics: [0, 19], slip: 0 },
      "ahead-1-3": { levels: [1, 3], topics: [0, 19], slip: 0 },
      "slip-prone": { levels: [-1, 0], topics: [0, 19], slip: 0.03 },
    });
    expect(CHILD_TYPES).toEqual(Object.keys(TYPE_SHAPES));
    expect(BANDS).toEqual({ "G3-7": [3, 7], "G8-12": [8, 12], G12: [12, 12] });
  });

  it("draws a grade in the band and a frontier on the ladder, in the type's level and topic ranges", () => {
    fc.assert(
      fc.property(fc.constantFrom(...CHILD_TYPES), fc.constantFrom("G3-7", "G8-12"), fc.integer(), (type, band, seed) => {
        const drawn = drawChild(type, band, new Random(seed));
        const shape = TYPE_SHAPES[type];
        const [low, high] = BANDS[band];
        expect(drawn.grade).toBeGreaterThanOrEqual(low);
        expect(drawn.grade).toBeLessThanOrEqual(high);
        expect(drawn.frontier).toBeGreaterThanOrEqual(0);
        expect(drawn.frontier).toBeLessThan(TOP);
        const offset = Math.floor(drawn.frontier / 20) - (drawn.grade - 1);
        expect(offset).toBeGreaterThanOrEqual(shape.levels[0]);
        expect(offset).toBeLessThanOrEqual(shape.levels[1]);
        expect(drawn.frontier % 20).toBeGreaterThanOrEqual(shape.topics[0]);
        expect(drawn.frontier % 20).toBeLessThanOrEqual(shape.topics[1]);
        expect(drawn.slip).toBe(shape.slip);
      }),
    );
  });

  it("redraws a child off the ladder instead of clipping it", () => {
    // Grades 3 and 4 have no level 4 or more below them; Grade 5 has one (Level 1).
    const frontiers = Array.from({ length: 300 }, (_, i) => drawChild("behind-4+", "G3-7", new Random(i)));
    expect(frontiers.every((c) => c.grade >= 5)).toBe(true);
    expect(new Set(frontiers.map((c) => c.grade))).toEqual(new Set([5, 6, 7]));
  });

  it("refuses a type no grade of the band can hold: ahead of Grade 12 is off a 12-level ladder", () => {
    expect(() => drawChild("ahead-1-3", "G12", new Random(1))).toThrow(/off the ladder/);
  });
});

describe("seeded random numbers", () => {
  it("gives the same numbers for the same seed, and others for another seed", () => {
    const draw = (seed: number) => Array.from({ length: 5 }, ((r) => () => r.next())(new Random(seed)));
    expect(draw(7)).toEqual(draw(7));
    expect(draw(7)).not.toEqual(draw(8));
  });

  it("draws in [0, 1), and whole numbers in [low, high] with every value reached", () => {
    const r = new Random(42);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const u = r.next();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      seen.add(r.int(1, 3));
    }
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  it("a stream named by seed and label does not depend on the order streams are made", () => {
    const a = Random.stream(3, "G3-7/on-track").next();
    Random.stream(3, "G8-12/behind-1").next();
    expect(Random.stream(3, "G3-7/on-track").next()).toBe(a);
    expect(Random.stream(4, "G3-7/on-track").next()).not.toBe(a);
  });
});
