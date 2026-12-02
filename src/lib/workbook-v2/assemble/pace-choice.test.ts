import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { WORKBOOK_1_PACES } from "./level-config";
import { applyPaceChoice, bookPagesPerDayCap, choosePace, DAY_MINUTES_LIMIT, PACE_CHOICES, PACE_RANGES, type PaceChoice, type PaceRange } from "./pace-choice";

const pace = (base: number, choice: PaceChoice, range: PaceRange, minutesPerPage = 2, days = 10) => {
  const out = choosePace({ base, minutesPerPage, days, range, choice });
  if (!out.ok) throw new Error(out.problems.join("\n"));
  return out;
};
const ranges = fc.integer({ min: 1, max: 6 }).chain((min) => fc.integer({ min, max: 6 }).map((max): PaceRange => ({ min: min * 2, max: max * 2 })));

describe("pace choice for the next book", () => {
  it("keeps every Workbook 1 pace inside its level's range and under 25 minutes", () => {
    for (const { names, config } of WORKBOOK_1_PACES) {
      const range = PACE_RANGES.find((r) => names.every((n) => r.names.includes(n)))?.range;
      expect(range, names.join()).toBeDefined();
      expect(config.pagesPerDay).toBeGreaterThanOrEqual(range!.min);
      expect(config.pagesPerDay).toBeLessThanOrEqual(range!.max);
      expect(config.pagesPerDay * config.minutesPerPage).toBeLessThan(DAY_MINUTES_LIMIT);
    }
  });

  it("moves one whole sheet (2 pages a day) in the asked direction", () => {
    expect(pace(8, "more", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 10, outcome: "more", from: 8 });
    expect(pace(8, "fewer", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 6, outcome: "fewer" });
    expect(pace(8, "keep", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 8, outcome: "kept" });
  });

  it("stays at the edge of the level's range and says so", () => {
    expect(pace(10, "more", { min: 8, max: 10 })).toMatchObject({ pagesPerDay: 10, outcome: "at-most" });
    expect(pace(4, "fewer", { min: 4, max: 6 })).toMatchObject({ pagesPerDay: 4, outcome: "at-least" });
  });

  it("keeps a book within 120 pages with its cover, whatever the range says", () => {
    expect(bookPagesPerDayCap(10)).toBe(10);
    expect(bookPagesPerDayCap(12)).toBe(8);
    expect(pace(10, "more", { min: 8, max: 20 })).toMatchObject({ pagesPerDay: 10, outcome: "at-most" });
    expect(pace(8, "more", { min: 6, max: 20 }, 2, 12)).toMatchObject({ pagesPerDay: 8, outcome: "at-most" });
    expect(choosePace({ base: 8, minutesPerPage: 2, days: 40, range: { min: 6, max: 10 }, choice: "keep" })).toMatchObject({ ok: false });
  });

  it("shortens a day that takes 25 minutes or more, unless the parent asked for more pages", () => {
    const range = { min: 6, max: 10 };
    expect(pace(10, "keep", range, 2.5)).toMatchObject({ pagesPerDay: 8, outcome: "shortened", minutesPerDay: 20 });
    expect(pace(10, "keep", range, 2.4)).toMatchObject({ pagesPerDay: 10, outcome: "kept", minutesPerDay: 24 });
    expect(pace(10, "keep", range, 5)).toMatchObject({ pagesPerDay: 6, outcome: "shortened" });
    expect(pace(8, "more", range, 3).minutesPerDay).toBeGreaterThanOrEqual(DAY_MINUTES_LIMIT);
  });

  it("refuses a pace that is not whole sheets, with every problem", () => {
    const bad = choosePace({ base: 9, minutesPerPage: 0, days: 0, range: { min: 3, max: 2 }, choice: "sideways" as PaceChoice });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems).toHaveLength(5);
  });

  it("gives a config at the new pace and leaves the rest of it alone", () => {
    const applied = applyPaceChoice({ pagesPerDay: 8, minutesPerPage: 3, masteryPercent: 80 }, { min: 6, max: 8 }, "fewer");
    expect(applied).toMatchObject({ ok: true, config: { pagesPerDay: 6, minutesPerPage: 3, masteryPercent: 80 }, pace: { outcome: "fewer", minutesPerDay: 18 } });
  });

  it("always gives an even pace in the range and the page limit, at most one sheet from the base", () => {
    fc.assert(fc.property(ranges, fc.constantFrom(...PACE_CHOICES), fc.double({ min: 0.5, max: 8, noNaN: true }), fc.integer({ min: 5, max: 14 }), fc.nat(), (range, choice, minutes, days, pick) => {
      const base = range.min + 2 * (pick % ((range.max - range.min) / 2 + 1));
      const out = choosePace({ base, minutesPerPage: minutes, days, range, choice });
      if (!out.ok) return; // a book of this many days cannot hold the range's least pace
      const start = Math.min(base, bookPagesPerDayCap(days)); // a base over the page limit is cut to it first
      expect(out.pagesPerDay % 2).toBe(0);
      expect(out.pagesPerDay).toBeGreaterThanOrEqual(range.min);
      expect(out.pagesPerDay).toBeLessThanOrEqual(Math.min(range.max, bookPagesPerDayCap(days)));
      expect(4 + out.pagesPerDay * days).toBeLessThanOrEqual(120);
      expect(Math.abs(out.pagesPerDay - start)).toBeLessThanOrEqual(choice === "keep" ? start - range.min : 2);
      if (choice === "more") expect(out.pagesPerDay).toBeGreaterThanOrEqual(start);
      if (choice === "fewer") expect(out.pagesPerDay).toBeLessThanOrEqual(start);
      if (choice === "keep") {
        expect(out.pagesPerDay).toBeLessThanOrEqual(start);
        if (out.pagesPerDay > range.min) expect(out.minutesPerDay).toBeLessThan(DAY_MINUTES_LIMIT);
      }
    }));
  });
});
