import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { allCases, casesOf, PARTS } from "./two-book-cohort.cases";
import { topicStarts, twoBooks } from "./two-book-cohort.fixtures";

vi.mock("server-only", () => ({}));

const { COHORT_BANK, COHORT_KIDS, COHORT_PATTERNS } = process.env;
const parts = Array.from({ length: PARTS }, (_, i) => i + 1);

it("runs every case of the cohort once, in one part file", () => {
  const named = (cases: readonly (readonly unknown[])[]) => cases.map(one => one.join("|")).sort();
  expect(named(parts.flatMap(casesOf))).toEqual(named(allCases));
  expect(new Set(named(allCases)).size).toBe(allCases.length);
  if (!COHORT_BANK && !COHORT_KIDS && !COHORT_PATTERNS) expect(allCases).toHaveLength(89);
  const files = readdirSync(import.meta.dirname).filter(name => /^two-book-cohort-\d+\.test\.ts$/.test(name)).sort();
  expect(files).toEqual(parts.map(part => `two-book-cohort-${part}.test.ts`));
  for (const part of parts) expect(readFileSync(`${import.meta.dirname}/two-book-cohort-${part}.test.ts`, "utf8")).toContain(`describePart(${part});`);
});

it("refuses a book before anything is reserved when no question fits a worked Solution", async () => {
  const short = inventedNewRulesLevelFive();
  const { books } = await twoBooks(short, 1, topicStarts(short).find(({ code }) => code === "5-10")!, "right");
  expect(books).toEqual([expect.objectContaining({ number: 1, outcome: "refused", reserved: 0,
    detail: expect.stringMatching(/^Sheet "invented-14-1", back, cannot provide an unused worked Solution/) })]);
});
