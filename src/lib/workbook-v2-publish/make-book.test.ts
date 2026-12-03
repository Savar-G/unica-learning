import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAMILY_BUCKETS } from "@/lib/assessment/deletion";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";
import { memoryBookStore, type MemoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import type { ChildLevel, ChildBook, MakeBookDeps, MakeBookResult, NextBookSource, NoticeOutcome } from "./make-book";
import { makeBook, makeBookAnswer, nextBookKeys, sourceBook, v2NextBookEnabled } from "./make-book";
import { DEFAULT_MINIMUM_READ_DAYS, DEFAULT_NEXT_BOOK_POLICY, PACE_CHOICE_OF, pooledMinutesPerPage, scenarioFor, type NextBookPolicy } from "./next-book-policy";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { CHILD, PARENT, REAL_CHILD, STORE_OPTIONS, deps } from "./publish.fixtures";
import { readSavedInput } from "./replay";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { V2Storage } from "./types";

// makeBook (UNI-260): the next v2 book of a test-family child, planned from stored state and published by the book job.
const BOOK_1 = "66666666-6666-4666-8666-666666666666";
const OTHER_BOOK = "77777777-7777-4777-8777-777777777777";
const LEVEL: ChildLevel = { levelId: "level-3", startSheetId: null, levelTestState: "not-due", pagesRequest: "same" };
/** A short book: two days of nine pages, so most cases build in milliseconds. */
const SHORT: Partial<NextBookPolicy> = { levelConfig: () => ({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90, days: 2 }) };

interface World {
  store: ReturnType<typeof memoryPublishStore>;
  files: ReturnType<typeof memoryFiles>;
  results: MemoryBookStore;
  books: ChildBook[];
  levels: ChildLevel[];
  interests: string[];
  snapshot: Record<string, unknown> | null;
  current: boolean;
  noticed: Map<string, readonly string[]>;
  reports: string[];
  calls: string[];
}

let w: World;
beforeEach(() => {
  vi.restoreAllMocks();
  w = {
    store: memoryPublishStore({ ...STORE_OPTIONS, numbers: { [CHILD]: [1] } }), files: memoryFiles(), results: memoryBookStore(),
    books: [{ workbookId: BOOK_1, number: 1, status: "shipped" }], levels: [LEVEL], interests: ["space"],
    snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, current: true, noticed: new Map(), reports: [], calls: [],
  };
});

function source(): NextBookSource {
  const seen = <T>(name: string, value: T) => { w.calls.push(name); return value; };
  return {
    levels: async () => seen("levels", structuredClone(w.levels)),
    interests: async () => seen("interests", [...w.interests]),
    books: async () => seen("books", structuredClone(w.books)),
    snapshot: async () => seen("snapshot", w.snapshot ? { ok: true as const, snapshot: structuredClone(w.snapshot) } : { ok: false as const, problem: "The child's level has no live snapshot." }),
    results: w.results,
    resultsCurrent: async () => seen("resultsCurrent", w.current),
  };
}

function setup(o: { policy?: Partial<NextBookPolicy>; enabled?: boolean; files?: V2Storage; store?: MakeBookDeps["job"]["store"]; seed?: string } = {}): MakeBookDeps {
  return {
    enabled: o.enabled ?? true,
    job: deps(o.store ?? w.store, o.files ?? w.files, { seed: o.seed }),
    source: source(),
    notices: {
      async scanCoverage(workbookId, notices): Promise<NoticeOutcome> {
        if (w.noticed.has(workbookId)) return "existing";
        w.noticed.set(workbookId, notices);
        return "noted";
      },
    },
    report: (step) => { w.reports.push(step); },
    policy: o.policy,
  };
}

const ok = (r: MakeBookResult) => {
  if (r.status !== "published" && r.status !== "existing") throw new Error(`expected a book, got ${JSON.stringify(r)}`);
  return r;
};

/** Book 1 is a v2 book in the results store whose first two sheets were issued and none of its pages scanned. */
function unscannedBook1() {
  const order = FULL_BOOK_SNAPSHOT.topics.flatMap((t) => t.sheets);
  w.results.tables.books.set(CHILD, [{ workbookId: BOOK_1, parentId: PARENT, number: 1, printedRevision: "r1", levels: [3] }]);
  w.results.tables.sheets.set(CHILD, order.slice(0, 2).map((sheetId, i) => ({ workbookId: BOOK_1, sheetId, attempt: 1, frontPage: i * 2 + 1, backPage: i * 2 + 2, reason: "new" as const })));
  return order.slice(0, 2);
}

describe("the switch and the family", () => {
  it.each([[undefined, false], ["", false], ["on", false], ["true", false], ["TEST-ONLY", false], ["test-only", true]])("WORKBOOK_V2_NEXT_BOOK=%s is on: %s", (value, on) => {
    expect(v2NextBookEnabled({ WORKBOOK_V2_NEXT_BOOK: value })).toBe(on);
  });

  it("reads and writes nothing when off", async () => {
    expect(await makeBook(setup({ enabled: false }), CHILD)).toEqual({ status: "off" });
    expect(w.calls).toEqual([]);
    expect(w.store.tables.allocations).toHaveLength(0);
  });

  it.each([
    ["not-a-uuid", "invalid-child"], ["99999999-9999-4999-8999-999999999999", "unknown-child"], [REAL_CHILD, "not-test-family"],
  ] as const)("refuses %s quietly with no read of its state and no write", async (childId, reason) => {
    expect(await makeBook(setup(), childId)).toMatchObject({ status: "refused", reason });
    expect(w.calls).toEqual([]);
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });
});

describe("request keys", () => {
  it("are deterministic, valid request keys, and differ by source book and volume", () => {
    fc.assert(fc.property(fc.uuid(), fc.option(fc.uuid(), { nil: null }), (childId, sourceId) => {
      const keys = nextBookKeys(childId, sourceId ? { workbookId: sourceId } : null);
      expect(nextBookKeys(childId, sourceId ? { workbookId: sourceId } : null)).toEqual(keys);
      for (const key of [keys.requestKey, keys.secondRequestKey]) expect(key).toMatch(/^[A-Za-z0-9:_-]{8,120}$/);
      expect(keys.secondRequestKey).not.toBe(keys.requestKey);
      expect(keys.requestKey).toBe(sourceId ? `v2-next:${sourceId}` : `v2-first:${childId}`);
    }));
  });

  it("come from the newest shipped book, not from a newer book that is still a draft", () => {
    expect(sourceBook([{ workbookId: "a", number: 1, status: "shipped" }, { workbookId: "b", number: 3, status: "shipped" }, { workbookId: "c", number: 4, status: "draft" }]))
      .toMatchObject({ workbookId: "b" });
    expect(sourceBook([{ workbookId: "c", number: 1, status: "printed" }])).toBeNull();
  });
});

describe("refusals before the job", () => {
  it("is superseded when the day-7 trigger's book is no longer the newest shipped book", async () => {
    expect(await makeBook(setup(), CHILD, { sourceWorkbookId: OTHER_BOOK })).toEqual({ status: "superseded" });
    expect(w.calls).toEqual(["books"]);
    expect(w.reports).toEqual([]);
  });

  it("refuses when a newer book that is not this request's is still unshipped", async () => {
    w.books.push({ workbookId: OTHER_BOOK, number: 2, status: "draft" });
    expect(await makeBook(setup(), CHILD)).toMatchObject({ status: "refused", reason: "newer-book" });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });

  it("refuses while the sheet results are behind the marks, with no report", async () => {
    w.current = false;
    expect(await makeBook(setup(), CHILD)).toMatchObject({ status: "refused", reason: "results-behind" });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });

  it.each([
    ["no-level", () => { w.levels = [{ ...LEVEL, levelTestState: "passed" }]; }, "level"],
    ["several-levels", () => { w.levels = [LEVEL, { ...LEVEL, levelId: "level-4" }]; }, "level"],
    ["no-live-snapshot", () => { w.snapshot = null; }, "snapshot"],
  ] as const)("refuses %s and reports the step only", async (reason, arrange, step) => {
    arrange();
    expect(await makeBook(setup(), CHILD)).toMatchObject({ status: "refused", reason });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([step]);
  });

  it("refuses a level with no confirmed pace", async () => {
    expect(await makeBook(setup({ policy: { levelConfig: () => null } }), CHILD)).toMatchObject({ status: "refused", reason: "no-pace" });
    expect(w.reports).toEqual(["position"]);
  });

  it("gives the job's problems back when the plan is invalid", async () => {
    const result = await makeBook(setup({ policy: { minimumReadDays: 0 } }), CHILD);
    expect(result).toMatchObject({ status: "refused", reason: "plan" });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual(["publish"]);
  });

  it("reports a stopped read with its step and no child or family detail", async () => {
    const d = setup();
    d.source.levels = async () => { throw new Error(`level read of ${CHILD} failed`); };
    const result = await makeBook(d, CHILD);
    expect(result).toEqual({ status: "failed", step: "level", problems: ["The level step stopped with an error."] });
    expect(w.reports).toEqual(["level"]);
    expect(JSON.stringify(result)).not.toContain(CHILD);
  });
});

describe("the book", () => {
  it("publishes the next Level 3 book of a synthetic test child that passed the three checks, one answer row per item", async () => {
    const result = ok(await makeBook(setup(), CHILD));
    expect(result).toMatchObject({ status: "published", requestKey: `v2-next:${BOOK_1}`, notice: "none" });
    const [book] = w.store.tables.books;
    expect(w.store.tables.books).toHaveLength(1);
    expect(book.payload.workbook).toMatchObject({ id: result.workbookIds[0], childId: CHILD, number: 2, levels: [3] });
    // One answer row per printed question, each for its own item.
    expect(book.payload.itemAnswers).toHaveLength(book.payload.questions.length);
    expect(new Set(book.payload.itemAnswers.map((a) => a.itemHash)).size).toBe(book.payload.itemAnswers.length);
    // buildBook gives a book back only when source, layout and level pass; the saved input names the whole-book checks.
    const [allocation] = w.store.tables.allocations;
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode((await w.files.get(allocation.inputPath))!)));
    if (typeof saved === "string") throw new Error(saved);
    expect(saved.checks).toMatchObject({ book: "whole", pagesPerDay: DEFAULT_NEXT_BOOK_POLICY.levelConfig("3")!.pagesPerDay });
    expect(saved.book).toMatchObject({ scenario: "space" });
  }, 60_000);

  it("keeps the full build input in the private workbook bucket under <parent>/<workbook>/, which family deletion empties", async () => {
    const result = ok(await makeBook(setup({ policy: SHORT }), CHILD));
    const [allocation] = w.store.tables.allocations;
    expect(allocation.inputPath.startsWith(`${PARENT}/${result.workbookIds[0]}/`)).toBe(true);
    expect([...w.files.files.keys()].every((path) => path.startsWith(`${PARENT}/${result.workbookIds[0]}/`))).toBe(true);
    expect(FAMILY_BUCKETS).toContain(WORKBOOK_FILES_BUCKET);
  });

  it("publishes one book after a lost publish answer, and a later call gives the same book back", async () => {
    let lose = true;
    const store = { ...w.store, publish: async (payload: Parameters<typeof w.store.publish>[0]) => {
      const written = await w.store.publish(payload);
      if (lose) { lose = false; throw new Error("the answer was lost"); }
      return written;
    } };
    const first = ok(await makeBook(setup({ policy: SHORT, store }), CHILD));
    expect(first.status).toBe("existing");
    const again = ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD));
    expect(again).toMatchObject({ status: "existing", workbookIds: first.workbookIds, requestKey: first.requestKey });
    expect(w.store.tables.books).toHaveLength(1);
    expect(w.store.tables.allocations).toHaveLength(1);
  });

  it("resumes its reservation after a failed upload, and the admin button and the day-7 trigger make the same book", async () => {
    const broken = { ...w.files, put: async () => { throw new Error("upload stopped"); } };
    expect(await makeBook(setup({ policy: SHORT, files: broken }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    expect(w.reports).toEqual(["publish"]);
    const [reserved] = w.store.tables.allocations;
    const fromTrigger = ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD, { sourceWorkbookId: BOOK_1 }));
    expect(fromTrigger).toMatchObject({ status: "published", workbookIds: [reserved.workbookId] });
    const fromButton = ok(await makeBook(setup({ policy: SHORT, seed: "c" }), CHILD));
    expect(fromButton).toMatchObject({ status: "existing", workbookIds: [reserved.workbookId] });
    expect(w.store.tables.books).toHaveLength(1);
  });

  it("publishes both volumes of a split book once, and a retry gives both back", async () => {
    const extra = FULL_BOOK_SNAPSHOT.sheets.slice(0, 4).map((sheet, i) => ({ ...sheet, id: `extra-${sheet.id}`, firstPage: (FULL_BOOK_SNAPSHOT.sheets.length + i) * 2 + 1 }));
    w.snapshot = {
      ...structuredClone(FULL_BOOK_SNAPSHOT), id: "invented-level-3-split", sheets: [...FULL_BOOK_SNAPSHOT.sheets, ...extra],
      topics: [...FULL_BOOK_SNAPSHOT.topics, { id: "split-practice", code: `3-${FULL_BOOK_SNAPSHOT.topics.length + 1}`, title: "More practice", sheets: extra.map((s) => s.id) }],
    } as unknown as Record<string, unknown>;
    w.levels = [{ ...LEVEL, pagesRequest: "more" }];
    const policy: Partial<NextBookPolicy> = { levelConfig: () => ({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90, days: 7 }), minimumReadDays: 1 };
    // The child read 8 pages in 20 minutes at a stored pace of 15: seven days at 17 pages is cut into two books.
    const store = { ...w.store, paceHistory: async () => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) };
    const first = ok(await makeBook(setup({ policy, store }), CHILD));
    expect(first.workbookIds).toHaveLength(2);
    expect(w.store.tables.allocations.map((a) => a.requestKey).sort()).toEqual([`v2-next:${BOOK_1}`, `v2-next:${BOOK_1}:2`]);
    const again = ok(await makeBook(setup({ policy, store, seed: "b" }), CHILD));
    expect(again).toMatchObject({ status: "existing", workbookIds: first.workbookIds });
    expect(w.store.tables.books).toHaveLength(2);
  }, 60_000);

  it("turns the parent's saved request into fewer, the same or more pages a day than the level's pace", async () => {
    const paces: number[] = [];
    for (const pagesRequest of ["fewer", "same", "more"] as const) {
      w.store = memoryPublishStore({ ...STORE_OPTIONS, numbers: { [CHILD]: [1] } });
      w.levels = [{ ...LEVEL, pagesRequest }];
      ok(await makeBook(setup({ policy: SHORT }), CHILD));
      paces.push(w.store.tables.allocations[0].allocation.pagesPerDay);
    }
    expect(paces[1]).toBe(9);
    expect(paces[0]).toBeLessThan(paces[1]);
    expect(paces[2]).toBeGreaterThan(paces[1]);
  });
});

describe("the team notice", () => {
  it("notes the book once when under half of the last book was scanned, and a retry writes nothing new", async () => {
    const repeated = unscannedBook1();
    const first = ok(await makeBook(setup({ policy: SHORT }), CHILD));
    expect(first.notice).toBe("noted");
    const notices = w.noticed.get(first.workbookIds[0])!;
    expect(notices).toHaveLength(2);
    for (const [i, sheetId] of repeated.entries()) expect(notices[i]).toContain(`Sheet "${sheetId}", attempt 1 (book 1): 0 of 4 pages`);
    expect(w.store.tables.allocations[0].allocation.book.sheets.slice(0, 2)).toMatchObject(repeated.map((sheetId) => ({ sheetId, attempt: 2 })));
    expect(ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD)).notice).toBe("existing");
    expect(w.noticed.size).toBe(1);
  });

  it("keeps the published book when the notice cannot be written, and reports the notice step", async () => {
    unscannedBook1();
    const d = setup({ policy: SHORT });
    d.notices.scanCoverage = async () => { throw new Error("database down"); };
    expect(await makeBook(d, CHILD)).toMatchObject({ status: "published", notice: "failed" });
    expect(w.reports).toEqual(["notice"]);
  });
});

describe("the admin answer", () => {
  it.each<[MakeBookResult, number | null, Record<string, unknown>]>([
    [{ status: "off" }, null, {}],
    [{ status: "superseded" }, null, {}],
    [{ status: "published", requestKey: "k", workbookIds: ["a", "b"], notice: "none" }, 201, { ok: true, generator: "v2", workbookId: "a", workbookIds: ["a", "b"] }],
    [{ status: "existing", requestKey: "k", workbookIds: ["a"], notice: "existing" }, 200, { ok: true, workbookId: "a" }],
    [{ status: "refused", reason: "plan", problems: ["p"] }, 409, { ok: false, reason: "plan", problems: ["p"] }],
    [{ status: "refused", reason: "newer-book", problems: ["Workbook 3"] }, 409, { ok: false, reason: "newer-book" }],
    [{ status: "failed", step: "publish", problems: ["x"] }, 500, { ok: false, generator: "v2" }],
  ])("answers %j with %s", (result, status, body) => {
    const answer = makeBookAnswer(result);
    if (status === null) return expect(answer).toBeNull();
    expect(answer).toMatchObject({ status, body });
    // Only an invalid plan shows its problems; other problems can name stored rows.
    if (!(result.status === "refused" && result.reason === "plan")) expect(answer!.body).not.toHaveProperty("problems");
  });
});

describe("the policy defaults", () => {
  it("are explicit and documented: three read days, pooled minutes a page, the Workbook 1 pace and band of the level", () => {
    expect(DEFAULT_MINIMUM_READ_DAYS).toBe(3);
    expect(pooledMinutesPerPage([{ minutes: 20, pages: 4 }, { minutes: 10, pages: 6 }])).toBe(3);
    expect(pooledMinutesPerPage([])).toBeNaN();
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig("3")).toEqual({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 });
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig("1")).toBeNull();
    expect(DEFAULT_NEXT_BOOK_POLICY.paceRange("3")).toEqual({ min: 8, max: 10 });
    expect(PACE_CHOICE_OF).toEqual({ fewer: "fewer", same: "keep", more: "more" });
  });

  it("chooses the first interest the snapshot has stories for, and none otherwise", () => {
    const bank = validateSnapshot(FULL_BOOK_SNAPSHOT);
    if (!bank.ok) throw new Error("fixture");
    expect(scenarioFor(bank.snapshot, ["dinosaurs", "space"])).toBe("space");
    expect(scenarioFor(bank.snapshot, ["dinosaurs"])).toBeUndefined();
  });

  it("lets a caller replace the minimum read days and the estimator", async () => {
    const estimate = vi.fn(() => 2);
    const store = { ...w.store, paceHistory: async () => ({ priorPaces: [], readDays: [{ minutes: 12, pages: 4 }] }) };
    ok(await makeBook(setup({ policy: { ...SHORT, minimumReadDays: 1, estimateMinutesPerPage: estimate }, store }), CHILD));
    expect(estimate).toHaveBeenCalled();
  });
});
