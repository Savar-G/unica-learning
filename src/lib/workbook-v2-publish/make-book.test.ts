import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAMILY_BUCKETS } from "@/lib/assessment/deletion";
import type { LowerPlacement } from "@/lib/lower-placement";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";
import { memoryBookStore, type MemoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import type { BookStore, MarkSource } from "@/lib/workbook-v2-results/types";
import type { ChildLevel, ChildBook, MakeBookDeps, MakeBookResult, NextBookSource, NoticeOutcome } from "./make-book";
import { makeBook, makeBookAnswer, nextBookKeys, sourceBook, v2NextBookEnabled } from "./make-book";
import { DEFAULT_MINIMUM_READ_DAYS, DEFAULT_NEXT_BOOK_POLICY, PACE_CHOICE_OF, pooledMinutesPerPage, scenarioFor, type NextBookPolicy } from "./next-book-policy";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { CHILD, PARENT, REAL_CHILD, STORE_OPTIONS, deps } from "./publish.fixtures";
import { readSavedInput } from "./replay";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { V2File, V2Storage } from "./types";
import { placementStart, recordWorkbookStart, startSheetOf, type PlacementStart } from "./workbook-start";
import { memoryWorkbookStartStore } from "./workbook-start-memory";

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
  /** Every snapshot the live read gave, by sha256(canonicalJson(snapshot)): the stored snapshots a reservation reads back. */
  frozen: Map<string, Record<string, unknown>>;
  /** The content hashes that reserved-snapshot reads asked for. */
  reservedHashes: string[];
  current: boolean;
  /**
   * The child's marks revision (scan_marking_revisions.revision). When set, resultsCurrent compares the results store's
   * recorded revision with it, as the Supabase adapter does (sheet_results_revision >= revision, -1 when none).
   */
  marksRevision?: number;
  noticed: Map<string, readonly string[]>;
  reports: string[];
  calls: string[];
  /** The child's placement start when it has no level (UNI-408); "v1" keeps the v1 run. */
  placement: () => Promise<PlacementStart>;
  /** The child's newest placement below Level 3 (UNI-383). */
  lower: LowerPlacement | null;
}

let w: World;
beforeEach(() => {
  vi.restoreAllMocks();
  w = {
    store: memoryPublishStore({ ...STORE_OPTIONS, numbers: { [CHILD]: [1] } }), files: memoryFiles(), results: memoryBookStore(),
    books: [{ workbookId: BOOK_1, number: 1, status: "shipped" }], levels: [LEVEL], interests: ["space"],
    snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, frozen: new Map(), reservedHashes: [], current: true, noticed: new Map(), reports: [], calls: [],
    placement: async () => ({ status: "v1" }), lower: null,
  };
});

function source(): NextBookSource {
  const seen = <T>(name: string, value: T) => { w.calls.push(name); return value; };
  return {
    levels: async () => seen("levels", structuredClone(w.levels)),
    interests: async () => seen("interests", [...w.interests]),
    books: async () => seen("books", structuredClone(w.books)),
    snapshot: async (_levelId, contentHash) => {
      if (contentHash !== undefined) {
        w.reservedHashes.push(contentHash);
        const stored = w.frozen.get(contentHash);
        return seen("snapshot", stored ? { ok: true as const, snapshot: structuredClone(stored) } : { ok: false as const, problem: "The reserved snapshot is not stored." });
      }
      if (!w.snapshot) return seen("snapshot", { ok: false as const, problem: "The child's level has no live snapshot." });
      w.frozen.set(sha256(canonicalJson(w.snapshot)), structuredClone(w.snapshot));
      return seen("snapshot", { ok: true as const, snapshot: structuredClone(w.snapshot) });
    },
    results: w.results,
    resultsCurrent: async () => seen("resultsCurrent", w.marksRevision === undefined ? w.current
      : (w.results.tables.resultsRevision.get(CHILD) ?? -1) >= w.marksRevision),
    placement: async () => seen("placement", await w.placement()),
    placedLower: async () => w.lower,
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

/** A level with four more sheets and a child who reads fast: seven days at 17 pages a day is cut into two books. */
function splitBook() {
  const extra = FULL_BOOK_SNAPSHOT.sheets.slice(0, 4).map((sheet, i) => ({ ...sheet, id: `extra-${sheet.id}`, firstPage: (FULL_BOOK_SNAPSHOT.sheets.length + i) * 2 + 1 }));
  w.snapshot = {
    ...structuredClone(FULL_BOOK_SNAPSHOT), id: "invented-level-3-split", sheets: [...FULL_BOOK_SNAPSHOT.sheets, ...extra],
    topics: [...FULL_BOOK_SNAPSHOT.topics, { id: "split-practice", code: `3-${FULL_BOOK_SNAPSHOT.topics.length + 1}`, title: "More practice", sheets: extra.map((s) => s.id) }],
  } as unknown as Record<string, unknown>;
  w.levels = [{ ...LEVEL, pagesRequest: "more" }];
  const policy: Partial<NextBookPolicy> = { levelConfig: () => ({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90, days: 7 }), minimumReadDays: 1 };
  // The child read 8 pages in 20 minutes at a stored pace of 15.
  const store = { ...w.store, paceHistory: async () => ({ priorPaces: [15], readDays: [{ minutes: 20, pages: 8 }] }) };
  return { policy, store };
}

const brokenUpload = (): V2Storage => ({ ...w.files, put: async () => { throw new Error("upload stopped"); } });
/** Each page of book 1 has an accepted scan now. */
const scanBook1 = () => { w.results.tables.receipts.set(CHILD, [1, 2, 3, 4].map((pageNumber) => ({ workbookId: BOOK_1, pageNumber }))); };
const opened = (d: MakeBookDeps) => (d.job as ReturnType<typeof deps>).opened();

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

  it("refuses while the sheet results of a v2 book are behind the marks, with no report", async () => {
    unscannedBook1();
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

  // UNI-260 review: a test child with no level in the bank that stays on v1 books (UNI-408: the start rule's v1-child or
  // v1-card) is not in the v2 program, so the admin button keeps the v1 run.
  it("refuses an unseeded child that stays on v1 quietly, reads no snapshot and writes nothing, so the admin button falls back to v1", async () => {
    w.levels = [];
    const result = await makeBook(setup(), CHILD);
    expect(result).toMatchObject({ status: "refused", reason: "not-enrolled" });
    expect(makeBookAnswer(result)).toBeNull();
    expect(w.calls).toEqual(["books", "levels", "placement"]);
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });

  // UNI-408: placed while the family was not in the v2 group, then switched on: Prepare makes the v2 book, never a v1 run.
  it("gives a child placed before its family joined the v2 group a v2 Workbook 1 on Prepare, never the v1 run", async () => {
    const start = memoryWorkbookStartStore();
    start.snapshots.set(LEVEL.levelId, [structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>]);
    start.live.add(LEVEL.levelId);
    const result = { status: "placed" as const, start: { levelId: LEVEL.levelId, topicId: "3-7" } };
    start.attempts.set("early", { completed: true, childId: CHILD, parentId: PARENT, result, decision: null });
    expect(await recordWorkbookStart(start, { id: "early", result })).toMatchObject({ status: "decided", outcome: "not-test-family" });
    start.testFamilies.add(PARENT); // The admin turns v2 workbooks on for the family.
    w.books = [];
    w.levels = [];
    w.placement = async () => {
      const done = await placementStart(start, [{ id: "early", result, outcome: start.attempts.get("early")?.decision?.outcome ?? null }], async () => ({ v1: false, v2: false }));
      w.levels = start.rows.map((r) => ({ levelId: r.levelId, startSheetId: r.startSheetId, levelTestState: r.levelTestState, pagesRequest: r.pagesRequest }));
      return done;
    };
    const made = await makeBook(setup({ policy: SHORT }), CHILD);
    expect(ok(made)).toMatchObject({ status: "published", requestKey: `v2-first:${CHILD}` });
    expect(makeBookAnswer(made)).toMatchObject({ status: 201, body: { ok: true, generator: "v2" } });
    expect(w.store.tables.books[0].payload.sheets[0]).toMatchObject({ sheetId: "times-facts-3" });
  });

  it("refuses a v2 family's child that has no v2 start, says why, and never falls back to the v1 run", async () => {
    w.levels = [];
    w.placement = async () => ({ status: "none", problem: "The child's start level is not live yet." });
    const result = await makeBook(setup(), CHILD);
    expect(result).toEqual({ status: "refused", reason: "no-start", problems: ["The child's start level is not live yet."] });
    expect(makeBookAnswer(result)).toEqual({ status: 409, body: {
      ok: false, generator: "v2", reason: "no-start", problems: ["The child's start level is not live yet."],
      error: "This family gets v2 workbooks, but this child has no v2 start yet, so no workbook was made. The child's start level is not live yet.",
    } });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });

  // UNI-383: the saved start is Level 3 and the newest finished test is Level 2.
  describe("a child placed in Level 2 since", () => {
    const LOWER: LowerPlacement = { levelId: "level-2", levelName: "2", live: false };
    const problem = "This child was placed in Level 2. Level 2 workbooks aren't ready yet.";

    it("gets no book, its start is not changed, and staff see why", async () => {
      w.lower = LOWER;
      const levels = structuredClone(w.levels);
      const result = await makeBook(setup(), CHILD);
      expect(result).toEqual({ status: "refused", reason: "placed-lower", problems: [problem] });
      expect(makeBookAnswer(result)).toMatchObject({ status: 409, body: { ok: false, reason: "placed-lower", error: problem } });
      expect(w.store.tables.allocations).toHaveLength(0);
      expect(w.levels).toEqual(levels);
      expect(w.reports).toEqual([]);
    });

    it("gets no book when its start is in another level, even once Level 2 workbooks are live", async () => {
      w.lower = { ...LOWER, live: true };
      expect(await makeBook(setup(), CHILD)).toMatchObject({ status: "refused", reason: "placed-lower", problems: ["This child was placed in Level 2, but their saved start is in another level. Check the start before making a workbook."] });
      expect(w.store.tables.allocations).toHaveLength(0);
    });

    it("is refused, not sent to the older run, when it has no start", async () => {
      w.lower = LOWER;
      w.levels = [];
      w.placement = vi.fn(async () => ({ status: "none" as const, problem: "The start is not live." }));
      const result = await makeBook(setup(), CHILD);
      expect(result).toMatchObject({ status: "refused", reason: "placed-lower" });
      expect(w.placement).not.toHaveBeenCalled();
      expect(makeBookAnswer(result)).not.toBeNull();
    });

    it("does not publish a book reserved before the newer test", async () => {
      expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
      w.lower = LOWER;
      expect(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD)).toMatchObject({ status: "refused", reason: "placed-lower" });
      expect(w.store.tables.books).toHaveLength(0);
      // A later finished test at Level 3 or above lifts it.
      w.lower = null;
      expect(ok(await makeBook(setup({ policy: SHORT, seed: "c" }), CHILD))).toMatchObject({ status: "published" });
    });

    it("gets no book when the newest test cannot be read", async () => {
      const broken = setup();
      broken.source.placedLower = async () => { throw new Error("down"); };
      expect(await makeBook(broken, CHILD)).toMatchObject({ status: "failed", step: "level" });
      expect(w.store.tables.allocations).toHaveLength(0);
    });
  });

  it("still publishes a reserved book of a child whose bank rows are gone", async () => {
    expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    w.levels = [];
    expect(ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD))).toMatchObject({ status: "published", workbookIds: [w.store.tables.allocations[0].workbookId] });
  });

  it("refuses a level with no confirmed pace", async () => {
    expect(await makeBook(setup({ policy: { levelConfig: () => null } }), CHILD)).toMatchObject({ status: "refused", reason: "no-pace", problems: [expect.stringMatching(/^Level \d+ has no confirmed pace\.$/)] });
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

  // UNI-325: a placement at Level 3 topic 7 writes the start; Workbook 1 is that level only, from the topic's first sheet.
  it("makes Workbook 1 of a new child from the first sheet of the test's start topic, with no sheet below it", async () => {
    const read = validateSnapshot(structuredClone(FULL_BOOK_SNAPSHOT));
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const startSheetId = startSheetOf(read.snapshot, { levelId: "level-3", topicId: "3-7" });
    if (!startSheetId) throw new Error("no start sheet");
    w.books = [];
    w.levels = [{ ...LEVEL, startSheetId }];
    const result = ok(await makeBook(setup({ policy: SHORT }), CHILD));
    expect(result.requestKey).toBe(`v2-first:${CHILD}`);
    const [book] = w.store.tables.books;
    expect(book.payload.workbook).toMatchObject({ levels: [3] });
    const order = FULL_BOOK_SNAPSHOT.topics.flatMap((t) => t.sheets);
    const below = new Set(order.slice(0, order.indexOf(startSheetId)));
    expect(book.payload.sheets[0]).toMatchObject({ sheetId: "times-facts-3", day: 1, attempt: 1 });
    expect(book.payload.sheets.some((s) => below.has(s.sheetId))).toBe(false);
    expect(new Set(book.payload.sheets.map((s) => s.snapshotId))).toEqual(new Set([FULL_BOOK_SNAPSHOT.id]));
  });

  it("publishes one book after a lost publish answer, and a later call gives the same book back", async () => {
    let lose = true;
    const store = { ...w.store, publish: async (payload: Parameters<typeof w.store.publish>[0]) => {
      const written = await w.store.publish(payload);
      if (lose) { lose = false; throw new Error("the answer was lost"); }
      return written;
    } };
    const first = ok(await makeBook(setup({ policy: SHORT, store }), CHILD));
    expect(first).toMatchObject({ status: "existing", built: true });
    const again = ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD));
    expect(again).toMatchObject({ status: "existing", built: false, workbookIds: first.workbookIds, requestKey: first.requestKey });
    expect(w.store.tables.books).toHaveLength(1);
    expect(w.store.tables.allocations).toHaveLength(1);
  });

  it("resumes its reservation after a failed upload, and the admin button and the day-7 trigger make the same book", async () => {
    expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    expect(w.reports).toEqual(["publish"]);
    const [reserved] = w.store.tables.allocations;
    const fromTrigger = ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD, { sourceWorkbookId: BOOK_1 }));
    expect(fromTrigger).toMatchObject({ status: "published", workbookIds: [reserved.workbookId] });
    const fromButton = ok(await makeBook(setup({ policy: SHORT, seed: "c" }), CHILD));
    expect(fromButton).toMatchObject({ status: "existing", workbookIds: [reserved.workbookId] });
    expect(w.store.tables.books).toHaveLength(1);
  });

  it("publishes both volumes of a split book once, and a retry gives both back", async () => {
    const { policy, store } = splitBook();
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

// UNI-406: the marks revision of a child can be ahead of its sheet results revision with no v2 book at all (v1 marks, or
// a revision row of 0 with sheet_results_revision -1). The rebuild then answers "no-v2-books" and records nothing, and
// recovery only takes children with a v2 book, so the first v2 book must not wait for a rebuild that never comes. A
// child with a v2 book still waits for its results.
describe("sheet results behind the marks", () => {
  /** The child's marks at a revision with no mark of a v2 book. */
  const marksAt = (version: number): MarkSource => ({ version: async () => version, marks: async () => [] });
  const withBooks = (d: MakeBookDeps, books: BookStore["books"]): MakeBookDeps => ({ ...d, source: { ...d.source, results: { ...d.source.results, books } } });

  it.each([
    ["a shipped v1 book", [{ workbookId: BOOK_1, number: 1, status: "shipped" as const }], `v2-next:${BOOK_1}`],
    ["no book", [], `v2-first:${CHILD}`],
  ])("makes the first v2 book of a child with %s whose marks revision 0 is ahead of results revision -1", async (_, books, requestKey) => {
    w.books = books;
    w.results.tables.children.set(CHILD, PARENT);
    w.marksRevision = 0;
    // The rebuild has nothing to build and records nothing: the results revision stays at -1, behind the marks.
    expect(await rebuildSheetResults({ books: w.results, marks: marksAt(0) }, CHILD)).toEqual({ status: "no-v2-books" });
    expect(w.results.tables.resultsRevision.has(CHILD)).toBe(false);
    const made = ok(await makeBook(setup({ policy: SHORT }), CHILD));
    expect(made).toMatchObject({ status: "published", requestKey });
    expect(w.store.tables.books).toHaveLength(1);
    expect(w.reports).toEqual([]);
    // A retry gives the same book back.
    expect(ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD))).toMatchObject({ status: "existing", workbookIds: made.workbookIds });
  });

  it("waits for a v2 book's results to be rebuilt, then makes the next book", async () => {
    unscannedBook1();
    w.results.tables.children.set(CHILD, PARENT);
    w.marksRevision = 0;
    expect(await makeBook(setup({ policy: SHORT }), CHILD)).toMatchObject({ status: "refused", reason: "results-behind" });
    expect(w.store.tables.allocations).toHaveLength(0);
    // The rebuild of the v2 book reaches the marks revision; a newer mark puts the results behind again.
    expect(await rebuildSheetResults({ books: w.results, marks: marksAt(0) }, CHILD)).toMatchObject({ status: "written", marksVersion: 0, problems: [] });
    w.marksRevision = 1;
    expect(await makeBook(setup({ policy: SHORT }), CHILD)).toMatchObject({ status: "refused", reason: "results-behind" });
    expect(await rebuildSheetResults({ books: w.results, marks: marksAt(1) }, CHILD)).toMatchObject({ status: "written", marksVersion: 1 });
    expect(ok(await makeBook(setup({ policy: SHORT }), CHILD))).toMatchObject({ status: "published", requestKey: `v2-next:${BOOK_1}` });
    expect(w.reports).toEqual([]);
  });

  it("reads the revision before the v2 books, so a v2 book stored between the two reads keeps the refusal", async () => {
    const order: string[] = [];
    const d = withBooks(setup({ policy: SHORT }), async (childId) => { order.push("books"); return w.results.books(childId); });
    // Book 1 is stored as a v2 book (with marks, so the results are behind) just after the revision is read.
    const raced: MakeBookDeps = { ...d, source: { ...d.source, resultsCurrent: async () => { order.push("revision"); unscannedBook1(); return false; } } };
    expect(await makeBook(raced, CHILD)).toMatchObject({ status: "refused", reason: "results-behind" });
    expect(order.slice(0, 2)).toEqual(["revision", "books"]);
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual([]);
  });

  it("does not read the v2 books when the results are current", async () => {
    const d = setup({ policy: SHORT });
    let reads = 0;
    ok(await makeBook(withBooks(d, async (childId) => { reads++; return w.results.books(childId); }), CHILD));
    // The position reads the books once; the results check reads none.
    expect(reads).toBe(1);
  });

  it.each([
    ["the v2 books cannot be read", (d: MakeBookDeps) => { w.current = false; return withBooks(d, async () => { throw new Error("books read"); }); }],
    ["the revision cannot be read", (d: MakeBookDeps) => ({ ...d, source: { ...d.source, resultsCurrent: async () => { throw new Error("revision read"); } } })],
  ])("fails at the position step and reports it when %s, never reading it as current", async (_, broken) => {
    expect(await makeBook(broken(setup({ policy: SHORT })), CHILD)).toMatchObject({ status: "failed", step: "position" });
    expect(w.store.tables.allocations).toHaveLength(0);
    expect(w.reports).toEqual(["position"]);
  });

  it("leaves the notice unchecked when the retry publishes the first v2 book while results are behind", async () => {
    expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    w.current = false;
    const retry = withBooks(setup({ policy: SHORT, seed: "b" }), async (childId) => [
      ...await w.results.books(childId),
      ...w.store.tables.books.map(({ payload: { workbook }, parentId }) => ({
        workbookId: workbook.id, parentId, number: workbook.number, printedRevision: workbook.printedRevision, levels: [3],
      })),
    ]);
    expect(ok(await makeBook(retry, CHILD))).toMatchObject({ status: "published", notice: "unchecked" });
  });
});

// The class of UNI-260 review finding 1: a retry's identity came from the child's live state. Only the saved reservation
// may decide a retry, so each change of live state between a failed try and its retry is one row.
describe("a retry of a reserved book", () => {
  const changes: [string, () => void, string][] = [
    ["new scans of book 1 arrive", scanBook1, "none"],
    ["the parent asks for more pages a day", () => { w.levels = [{ ...LEVEL, pagesRequest: "more" }]; }, "noted"],
    ["the parent asks for fewer pages a day", () => { w.levels = [{ ...LEVEL, pagesRequest: "fewer" }]; }, "noted"],
    ["the child's interests change", () => { w.interests = []; }, "noted"],
    ["a newer snapshot of the level is frozen", () => { w.snapshot = { ...w.snapshot!, id: "invented-level-3-newer" }; }, "noted"],
    ["the child passes the level test", () => { w.levels = [{ ...LEVEL, levelTestState: "passed" }]; }, "unchecked"],
    ["new scans arrive and the parent asks for more pages", () => { scanBook1(); w.levels = [{ ...LEVEL, pagesRequest: "more" }]; }, "none"],
  ];

  it.each(changes)("publishes the one reserved book after a failed upload when %s", async (_, change, notice) => {
    unscannedBook1();
    expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    const [reserved] = structuredClone(w.store.tables.allocations);
    const planned = [...w.frozen.values()][0];
    change();
    const retry = ok(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD));
    expect(retry).toMatchObject({ status: "published", workbookIds: [reserved.workbookId], notice });
    expect(w.store.tables.allocations).toHaveLength(1);
    expect(w.store.tables.books).toHaveLength(1);
    const { payload } = w.store.tables.books[0];
    expect(payload.sheets.map((s) => [s.sheetId, s.attempt, s.day, s.reason])).toEqual(
      reserved.allocation.book.sheets.map((s, i) => [s.sheetId, s.attempt, reserved.allocation.days[i], reserved.allocation.reasons![i]]));
    expect(payload.workbook.pagesPerDay).toBe(reserved.allocation.pagesPerDay);
    // The retry read the snapshot of the reservation by its hash: bank_snapshots.content_hash = sha256(canonicalJson(snapshot)).
    expect(w.reservedHashes).toEqual([reserved.allocation.snapshotHash]);
    expect(reserved.allocation.snapshotHash).toBe(sha256(canonicalJson(planned)));
    expect(payload.workbook.bankSnapshotHash).toBe(reserved.allocation.snapshotHash);
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode((await w.files.get(reserved.inputPath))!)));
    if (typeof saved === "string") throw new Error(saved);
    expect(saved.book).toMatchObject({ scenario: "space" });
    expect(w.reports).toEqual(["publish"]);
  });

  it.each([false, true])("recovers a split book whose second upload failed (scans and pace request changed: %s), building only the second volume", async (changed) => {
    unscannedBook1();
    const { policy, store } = splitBook();
    const failing: V2Storage = { ...w.files, put: async (file: V2File) => {
      if (w.store.tables.books.length > 0) throw new Error("upload stopped");
      return w.files.put(file);
    } };
    expect(await makeBook(setup({ policy, store, files: failing }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    expect(w.store.tables.books).toHaveLength(1);
    const volume1 = w.store.tables.books[0].payload.workbook.id;
    const volume2 = w.store.tables.allocations.find((a) => a.requestKey === `v2-next:${BOOK_1}:2`)!.workbookId;
    w.books.push({ workbookId: volume1, number: 2, status: "draft" });
    if (changed) { scanBook1(); w.levels = [{ ...LEVEL, pagesRequest: "fewer" }]; }
    const d = setup({ policy, store, seed: "b" });
    const retry = ok(await makeBook(d, CHILD));
    expect(retry).toMatchObject({ status: "published", workbookIds: [volume1, volume2] });
    expect(makeBookAnswer(retry)).toMatchObject({ status: 201, body: { status: "published" } });
    expect(opened(d)).toBe(1);
    expect(w.store.tables.books.map((b) => b.payload.workbook.id)).toEqual([volume1, volume2]);
    expect(w.store.tables.books[1].payload.workbook.pagesPerDay).toBe(w.store.tables.books[0].payload.workbook.pagesPerDay);
    const again = setup({ policy, store, seed: "c" });
    expect(ok(await makeBook(again, CHILD))).toMatchObject({ status: "existing", workbookIds: [volume1, volume2] });
    expect(opened(again)).toBe(0);
  }, 120_000);

  // UNI-260 review: a split book whose first volume shipped before its second published. The pair's own source keeps
  // its keys, so every caller finishes that pair instead of planning a new book from the first volume alone.
  it.each([
    ["the admin button", () => undefined],
    ["the day-7 trigger of the pair's source", () => BOOK_1],
    ["the day-7 trigger of the shipped first volume", (volume1: string) => volume1],
  ] as const)("finishes a split book whose first volume shipped before the second published, from %s", async (_, asked) => {
    unscannedBook1();
    const { policy, store } = splitBook();
    const failing: V2Storage = { ...w.files, put: async (file: V2File) => {
      if (w.store.tables.books.length > 0) throw new Error("upload stopped");
      return w.files.put(file);
    } };
    expect(await makeBook(setup({ policy, store, files: failing }), CHILD)).toMatchObject({ status: "failed", step: "publish" });
    const volume1 = w.store.tables.books[0].payload.workbook.id;
    const volume2 = w.store.tables.allocations.find((a) => a.requestKey === `v2-next:${BOOK_1}:2`)!.workbookId;
    w.books.push({ workbookId: volume1, number: 2, status: "shipped" });
    const sourceWorkbookId = asked(volume1);
    const retry = ok(await makeBook(setup({ policy, store, seed: "b" }), CHILD, sourceWorkbookId === undefined ? {} : { sourceWorkbookId }));
    expect(retry).toMatchObject({ status: "published", requestKey: `v2-next:${BOOK_1}`, workbookIds: [volume1, volume2] });
    expect(w.store.tables.allocations.map((a) => a.requestKey).sort()).toEqual([`v2-next:${BOOK_1}`, `v2-next:${BOOK_1}:2`]);
    expect(w.store.tables.books.map((b) => b.payload.workbook.id)).toEqual([volume1, volume2]);
    // Once the pair is out, the next book waits for the second volume to ship.
    w.books.push({ workbookId: volume2, number: 3, status: "draft" });
    expect(await makeBook(setup({ policy, store, seed: "c" }), CHILD)).toMatchObject({ status: "refused", reason: "newer-book" });
    expect(w.store.tables.allocations).toHaveLength(2);
  }, 120_000);

  it("fails and reports a split book whose second volume has no reservation, after giving the first back", async () => {
    unscannedBook1();
    const { policy, store } = splitBook();
    const failing: V2Storage = { ...w.files, put: async (file: V2File) => {
      if (w.store.tables.books.length > 0) throw new Error("upload stopped");
      return w.files.put(file);
    } };
    await makeBook(setup({ policy, store, files: failing }), CHILD);
    w.store.tables.allocations = w.store.tables.allocations.filter((a) => !a.requestKey.endsWith(":2"));
    w.reports = [];
    expect(await makeBook(setup({ policy, store, seed: "b" }), CHILD)).toEqual({ status: "failed", step: "publish", problems: ["the second book of this split book has no reservation"] });
    expect(w.reports).toEqual(["publish"]);
  }, 120_000);

  it("fails at the snapshot step when the reserved snapshot is not stored", async () => {
    expect(await makeBook(setup({ policy: SHORT, files: brokenUpload() }), CHILD)).toMatchObject({ status: "failed" });
    w.frozen.clear();
    w.reports = [];
    expect(await makeBook(setup({ policy: SHORT, seed: "b" }), CHILD)).toMatchObject({ status: "failed", step: "snapshot" });
    expect(w.reports).toEqual(["snapshot"]);
    expect(w.store.tables.books).toHaveLength(0);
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
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig("1")).toEqual({ pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 });
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig("Calc 1")).toEqual({ pagesPerDay: 5, minutesPerPage: 6, masteryPercent: 80 });
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig("13")).toBeNull();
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
