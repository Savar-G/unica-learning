import { describe, expect, it } from "vitest";
import { COVER_PAGES, MAX_SHEETS, MAX_TOTAL_PAGES } from "../assemble/plan-book";
import { ANSWER_KINDS } from "../contract";
import { openRenderer } from "../render/typst";
import { fakeRenderer } from "../testing/fake-renderer";
import { FULL_SIZE_PAGES_A_DAY, fullSizeCheckInput } from "../testing/full-size-book";
import { skipTypstTests, testAssets } from "../testing/typst";
import { BOOK_CHECK_STEPS, formatFinding, type BookCheckInput, type BookFinding } from "./book-checks";
import { pagesPerDayOf } from "./book-input";

describe("a full-size book of 120 pages", () => {
  function timed(input: BookCheckInput) {
    const ms: Record<string, number> = {};
    const findings: BookFinding[] = [];
    const cpu = process.cpuUsage();
    const start = performance.now();
    for (const [name, step] of Object.entries(BOOK_CHECK_STEPS)) {
      const at = performance.now();
      findings.push(...step(input));
      ms[name] = Math.round(performance.now() - at);
    }
    const used = process.cpuUsage(cpu);
    return { findings, ms, totalMs: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000) };
  }

  const MS_A_PAGE = { fake: 55, typst: 90 } as const;

  function expectWithinBudget(input: BookCheckInput, renderer: keyof typeof MS_A_PAGE) {
    const budget = MS_A_PAGE[renderer];
    const { findings, ms, totalMs, cpuMs } = timed(input);
    const perPage = cpuMs / input.pages.length;
    console.info(`120-page book, ${renderer}: ${JSON.stringify({ ...ms, totalMs, cpuMs, perPage })} ms`);
    expect(findings.map(formatFinding)).toEqual([]);
    expect(perPage, `${renderer} used ${cpuMs} ms of processor time over ${input.pages.length} pages`).toBeLessThan(budget);
  }

  it("is 58 sheets: 3 repeats first, the last day with one more sheet, and passes all three checks at under 55 ms of processor time a page", async () => {
    const { input, plan } = await fullSizeCheckInput(fakeRenderer());
    expect(new Set(plan.items.flatMap((i) => i.answer.parts.map((p) => p.kind)))).toEqual(new Set(ANSWER_KINDS.filter(kind => kind !== "solution-kind" && kind !== "square-and-roots")));
    expect(new Set(plan.items.map((i) => i.answer.parts[0].name))).toEqual(new Set(["answer", "x", "quotient", "blank-1", "thousands", "hundreds", "tens"]));
    expect(input.pages).toHaveLength(2 * MAX_SHEETS);
    expect(input.pages.length + COVER_PAGES).toBe(MAX_TOTAL_PAGES);
    expect(pagesPerDayOf(input)).toBe(FULL_SIZE_PAGES_A_DAY);
    expect(input.sheets.slice(0, 4).map((s) => s.attempt)).toEqual([2, 2, 2, 1]);
    expect(input.sheets.filter((s) => s.startsDay)).toHaveLength(19);
    expectWithinBudget(input, "fake");
  });

  it.skipIf(skipTypstTests())("passes all three checks at under 90 ms of processor time a page with the page images of Typst", async () => {
    const { input } = await fullSizeCheckInput(await openRenderer(testAssets()));
    expectWithinBudget(input, "typst");
  });
});
