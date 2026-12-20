import { describe, expect, it } from "vitest";
import { AREA_PROOF_TEMPLATE, type BookItem, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { checkReviewAlignment, checkReviewSolution, checkReviewSolutionReserve, checkReviewTypography, exceedsReviewAnswerCap, reviewSpellingHit, unreducedReviewInputs } from "./level-nine-review";

const rect: Rect = { x: 89.6, y: 180, w: 180, h: 16 };

function text(value: string, role: Extract<Ink, { kind: "text" }>["role"] = "body-large", align: "left" | "center" = "left"): Ink {
  return { kind: "text", rect, text: value, role, align };
}

const region = (role: Region["role"], ink: Ink[], item: string | null = null, at = rect): Region => ({
  id: role + (item ?? ""), role, rect: at, item, part: role === "answer" ? "answer" : null, ink,
});
const page = (regions: Region[], template = "working-math-6"): PageModel => ({
  id: "test/1/back", sheetId: "test", attempt: 1, side: "back", page: 194, levelName: "9", topicCode: "9-10",
  topicTitle: "Inequalities", instruction: "Write the range.", template, size: { w: 612, h: 792 }, qr: "", captures: [], regions,
});

describe("Level 9 review print checks", () => {
  it.each(["x^2 + 1", "sqrt(5)", "2x <= 3", "x >= 3", "x<-1", "3/4"])("reports ASCII notation in %s", value => {
    const rules: string[] = [];
    checkReviewTypography(page([region("question", [text(value)])]), rule => rules.push(rule));
    expect(rules).toContain("R6-ascii-notation");
  });

  it("flags the old p194 arrow, an axis hyphen and mixed math and prose fonts", () => {
    const rules: string[] = [];
    checkReviewTypography(page([
      region("question", [text("x<-1 and x>=2, x"), text("=", "horizontal-fact")]),
      region("graph", [text("-3", "time-log")]),
      region("example", [text("Draw a line.", "example-maths"), text("Use its slope.")]),
    ]), rule => rules.push(rule));
    expect(rules).toEqual(["R6-ascii-notation", "R6-hyphen-minus", "R6-font-family"]);
  });

  it("accepts one text family, STIX notation, true minus, and hyphenated prose", () => {
    const rules: string[] = [];
    const notation: Ink = { kind: "math", rect, role: "body-large", align: "left", notation: {
      kind: "row", items: [
        { kind: "var", name: "x" }, { kind: "sign", sign: "≤" }, { kind: "sign", sign: "−" }, { kind: "num", text: "3" },
      ],
    } };
    checkReviewTypography(page([region("question", [text("Draw a number-line."), notation]), region("graph", [notation])]), rule => rules.push(rule));
    expect(rules).toEqual([]);
  });

  it("includes the ordinary p370 row in the proof template and catches separate answer rails", () => {
    const make = (number: number): BookItem => ({
      id: `test/1/back/${number}`, sheetId: "test", side: "back", rowId: "practice", number, shape: "geometry.foot",
      shapeVersion: 1, question: "Foot H past A; PH20,AH15; PA", face: expressionFace("2x"),
      steps: [], difficulty: 1, answer: { parts: [{ name: "answer", kind: "whole-number", value: "25" }] },
    });
    const items = [make(1), make(2)];
    const check = (align: "left" | "center", secondBox: number) => {
      const rules: string[] = [];
      const model = page(items.flatMap(item => [
        region("label", [], item.id, { ...rect, x: 58 }),
        region("question", [text("Foot H past A; PH20,AH15; PA", "body-large", align)], item.id),
        region("answer", [], item.id, { ...rect, x: item.number === 1 ? 320 : secondBox }),
      ]), AREA_PROOF_TEMPLATE);
      checkReviewAlignment(model, items, rule => rules.push(rule));
      return rules;
    };
    expect(check("center", 330)).toEqual(["R6-proof-row-alignment", "R6-proof-row-alignment", "R6-box-rail"]);
    expect(check("left", 320)).toEqual([]);
  });

  it("applies reduced-input exemptions to the item skill and caps only answer denominators", () => {
    expect(unreducedReviewInputs("x^2 + x/2 = 24/16", "quadratic.formula")).toEqual(["24/16"]);
    expect(unreducedReviewInputs("x^2/2 − x/2 = 1", "quadratic.formula")).toEqual([]);
    expect(unreducedReviewInputs("Rename 24/16.", "frac.to-mixed")).toEqual([]);
    expect(unreducedReviewInputs("x^2 + x/2 = 15/16", "quadratic.formula")).toEqual([]);
    expect(exceedsReviewAnswerCap(BigInt(64))).toBe(true);
    expect(exceedsReviewAnswerCap(BigInt(60))).toBe(false);
  });

  it("fails the p124 US instruction and accepts each locale's spelling", () => {
    expect(reviewSpellingHit("practising", "US")).toBe(true);
    expect(reviewSpellingHit("practicing", "US")).toBe(false);
    expect(reviewSpellingHit("practising", "CA")).toBe(false);
  });

  it("compares exact rational givens before dropping spaces in the prompt", () => {
    const echoes = (given: string, practice: string) => {
      const rules: string[] = [];
      checkReviewSolution([`x + ${given} = 5`, "Subtract the given number from 5."],
        [`x + ${practice} = 5`], rule => rules.push(rule));
      return rules.includes("R2-solution-echo");
    };
    expect(echoes("1 3/11", "13/11")).toBe(false);
    expect(echoes("1 3/11", "14/11")).toBe(true);
    expect(echoes("1 1/2", "1.50")).toBe(true);
    expect(echoes(".5", "1/2")).toBe(true);
    expect(echoes("x^2/2", "x^1")).toBe(false);
  });

  it.each([[3.9, true], [4.0, false]])("checks a Solution with %s pt below its last line", (reserve, expected) => {
    const rules: string[] = [];
    const panel = region("example", [text("Check the result.")], null, { ...rect, h: rect.h + reserve });
    checkReviewSolutionReserve(page([panel]), rule => rules.push(rule));
    expect(rules.includes("R6-solution-reserve")).toBe(expected);
  });

  it("requires a worked step and fails a repeated example on either face", () => {
    const check = (lines: string[], prompts: string[]) => {
      const rules: string[] = [];
      checkReviewSolution(lines, prompts, rule => rules.push(rule));
      return rules;
    };
    expect(check(["x^2=9, x = -3, 3", "x^2=9, x = -3, 3"], ["x²=9", "x^2=25"])).toContain("R2-solution-method");
    expect(check(["x^2=9", "Take square roots: x = ±3."], ["x^2=25", "x^2=9"])).toContain("R2-solution-echo");
    expect(check(["x^2=49", "Take square roots: x = ±7."], ["x^2=25", "x^2=9"])).toEqual([]);
  });
});
