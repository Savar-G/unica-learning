import { describe, expect, it } from "vitest";
import { lowerBookWords, lowerRunWords, lowerWorkbookWords } from "./lower-book";
import { lowerPlacement, lowerPlacementProblem, newestLower, lowerStart, otherStartProblem } from "./lower-placement";
import { FROZEN_LEVELS, lowerTablesClient, testOf, type LowerTables } from "./lower-placement.fixture";

// UNI-383: the one answer to "is this child's latest finished test below the levels sold?", over made-up rows.
const CHILD = "child-1";
const world = (attempts: Record<string, unknown>[], over: Partial<LowerTables> = {}) =>
  lowerTablesClient({ ...over, tables: { assessment_v2_attempts: attempts, bank_levels: FROZEN_LEVELS, ...over.tables } });
const LEVEL_2 = { levelId: "level-2", levelName: "2", live: false };

describe("the latest finished test", () => {
  it("is none for a child with no finished test, and for a start in Level 3 or above", async () => {
    expect(await lowerPlacement(world([]), CHILD)).toBeNull();
    for (const start of ["3-1", "3-20", "4-1", "10-3", "Calc 1-2"]) expect(await lowerPlacement(world([testOf(CHILD, start, "2026-12-01")]), CHILD), start).toBeNull();
    expect(await lowerPlacement(world([testOf(CHILD, null, "2026-12-01")]), CHILD)).toBeNull();
  });

  it("is the placed level for a start in Level 2 or below, and says whether its workbooks are live", async () => {
    expect(await lowerPlacement(world([testOf(CHILD, "2-7", "2026-12-01")]), CHILD)).toEqual(LEVEL_2);
    expect(await lowerPlacement(world([testOf(CHILD, "1-3", "2026-12-01")]), CHILD)).toEqual({ levelId: "level-1", levelName: "1", live: false });
    const live = world([testOf(CHILD, "2-7", "2026-12-01")], { tables: { bank_levels: [{ id: "level-2", status: "live" }] } });
    expect(await lowerPlacement(live, CHILD)).toEqual({ ...LEVEL_2, live: true });
  });

  it("goes by the latest one, in both directions, whatever order the rows come in", async () => {
    const before = testOf(CHILD, "3-4", "2026-11-01"), lower = testOf(CHILD, "2-7", "2026-12-01"), after = testOf(CHILD, "3-1", "2026-12-10");
    expect(await lowerPlacement(world([lower, before]), CHILD)).toEqual(LEVEL_2);
    expect(await lowerPlacement(world([before, lower]), CHILD)).toEqual(LEVEL_2);
    expect(await lowerPlacement(world([after, before, lower]), CHILD)).toBeNull();
  });

  it("names the test it comes from for an older report", async () => {
    const rows = world([testOf(CHILD, "3-4", "2026-11-01"), testOf(CHILD, "2-7", "2026-12-01")]);
    expect(await newestLower(rows, CHILD)).toEqual({ ...LEVEL_2, attemptId: "attempt-2-7-2026-12-01" });
    expect(await newestLower(world([testOf(CHILD, "3-4", "2026-12-01")]), CHILD)).toBeNull();
  });

  it("is not changed by an open or abandoned test", async () => {
    const open = testOf(CHILD, null, null, { id: "open", status: "in_progress", result: null });
    const abandoned = testOf(CHILD, "3-9", "2026-12-20", { id: "gone", status: "abandoned" });
    expect(await lowerPlacement(world([open, abandoned, testOf(CHILD, "2-7", "2026-12-01")]), CHILD)).toEqual(LEVEL_2);
    expect(await lowerPlacement(world([open, abandoned, testOf(CHILD, "3-2", "2026-12-01")]), CHILD)).toBeNull();
  });

  it("never reads another child's test", async () => {
    expect(await lowerPlacement(world([testOf("child-2", "2-7", "2026-12-01")]), CHILD)).toBeNull();
  });
});

describe("a read that fails", () => {
  it.each(["assessment_v2_attempts", "bank_levels"])("throws when %s cannot be read, so no caller sells", async (table) => {
    await expect(lowerPlacement(world([testOf(CHILD, "2-7", "2026-12-01")], { fail: [table] }), CHILD)).rejects.toThrow("lower placement");
  });
  it.each([null, "placed", {}, { status: "odd", start: null }, { status: "placed", start: "2-7" }, { status: "placed", start: { levelId: "level-2" } },
    { status: "placed", start: null }, { status: "early-sign" }, { status: "placed", start: { levelId: "level-2", topicId: "topic 7" } }])("throws on a stored result it cannot read: %j", async (result) => {
    await expect(lowerPlacement(world([testOf(CHILD, "2-7", "2026-12-01", { result })]), CHILD)).rejects.toThrow("cannot be read");
  });
});

it("says the reason in plain words for staff", () => {
  expect(lowerPlacementProblem(LEVEL_2)).toBe("This child was placed in Level 2. Level 2 workbooks aren't ready yet.");
  expect(lowerPlacementProblem({ ...LEVEL_2, live: true })).toBe("This child was placed in Level 2. The older workbook maker can't make Level 2 workbooks.");
  expect(otherStartProblem(LEVEL_2)).toBe("This child was placed in Level 2, but their saved start is in another level. Check the start before making a workbook.");
  expect(lowerStart({ status: "clear", start: { levelId: "level-2", topicId: "2-1" } })).toBeNull();
});

describe("a book drafted before the child was placed lower", () => {
  const placed = (over: Partial<LowerTables> = {}) => world([testOf(CHILD, "2-7", "2026-12-01")], over);
  const book = { childId: CHILD, levels: [3] };

  it("asks for the placed level until exactly those words are typed", async () => {
    for (const typed of [undefined, null, "", "yes", true, 2, "Level 3", "Level 2 please", ["Level 2"]]) expect(await lowerBookWords(placed(), book, typed), String(typed)).toBe("Level 2");
    for (const typed of ["Level 2", " level 2 "]) expect(await lowerBookWords(placed(), book, typed)).toBeNull();
  });

  it("asks nothing when the latest finished test is Level 3 or above, or the book is in a lower level", async () => {
    const back = world([testOf(CHILD, "2-7", "2026-12-01"), testOf(CHILD, "3-1", "2026-12-09")]);
    expect(await lowerBookWords(back, book, undefined)).toBeNull();
    expect(await lowerBookWords(placed(), { childId: CHILD, levels: [2] }, undefined)).toBeNull();
    expect(await lowerBookWords(placed(), { childId: CHILD, levels: [] }, undefined)).toBe("Level 2");
  });

  it("finds the child of a stored workbook and of an older run", async () => {
    const tables = { workbooks: [{ id: "book-1", child_id: CHILD, levels: [3] }], workbook_runs: [{ id: "run-1", child_id: CHILD }] };
    expect(await lowerWorkbookWords(placed({ tables }), "book-1", undefined)).toBe("Level 2");
    expect(await lowerWorkbookWords(placed({ tables }), "unknown", undefined)).toBeNull();
    expect(await lowerRunWords(placed({ tables }), "run-1", undefined)).toBe("Level 2");
    await expect(lowerWorkbookWords(placed({ tables, fail: ["workbooks"] }), "book-1", "Level 2")).rejects.toThrow();
    await expect(lowerRunWords(placed({ tables, fail: ["workbook_runs"] }), "run-1", "Level 2")).rejects.toThrow();
    await expect(lowerRunWords(placed({ tables, fail: ["assessment_v2_attempts"] }), "run-1", "Level 2")).rejects.toThrow();
  });
});
