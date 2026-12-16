import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { validateSnapshot } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { decimalStack } from "./decimal-stack";

const expressions = ["0.15 × 0.37", "12 + 3.75", "3.45 + 2.1", "4 - 0.25", "9.8 × 0.21", "9.91 - 2.8"];
// A book never prints an exercise twice (rules for every workbook, 2026-12-13): each face takes its own list, and
// the front lists a spare for the topic opener's Solution.
const frontList = [...expressions, "3.5 + 1.25"].sort();
const backExpressions = ["0.25 × 0.18", "14 + 2.35", "4.35 + 1.2", "6.4 × 0.32", "7 - 0.75", "8.73 - 1.6"];
const side = (id: string, listed: readonly string[]) => ({
  template: "decimal-stacks-2x3", instruction: "Calculate in columns.",
  rows: [{ id, shape: decimalStack.id, items: expressions.length, limits: { expressions: listed } }],
});
const snapshot = {
  format: 1, id: "decimal-practice", level: { id: "practice-level", name: "6" },
  topics: [{ id: "decimal-topic", code: "6-19", title: "Written decimal operations", sheets: ["decimal-sheet"] }],
  sheets: [{ id: "decimal-sheet", firstPage: 1, front: side("front-stacks", frontList), back: side("back-stacks", backExpressions) }],
};

describe("written decimal stacks", () => {
  it("aligns decimal points without inserting printed zeros", () => {
    const plan = planBook({ snapshot, book: {
      bookId: "decimal-book", childId: "test-child",
      sheets: [{ sheetId: "decimal-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const item = plan.items.find(item => item.side === "front" && item.face.kind === "column" && item.face.top === "3.45");
    if (!item) throw new Error("Missing decimal alignment example");
    const [page] = plan.pages;
    const question = page.regions.find(region => region.role === "question" && region.item === item.id);
    const letters = question?.ink.flatMap(ink => ink.kind === "text" ? [ink] : []) ?? [];
    const decimalPoints = letters.filter(ink => ink.text === ".");
    expect(decimalPoints).toHaveLength(2);
    expect(decimalPoints[0].rect.x).toBeCloseTo(decimalPoints[1].rect.x, 4);
    expect(letters.map(ink => ink.text).join("")).toBe("3.45+2.1");
    expect(matchAnswer("5.550", item.answer.parts[0])?.result).toBe("right");
    expect(matchAnswer("5.46", item.answer.parts[0])?.result).toBe("wrong");
  });

  it("rejects a listed operand wider than its template even when another answer uses more characters", () => {
    const draft = structuredClone(snapshot);
    const [row] = draft.sheets[0].front.rows;
    row.items = 2;
    row.limits.expressions = ["0.925 × 0.23", "100.12 + 0.1"];
    expect(validateSnapshot(draft)).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('100.12 + 0.1 = 100.22, needs 6 digit places')],
    });
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI))).each(["regular", "opener"])("draws, reads back and checks mixed decimal precisions on a %s", async (style) => {
    const [sheet] = snapshot.sheets;
    const opener = { ...sheet.front, template: "example-decimal-stacks-2x3",
      authoredExample: { equation: "13/10 + 9/20 = 7/4", explanation: "Write 1.30 and 0.45 with their decimal points lined up." } };
    const draft = style === "opener" ? { ...snapshot, sheets: [{ ...sheet, front: opener }] } : snapshot;
    const report = await checkBank(draft, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 30_000);
});
