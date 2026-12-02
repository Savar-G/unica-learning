import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { describe, expect, it } from "vitest";
import { COVER_PAGES, MAX_TOTAL_PAGES } from "@/lib/workbook-v2/assemble/plan-book";
import { planBook, wholeBookFindings } from "@/lib/workbook-v2/build/build-book";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { FULL_BOOK_SHEETS, FULL_BOOK_SNAPSHOT, fullBookPlan } from "./full-book";
import { bookInput, requestProblem } from "./input";
import { request } from "./publish.fixtures";

// The full-size invented book (F1): a valid Level 3 snapshot and a whole book of 112 pages with its cover and 1,236 questions.

const tokens = (count: number) => Array.from({ length: 2 * count }, (_, i) => `token${String(i).padStart(19, "0")}`);
const planned = (region = "CA", sheets = fullBookPlan()) => {
  const plan = planBook({ snapshot: structuredClone(CONFORMANCE_SNAPSHOT), book: bookInput(request({ sheets, region }), "book-1", tokens(sheets.length)) });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan;
};

describe("the full-size invented book", () => {
  it("preserves the publish input for requests allocated before fraction marking", () => {
    expect(sha256(canonicalJson(FULL_BOOK_SNAPSHOT))).toBe("73b8d94cfb6c9d2c4ed20b6039ebf872ce1c5d31d1aad5708f640a2be2af1a90");
  });

  it("has a snapshot that the engine accepts", () => {
    const result = validateSnapshot(structuredClone(CONFORMANCE_SNAPSHOT));
    expect(result.ok ? [] : result.problems).toEqual([]);
  });

  it("plans 54 sheets: 9 days of 6, each day started by its first sheet, repeats first, with no sheet and attempt twice", () => {
    const plan = fullBookPlan();
    expect(plan).toHaveLength(FULL_BOOK_SHEETS);
    expect(plan.filter((s) => s.startsDay).map((s) => s.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(new Set(plan.map((s) => `${s.sheetId}/${s.attempt}`)).size).toBe(FULL_BOOK_SHEETS);
    expect(plan.map((s) => s.attempt)).toEqual([...Array<number>(12).fill(2), ...Array<number>(42).fill(1)]);
    expect(requestProblem(request({ sheets: plan }))).toBeNull();
  });

  it("is a whole book: at most 120 pages with its cover in sheets of 4, in level order with repeats first, 12 pages a day", () => {
    const plan = planned();
    expect(plan.pages.length + COVER_PAGES).toBe(112);
    expect(plan.pages.length + COVER_PAGES).toBeLessThanOrEqual(MAX_TOTAL_PAGES);
    expect(wholeBookFindings(plan, 12)).toEqual([]);
    for (const sheets of [2, 4, 6, 12, 48]) expect(wholeBookFindings(planned("CA", fullBookPlan(sheets)), 2 * Math.min(sheets, 6))).toEqual([]);
  });

  it("makes a book of 108 pages and 1,236 questions of every template and answer layout of it, in both region packs", () => {
    for (const region of ["CA", "US"]) {
      const plan = planned(region);
      expect(plan.pages).toHaveLength(108);
      expect(plan.items).toHaveLength(1236);
      expect(new Set(plan.pages.map((p) => p.template))).toEqual(new Set(["facts-2x10", "brackets-2x6", "remainders-1x10", "sequences-2x2", "columns-2x4", "figures-1x4", "places-2x3", "stories-1x3", "expressions-1x10"]));
      expect(new Set(plan.items.flatMap((i) => i.answer.parts.map((p) => p.kind)))).toEqual(new Set(["whole-number", "digit", "quantity", "fraction", "improper-fraction"]));
      // One area, a quotient and a remainder (some with the remainder 0), a row of blanks and the digits of places.
      expect(new Set(plan.items.map((i) => i.answer.parts.map((p) => p.name.replace(/[0-9]+$/, "n")).join()))).toEqual(new Set(["answer", "quotient,remainder", "blank-n", "blank-n,blank-n", "blank-n,blank-n,blank-n", "tens,ones"]));
      expect(plan.items.some((i) => i.answer.parts[1]?.name === "remainder" && i.answer.parts[1].value === "0")).toBe(true);
      expect(plan.pages.filter((p) => p.captures.length > 0)).toHaveLength(9);
    }
  });

  it("prints a fraction in a word problem", () => {
    const texts = planned("US").items.filter((i) => i.face.kind === "story").map((i) => JSON.stringify(i.face));
    expect(texts.some((t) => t.includes("½"))).toBe(true);
  });

  it("keeps fewer sheets of the plan in its order", () => {
    expect(fullBookPlan(4)).toEqual(fullBookPlan().slice(0, 4));
  });
});

it("allocates all 2,000 items at the level limit and refuses the next full book above it", async () => {
  const { allocationOf } = await import("./input");
  const { PARENT, deps, fakeSupabase } = await import("./publish.fixtures");
  const { publishV2Book } = await import("./job");
  const { v2PublishStore, v2Files } = await import("./supabase-store");
  const { workbookStore } = await import("@/lib/workbook-store");
  const facts = CONFORMANCE_SNAPSHOT.sheets[0];
  const sheets = Array.from({ length: 52 }, (_, i) => ({ ...facts, id: `facts-${i + 1}`, firstPage: i * 2 + 1 }));
  const topic = CONFORMANCE_SNAPSHOT.topics[0];
  const snapshot = { ...CONFORMANCE_SNAPSHOT, sheets, topics: Array.from({ length: 13 }, (_, i) => ({
    ...topic, id: `topic-${i + 1}`, code: `3-${i + 1}`, sheets: sheets.slice(i * 4, i * 4 + 4).map(sheet => sheet.id),
  })) };
  const makeRequest = (count: number, perDay: number) => request({
    snapshot, sheets: sheets.slice(0, count).map((sheet, i) => ({
      sheetId: sheet.id, attempt: 1, startsDay: i % perDay === 0, day: Math.floor(i / perDay) + 1,
    })),
  });
  const allocate = (count: number, perDay: number) => allocationOf(makeRequest(count, perDay), { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens(count), allocatedAt: "2026-11-29T00:00:00Z", parentId: PARENT });
  expect(allocate(50, 5)).toMatchObject({ ok: true, candidate: { allocation: { itemCount: 2000, maxItems: 2000 } } });
  expect(allocate(52, 4)).toEqual({ ok: false, problems: ["Level 3 allows 2000 items per book. This book has 2080."] });
  const fake = fakeSupabase();
  const written = await publishV2Book(deps(v2PublishStore(fake.db), v2Files(fake.db)), makeRequest(50, 5));
  if (written.status !== "published") throw new Error(JSON.stringify(written));
  expect(written.record.counts).toMatchObject({ pages: 100, questions: 2000, itemAnswers: 2000 });
  const saved = await workbookStore(fake.db).workbook(written.record.workbookId);
  expect(saved?.pages.reduce((total, page) => total + page.questions.length, 0)).toBe(2000);
}, 30_000);
