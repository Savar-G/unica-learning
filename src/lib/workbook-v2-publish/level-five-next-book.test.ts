import { describe, expect, it, vi } from "vitest";
import { levelFivePageMeasurements } from "@/lib/workbook-v2/checks/level-five-pages";
import { levelFiveRepeatsSnapshot, levelFiveStoriesSnapshot, BARE_SUMS, REPEATED_OPENERS, STORY_THINGS, storySheetOf } from "@/lib/workbook-v2/testing/level-five-repeats";
import type { PageModel } from "@/lib/workbook-v2/contract";
import { memoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import type { MarkSource } from "@/lib/workbook-v2-results/types";
import { makeBook, type ChildBook, type MakeBookDeps } from "./make-book";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { CHILD, PARENT, STORE_OPTIONS, deps, drawnPages } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

type Mark = Awaited<ReturnType<MarkSource["marks"]>>[number];

type Snapshot = ReturnType<typeof levelFiveRepeatsSnapshot> | ReturnType<typeof levelFiveStoriesSnapshot>;
interface FirstBook {
  snapshot?: Snapshot;
  /** The first sheet of Workbook 1. */
  start?: string;
  /** The sheets of each book. The planner rounds an odd number up. */
  length?: number;
  /** The mark of a question of a missed sheet, from its place on the sheet. Without one, every question is wrong. */
  mark?: (place: number) => Mark["firstTry"];
  /** The pages of Workbook 1 that the family sent no photo of. */
  unscanned?: (sheetId: string, side: "front" | "back") => boolean;
}

/** A made-up child's first two Level 5 books, made the way the app makes them, after these sheets of Workbook 1 went wrong. */
async function makeBooks(missed: readonly string[], { snapshot = levelFiveRepeatsSnapshot(), start, length = 11, mark = () => "wrong", unscanned = () => false }: FirstBook = {}) {
  const store = memoryPublishStore({ ...STORE_OPTIONS, numbers: {} }), files = memoryFiles(), results = memoryBookStore();
  results.tables.children.set(CHILD, PARENT);
  const books: ChildBook[] = [], marks: Mark[] = [];
  let version = 0;
  const next = (seed: string) => {
    const source: MakeBookDeps["source"] = {
      levels: async () => [{ levelId: "invented-level-5", startSheetId: start ?? null, levelTestState: "not-due", pagesRequest: "same" }],
      interests: async () => [], books: async () => structuredClone(books),
      snapshot: async () => ({ ok: true, snapshot: structuredClone(snapshot) as unknown as Record<string, unknown> }),
      results, resultsCurrent: async () => true, placement: async () => ({ status: "v1" }),
    };
    drawnPages.length = 0;
    return makeBook({
      enabled: true, job: deps(store, files, { seed }), source, report: () => {}, notices: { scanCoverage: async () => "noted" },
      policy: { levelConfig: () => ({ pagesPerDay: length, minutesPerPage: 2, masteryPercent: 90, days: 2 }) },
    }, CHILD);
  };

  const made = await next("a");
  if (made.status !== "published") throw new Error(JSON.stringify(made));
  const { workbook, sheets, itemAnswers } = store.tables.books[0].payload, firstPages = structuredClone(drawnPages);
  const { id: workbookId, printedRevision } = workbook;
  books.push({ workbookId, number: 1, status: "shipped" });
  results.tables.books.set(CHILD, [{ workbookId, parentId: PARENT, number: 1, printedRevision, levels: [5] }]);
  results.tables.sheets.set(CHILD, sheets.map(s => ({ workbookId, sheetId: s.sheetId, attempt: s.attempt, frontPage: s.frontPageNumber, backPage: s.backPageNumber, reason: "new" as const })));
  results.tables.items.set(CHILD, itemAnswers.map(i => ({ workbookId, printedRevision, pageId: `p${i.pageNumber}`, itemId: i.itemId, sheetId: i.sheetId, attempt: i.attempt, shape: i.shape })));
  results.tables.receipts.set(CHILD, sheets.flatMap(s => [...(unscanned(s.sheetId, "front") ? [] : [s.frontPageNumber]), ...(unscanned(s.sheetId, "back") ? [] : [s.backPageNumber])]).map(pageNumber => ({ workbookId, pageNumber })));
  for (const i of itemAnswers) {
    const place = itemAnswers.filter(({ sheetId }) => sheetId === i.sheetId).indexOf(i);
    if (!unscanned(i.sheetId, i.itemId.includes("/front/") ? "front" : "back")) marks.push({ workbookId, printedRevision, itemId: i.itemId, firstTry: missed.includes(i.sheetId) ? mark(place) : "right" } as Mark);
  }
  version = 1;
  await rebuildSheetResults({ books: results, marks: { version: async () => version, marks: async () => marks } }, CHILD);
  const second = await next("b");
  return { second, store, first: sheets.map(s => s.sheetId), firstPages, pages: structuredClone(drawnPages) };
}

async function secondBook(missed: readonly string[], setup?: FirstBook) {
  const made = await makeBooks(missed, setup);
  if (made.second.status !== "published") throw new Error(JSON.stringify(made.second));
  return { ...made, payload: made.store.tables.books[1].payload };
}
/** The printed Solution of the first page of this sheet, as its lines of text. */
const solutionOf = (pages: readonly PageModel[], sheetId: string) => pages.findLast(page => page.sheetId === sheetId && page.side === "front")!
  .regions.filter(({ role }) => role === "example").flatMap(({ ink }) => ink).flatMap(mark => mark.kind === "text" ? [mark.text] : []).join(" ");

describe("Level 5 Workbook 2 after missed sheets", () => {
  it.each(REPEATED_OPENERS)("opens with the repeated %s under a Solution", async (sheetId) => {
    const { payload, pages, first } = await secondBook([sheetId]);
    expect(first).toContain(sheetId);
    expect(payload.workbook.number).toBe(2);
    expect(payload.sheets[0]).toMatchObject({ sheetId, attempt: 2 });
    expect(levelFivePageMeasurements(pages.find(page => page.sheetId === sheetId && page.side === "front")!).solution).toBe(true);
  }, 60_000);

  it.each(REPEATED_OPENERS)("starts Workbook 1 with %s under a Solution when the child starts there", async (sheetId) => {
    const { first, firstPages } = await makeBooks([], { start: sheetId });
    expect(first[0]).toBe(sheetId);
    expect(levelFivePageMeasurements(firstPages[0])).toMatchObject({ solution: true });
  }, 60_000);

  // Workbook 1 ends in the middle of a topic, and nothing has to come back.
  it.each([
    ["five-long-division", 4, "five-opening"], ["five-mixed-division", 4, "five-multiply"], ["five-whole-stories", 6, "five-opening"],
    ["five-rewrite-one", 8, "five-opening"], ["five-rewrite-pair", 8, "five-multiply"], ["five-fraction-stories", 10, "five-opening"],
  ])("opens with %s under a Solution when the child meets it for the first time", async (sheetId, length, start) => {
    const { payload, pages, first } = await secondBook([], { length, start });
    expect(first).not.toContain(sheetId);
    expect(payload.sheets[0]).toMatchObject({ sheetId, attempt: 1 });
    expect(levelFivePageMeasurements(pages.find(page => page.sheetId === sheetId && page.side === "front")!).solution).toBe(true);
  }, 60_000);

  it("gives the repeats of each topic one Solution when two topics come back", async () => {
    const missed = ["five-divide", "five-long-division", "five-rewrite-pair", "five-fraction-stories"];
    const { payload, pages } = await secondBook(missed);
    expect(payload.sheets.slice(0, 4).map(s => s.sheetId)).toEqual(missed);
    const solved = (sheetId: string) => levelFivePageMeasurements(pages.find(page => page.sheetId === sheetId && page.side === "front")!).solution;
    expect(missed.map(solved)).toEqual([true, false, true, false]);
  }, 60_000);

  it.each([["5-1", "5-1"], ["5-3", null], ["5-5", "5-4"], ["5-16", null]])("opens with the repeated stories of %s", async (code, from) => {
    const sheetId = storySheetOf(code);
    const { payload, pages } = await secondBook([sheetId], { snapshot: levelFiveStoriesSnapshot(), start: `five-topic-${code}-opener` });
    expect(payload.sheets[0]).toMatchObject({ sheetId, attempt: 2 });
    expect(solutionOf(pages, sheetId)).toContain(from ? STORY_THINGS[from] : code === "5-3" ? "You walk 3/5 km." : "You run 4 km.");
  }, 60_000);

  it.each([
    ["half of its answers are right", { mark: (place: number) => place % 2 ? "right" as const : "wrong" as const }],
    ["only its back was scanned", { unscanned: (sheetId: string, side: string) => sheetId === "five-divide" && side === "front" }],
  ])("opens with a sheet under a Solution when %s", async (_, setup) => {
    const { payload, pages } = await secondBook(["five-divide"], setup);
    expect(payload.sheets[0]).toMatchObject({ sheetId: "five-divide", attempt: 2 });
    expect(solutionOf(pages, "five-divide")).toMatch(/^Solution/);
  }, 60_000);

  it.each([["5-3", "You walk 5/6 km."], ["5-16", "One lap of a track is 2/3 km."]])("changes the numbers of the story of %s when a later page asks its sum", async (code, result) => {
    const sheetId = storySheetOf(code);
    const { payload, pages } = await secondBook([sheetId, BARE_SUMS], { snapshot: levelFiveStoriesSnapshot({ codes: [code], bare: true }) });
    expect(payload.sheets.slice(0, 2).map(sheet => sheet.sheetId)).toEqual([sheetId, BARE_SUMS]);
    expect(solutionOf(pages, sheetId)).toContain(result);
  }, 60_000);

  it("reserves no book when no approved story is left for a Solution", async () => {
    const sheetId = storySheetOf("5-5");
    const { second, store } = await makeBooks([sheetId], { snapshot: levelFiveStoriesSnapshot({ codes: ["5-5"], about: "juice" }) });
    expect(second).toMatchObject({ status: "refused", reason: "plan", problems: [`Sheet "${sheetId}" opens topic 5-5 again, and no approved story in a new situation has the operation and the kind of numbers of its front questions.`] });
    expect(store.tables.allocations.map(({ workbookNumber }) => workbookNumber)).toEqual([1]);
    expect(store.tables.books).toHaveLength(1);
  }, 60_000);
});
