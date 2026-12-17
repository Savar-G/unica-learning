import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { failureLine, PATTERNS, topicStarts, twoBooks, type CohortRow, type Pattern } from "./two-book-cohort.fixtures";

vi.mock("server-only", () => ({}));

// Workbook 1, marking and Workbook 2 for invented children at every topic start. CI uses the invented level, where every
// book must be published. To try a question bank before it is frozen, name its file (and more children or patterns):
//   COHORT_BANK=<bank.json> COHORT_KIDS=4 COHORT_PATTERNS=right,repeats,barely,more,fewer \
//     npx vitest run src/lib/workbook-v2-publish/two-book-cohort.test.ts --maxWorkers=1
// With a bank, a book may also be refused for a listed reason, if nothing was reserved for it.
const { COHORT_BANK, COHORT_KIDS, COHORT_PATTERNS, COHORT_ONLY } = process.env;
const snapshot = COHORT_BANK ? contentOf(JSON.parse(readFileSync(COHORT_BANK, "utf8"))) as ReturnType<typeof inventedNewRulesLevelFive> : inventedNewRulesLevelFive();
const starts = topicStarts(snapshot);
const patterns = COHORT_PATTERNS ? COHORT_PATTERNS.split(",").filter((p): p is Pattern => (PATTERNS as readonly string[]).includes(p)) : undefined;

/** The refusals a bank may still give: its questions run out, or no question fits the worked Solution or the page. */
const LISTED = [/no eligible question/, /unused worked Solution/, /denominator floor/, /repeats an exercise/, /better complete question assignment/, /no distinct rewrite/];

type Case = [child: number, start: string, pattern: Pattern];
const everyStart = (children: number, shown: readonly Pattern[]): Case[] =>
  shown.flatMap(pattern => Array.from({ length: children }, (_, child) => child).flatMap(child => starts.map(({ code }): Case => [child, code, pattern])));
const cases: Case[] = patterns || COHORT_KIDS || COHORT_BANK
  ? everyStart(Number(COHORT_KIDS ?? 2), patterns ?? ["right", "repeats"])
  : [...everyStart(2, ["right", "repeats"]), ...(["barely", "more", "fewer"] as const).flatMap(pattern => ["5-1", "5-6", "5-13"].map((code): Case => [0, code, pattern]))];
const only = COHORT_ONLY?.split("|");

function check(row: CohortRow) {
  const last = row.books.at(-1)!;
  const { child, start, pattern } = row;
  const command = `${COHORT_BANK ? `COHORT_BANK=${COHORT_BANK} ` : ""}COHORT_KIDS=${child + 1} COHORT_PATTERNS=${pattern} COHORT_ONLY="${child}|${start}|${pattern}" npx vitest run src/lib/workbook-v2-publish/two-book-cohort.test.ts --maxWorkers=1`;
  if (last.outcome === "published") return;
  const listed = COHORT_BANK !== undefined && LISTED.some(reason => reason.test(last.detail ?? ""));
  if (last.reserved > 0 || !listed) throw new Error(failureLine(row, command));
}

describe("Workbook 1 and Workbook 2 of invented children", () => {
  it.each(cases.filter(c => !only || c.join("|") === only.join("|")))("child %i from %s, %s", async (child, code, pattern) => {
    const row = await twoBooks(snapshot, child, starts.find(start => start.code === code)!, pattern);
    check(row);
    if (COHORT_BANK) return;
    // "more" asks for 12 pages a day: too many sheets for one book, so the second order is printed as two. From 5-13 the
    // sheets left in the level fit one book.
    const printed = code === "5-20" ? [1] : pattern === "more" && code !== "5-13" ? [1, 2, 3] : [1, 2];
    expect(row.books.map(book => book.number)).toEqual(printed);
    if (pattern === "repeats" && code !== "5-20") expect(row.books[1].repeats.length).toBeGreaterThan(0);
  }, 120_000);
});
