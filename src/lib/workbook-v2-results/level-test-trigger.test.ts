// The level test from the child's start sheet (UNI-328), from what the BookStore holds: the issued sheets of the child's
// v2 books with their saved queue reasons, the accepted page scans and the stored sheet results. Each case runs on the
// memory store and on the Supabase store over a fake PostgREST. Invented level, invented family.
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { testBookletDue } from "@/lib/workbook-v2/assemble/test-booklet";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC } from "@/lib/workbook-v2/testing/late-start";
import type { SheetResultKind } from "@/lib/workbook-v2/results/sheet-results";
import { fakeBookSupabase, memorySeeder, type BookSeeder, type SeedFamily, type SeedSheet } from "./book-store.fixtures";
import { memoryBookStore } from "./memory-store";
import { childHistory, childPosition } from "./progress";
import { supabaseBookStore } from "./supabase-store";
import type { BookStore } from "./types";

const read = validateSnapshot(lateStartSnapshot());
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const REV = "abcdefabcdefabcdefabcdefabcd";
const ITEMS = 10;
const topic = (t: number) => Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => `topic-${t}-sheet-${s + 1}`);
const T20 = topic(20);

const adapters: [string, () => { store: BookStore; seeder: BookSeeder }][] = [
  ["memory", () => { const store = memoryBookStore(); return { store, seeder: memorySeeder(store) }; }],
  ["Supabase (fake PostgREST)", () => { const fake = fakeBookSupabase(); return { store: supabaseBookStore(fake.db), seeder: fake.seeder }; }],
];

interface Child { store: BookStore; seeder: BookSeeder; family: SeedFamily; books: string[] }

/** A child whose books issue these sheets, book 1 first. */
async function child(make: () => { store: BookStore; seeder: BookSeeder }, books: SeedSheet[][]): Promise<Child> {
  const { store, seeder } = make();
  const ids = books.map(() => crypto.randomUUID());
  const family: SeedFamily = {
    parentId: crypto.randomUUID(), childId: crypto.randomUUID(),
    books: books.map((sheets, b) => ({ workbookId: ids[b], number: b + 1, printedRevision: REV, levels: [2], sheets })),
  };
  await seeder.seed(family);
  return { store, seeder, family, books: ids };
}
const fresh = (ids: readonly string[]): SeedSheet[] => ids.map((sheetId) => ({ sheetId, attempt: 1, items: ITEMS }));
const result = (c: Child, book: number, sheetId: string, attempt: number, kind: SheetResultKind) => c.seeder.seedResult(c.family.childId, {
  workbookId: c.books[book - 1], printedRevision: REV, sheetId, attempt, itemsTotal: ITEMS, itemsScored: ITEMS, mistakes: kind === "mastered" ? 0 : 4, result: kind, marksVersion: 1,
});
const scan = async (c: Child, book: number, pages: readonly number[]) => { for (const page of pages) await c.seeder.scan(c.family, c.books[book - 1], page); };
const placed = async (c: Child, start: string) => {
  const where = await childPosition(c.store, c.family.childId, LEVEL, start);
  if (!where.ok) throw new Error(where.problems.join("\n"));
  return where;
};

/** Starts at topic 20 and fails sheet 3; book 2 holds its repeat (pages 1 and 2) and the practice-only sheet 10 (pages 3 and 4). */
async function failedOne(make: () => { store: BookStore; seeder: BookSeeder }): Promise<Child> {
  const c = await child(make, [fresh(T20), [
    { sheetId: T20[2], attempt: 2, items: ITEMS, reason: "repeat" },
    { sheetId: T20[9], attempt: 2, items: ITEMS, reason: "practice" },
  ]]);
  for (const id of T20) result(c, 1, id, 1, id === T20[2] ? "repeat" : "mastered");
  return c;
}

describe.each(adapters)("the level test from the child's start sheet on the %s store", (_name, make) => {
  it("leaves the pages of a practice-only sheet out of its book's scan coverage, on both sides", async () => {
    const c = await failedOne(make);
    await scan(c, 2, [3, 4]);
    expect((await childHistory(c.store, c.family.childId, LEVEL)).bookCoverage.get(c.books[1])).toEqual({ issuedPages: 2, scannedPages: 0 });
    await scan(c, 2, [1]);
    expect((await childHistory(c.store, c.family.childId, LEVEL)).bookCoverage.get(c.books[1])).toEqual({ issuedPages: 2, scannedPages: 1 });
  });

  it.each([["passed", "mastered"], ["failed", "repeat"], ["unscanned", null]] as const)(
    "lets a child who starts at topic 20, fails one sheet and passes the repeat reach the level test, the practice sheet %s",
    async (_case, practice) => {
      const c = await failedOne(make);
      await scan(c, 2, practice === null ? [1, 2] : [1, 2, 3, 4]);
      result(c, 2, T20[2], 2, "mastered");
      if (practice) result(c, 2, T20[9], 2, practice);
      const where = await placed(c, T20[0]);
      expect(where.queue).toEqual([]);
      expect(where.assumedPassed).toEqual([]);
      expect(testBookletDue(where)).toBe(true);
    });

  it("does not clear the repeat when only the practice sheet is scanned", async () => {
    const c = await failedOne(make);
    await scan(c, 2, [3, 4]);
    result(c, 2, T20[9], 2, "mastered");
    const where = await placed(c, T20[0]);
    expect(where.assumedPassed).toEqual([]);
    expect(where.queue).toEqual([{ sheetId: T20[2], attempt: 3, reason: "unscanned" }]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("reopens a sheet whose mark arrives after the last day and fails", async () => {
    const c = await child(make, [fresh(T20)]);
    for (const id of T20) result(c, 1, id, 1, id === T20[6] ? "repeat" : "mastered");
    const where = await placed(c, T20[0]);
    expect(where.queue).toEqual([{ sheetId: T20[6], attempt: 2, reason: "repeat" }]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("waits for a child who starts at topic 20, passes 9 sheets and has no scan of the 10th", async () => {
    const c = await child(make, [fresh(T20)]);
    for (const id of T20.slice(0, 9)) result(c, 1, id, 1, "mastered");
    expect(testBookletDue(await placed(c, T20[0]))).toBe(false);
    await scan(c, 1, Array.from({ length: 18 }, (_, i) => i + 1));
    const assumed = await placed(c, T20[0]);
    expect(assumed.assumedPassed.map((s) => s.sheetId)).toEqual([T20[9]]);
    expect(testBookletDue(assumed)).toBe(false);
  });

  it("lets a child who starts at topic 12 take the level test", async () => {
    const sheets = Array.from({ length: 9 }, (_, t) => topic(12 + t)).flat();
    const c = await child(make, Array.from({ length: 5 }, (_, b) => fresh(sheets.slice(18 * b, 18 * b + 18))));
    sheets.forEach((id, i) => result(c, Math.floor(i / 18) + 1, id, 1, "mastered"));
    const where = await placed(c, topic(12)[0]);
    expect(where.done).toEqual(sheets);
    expect(testBookletDue(where)).toBe(true);
  });
});
