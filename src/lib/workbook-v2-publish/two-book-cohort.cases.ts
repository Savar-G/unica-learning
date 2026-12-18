import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { failureLine, PATTERNS, topicStarts, twoBooks, type CohortRow, type Pattern } from "./two-book-cohort.fixtures";

const { COHORT_BANK, COHORT_KIDS, COHORT_PATTERNS, COHORT_ONLY } = process.env;
const snapshot = COHORT_BANK ? contentOf(JSON.parse(readFileSync(COHORT_BANK, "utf8"))) as ReturnType<typeof inventedNewRulesLevelFive> : inventedNewRulesLevelFive();
const starts = topicStarts(snapshot);
const patterns = COHORT_PATTERNS ? COHORT_PATTERNS.split(",").filter((p): p is Pattern => (PATTERNS as readonly string[]).includes(p)) : undefined;

const LISTED = [/no eligible question/, /denominator floor/, /repeats an exercise/, /no distinct rewrite/];

const LEVEL_ENDS = ["5-16", "5-17", "5-18", "5-19"];
const SPLIT_AFTER_MORE = ["5-1", "5-6"];

export type Case = [child: number, start: string, pattern: Pattern];
const everyStart = (children: number, shown: readonly Pattern[]): Case[] =>
  shown.flatMap(pattern => Array.from({ length: children }, (_, child) => child).flatMap(child => starts.map(({ code }): Case => [child, code, pattern])));
export const allCases: readonly Case[] = patterns || COHORT_KIDS || COHORT_BANK
  ? everyStart(Number(COHORT_KIDS ?? 2), patterns ?? ["right", "repeats"])
  : [...everyStart(2, ["right", "repeats"]), ...(["barely", "more", "fewer"] as const).flatMap(pattern => ["5-1", "5-6", "5-13"].map((code): Case => [0, code, pattern]))];

export const PARTS = 6;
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
      if (pattern === "more" && SPLIT_AFTER_MORE.includes(code)) {
        expect(row.books).toEqual([
          expect.objectContaining({ number: 1, outcome: "published" }),
          expect.objectContaining({ number: 2, outcome: "published", sheets: 30 }),
          expect.objectContaining({ number: 3, outcome: "published", sheets: 30 }),
        ]);
      } else {
        expect(row.books.map(book => book.number)).toEqual(code === "5-20" ? [1] : [1, 2]);
      }
      if (pattern === "repeats" && code !== "5-20") expect(row.books[1].repeats.length).toBeGreaterThan(0);
    }, 120_000);
  });
}
