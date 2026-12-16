import { describe, expect, it, vi } from "vitest";
import { levelFivePageMeasurements } from "@/lib/workbook-v2/checks/level-five-pages";
import { levelFiveRepeatsSnapshot, MIXED_DIVISION, REPEATED_OPENERS } from "@/lib/workbook-v2/testing/level-five-repeats";
import { memoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import type { MarkSource } from "@/lib/workbook-v2-results/types";
import { makeBook, type ChildBook, type MakeBookDeps } from "./make-book";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { CHILD, PARENT, STORE_OPTIONS, deps, drawnPages } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

type Mark = Awaited<ReturnType<MarkSource["marks"]>>[number];

/** A made-up child's first two Level 5 books, made the way the app makes them, with these sheets of Workbook 1 all wrong. */
async function secondBook(missed: readonly string[]) {
  const store = memoryPublishStore({ ...STORE_OPTIONS, numbers: {} }), files = memoryFiles(), results = memoryBookStore();
  results.tables.children.set(CHILD, PARENT);
  const books: ChildBook[] = [], marks: Mark[] = [];
  let version = 0;
  const next = async (seed: string) => {
    const source: MakeBookDeps["source"] = {
      levels: async () => [{ levelId: "invented-level-5", startSheetId: null, levelTestState: "not-due", pagesRequest: "same" }],
      interests: async () => [], books: async () => structuredClone(books),
      snapshot: async () => ({ ok: true, snapshot: levelFiveRepeatsSnapshot() as unknown as Record<string, unknown> }),
      results, resultsCurrent: async () => true, placement: async () => ({ status: "v1" }),
    };
    drawnPages.length = 0;
    const made = await makeBook({
      enabled: true, job: deps(store, files, { seed }), source, report: () => {}, notices: { scanCoverage: async () => "noted" },
      policy: { levelConfig: () => ({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90, days: 2 }) },
    }, CHILD);
    if (made.status !== "published") throw new Error(JSON.stringify({ made, reserved: store.tables.allocations.length }));
    return store.tables.books.at(-1)!.payload;
  };

  const { workbook, sheets, itemAnswers } = await next("a");
  const { id: workbookId, printedRevision } = workbook;
  books.push({ workbookId, number: 1, status: "shipped" });
  results.tables.books.set(CHILD, [{ workbookId, parentId: PARENT, number: 1, printedRevision, levels: [5] }]);
  results.tables.sheets.set(CHILD, sheets.map(s => ({ workbookId, sheetId: s.sheetId, attempt: s.attempt, frontPage: s.frontPageNumber, backPage: s.backPageNumber, reason: "new" as const })));
  results.tables.items.set(CHILD, itemAnswers.map(i => ({ workbookId, printedRevision, pageId: `p${i.pageNumber}`, itemId: i.itemId, sheetId: i.sheetId, attempt: i.attempt, shape: i.shape })));
  results.tables.receipts.set(CHILD, sheets.flatMap(s => [s.frontPageNumber, s.backPageNumber]).map(pageNumber => ({ workbookId, pageNumber })));
  for (const i of itemAnswers) marks.push({ workbookId, printedRevision, itemId: i.itemId, firstTry: missed.includes(i.sheetId) ? "wrong" : "right" } as Mark);
  version = 1;
  await rebuildSheetResults({ books: results, marks: { version: async () => version, marks: async () => marks } }, CHILD);
  const payload = await next("b");
  return { payload, pages: structuredClone(drawnPages), first: sheets.map(s => s.sheetId) };
}

describe("Level 5 Workbook 2 after missed sheets", () => {
  it.each(REPEATED_OPENERS)("opens with the repeated %s under a Solution", async (sheetId) => {
    const { payload, pages, first } = await secondBook([sheetId]);
    expect(first).toContain(sheetId);
    expect(payload.workbook.number).toBe(2);
    expect(payload.sheets[0]).toMatchObject({ sheetId, attempt: 2 });
    expect(levelFivePageMeasurements(pages.find(page => page.sheetId === sheetId && page.side === "front")!).solution).toBe(true);
  }, 60_000);

  it("gives the repeats of each topic one Solution when two topics come back", async () => {
    const missed = ["five-divide", "five-long-division", "five-rewrite-pair", "five-fraction-stories"];
    const { payload, pages } = await secondBook(missed);
    expect(payload.sheets.slice(0, 4).map(s => s.sheetId)).toEqual(missed);
    const solved = (sheetId: string) => levelFivePageMeasurements(pages.find(page => page.sheetId === sheetId && page.side === "front")!).solution;
    expect(missed.map(solved)).toEqual([true, false, true, false]);
  }, 60_000);

  it("refuses a mixed division page that would open its topic, and reserves no book", async () => {
    await expect(secondBook([MIXED_DIVISION])).rejects.toThrow('"problems":["Page 3: the topic opener needs a worked Solution."]},"reserved":1}');
    // The one reserved book is Workbook 1. After another repeat of its topic the same page prints.
    const { payload } = await secondBook(["five-divide", MIXED_DIVISION]);
    expect(payload.sheets.slice(0, 2).map(s => s.sheetId)).toEqual(["five-divide", MIXED_DIVISION]);
  }, 60_000);
});
