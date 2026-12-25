import { describe, expect, it, vi } from "vitest";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { FirstTry } from "@/lib/workbook-v2/results/sheet-results";
import { fakeBookSupabase, seedRows, type FakeBookSupabase, type SeedBook, type SeedFamily, type SeedSheet } from "./book-store.fixtures";
import { rebuildV2SheetResults } from "./server";
import { readV2StruggleList } from "./struggle-server";
import type { BookItemRow } from "./types";

vi.mock("server-only", () => ({}));

const LEVEL = "level-three";
const REPEATED = "repeated";
const UNSCANNED = "started-unscanned";
const MASTERED = "first-try";
const OTHER_LEVEL_SHEET = "other-level-sheet";
const OTHER_LEVEL = "other-level";
const REV = "abcdefabcdefabcdefabcdefabcd";
const baseSnapshot = { format: 1, id: "frozen-three", level: { id: LEVEL, name: "3" } };
const otherSnapshot = { format: 1, id: "frozen-other", level: { id: OTHER_LEVEL, name: "4" } };
const sheet = (sheetId: string, attempt: number, reason: SeedSheet["reason"], ...shapes: string[]): SeedSheet =>
  ({ sheetId, attempt, reason, items: 10, shapes });

function effectiveRow(item: BookItemRow, id: string, result: FirstTry | null, reviewed = false) {
  const identity = { workbookId: item.workbookId, printedRevision: item.printedRevision, pageId: item.pageId, itemId: `v2:${item.itemId}` };
  const teaching = { version: 2, sheetId: item.sheetId, attempt: item.attempt };
  const certainty = result === null || reviewed ? "not-read" : "certain";
  const text = result === null || reviewed ? null : result === "blank" ? "" : "5";
  return {
    id, expected: { identity, teaching }, original_event: null, event_id: null, evidence_at: "2026-12-01T00:00:00Z", model: null, prompt: null,
    observation: {
      identity, teaching, version: 1, resultVersion: reviewed ? 2 : 1, actor: reviewed ? "admin" : "system", result, certainty,
      state: reviewed ? "parent-checked" : result === null ? "pending" : "scored", method: reviewed ? "parent" : "code",
      readAnswerText: text, mastery: { eligible: true }, regions: [{ regionId: "box", text, value: text, certainty, result: reviewed ? null : result }],
    },
  };
}

function publication(fake: FakeBookSupabase, family: SeedFamily, book: SeedBook, snapshot = baseSnapshot) {
  const savedBook = {
    bookId: book.workbookId, childId: family.childId,
    sheets: book.sheets.map(({ sheetId, attempt }, i) => ({ sheetId, attempt, startsDay: true, qr: { front: `front-${i}`, back: `back-${i}` } })),
  };
  const snapshotHash = sha256(canonicalJson(snapshot));
  const inputHash = bookInputHash(snapshotHash, savedBook);
  const inputPath = `${family.parentId}/${book.workbookId}/${inputHash}.json`;
  const metadata = { bank_snapshot_id: snapshot.id, bank_snapshot_hash: snapshotHash, input_hash: inputHash, input_path: inputPath };
  (fake.bookMetadata ??= {})[book.workbookId] = metadata;
  const allocation = { format: 1, snapshotId: snapshot.id, snapshotHash, book: savedBook, reasons: ["repeat", "unscanned"] };
  const allocationRow = { workbook_id: book.workbookId, child_id: family.childId, parent_id: family.parentId, workbook_number: book.number,
    input_hash: inputHash, input_path: inputPath, allocation };
  return { metadata, allocationRow, saved: { format: 1, snapshot, book: savedBook } };
}

async function history({ lateFail = false, savedReason = null, neverMarked = false }: {
  lateFail?: boolean; savedReason?: SeedSheet["reason"]; neverMarked?: boolean;
} = {}) {
  const fake = fakeBookSupabase();
  const parentId = "synthetic-parent";
  const childId = "synthetic-child";
  const otherChildId = "synthetic-sibling";
  const level = { id: LEVEL, display_name: "3", config: {} as Record<string, unknown> };
  const otherLevel = { id: OTHER_LEVEL, display_name: "3", config: {} };
  fake.bankLevels = [level, otherLevel];
  fake.bankSnapshots = [baseSnapshot, otherSnapshot].map((s) => ({ name: s.id, content_hash: sha256(canonicalJson(s)), level_id: s.level.id }));
  fake.bankSheets = [REPEATED, UNSCANNED, MASTERED].map((sheet_id) => ({ sheet_id, level_id: LEVEL }));
  fake.bankSheets.push({ sheet_id: OTHER_LEVEL_SHEET, level_id: "other-level" });
  const makeBook = (number: number, ...sheets: SeedSheet[]) => ({ workbookId: `book-${number}`, number, levels: [3], printedRevision: REV, sheets });
  const family: SeedFamily = { parentId, childId, books: [
    makeBook(1, sheet(REPEATED, 1, "new", "divide", "needs-team"), sheet(UNSCANNED, 1, "new"), sheet(MASTERED, 1, "new", "divide", "needs-team")),
    makeBook(2, sheet(REPEATED, 2, savedReason, "divide", "needs-team"), sheet(UNSCANNED, 2, "unscanned", "divide", "b2")),
    makeBook(3, sheet(REPEATED, 3, "repeat", "a3", "a3", "needs-team"), sheet(UNSCANNED, 3, "repeat", "b3", "b3")),
    makeBook(4, sheet(REPEATED, 2, "repeat", "divide", "needs-team")),
    { ...makeBook(5, sheet(OTHER_LEVEL_SHEET, 1, "new", "divide", "needs-team")), levels: [4] },
  ] };
  const sibling = { parentId, childId: otherChildId, books: [{ ...makeBook(1, sheet(REPEATED, 1, "new", "divide")), workbookId: "sibling-book" }] };
  await fake.seeder.seed(family);
  await fake.seeder.seed(sibling);
  const publications = family.books.map((book) => publication(fake, family, book, book.number === 5 ? otherSnapshot : baseSnapshot));
  const { allocationRow } = publications[1];
  fake.allocations = [allocationRow];

  const rows = family.books.flatMap((book) => seedRows(family, book).items);
  const firstTry = (item: typeof rows[number]): FirstTry | null => {
    if (lateFail && item.sheetId === REPEATED && item.attempt === 1) return null;
    if (item.sheetId === UNSCANNED && item.attempt === 1) return null;
    if (item.sheetId === REPEATED && item.attempt === 3 && item.itemId.endsWith("/front/3")) return null;
    if (item.sheetId === UNSCANNED && item.attempt === 2 && item.itemId.endsWith("/front/1")) return "blank";
    return item.sheetId !== MASTERED && item.itemId.includes("/front/") && item.questionNumber <= 2 ? "wrong" : "right";
  };
  const markId = (i: number) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
  const observations = neverMarked ? [] : rows.map((item, i) => effectiveRow(item, markId(i + 1), firstTry(item)));
  const siblingMark = effectiveRow(seedRows(sibling, sibling.books[0]).items[0], "00001", "wrong");
  let childVersion = neverMarked ? 0 : 1;
  let copies: ReturnType<typeof effectiveRow>[] = [];
  fake.markingItems = () => [...observations, ...copies].map(row => ({
    ...row, parent_id: parentId, child_id: childId, result_version: row.observation.resultVersion,
    "observation->>state": row.observation.state,
  }));
  fake.markingCommand = ({ p_action, p_parent, p_data }) => {
    expect(p_parent).toEqual(parentId);
    if (p_action === "revision") return childVersion;
    expect(p_action).toEqual("effective");
    const marks = p_data.child === childId ? [...observations, ...copies] : p_data.child === otherChildId ? [siblingMark] : [];
    return marks.filter((row) => row.id > (p_data.after ?? "")).slice(0, 100);
  };
  const read = () => readV2StruggleList(fake.db, childId, LEVEL);
  const rebuild = async (written = 8) => expect(await rebuildV2SheetResults(fake.db, childId)).toMatchObject({ status: "written", written, problems: [] });
  const publish = async (book: SeedBook, snapshot = baseSnapshot, graded = true) => {
    await fake.seeder.seed({ ...family, books: [book] });
    const issued = publication(fake, family, book, snapshot);
    if (!graded) return issued;
    const items = seedRows(family, book).items;
    for (const [index, item] of items.entries()) {
      observations.push(effectiveRow(item, markId(observations.length + 1), index < items.length - 3 ? "right" : "wrong"));
    }
    childVersion++;
    return issued;
  };
  const lateFirstAttemptFail = () => {
    for (const [index, item] of rows.entries()) {
      if (item.sheetId === REPEATED && item.attempt === 1) observations[index] = effectiveRow(item, observations[index].id, "wrong");
    }
    childVersion++;
  };
  const reviewUnreadable = () => {
    const index = observations.findIndex((row) => row.observation.result === null && row.expected.teaching.sheetId === REPEATED);
    observations[index] = effectiveRow(rows[index], observations[index].id, "wrong", true);
    childVersion++;
  };
  const addUntrustedEvidence = () => {
    const wrong = observations.find((row) => row.observation.result === "wrong")!;
    const pending = rows.find((item) => item.sheetId === REPEATED && item.attempt === 3 && item.shape === "needs-team")!;
    copies = [
      { ...wrong, id: markId(90001) },
      effectiveRow({ ...pending, printedRevision: "0".repeat(28) }, markId(90002), "wrong"),
      effectiveRow({ ...pending, pageId: "different-page" }, markId(90003), "wrong"),
      effectiveRow({ ...pending, attempt: 4 }, markId(90004), "wrong"),
    ];
  };
  if (!neverMarked) await rebuild();
  return { fake, family, level, otherLevel, read, rebuild, publish, reviewUnreadable, lateFirstAttemptFail, addUntrustedEvidence, allocationRow };
}

it.each(["insert", "pending update"] as const)("rebuilds the same sheet results after a concurrent %s without a revision change", async change => {
  const fake = fakeBookSupabase();
  const parentId = "parent", childId = "child";
  const sheets = Array.from({ length: 52 }, (_, i) => ({ ...sheet(`sheet-${i}`, 1, "new"), items: 20 }));
  const book = { workbookId: "book", number: 1, levels: [3], printedRevision: REV, sheets };
  const family = { parentId, childId, books: [book] };
  await fake.seeder.seed(family);
  const marks = seedRows(family, book).items.map((item, i) => {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
    return effectiveRow(item, id, i < 20 ? null : "right");
  });
  const pending = marks.shift()!;
  fake.markingItems = () => marks.map(row => ({
    ...row, parent_id: parentId, child_id: childId, result_version: row.observation.resultVersion,
    "observation->>state": row.observation.state,
  }));
  fake.markingCommand = ({ p_action, p_data }) => p_action === "revision" ? 1 :
    marks.filter(row => row.id > (p_data.after ?? "")).slice(0, 100);
  let pages = 0;
  fake.onRequest = (method, path, params) => {
    if (method !== "GET" || path !== "/rest/v1/scan_marking_items" || params.has("observation->>state")) return;
    if (++pages !== 2) return;
    if (change === "insert") marks.unshift(pending);
    else marks[0].observation.resultVersion++;
  };
  expect(await rebuildV2SheetResults(fake.db, childId)).toMatchObject({ status: "written", written: 52, problems: [] });
  expect(pages).toBe(4);
  const saved = fake.memory.tables.results.get(childId)!;
  expect(saved.reduce((sum, result) => sum + result.itemsScored, 0)).toBe(1020);
  expect(fake.memory.tables.resultsRevision.get(childId)).toBe(1);
});

it("loads and runs the marking rebuild without loading book replay", async () => {
  vi.resetModules();
  const replay = vi.fn(() => { throw new Error("book replay is unavailable"); });
  vi.doMock("@/lib/workbook-v2-publish/replay", replay);
  try {
    const { rebuildV2SheetResults: rebuild } = await import("./server");
    expect(await rebuild(fakeBookSupabase().db, "no-books")).toEqual({ status: "no-v2-books" });
    expect(replay).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock("@/lib/workbook-v2-publish/replay");
    vi.resetModules();
  }
});

describe("the server's current-level struggle list", () => {
  it("reads first tries from several books and counts each issued attempt and printed question once", async () => {
    const { fake, read, addUntrustedEvidence } = await history();
    addUntrustedEvidence();
    const start = fake.calls.length;
    expect(await read()).toEqual({
      sheets: [{ sheetId: REPEATED, repeatCount: 2, attempts: [
        { workbookId: "book-1", attempt: 1, reason: "new", result: "repeat" },
        { workbookId: "book-2", attempt: 2, reason: "repeat", result: "repeat" },
        { workbookId: "book-3", attempt: 3, reason: "repeat", result: "repeat" },
      ] }],
      items: [{ shape: "divide", wrongCount: 3 }],
      sheetsFailedAtLeastThreeTimes: 1,
    });
    const reads = fake.calls.slice(start);
    expect(reads.filter((call) => call.startsWith("POST ")).every((call) => call.startsWith("POST /rest/v1/rpc/scan_marking_command?"))).toBe(true);
    const completion = reads.findIndex((call) => call.startsWith("GET /rest/v1/scan_marking_revisions?"));
    const results = reads.findIndex((call) => call.startsWith("GET /rest/v1/child_sheet_results?"));
    expect(completion).toBeGreaterThanOrEqual(0);
    expect(results).toBeGreaterThan(completion);
  });

  it("uses the level thresholds and keeps the three-fail count independent", async () => {
    const { level, read } = await history();
    level.config = { struggle: { sheetRepeats: 3, itemWrongAnswers: 4 } };
    expect(await read()).toEqual({ sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 1 });
    level.config = { struggle: { sheetRepeats: 1, itemWrongAnswers: 2 } };
    const result = await read();
    expect(result.sheets.map(({ sheetId, repeatCount, attempts }) => [sheetId, repeatCount, attempts.map((attempt) => attempt.reason)])).toEqual([
      [REPEATED, 2, ["new", "repeat", "repeat"]], [UNSCANNED, 1, ["new", "unscanned", "repeat"]],
    ]);
    expect(result.items).toContainEqual({ shape: "needs-team", wrongCount: 2 });
    expect(result.sheetsFailedAtLeastThreeTimes).toBe(1);
  });

  it("never counts a practice-only sheet as a repeat or toward the three-fail count (UNI-328)", async () => {
    const { read, rebuild, publish } = await history();
    await publish({ workbookId: "book-6", number: 6, levels: [3], printedRevision: REV, sheets: [sheet(UNSCANNED, 4, "practice", "p4")] });
    await rebuild(9);
    const result = await read();
    expect(result.sheetsFailedAtLeastThreeTimes).toBe(1);
    expect(result.sheets.map((s) => s.sheetId)).toEqual([REPEATED]);
  });

  it("uses the next effective first try after the team resolves an unreadable mark", async () => {
    const { read, rebuild, reviewUnreadable } = await history();
    expect((await read()).items).toEqual([{ shape: "divide", wrongCount: 3 }]);
    reviewUnreadable();
    await expect(read()).rejects.toThrow(/sheet results are pending/);
    await rebuild();
    expect((await read()).items).toEqual([{ shape: "divide", wrongCount: 3 }, { shape: "needs-team", wrongCount: 3 }]);
  });

  it.each([false, true])("refuses a partial rebuild with an unmarked failed book (prior result: %s)", async (priorResult) => {
    const { fake, family, read, rebuild, publish, reviewUnreadable } = await history();
    const { childId, parentId } = family;
    const { items, results, resultsRevision } = fake.memory.tables;
    const workbookId = "ungraded-book";
    await publish({ workbookId, number: 6, levels: [3], printedRevision: REV, sheets: [sheet(REPEATED, 4, "repeat")] }, baseSnapshot, false);
    if (priorResult) await rebuild(9);
    const attempt = async () => (await read()).sheets.find((row) => row.sheetId === REPEATED)?.attempts.at(-1);
    expect(await attempt()).toMatchObject({ workbookId, attempt: 4, result: priorResult ? "unknown" : null });

    const printed = items.get(childId)!;
    printed.push({ ...printed.find((row) => row.workbookId === workbookId)! });
    reviewUnreadable();
    expect(await rebuildV2SheetResults(fake.db, childId)).toMatchObject({
      status: "written", marksVersion: 2, written: 8, problems: [expect.stringContaining("more than once")],
    });
    expect(resultsRevision.get(childId)).toBe(1);
    expect(results.get(childId)?.filter((row) => row.workbookId === workbookId).map((row) => row.marksVersion)).toEqual(priorResult ? [1] : []);
    expect(results.get(childId)?.filter((row) => row.workbookId !== workbookId).every((row) => row.marksVersion === 2)).toBe(true);
    resultsRevision.set("synthetic-sibling", 2);
    fake.onRequest = (_method, path, params) => {
      if (path !== "/rest/v1/scan_marking_revisions") return;
      expect(params.get("parent_id")).toBe(`eq.${parentId}`);
      expect(params.get("child_id")).toBe(`eq.${childId}`);
    };
    await expect(read()).rejects.toThrow(/sheet results are pending/);

    printed.pop();
    await rebuild(9);
    expect(resultsRevision.get(childId)).toBe(2);
    expect(await attempt()).toMatchObject({ workbookId, attempt: 4, result: "unknown" });
    expect((await read()).items).toEqual([{ shape: "divide", wrongCount: 3 }, { shape: "needs-team", wrongCount: 3 }]);
  });

  it.each([null, -1])("keeps never-marked history before its first results rebuild (completion: %s)", async (completion) => {
    const { fake, family, read, rebuild } = await history({ neverMarked: true });
    const { childId } = family;
    const { items, resultsRevision } = fake.memory.tables;
    if (completion !== null) resultsRevision.set(childId, completion);
    const attemptResults = async () => (await read()).sheets[0].attempts.map((attempt) => attempt.result);
    expect(await attemptResults()).toEqual([null, null, null]);

    const printed = items.get(childId)!;
    printed.push({ ...printed[0] });
    expect(await rebuildV2SheetResults(fake.db, childId)).toMatchObject({
      status: "written", marksVersion: 0, written: 5, problems: [expect.stringContaining("more than once")],
    });
    await expect(read()).rejects.toThrow(/sheet results are pending/);

    printed.pop();
    await rebuild();
    expect(resultsRevision.get(childId)).toBe(0);
    expect(await attemptResults()).toEqual(["unknown", "unknown", "unknown"]);
  });

  it("rejects mixed revisions when a mark changes during the read", async () => {
    const { fake, read, reviewUnreadable } = await history();
    fake.onRequest = (_method, path) => {
      if (path === "/rest/v1/workbook_item_answers") reviewUnreadable();
    };
    await expect(read()).rejects.toThrow(/marks changed during read/);
  });

  it("includes a book published and marked before the initial revision is observed", async () => {
    const { fake, read, rebuild, publish, reviewUnreadable } = await history();
    const atRevision = Promise.withResolvers<void>();
    const releaseRevision = Promise.withResolvers<void>();
    let paused = false;
    const start = fake.calls.length;
    fake.onRequest = async (_method, path) => {
      if (path.endsWith("/rpc/scan_marking_command") && !paused) {
        paused = true;
        atRevision.resolve();
        await releaseRevision.promise;
      }
    };
    const reading = read();
    await atRevision.promise;
    try {
      await publish({ workbookId: "newly-published", number: 6, levels: [3], printedRevision: REV,
        sheets: [sheet("new-sheet", 1, "new", ...Array<string>(10).fill("new-shape"))] });
      reviewUnreadable();
      await rebuild(9);
      fake.calls.length = start;
    } finally {
      releaseRevision.resolve();
    }
    expect((await reading).items).toEqual([
      { shape: "divide", wrongCount: 3 }, { shape: "needs-team", wrongCount: 3 }, { shape: "new-shape", wrongCount: 3 },
    ]);
    expect(fake.calls.slice(start).filter((call) => call.startsWith("GET /rest/v1/workbooks?"))).toHaveLength(1);
  });

  it.each([
    { name: "saved repeat", saved: "repeat", allocated: "unscanned", expected: "repeat" },
    { name: "saved unscanned", saved: "unscanned", allocated: "repeat", expected: "unscanned" },
    { name: "allocation repeat", allocated: "repeat", expected: "repeat" },
    { name: "allocation unscanned", allocated: "unscanned", expected: "unscanned" },
    { name: "no allocation", absent: true, expected: "unknown" },
    { name: "no allocation reasons", expected: "unknown" },
    { name: "a different book", allocated: "repeat", mismatch: "workbook_id", expected: "unknown" },
    { name: "a different sheet", allocated: "repeat", mismatch: "sheet", expected: "unknown" },
    { name: "a different attempt", allocated: "repeat", mismatch: "attempt", expected: "unknown" },
    { name: "a different page pair", allocated: "repeat", mismatch: "pages", expected: "unknown" },
  ] as const)("reads the reason after a late fail with $name", async (test) => {
    const { fake, family, level, read, rebuild, lateFirstAttemptFail, allocationRow } = await history({
      lateFail: true, savedReason: "saved" in test ? test.saved : null,
    });
    if ("absent" in test) fake.allocations = [];
    if (test.allocated !== undefined) allocationRow.allocation.reasons[0] = test.allocated;
    else if (fake.allocations?.length) delete (allocationRow.allocation as Partial<typeof allocationRow.allocation>).reasons;
    if ("mismatch" in test) {
      const { book } = allocationRow.allocation;
      if (test.mismatch === "workbook_id") allocationRow.workbook_id = "different-book";
      if (test.mismatch === "sheet") book.sheets[0].sheetId = "different-sheet";
      if (test.mismatch === "attempt") book.sheets[0].attempt = 3;
      if (test.mismatch === "pages") {
        const issued = fake.memory.tables.sheets.get(family.childId)!.find((row) => row.workbookId === "book-2" && row.sheetId === REPEATED)!;
        issued.frontPage = 3;
        issued.backPage = 4;
      }
      if (test.mismatch === "sheet" || test.mismatch === "attempt") {
        const hash = bookInputHash(allocationRow.allocation.snapshotHash, book);
        allocationRow.input_hash = hash;
        fake.bookMetadata!["book-2"].input_hash = hash;
      }
    }
    lateFirstAttemptFail();
    await rebuild();
    const result = await read();
    expect(result.sheets.map((row) => [row.sheetId, row.repeatCount])).toEqual(test.expected === "repeat" ? [[REPEATED, 2]] : []);
    expect(result.sheetsFailedAtLeastThreeTimes).toBe(1);
    level.config = { struggle: { sheetRepeats: 1 } };
    expect((await read()).sheets.find((row) => row.sheetId === REPEATED)?.attempts[1]).toEqual({
      workbookId: "book-2", attempt: 2, reason: test.expected, result: "repeat",
    });
  });

  it("keeps retired printed history after a level rename and excludes the other level with the same number", async () => {
    const { fake, level, otherLevel, read, publish, rebuild } = await history();
    level.display_name = "4";
    otherLevel.display_name = "4";
    fake.bankSheets = [
      { sheet_id: REPEATED, level_id: LEVEL, status: "retired" },
      { sheet_id: OTHER_LEVEL_SHEET, level_id: LEVEL, status: "approved" },
    ];
    for (const attempt of [2, 3]) {
      await publish({ workbookId: `other-level-${attempt}`, number: 4 + attempt, levels: [4], printedRevision: REV,
        sheets: [sheet(OTHER_LEVEL_SHEET, attempt, "repeat", ...Array<string>(10).fill("other-level-shape"))] }, otherSnapshot);
    }
    await rebuild(10);
    expect(await read()).toMatchObject({
      sheets: [{ sheetId: REPEATED, repeatCount: 2 }],
      items: [{ shape: "divide", wrongCount: 3 }],
      sheetsFailedAtLeastThreeTimes: 1,
    });
  });

  it("uses only verified saved input when the printed name and hash have no frozen match", async () => {
    const { fake, read, rebuild, publish } = await history();
    const { metadata, saved } = await publish({ workbookId: "saved-input-book", number: 6, levels: [3], printedRevision: REV,
      sheets: [sheet("saved-input-sheet", 1, "new", ...Array<string>(10).fill("saved-input-shape"))] },
    { ...baseSnapshot, level: { ...baseSnapshot.level, name: "4" } });
    await rebuild(9);
    const path = metadata.input_path;
    fake.files = new Map([[path, canonicalJson(saved)]]);
    expect((await read()).items).toContainEqual({ shape: "saved-input-shape", wrongCount: 3 });
    for (const changed of [
      { ...saved, snapshot: { ...saved.snapshot, level: { ...saved.snapshot.level, id: OTHER_LEVEL } } },
      { ...saved, book: { ...saved.book, bookId: "different-book" } },
    ]) {
      fake.files.set(path, canonicalJson(changed));
      await expect(read()).rejects.toThrow(/printed level unavailable/);
    }
    fake.files.delete(path);
    await expect(read()).rejects.toThrow(/printed level unavailable/);
    fake.onRequest = (_method, url) => {
      if (url.startsWith("/storage/v1/")) return Response.json({ message: "saved input read denied" }, { status: 403 });
    };
    await expect(read()).rejects.toThrow(/saved input read denied/);
  });

  it("reads qualifying books and items past the page limits and propagates later page errors", async () => {
    const { fake, read, rebuild, publish } = await history();
    const largeBook = {
      workbookId: "paged-book", number: 6, levels: [3], printedRevision: REV,
      sheets: [...Array.from({ length: 52 }, (_, i) => ({ sheetId: `filler-${i}`, attempt: 1, items: 20 })),
        sheet("last-paged-sheet", 1, "new", ...Array<string>(10).fill("paged-shape"))],
    };
    await publish(largeBook);
    await rebuild(61);
    for (const failOn of [null, "workbooks", "workbook_sheets", "child_sheet_results", "workbook_item_answers"]) {
      fake.onRequest = (_method, path, params) => {
        if (path.endsWith("/workbooks") && params.get("limit") !== "1") params.set("limit", "2");
        if (path.endsWith("/workbook_sheets") || path.endsWith("/child_sheet_results")) params.set("limit", "20");
        if (path === `/rest/v1/${failOn}` && (params.has("number") || params.has("id"))) {
          return Response.json({ message: "later page unavailable" }, { status: 403 });
        }
      };
      if (failOn) await expect(read()).rejects.toThrow(/later page unavailable/);
      else expect((await read()).items).toContainEqual({ shape: "paged-shape", wrongCount: 3 });
    }
  });

  it.each(["bank_levels", "bank_snapshots", "workbooks", "workbook_sheets", "workbook_v2_allocations", "child_sheet_results", "workbook_item_answers", "scan_marking_revisions", "rpc/scan_marking_command"])("propagates a failed %s read", async (relation) => {
    const { fake, read } = await history();
    fake.onRequest = (_method, path) => {
      if (path === `/rest/v1/${relation}`) return Response.json({ message: "fixture read failure" }, { status: 403 });
    };
    await expect(read()).rejects.toThrow(relation === "rpc/scan_marking_command" ? "marking_store" : "fixture read failure");
  });

  it("refuses invalid level settings and distinguishes an empty history from a read failure", async () => {
    const { fake, level, read } = await history();
    expect(await readV2StruggleList(fake.db, "no-books", LEVEL)).toEqual({ sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 0 });
    level.config = { struggle: { sheetRepeats: 0 } };
    await expect(read()).rejects.toThrow(/sheetRepeats must be a positive whole number/);
  });
});
