import { describe, expect, it } from "vitest";
import { COVER_PAGES, MAX_SHEETS, MAX_TOTAL_PAGES } from "../assemble/plan-book";
import { ANSWER_KINDS } from "../contract";
import { expectWithinBudget, MS_A_PAGE, timed } from "../testing/book-check-budget";
import { fakeRenderer } from "../testing/fake-renderer";
import { FULL_SIZE_PAGES_A_DAY, fullSizeCheckInput } from "../testing/full-size-book";
import { formatFinding } from "./book-checks";
import { pagesPerDayOf } from "./book-input";

describe("a full-size book of 120 pages", () => {
  it("is 58 sheets: 3 repeats first, the last day with one more sheet, and passes all three checks at under 55 ms of processor time a page", async () => {
    const { input, plan } = await fullSizeCheckInput(fakeRenderer());
    // "square-and-roots" is in the database check already; its shape (root.square-and-roots, #1407) is not registered yet.
    expect(new Set(plan.items.flatMap((i) => i.answer.parts.map((p) => p.kind)))).toEqual(new Set(ANSWER_KINDS.filter(kind => kind !== "solution-kind" && kind !== "square-and-roots")));
    expect(new Set(plan.items.map((i) => i.answer.parts[0].name))).toEqual(new Set(["answer", "x", "quotient", "blank-1", "thousands", "hundreds", "tens"]));
    expect(input.pages).toHaveLength(2 * MAX_SHEETS);
    expect(input.pages.length + COVER_PAGES).toBe(MAX_TOTAL_PAGES);
    expect(pagesPerDayOf(input)).toBe(FULL_SIZE_PAGES_A_DAY);
    expect(input.sheets.slice(0, 4).map((s) => s.attempt)).toEqual([2, 2, 2, 1]);
    expect(input.sheets.filter((s) => s.startsDay)).toHaveLength(19);
    const { findings, ms, totalMs, cpuMs } = timed(input);
    expect(findings.map(formatFinding)).toEqual([]);
    console.info(`120-page book, fake typesetter: ${JSON.stringify({ ...ms, totalMs, cpuMs })} ms`);
    expectWithinBudget(input, cpuMs, MS_A_PAGE.fake);
  }, 60_000);
});
