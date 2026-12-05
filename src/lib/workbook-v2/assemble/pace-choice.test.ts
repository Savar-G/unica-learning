import { describe, expect, it } from "vitest";
import { WORKBOOK_1_PACES } from "./level-config";
import { applyPaceChoice, choosePace, DAY_MINUTES_LIMIT, PACE_RANGES, type PaceChoice, type PaceRange } from "./pace-choice";

const pace = (base: number, choice: PaceChoice, range: PaceRange, minutesPerPage = 2, days = 10) => {
  const out = choosePace({ base, minutesPerPage, days, range, choice });
  if (!out.ok) throw new Error(out.problems.join("\n"));
  return out;
};

describe("pace choice for the next book", () => {
  it("keeps every Workbook 1 pace inside its level's range", () => {
    for (const { names, config } of WORKBOOK_1_PACES) {
      const range = PACE_RANGES.find((r) => names.every((n) => r.names.includes(n)))?.range;
      expect(range, names.join()).toBeDefined();
      expect(config.pagesPerDay).toBeGreaterThanOrEqual(range!.min);
      expect(config.pagesPerDay).toBeLessThanOrEqual(range!.max);
    }
  });

  it("starts Calc 1 and Calc 2 in the range of Levels 10 to 12", () => {
    const rangeOf = (name: string) => PACE_RANGES.find((r) => r.names.includes(name))?.range;
    expect(["12", "Calc 1", "Calc 2"].map(rangeOf)).toEqual([{ min: 4, max: 6 }, { min: 4, max: 6 }, { min: 4, max: 6 }]);
  });

  it("moves one whole sheet (2 pages a day) in the asked direction", () => {
    expect(pace(8, "more", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 10, outcome: "more", from: 8 });
    expect(pace(8, "fewer", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 6, outcome: "fewer" });
    expect(pace(8, "keep", { min: 6, max: 10 })).toMatchObject({ pagesPerDay: 8, outcome: "kept" });
  });

  it("honours both choices from the midpoint", () => {
    expect(pace(9, "more", { min: 8, max: 10 }).pagesPerDay).toBe(11);
    expect(pace(9, "fewer", { min: 8, max: 10 }).pagesPerDay).toBe(7);
  });

  it("shortens a day that takes 25 minutes or more, unless the parent asked for more pages", () => {
    const range = { min: 6, max: 10 };
    expect(pace(10, "keep", range, 2.5)).toMatchObject({ pagesPerDay: 8, outcome: "shortened", minutesPerDay: 20 });
    expect(pace(10, "keep", range, 2.4)).toMatchObject({ pagesPerDay: 10, outcome: "kept", minutesPerDay: 24 });
    expect(pace(10, "keep", range, 5)).toMatchObject({ pagesPerDay: 4, outcome: "shortened" });
    expect(pace(8, "more", range, 3).minutesPerDay).toBeGreaterThanOrEqual(DAY_MINUTES_LIMIT);
  });

  it("refuses a pace that is invalid, with every problem", () => {
    const bad = choosePace({ base: 1, minutesPerPage: 0, days: 0, range: { min: 3, max: 2 }, choice: "sideways" as PaceChoice });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems).toHaveLength(5);
  });

  it("gives a config at the new pace and leaves the rest of it alone", () => {
    const applied = applyPaceChoice({ pagesPerDay: 8, minutesPerPage: 3, masteryPercent: 80 }, { min: 6, max: 8 }, "fewer");
    expect(applied).toMatchObject({ ok: true, config: { pagesPerDay: 6, minutesPerPage: 3, masteryPercent: 80 }, pace: { outcome: "fewer", minutesPerDay: 18 } });
  });

});
