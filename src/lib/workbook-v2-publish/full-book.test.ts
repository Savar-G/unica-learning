import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { describe, expect, it } from "vitest";
import { COVER_PAGES, MAX_TOTAL_PAGES } from "@/lib/workbook-v2/assemble/plan-book";
import { historyItems, type RankedHistoryItem } from "@/lib/workbook-v2/build/book-history";
import { planBook, wholeBookFindings } from "@/lib/workbook-v2/build/build-book";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { FULL_BOOK_SHEETS, FULL_BOOK_SNAPSHOT, LEGACY_FULL_BOOK_SNAPSHOT, fullBookPlan } from "./full-book";
import { bookInput, requestProblem } from "./input";
import { CHILD, PARENT, deps, fullRequest, memory, request } from "./publish.fixtures";
import { publishV2Book } from "./job";
import { readSavedInput } from "./replay";

// The full-size invented book (F1): a valid Level 3 snapshot and a whole book of 112 pages with its cover and 1,166 questions.

const tokens = (count: number) => Array.from({ length: 2 * count }, (_, i) => `token${String(i).padStart(19, "0")}`);
const planned = (region = "CA", sheets = fullBookPlan()) => {
  const plan = planBook({ snapshot: structuredClone(CONFORMANCE_SNAPSHOT), book: bookInput(request({ snapshot: CONFORMANCE_SNAPSHOT, sheets, region }), "book-1", tokens(sheets.length)) }, undefined, undefined, { legacyContent: true });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan;
};

describe("the full-size invented book", () => {
  it("preserves the publish input for requests allocated before fraction marking", () => {
    expect(sha256(canonicalJson(LEGACY_FULL_BOOK_SNAPSHOT))).toBe("73b8d94cfb6c9d2c4ed20b6039ebf872ce1c5d31d1aad5708f640a2be2af1a90");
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

  it("makes a book of 108 pages and 1,166 questions of every template and answer layout of it, in both region packs", () => {
    for (const region of ["CA", "US"]) {
      const plan = planned(region);
      expect(plan.pages).toHaveLength(108);
      expect(plan.items).toHaveLength(1166);
      expect(new Set(plan.pages.map((p) => p.template))).toEqual(new Set(["facts-2x10", "brackets-2x6", "remainders-1x10", "sequences-2x2", "columns-2x4", "figures-1x4", "places-2x3", "stories-1x3", "expressions-1x10"]));
      expect(new Set(plan.items.flatMap((i) => i.answer.parts.map((p) => p.kind)))).toEqual(new Set(["whole-number", "digit", "quantity", "fraction", "improper-fraction", "signed-number", "simplified-expression", "solution-pair", "radical", "simplest-radical", "complex-number", "linear-inequality", "quadratic-solutions"]));
      // One area, a quotient and a remainder (some with the remainder 0), a row of blanks and the digits of places.
      expect(new Set(plan.items.map((i) => i.answer.parts.map((p) => p.name.replace(/[0-9]+$/, "n")).join()))).toEqual(new Set(["answer", "x", "quotient,remainder", "blank-n", "blank-n,blank-n", "blank-n,blank-n,blank-n", "tens,ones"]));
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
  const { SECOND_CHILD, fakeSupabase } = await import("./publish.fixtures");
  const { v2PublishStore, v2Files } = await import("./supabase-store");
  const { workbookStore } = await import("@/lib/workbook-store");
  const facts = FULL_BOOK_SNAPSHOT.sheets[0];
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
  const store = v2PublishStore(fake.db);
  const written = await publishV2Book(deps(store, v2Files(fake.db)), makeRequest(50, 5));
  if (written.status !== "published") throw new Error(JSON.stringify(written));
  expect(written.record.counts).toMatchObject({ pages: 100, questions: 2000, itemAnswers: 2000 });
  const saved = await workbookStore(fake.db).workbook(written.record.workbookId);
  expect(saved?.pages.reduce((total, page) => total + page.questions.length, 0)).toBe(2000);
  const { history } = await store.history(CHILD, PARENT);
  expect(history.exposures?.length).toBeGreaterThan(0);
  expect(history.lastAttempts).toHaveLength(50);
  expect(await store.history(SECOND_CHILD, PARENT)).toMatchObject({ history: { exposures: [], lastAttempts: [] } });
  expect(fake.calls.filter((call) => call === "GET /rest/v1/workbook_item_answers")).toHaveLength(2);
}, 30_000);

it("publishes a third full book from a compact saved history after two 1,306-item books", async () => {
  const { store, files } = memory();
  const d = deps(store, files);
  for (let book = 0; book < 3; book++) {
    const sheets = fullBookPlan().map((s) => book === 0 ? s : ({ ...s, attempt: book + 2, reason: "repeat" as const }));
    const result = await publishV2Book(d, fullRequest({ requestKey: `full-history-${book}`, sheets, snapshot: FULL_BOOK_SNAPSHOT }));
    expect(result).toMatchObject({ status: "published", record: { counts: { itemAnswers: 1306 } } });
  }
  const allocation = store.tables.allocations[2];
  expect(allocation.allocation.book.history).toBeUndefined();
  expect(new TextEncoder().encode(canonicalJson(allocation.allocation)).length).toBeLessThan(30_000);
  const input = await files.get(allocation.inputPath);
  const saved = readSavedInput(JSON.parse(new TextDecoder().decode(input!)));
  if (typeof saved === "string") throw new Error(saved);
  expect(saved.book.history?.selection).toBe(2);
  expect(saved.book.history?.lastAttempts).toHaveLength(FULL_BOOK_SHEETS);
  // The prior books have the same snapshot, sheets and region. Every printed identity is eligible.
  const expected = new Map<string, RankedHistoryItem>();
  for (const { payload } of store.tables.books.slice(0, 2)) {
    for (const identity of historyItems(payload.itemAnswers.map((answer) => ({ shape: answer.shape, question: answer.params })))) {
      expected.set(`${identity.shape} ${identity.key}`, { ...identity, rank: payload.workbook.number });
    }
  }
  expect(expected.size).toBeGreaterThan(0);
  expect(expected.size).toBe(2 * 1306);
  expect(saved.book.history?.exposures).toEqual([...expected.values()]);
}, 30_000);

it("retains the uniquely oldest eligible fact after 201 prior books", async () => {
  const { store, files } = memory();
  const makeSnapshot = (max: number) => {
    const addition = { id: "target-fact", shape: "fact.add", items: 1, limits: { tables: [3], second: { min: 1, max }, result: { min: 0, max: 20 }, order: "mixed" } };
    const otherAddition = { id: "other-facts", shape: "fact.add", items: 13,
      limits: { tables: [8, 9, 10, 11], second: { min: 2, max: 8 }, result: { min: 0, max: 20 }, order: "mixed" } };
    const copy = structuredClone(FULL_BOOK_SNAPSHOT);
    return { ...copy, sheets: copy.sheets.map((sheet) => sheet.id !== "times-facts" ? sheet : {
      ...sheet, front: { ...sheet.front, template: "example-facts-2x7", instruction: "Add.", rows: [addition, otherAddition],
        authoredExample: { equation: "2 + 4 = 6", explanation: "Add both numbers." } },
    }) };
  };
  const sheets = request().sheets.slice(0, 2);
  const first = await publishV2Book(deps(store, files), request({ snapshot: makeSnapshot(1), sheets }));
  if (first.status !== "published") throw new Error(JSON.stringify(first));
  const prior = store.tables.books[0];
  const recent = structuredClone(prior);
  const recentFact = recent.payload.itemAnswers.find((item) => item.rowId === "target-fact")!;
  recentFact.params = { a: 3, b: 2 };
  for (let i = 1; i <= 200; i++) {
    const next = structuredClone(recent);
    next.payload.workbook.number = i + 3;
    next.payload.workbook.id = `prior-book-${i}`;
    next.payload.workbook.inputHash = `old-input-${i}`;
    store.tables.books.push(next);
  }
  const result = await publishV2Book(deps(store, files, { seed: "b" }), request({
    snapshot: makeSnapshot(2), requestKey: "after-201-books", sheets: sheets.map((s) => ({ ...s, attempt: 2, reason: "repeat" })),
  }));
  expect(result).toMatchObject({ status: "published" });
  expect(store.tables.books).toHaveLength(202);
  expect(store.tables.books.at(-1)?.payload.workbook.number).toBe(204);
  expect(store.tables.books.at(-1)!.payload.itemAnswers.find((item) => item.rowId === "target-fact")?.params).toEqual({ a: 3, b: 1 });
  const input = await files.get(store.tables.allocations.at(-1)!.inputPath);
  const saved = readSavedInput(JSON.parse(new TextDecoder().decode(input!)));
  if (typeof saved === "string") throw new Error(saved);
  expect(saved.book.history?.exposures?.filter((exposure) => exposure.shape === "fact.add" && /^\{"a":3,"b":[12]\}$/.test(exposure.key))).toEqual([
    { shape: "fact.add", key: '{"a":3,"b":1}', rank: 3 },
    { shape: "fact.add", key: '{"a":3,"b":2}', rank: 203 },
  ]);
}, 15_000);
