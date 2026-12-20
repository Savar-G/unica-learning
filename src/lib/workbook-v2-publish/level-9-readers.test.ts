import { describe, expect, it } from "vitest";
import { answerPartProblem, matchAnswer } from "../workbook-v2/answer-kinds";
import { answerProblem } from "../workbook-v2/checks/answer-form";
import { readRadicalExpression, readRadicalSum } from "../workbook-v2/shapes/read-radical-expression";
import { readV2Region, v2ItemResult } from "@/lib/scan-marking-v2";
import { itemAnswer } from "@/lib/workbook-v2-publish/contract-writer";
import { ORDERED_ROOTS_SHAPE, type AnswerPart, type BookItem } from "../workbook-v2/contract";

const part = (kind: AnswerPart["kind"], value: string): AnswerPart => ({ name: "answer", kind, value });

describe("Level 9 exact roots and quadratic solutions", () => {
  it.each([
    ["root-value", "sqrt(2)/2", "1/√2", "right", "rationalize"],
    ["root-value", "sqrt(2)/2", "1/(2√2−√2)", "right", "rationalize"],
    ["root-value", "1/2", "1/√4", "right", "simplify"],
    ["root-value", "1/2", "1/(√2+2−√2)", "right", "simplify"],
    ["finished-root", "sqrt(2)/2", "1/√2", "wrong"],
    ["finished-root", "sqrt(2)/2", "√2/2", "right"],
    ["root-value", "sqrt(2)/2", "√(1/2)", "right", "simplify"],
    ["root-value", "sqrt(3)/2", "√12/4", "right", "simplify"],
    ["root-value", "sqrt(3)/2", "√12/3", "wrong"],
    ["finished-root", "(sqrt(2)+sqrt(6))/2", "(√6+√2)/2", "right"],
    ["finished-root", "(sqrt(2)+sqrt(6))/2", "√6/2+√2/2", "right"],
    ["root-value", "(sqrt(2)+sqrt(6))/2", "(√3+1)/√2", "right", "rationalize"],
    ["finished-root", "(sqrt(2)+sqrt(6))/2", "(√3+1)/√2", "wrong"],
    ["root-value", "2sqrt(3)", "√3+√3", "right", "simplify"],
    ["root-value", "sqrt(2)/2", "1/√0", null],
    ["finished-quadratic-root-set", "(±√6)/2", "±1/√(2/3)", "wrong"],
    ["finished-quadratic-root-set", "(±√6)/2", "-√6/2, √6/2", "right"],
    ["finished-quadratic-root-set", "(2±√6)/2", "1±√(3/2)", "wrong"],
    ["finished-quadratic-root-set", "(2±√6)/2", "1±√6/2", "right"],
    ["quadratic-root-set", "(-1+sqrt(5))/2, (-1-sqrt(5))/2", "(-1±√5)/2", "right"],
    ["quadratic-root-set", "(1±√5)/2", "(1-√5)/2 or (1+√5)/2", "right"],
    ["quadratic-root-set", "(1±√5)/2", "(2±√20)/4", "right", "simplify"],
    ["quadratic-root-set", "±sqrt(2)/2", "±1/√2", "right", "rationalize"],
    ["quadratic-root-set", "(1±√5)/2", "(1+√5)/2", "wrong"],
    ["quadratic-root-set", "-1/2, 3/2", "x=(1±2)/2", "right", "simplify"],
    ["quadratic-root-set", "±1/3", "x=1/3, x=-1/3", "right"],
    ["quadratic-root-set", "2", "2", "right"],
    ["quadratic-root-set", "2", "2, 2", null],
    ["quadratic-root-set", "2", "2±0", null],
    ["quadratic-root-set", "2", "2.0", null],
    ["quadratic-root-set", "2", "no solution", null],
  ] as const)("%s [%s] reads %s", (kind, key, input, result, note?: "simplify" | "rationalize") => {
    const answer = part(kind, key);
    expect(answerPartProblem(answer, kind)).toBeNull();
    const found = matchAnswer(input, answer);
    expect(found?.result ?? null).toBe(result);
    expect(found?.note).toBe(note);
  });

  it("extends the exact calculation for unlike roots while retaining the historical single-term print reader", () => {
    expect(readRadicalSum("(sqrt(3)+1)/sqrt(2)")?.value).toBe("(sqrt(2)+sqrt(6))/2");
    expect(readRadicalExpression("(sqrt(3)+1)/sqrt(2)")).toBeNull();
    expect(readRadicalExpression("1/sqrt(2)")).toBe("sqrt(2)/2");
    expect(matchAnswer("1/√2", part("radical", "sqrt(2)/2"))).toBeNull();
    expect(matchAnswer("(2±√20)/4", part("quadratic-solutions", "(1±√5)/2"))).toEqual({ result: "right", value: "(1±√5)/2" });
  });

  it("passes the specific right-answer note through scan marking", () => {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const region = { kind: "v2-answer" as const, id: "answer", box, printedReach: box, part: part("root-value", "sqrt(2)/2") };
    const read = (text: string) => readV2Region(region, { issue: null, state: "written" }, text, null);
    expect(read("1/√2")).toMatchObject({ result: "right", note: "rationalize", feedback: [
      "Your answer is right. Write it in simplest form.", "Make the denominator a whole number.",
    ] });
    expect(read("√8/4")).toMatchObject({ result: "right", note: "simplify", feedback: [
      "Your answer is right. Write it in simplest form.",
    ] });
    expect(read("1/√3")).toMatchObject({ result: "wrong" });
    expect(read("1/√3")).not.toHaveProperty("note");
  });
});

describe("Level 9 ranges, lines, coordinates and discrete responses", () => {
  it.each([
    ["y=2x+1", "2x=y-1", "Your equation is right. Write it in the form *y* = *mx* + *b*."],
    ["y=3", "2y=6", "Your equation is right. Write it in the form *y* = *b*."],
  ])("passes feedback for a rearranged equivalent of %s", (key, input, message) => {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const region = { kind: "v2-answer" as const, id: "answer", box, printedReach: box, part: part("line-equation", key) };
    expect(readV2Region(region, { issue: null, state: "written" }, input, null)).toMatchObject({
      result: "right", feedback: [message],
    });
  });

  it.each([
    ["exact-range", "x>=1/2", "2/4 ≤ x", "right"],
    ["exact-range", "1/4<x<=3/2", "3/2 ≥ x > 1/4", "right"],
    ["exact-range", "1/4<x<=3/2", "x > 0.25 and 6/4 >= x", "right"],
    ["exact-range", "1/4<x<=3/2", "1/4 <= x <= 3/2", "wrong"],
    ["exact-range", "1/4<x<=3/2", "x <= 3/2", "wrong"],
    ["exact-range", "1/4<x<=3/2", "1/4 < x >= 3/2", null],
    ["exact-range", "y<=3/2", "y < 2 and 1 1/2 >= y", "right"],
    ["exact-range", "y<=3/2", "x<=3/2", "wrong"],
    ["exact-range", "1/3<=y<5/6", "0.333333 <= y < 5/6", "wrong"],
    ["exact-range", "y=1/2", "2/4 ≤ y ≤ 0.5", "right"],
    ["exact-range", "empty set", "x < 1/2 and x >= 2/4", "right"],
    ["exact-range", "empty set", "No solution", "right"],
    ["line-equation", "y=1/2x-3", "y = 1/2x − 3", "right"],
    ["line-equation", "y=1/2x-3", "y = 0.5 × x − 3", "right"],
    ["line-equation", "y=1/2x-3", "x - 2y = 6", "right", "slope-intercept"],
    ["line-equation", "y=2x+3", "3+2x=y", "right", "slope-intercept"],
    ["line-equation", "y=2x+3", "y=3+2x", "right", "slope-intercept"],
    ["line-equation", "y=2x+3", "2x+3", null],
    ["line-equation", "y=2x+3", "y=2x-3", "wrong"],
    ["line-equation", "y=2x+3", "y=x²+3", null],
    ["line-equation", "y=3", "2y=6", "right", "slope-intercept"],
    ["line-equation", "x=2", "x = 2", "right"],
    ["line-equation", "x=1/2", "x = 0.5", "right"],
    ["line-equation", "x=2", "2x=4", "wrong"],
    ["ordered-coordinates", "(1/2, -3)", "(0.5, -3)", "right"],
    ["ordered-coordinates", "(1/2, -3)", "(-3, 1/2)", "wrong"],
    ["ordered-coordinates", "(1/2, -3)", "y=-3, x=1/2", null],
    ["whole-number-set", "none", "None", "right"],
    ["whole-number-set", "none", "0", "wrong"],
    ["whole-number-set", "0, 1, 2", "none", "wrong"],
    ["whole-number-set", "none", "empty set", null],
    ["whole-number-set", "2, 3, 4", "4, 2, 3", "right"],
    ["whole-number-set", "2, 3, 4", "4, 3, 2", "right"],
    ["whole-number-set", "2, 3, 4", "2, 3, 3, 4", "wrong"],
    ["whole-number-set", "2, 3, 4", "2, 3, 3", "wrong"],
    ["whole-number-set", "2, 3, 4", "2, 3", "wrong"],
    ["whole-number-set", "2, 4, 6", "2, 3, 4, 6", "wrong"],
    ["whole-number-set", "2, 3, 4", "1, 3, 4", "wrong"],
    ["whole-number-set", "2, 3, 4", "2, 3, 5", "wrong"],
    ["whole-number-set", "2, 3, 4", "2, 3, 4.5", null],
  ] as const)("%s [%s] reads %s", (kind, key, input, result, note?: "slope-intercept") => {
    const answer = part(kind, key);
    expect(answerPartProblem(answer, kind)).toBeNull();
    const found = matchAnswer(input, answer);
    expect(found?.result ?? null).toBe(result);
    expect(found?.note).toBe(note);
  });
});

it.each(["hours", "minutes"])("accepts exact mixed, improper and decimal quantities in %s", unit => {
  const key = { ...part("quantity", "4 1/2"), unit, fractionQuantity: true, decimalEquivalent: true } as const;
  expect(answerPartProblem(key, "quantity")).toBeNull();
  for (const text of ["4 1/2", "9/2", "4.5", `4.5 ${unit}`]) {
    expect(matchAnswer(text, key)).toMatchObject({ result: "right" });
  }
  expect(matchAnswer("4.05", key)).toEqual({ value: "4.05", result: "wrong" });
  const { decimalEquivalent, ...fractionOnly } = key;
  expect(decimalEquivalent).toBe(true);
  expect(matchAnswer("4.5", fractionOnly)).toBeNull();
});

it("admits and reads distinct numbered root and decimal boxes in order after replay", () => {
  const parts: AnswerPart[] = [
    { name: "blank-1", kind: "root-value", value: "sqrt(2)" },
    { name: "blank-2", kind: "decimal", value: "1.5" },
    { name: "blank-3", kind: "root-value", value: "sqrt(3)" },
  ];
  const item: BookItem = {
    id: "order", shape: ORDERED_ROOTS_SHAPE, shapeVersion: 1, sheetId: "fixture", rowId: "order", side: "front", number: 1,
    question: {}, face: { kind: "sequence", tokens: parts.map(part => ({ blank: part.name })) }, answer: { parts }, steps: [], difficulty: 1,
  };
  const saved = JSON.parse(JSON.stringify(itemAnswer(item, 1, 1, "fixture", "fixture")));
  expect(answerProblem({ parts: saved.parts }, saved.answerKind)).toBeNull();
  expect(answerProblem({ parts: [parts[1], parts[0], parts[2]] }, "ordered-roots")).not.toBeNull();
  expect(answerProblem({ parts }, "decimal")).not.toBeNull();
  const box = { x: 0, y: 0, width: 1, height: 1 };
  const read = (writes: string[]) => parts.map((key, i) =>
    readV2Region({ kind: "v2-answer", id: key.name, box, printedReach: box, part: key }, { issue: null, state: "written" }, writes[i], null));
  expect(v2ItemResult(saved.parts, read(["√2", "1.5", "√3"]))).toBe("right");
  expect(v2ItemResult(saved.parts, read(["√3", "1.5", "√2"]))).toBe("wrong");
  expect(v2ItemResult(saved.parts, read(["√2", "1.5", "√3"]).reverse())).toBeNull();
});
