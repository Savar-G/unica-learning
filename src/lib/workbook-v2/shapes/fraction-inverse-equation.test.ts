import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { checkBank } from "../build/check-bank";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fractionInverseEquation } from "./fraction-inverse-equation";

const examples = [
  "(x - 1/4) × 2/3 = 1/2",
  "1 ÷ (1 ÷ x - 1/3) = 3",
  "1/2 ÷ (x + 1/4) = 2/3",
  "1/2 ÷ x = 1/2",
  "x + 1/3 = 3/4, x = 5/12",
  "x = 11/5. Work out x + 2/5",
];
const side = (id: string) => ({
  template: "expressions-wide-1x10",
  instruction: "Find the answer and check it in the equation.",
  rows: [{ id, shape: fractionInverseEquation.id, items: examples.length, limits: { equations: examples } }],
});

describe("single-unknown fraction equations", () => {
  it("reads a variable divisor after skipping a pole and marks equivalent fractions", () => {
    const question = fractionInverseEquation.solveAgain(["1/2 ÷ (x + 1/4) = 2/3, x=□"]);
    if (!question) throw new Error("Could not read the printed fraction equation");
    const [part] = question.answer.parts;
    expect(matchAnswer("2/4", part)?.result).toBe("right");
    expect(matchAnswer("3/4", part)?.result).toBe("wrong");
    expect(fractionInverseEquation.solveAgain(["1/2 ÷ x = 1/2, x=□"])?.answer.parts[0].value).toBe("1");
    expect(fractionInverseEquation.solveAgain(["1/2 ÷ x = 0, x=□"])).toBeNull();
    expect(fractionInverseEquation.solveAgain(["1 ÷ (1 ÷ x - 1/3) = 3, x=□"])?.answer.parts[0].value).toBe("1 1/2");
  });

  it("reads a given-x prompt without a shown result", () => {
    const equation = "x = 11/5. Work out x + 2/5";
    const printed = fractionInverseEquation.solveAgain([`${equation}=□`]);
    expect(printed?.question).toEqual({ equation });
    expect(printed?.answer.parts[0].value).toBe("2 3/5");
    expect(fractionInverseEquation.answer({ equation })).toEqual(printed?.answer);
    expect(fractionInverseEquation.difficulty({ equation })).toBe(fractionInverseEquation.difficulty({ equation: "x + 2/5 = 13/5, x = 11/5" }));
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("checks a rendered missing operand and the common-value prompt", async () => {
    const snapshot = {
      format: 1, id: "inverse-practice", level: { id: "practice-level", name: "6" },
      topics: [{ id: "inverse-topic", code: "6-18", title: "Missing quantities", sheets: ["inverse-sheet"] }],
      sheets: [{ id: "inverse-sheet", firstPage: 1, front: side("front-equations"), back: side("back-equations") }],
    };
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1 });
    expect(report.problems).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 30_000);
});
