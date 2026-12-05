import { describe, expect, it } from "vitest";
import { snapshotDayOf, snapshotDayProblem } from "@/lib/workbook-snapshot-day";

describe("the snapshot day (UNI-327)", () => {
  it.each([
    ["a 10-day book", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 7],
    ["a 7-day book", [1, 2, 3, 4, 5, 6, 7], 7],
    ["a 6-day book", [1, 2, 3, 4, 5, 6], 6],
    ["a 2-day book", [1, 2], 2],
    ["a 1-day book", [1], 1],
  ])("plans the next book from Day 7, or the last day of a shorter book: %s", (_name, days, snapshotDay) => {
    expect(snapshotDayOf(days)).toBe(snapshotDay);
    expect(snapshotDayProblem({ snapshotDay, days: days.map((day) => ({ day, pages: [day] })) })).toBeNull();
  });

  it.each([
    ["a short book that still names Day 7", 7, [1, 2]],
    ["a 10-day book that names its last day", 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ["a short book that names an earlier day", 1, [1, 2]],
    ["a book with no Day 7 but a Day 8", 7, [1, 2, 3, 4, 5, 6, 8]],
  ])("refuses the snapshot day of %s", (_name, snapshotDay, days) => {
    expect(snapshotDayProblem({ snapshotDay, days: days.map((day) => ({ day, pages: [day] })) })).toMatch(/snapshot day/);
  });
});
