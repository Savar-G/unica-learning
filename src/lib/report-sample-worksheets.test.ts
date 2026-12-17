import { describe, expect, it } from "vitest";
import { REPORT_SAMPLE_WORKSHEETS, reportSampleWorksheets } from "./report-sample-worksheets";

const levels = Object.entries(REPORT_SAMPLE_WORKSHEETS);

describe("report sample worksheets", () => {
  it("has its own two pages for every level a report can start in", () => {
    expect(levels.map(([level]) => level)).toEqual(["2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    for (const [level, pages] of levels) expect(reportSampleWorksheets(level)).toBe(pages);
    expect(new Set(levels.flatMap(([, pages]) => pages.map(({ title }) => title))).size).toBe(levels.length * 2);
  });

  it("fills each page with different questions, none of them the worked example", () => {
    for (const [, pages] of levels) for (const { example, exercises } of pages) {
      // A stacked fraction makes a taller row, so five rows fill the page that nine plain ones do.
      const stacked = exercises.some((exercise) => /\w\/\w/.test(exercise));
      expect(exercises).toHaveLength(stacked ? 5 : 9);
      expect(new Set(exercises).size).toBe(exercises.length);
      expect(example).toMatch(/ = \S/);
      expect(exercises).not.toContain(example.split(" = ")[0]);
      // The page adds its own "=" and answer line.
      for (const exercise of exercises) expect(exercise).not.toContain("=");
    }
  });

  it("uses the nearest lower level's pages where a level has none, never another grade's by default", () => {
    for (const level of ["11", "12", "Calc 1", "Calc 2"]) expect(reportSampleWorksheets(level)).toBe(REPORT_SAMPLE_WORKSHEETS["10"]);
    for (const level of ["1", ""]) expect(reportSampleWorksheets(level)).toBe(REPORT_SAMPLE_WORKSHEETS["3"]);
  });
});
