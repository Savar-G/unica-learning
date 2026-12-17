import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { planBook } from "@/lib/workbook-v2/build/build-book";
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

// The sheets stored in the level say which pages print a Solution. A page that opens its topic without one prints no box.
it("publishes a Workbook 2 that opens a topic on a page with two operations and no stored Solution", async () => {
  const level = inventedNewRulesLevelFive();
  const { books, inputs } = await twoBooks(level, 0, topicStarts(level).find(({ code }) => code === "5-16")!, "right");
  expect(books).toEqual([1, 2].map(number => expect.objectContaining({ number, outcome: "published" })));
  const plan = planBook(JSON.parse(Buffer.from(inputs[1]).toString("utf8")));
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const opener = plan.pages.find(({ topicCode }) => topicCode === "5-20")!;
  expect(opener).toMatchObject({ sheetId: "invented-20-7", side: "front" });
  expect(new Set(plan.items.filter(({ sheetId, side }) => sheetId === opener.sheetId && side === "front").map(({ shape }) => shape))).toEqual(new Set(["frac.add", "frac.sub"]));
  expect(opener.regions.some(({ role }) => role === "example")).toBe(false);
}, 120_000);
