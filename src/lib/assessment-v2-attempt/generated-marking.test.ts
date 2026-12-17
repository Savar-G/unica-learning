import { describe, expect, it } from "vitest";
import { checkedRow, type CheckedTestQuestion, type ShapeTestRow } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { boxesProblem, markAnswerV2 } from "./marking";

// Build a reference table from candidate solutions, without calling the generator's
// arithmetic or solver. Match by the printed question, independently of row order.
type Answers = Map<string, number[]>;
const range = (min: number, max = min) => ({ min, max });
function checkRow(row: ShapeTestRow, expected: Answers, examples: (q: CheckedTestQuestion, answer: number[]) => void) {
  const result = checkedRow(row, SHAPES);
  if (!result.ok) throw Error(result.problem);
  expect(result.questions.length).toBe(expected.size);
  for (const q of result.questions) {
    const prompt = q.prompt.replace(/\s/g, "");
    const answer = expected.get(prompt);
    if (!answer) throw Error("Unexpected or repeated question " + prompt);
    expected.delete(prompt);
    expect(q.form).toBe(row.form);
    expect(q.boxes, prompt).toEqual(answer.map(String));
    checkMark(q, answer.map(String), true);
    examples(q, answer);
  }
  expect(expected.size).toBe(0);
}

function checkMark(q: CheckedTestQuestion, boxes: string[], right: boolean) {
  const key = { ...q, levelId: "sample", topicId: "sample" };
  expect(boxesProblem(q.form, boxes)).toBeNull();
  expect(markAnswerV2(boxes, key), q.prompt + " with " + boxes.join(", ")).toMatchObject({ ok: true, right });
}

describe("from a printed placement question to credit for the submitted boxes", () => {
  it("checks all 432 single-digit quotient and remainder combinations, including zero", () => {
    for (let d = 2; d <= 9; d++) {
      // A test row returns at most 30 questions. Keep each slice below the cap.
      for (let first = 0; first < 10; first += 3) {
        const last = Math.min(9, first + 2);
        const expected: Answers = new Map();
        for (let q = first; q <= last; q++) {
          for (let r = 0; r < d; r++) {
            if (q || r) expected.set(`${q * d + r}÷${d}=□R□`, [q, r]);
          }
        }
        const limits = { dividend: range(1, 89), divisors: [d], quotient: range(first, last), remainder: "any", form: "line" };
        checkRow({ id: "remainder", shape: "div.remainder", form: "quotient_remainder", limits }, expected, (item, [q, r]) => {
          checkMark(item, [String(q), ""], r === 0);
          checkMark(item, [String(q + 1), String(r)], false);
          checkMark(item, [String(q), String(r + 1)], false);
        });
      }
    }
  });

  it("checks all 152 linear equations with signed solutions and close decimal misses", () => {
    for (let c = 2; c <= 9; c++) {
      const expected: Answers = new Map();
      for (let x = -9; x <= 9; x++) expected.set(`${c}x+1=${c * x + 1},x=□`, [x]);
      const limits = { coefficient: range(c), solution: range(-9, 9) };
      checkRow({ id: "linear", shape: "eq.linear", form: "number", limits }, expected, (item, [x]) => {
        checkMark(item, [x + ".00"], true);
        checkMark(item, [x + ".01"], false);
      });
    }
  });

  it("checks all 361 ordered solutions, including swapped coordinates and equivalent fractions", () => {
    for (let x = -9; x <= 9; x++) {
      const expected: Answers = new Map();
      for (let y = -9; y <= 9; y++) expected.set(`x+y=${x + y},x-y=${x - y},(x,y)=□`, [x, y]);
      const limits = { x: range(x), y: range(-9, 9) };
      checkRow({ id: "pair", shape: "sys2.solve", form: "solution_pair", limits }, expected, (item, [a, b]) => {
        checkMark(item, [String(b), String(a)], a === b);
        checkMark(item, [a * 2 + "/2", b + ".0"], true);
        checkMark(item, [String(a), String(b + 1)], false);
      });
    }
  });

  it("projects both components of a checked complex product into signed number answers", () => {
    const limits = { real: range(2), imaginary: range(5) };
    const row = { id: "complex", shape: "complex.product", limits, form: "number" } satisfies ShapeTestRow;
    checkRow({ ...row, response: "real-part" }, new Map([["(2+5i)×iWhatistherealpart?", [-5]]]), (item) => {
      checkMark(item, ["5"], false);
      checkMark(item, ["2"], false);
    });
    checkRow({ ...row, response: "imaginary-coefficient" }, new Map([["(2+5i)×iWhatisthecoefficientofi?", [2]]]), (item) => {
      checkMark(item, ["-5"], false);
      checkMark(item, ["-2"], false);
    });
  });

  it("marks the exact larger root of a quadratic after clearing a fractional coefficient", () => {
    const limits = { form: "fractional-linear", size: range(5) };
    const row = { id: "larger-root", shape: "quadratic.formula", limits, form: "number", response: "larger-root" } satisfies ShapeTestRow;
    checkRow(row, new Map([["x^2+x/2=35/16Whatisthelargersolution?", [1.25]]]), (item) => {
      checkMark(item, ["1.250"], true);
      checkMark(item, ["-1.75"], false);
    });
  });

  it("requires reduced mixed answers only when the placement row requests it", () => {
    for (const lowestTerms of [true, false]) {
      for (let whole = 1; whole <= 4; whole++) {
        const expected: Answers = new Map();
        for (const top of [2, 3, 4]) expected.set(`${whole * 10 + top * 2}⁄10=□`, [whole, top, 5]);
        const limits = { bottom: range(10), whole: range(whole), wholeAnswer: "never", reduces: "only", unitFractionResult: "never" };
        checkRow({ id: "mixed", shape: "frac.to-mixed", form: "mixed_number", lowestTerms, limits }, expected, (item, [w, n, d]) => {
          checkMark(item, [w, n * 2, d * 2].map(String), !lowestTerms);
          checkMark(item, [w + 1, n, d].map(String), false);
        });
      }
    }
  });
});
