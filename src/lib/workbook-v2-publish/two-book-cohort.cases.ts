// The cases of two-book-cohort-<part>.test.ts. One file with all of them takes longer than a CI step may, so each part
// file runs its share, and two-book-cohort-parts.test.ts proves that the shares add up to the whole list.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { inventedCohortLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { failureLine, PATTERNS, topicStarts, twoBooks, type CohortRow, type Pattern } from "./two-book-cohort.fixtures";

// Workbook 1, marking and Workbook 2 for invented children at every topic start. CI uses an invented level, where every
// book must be published. To try a question bank before it is frozen, name its file (and more children or patterns):
//   COHORT_BANK=<bank.json> COHORT_KIDS=4 COHORT_PATTERNS=right,repeats,barely,more,fewer \
//     npx vitest run src/lib/workbook-v2-publish/two-book-cohort- --maxWorkers=1
// With a bank, a book may also be refused for a listed reason, if nothing was reserved for it.
const { COHORT_BANK, COHORT_KIDS, COHORT_PATTERNS, COHORT_ONLY } = process.env;
const snapshot = COHORT_BANK ? contentOf(JSON.parse(readFileSync(COHORT_BANK, "utf8"))) as ReturnType<typeof inventedCohortLevelFive> : inventedCohortLevelFive();
const starts = topicStarts(snapshot);
const patterns = COHORT_PATTERNS ? COHORT_PATTERNS.split(",").filter((p): p is Pattern => (PATTERNS as readonly string[]).includes(p)) : undefined;

/** The refusals a bank may still give: its questions run out, or no question fits the worked Solution or the page. */
const LISTED = [/no eligible question/, /unused worked Solution/, /denominator floor/, /repeats an exercise/, /no distinct rewrite/];

/**
 * The starts whose Workbook 1 holds every sheet left in the level. With every answer right the queue is then empty, so
 * there is no Workbook 2: the queue holds every sheet left to the end of the level (assemble/plan-book.ts, nextBookSheets).
 */
const LEVEL_ENDS = ["5-17", "5-18", "5-19"];

export type Case = [child: number, start: string, pattern: Pattern];
const everyStart = (children: number, shown: readonly Pattern[]): Case[] =>
  shown.flatMap(pattern => Array.from({ length: children }, (_, child) => child).flatMap(child => starts.map(({ code }): Case => [child, code, pattern])));
export const allCases: readonly Case[] = patterns || COHORT_KIDS || COHORT_BANK
  ? everyStart(Number(COHORT_KIDS ?? 2), patterns ?? ["right", "repeats"])
  : [...everyStart(2, ["right", "repeats"]), ...(["barely", "more", "fewer"] as const).flatMap(pattern => ["5-1", "5-6", "5-13"].map((code): Case => [0, code, pattern]))];

export const PARTS = 6;
/** Every sixth case: a late start makes shorter books, so each part gets early and late starts. */
export const casesOf = (part: number): Case[] => allCases.filter((_, i) => i % PARTS === part - 1);

function check(row: CohortRow) {
  const last = row.books.at(-1)!;
  const { child, start, pattern } = row;
  const command = `${COHORT_BANK ? `COHORT_BANK=${COHORT_BANK} ` : ""}COHORT_KIDS=${child + 1} COHORT_PATTERNS=${pattern} COHORT_ONLY="${child}|${start}|${pattern}" npx vitest run src/lib/workbook-v2-publish/two-book-cohort- --maxWorkers=1`;
  if (last.outcome === "published") return;
  const listed = COHORT_BANK !== undefined && LISTED.some(reason => reason.test(last.detail ?? ""));
  if (last.reserved > 0 || !listed) throw new Error(failureLine(row, command));
}

export function describePart(part: number) {
  const cases = casesOf(part).filter(c => !COHORT_ONLY || c.join("|") === COHORT_ONLY);
  describe("Workbook 1 and Workbook 2 of invented children", () => {
    if (cases.length === 0) it.skip("has no case in this part");
    it.each(cases)("child %i from %s, %s", async (child, code, pattern) => {
      const row = await twoBooks(snapshot, child, starts.find(start => start.code === code)!, pattern);
      if (!COHORT_BANK && pattern === "right" && LEVEL_ENDS.includes(code)) {
        const left = snapshot.topics.slice(starts.findIndex(start => start.code === code)).flatMap(topic => topic.sheets);
        expect(row.books).toEqual([
          expect.objectContaining({ number: 1, outcome: "published", sheets: left.length }),
          expect.objectContaining({ number: 2, outcome: "refused", reserved: 0, detail: expect.stringMatching(/^The queue has 0 sheets/) }),
        ]);
        return;
      }
      check(row);
      if (COHORT_BANK) return;
      expect(row.books.map(book => book.number)).toEqual(code === "5-20" ? [1] : [1, 2]);
      if (pattern === "repeats" && code !== "5-20") expect(row.books[1].repeats.length).toBeGreaterThan(0);
    }, 120_000);
  });
}
