import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { exerciseDenominator } from "@/lib/workbook-v2/checks/content-rules";
import { valueOf } from "@/lib/workbook-v2/shapes/fraction-read";
import { inventedLevelFiveCohort, inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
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

it.each([
  ["5-6", ["invented-6-8", "invented-6-9", "invented-6-10"], 30],
  ["5-10", ["invented-10-8", "invented-10-9", "invented-10-10"], 28],
] as const)("prints half the questions at the late practice floor on %s", (_topic, ids, floor) => {
  const snapshot = inventedLevelFiveCohort();
  const sheets = ids.map(sheetId => ({ sheetId, attempt: 1, qr: { front: `${sheetId}-a`, back: `${sheetId}-b` } }));
  const plan = planBook({ snapshot, book: { bookId: "late-practice", childId: "test-child", sheets } });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  for (const sheetId of ids) for (const side of ["front", "back"] as const) {
    const denominators = plan.items.filter(item => item.sheetId === sheetId && item.side === side)
      .map(({ face }) => exerciseDenominator(face));
    expect(denominators).toHaveLength(8);
    expect(denominators.filter(denominator => denominator >= floor)).toEqual(Array(4).fill(floor));
  }
});

it("refuses a below-floor Workbook 1 before reserving or saving it", async () => {
  const level = inventedNewRulesLevelFive();
  const start = topicStarts(level).find(({ code }) => code === "5-6")!;
  const { books, inputs } = await twoBooks(level, 0, start, "right");
  expect(books).toEqual([expect.objectContaining({
    number: 1, outcome: "refused", reserved: 0, saved: 0,
    detail: expect.stringContaining('Sheet "invented-6-8" is below the source difficulty of this stage: fewer than half its practice questions reach the denominator floor.'),
  })]);
  expect(inputs).toEqual([]);
}, 120_000);

it("keeps the cap and practice floor together on the late synthetic 5-15 sheets", () => {
  const snapshot = inventedLevelFiveCohort();
  const ids = ["invented-15-8", "invented-15-9", "invented-15-10"];
  const sheets = ids.map(sheetId => ({ sheetId, attempt: 1, qr: { front: `${sheetId}-a`, back: `${sheetId}-b` } }));
  const plan = planBook({ snapshot, book: { bookId: "late-products", childId: "test-child", sheets } });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  for (const sheetId of ids) {
    const items = plan.items.filter(item => item.sheetId === sheetId && item.shape === "frac.mul");
    expect(items).toHaveLength(16);
    expect(items.filter(({ face }) => exerciseDenominator(face) >= 7).length).toBeGreaterThanOrEqual(8);
    expect(items.every(({ answer }) => (valueOf(answer.parts[0].value)?.bottom ?? BigInt(61)) <= 60)).toBe(true);
  }
});

// The sheets stored in the level say which pages print a Solution. A page that opens its topic without one prints no box.
it("publishes a Workbook 2 that opens a topic on a page with two operations and no stored Solution", async () => {
  const level = inventedLevelFiveCohort();
  const { books, inputs } = await twoBooks(level, 0, { id: "invented-15-7", code: "5-15" }, "right");
  expect(books).toEqual([1, 2].map(number => expect.objectContaining({ number, outcome: "published" })));
  const plan = planBook(JSON.parse(Buffer.from(inputs[1]).toString("utf8")));
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const opener = plan.pages.find(({ topicCode }) => topicCode === "5-20")!;
  expect(opener).toMatchObject({ sheetId: "invented-20-7", side: "front" });
  expect(new Set(plan.items.filter(({ sheetId, side }) => sheetId === opener.sheetId && side === "front").map(({ shape }) => shape))).toEqual(new Set(["frac.add", "frac.sub"]));
  expect(opener.regions.some(({ role }) => role === "example")).toBe(false);
}, 120_000);
