import { describe, expect, it } from "vitest";
import { planBookDays, planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import { position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { buildBook, planBook, wholeBook, wholeBookFindings } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { inventedLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { CHILD } from "./publish.fixtures";
import { STORED_BOOK } from "./replay";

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
  const { contentRules: _, ...old } = { ...next.request, pageLayout: "level-5-compact" as const };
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
    for (const options of [{}, STORED_BOOK]) {
      const built = await buildBook(marked, fakeRenderer(), wholeBook(9), undefined, options);
      expect(built).toMatchObject({ status: "failed", findings: expect.arrayContaining([expect.objectContaining({ message: REFUSED })]) });
    }
  });
});
