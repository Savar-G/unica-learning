import { describe, expect, it } from "vitest";
import { planBookDays, planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import { position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { buildBook, planBook, wholeBook, wholeBookFindings } from "@/lib/workbook-v2/build/build-book";
import { contentRulesFor } from "@/lib/workbook-v2/checks/content-rules";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { inventedLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { publishV2Book, resumeV2Book } from "./job";
import { CHILD, deps, memory, request, stopsBeforeUpload } from "./publish.fixtures";
import { readSavedInput, STORED_BOOK } from "./replay";

// The print has 8 questions on a page of fraction practice. Books on the old content rules were made, and printed, with
// fewer on some pages. They must still be made, resumed and rebuilt; a book on the new rules must match the print.
const SHORT = "invented-12-1";
const REFUSED = "the page has 4 items and needs 8 to match reference page 28";

function shortLevel() {
  const snapshot = inventedLevelFive();
  snapshot.sheets.find(sheet => sheet.id === SHORT)!.front.rows[0].items = 4;
  return snapshot;
}

function shortBook() {
  const snapshot = shortLevel();
  const bank = validateSnapshot(structuredClone(snapshot));
  if (!bank.ok) throw new Error(bank.problems.join("\n"));
  const size = { pagesPerDay: 9, days: 10 };
  const child = position({ childId: CHILD, startSheetId: SHORT }, [], [], [], bank.snapshot);
  if ("problems" in child) throw new Error(child.problems.join("\n"));
  const days = planBookDays(child, size, bank.snapshot);
  if (!days.ok) throw new Error(days.problems.join("\n"));
  const next = planNextBook({ ...size, bookId: "short-page", childId: CHILD, snapshot: bank.snapshot, position: child,
    qrTokens: Array.from({ length: 2 * days.sheets.length }, (_, n) => `short-page-${n}`) });
  if (!next.ok) throw new Error(next.problems.join("\n"));
  const old = { ...next.request, pageLayout: "level-5-compact" as const };
  return { old: { snapshot, book: old }, marked: { snapshot, book: { ...old, contentRules: "source-content-v1" as const } } };
}

/** How each path builds a book that has no content rules in its saved input. */
const OLD_PATHS = [["reserved but not published", { legacyContent: true }], ["published and rebuilt", STORED_BOOK]] as const;

describe("the question count of a Level 5 page", () => {
  it.each(OLD_PATHS)("keeps a short page of an old-rules book that is %s", async (_, options) => {
    const { old } = shortBook();
    const plan = planBook(old, undefined, undefined, options);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.pages[0].regions.filter(region => region.role === "slot")).toHaveLength(4);
    expect(wholeBookFindings(plan, 9)).toEqual([]);
    expect(await buildBook(old, fakeRenderer(), wholeBook(9), undefined, options)).toMatchObject({ status: "built" });
  });

  it("refuses the same short page in a new-rules book, also when it is rebuilt", async () => {
    const { marked } = shortBook();
    marked.snapshot = { ...marked.snapshot, level: { ...marked.snapshot.level, contentRules: "source-content-v1" } } as typeof marked.snapshot;
    for (const options of [{}, STORED_BOOK]) {
      const built = await buildBook(marked, fakeRenderer(), wholeBook(9), undefined, options);
      expect(built).toMatchObject({ status: "failed", findings: expect.arrayContaining([expect.objectContaining({ message: REFUSED })]) });
    }
  });
});

/** The last topic of the level as one book: 10 sheets, two days of 5, with a short first page. */
function lastTopic(marked: boolean) {
  const snapshot = inventedLevelFive();
  snapshot.sheets.find(sheet => sheet.id === "invented-20-1")!.front.rows[0].items = 4;
  return request({ requestKey: "short-page-book-01", region: undefined, pagesPerDay: 10,
    snapshot: marked ? { ...snapshot, level: { ...snapshot.level, contentRules: "source-content-v1" } } : snapshot,
    sheets: Array.from({ length: 10 }, (_, i) => ({ sheetId: `invented-20-${i + 1}`, attempt: 1, day: i < 5 ? 1 : 2, startsDay: i % 5 === 0 })) });
}

describe("the rules of a level version, from a new book to a rebuilt one", () => {
  it("publishes a version with no content rules on the old rules, and rebuilds the same book", async () => {
    const { store, files } = memory(), job = deps(store, files);
    const made = await publishV2Book(job, lastTopic(false));
    if (made.status !== "published") throw new Error(JSON.stringify(made));
    expect(store.tables.allocations[0].allocation.book).not.toHaveProperty("contentRules");
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode((await files.get(made.record.inputPath))!)));
    if (typeof saved === "string") throw new Error(saved);
    expect(saved.book).not.toHaveProperty("contentRules");
    const plan = planBook(saved, undefined, undefined, STORED_BOOK);
    expect(plan).toMatchObject({ ok: true, inputHash: made.record.inputHash });
    expect(plan.ok && plan.pages.some(page => page.sourceLayout)).toBe(false);
  });

  it("finishes a book of such a version that was reserved before its upload stopped", async () => {
    const { store, files } = memory(), job = deps(store, files), book = lastTopic(false);
    await expect(publishV2Book({ ...job, files: stopsBeforeUpload(files, new Error("upload interrupted")) }, book)).rejects.toThrow("upload interrupted");
    expect(store.tables.allocations).toHaveLength(1);
    expect(await resumeV2Book(job, { childId: book.childId, requestKey: book.requestKey, secondRequestKey: "unused-second-volume" }, book.snapshot)).toMatchObject({ status: "published" });
  });

  it("refuses the short page of a version with the new rules, before anything is reserved", async () => {
    const { store, files } = memory();
    const made = await publishV2Book(deps(store, files), lastTopic(true));
    expect(made).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(made)).toContain(REFUSED);
    expect(store.tables.allocations).toHaveLength(0);
  });

  it("reads the rules from the level version alone, never from its name", () => {
    expect(contentRulesFor({ name: "5" })).toBeUndefined();
    expect(contentRulesFor({ name: "9" })).toBeUndefined();
    expect(contentRulesFor({ name: "3", contentRules: "source-content-v1" })).toBe("source-content-v1");
    const level = inventedLevelFive();
    const unmarked = validateSnapshot(structuredClone(level));
    expect(unmarked).toMatchObject({ ok: true, snapshot: { level: { id: "level-5", name: "5" } } });
    expect(unmarked.ok && Object.hasOwn(unmarked.snapshot.level, "contentRules")).toBe(false);
    expect(validateSnapshot({ ...level, level: { ...level.level, contentRules: "latest" } })).toMatchObject({
      ok: false, problems: [expect.stringContaining('contentRules must be "source-content-v1"')],
    });
  });

  it("refuses a book that names rules its version does not have", () => {
    const { old } = shortBook();
    expect(planBook({ ...old, book: { ...old.book, contentRules: "source-content-v1" } })).toMatchObject({
      ok: false, problems: ['The book names content rules that "invented-level-five-v1" does not have.'],
    });
  });
});
