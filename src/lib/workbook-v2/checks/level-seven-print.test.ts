import type { PinnedQuestion } from "../build/pinned-questions";
import { describe, expect, it } from "vitest";
import { mathToken, wordToken } from "../contract";
import { SHAPES } from "../shapes";
import { inlineAnswerColumnAligned } from "./compact-equation-print";
import { levelSevenPrintProblems } from "./level-seven-print";

const collect = SHAPES.get("alg.collect-terms")!;
type TestSide = { rows: { id: string; shape: typeof collect }[]; fixedPractice: { CA: PinnedQuestion[] } };

const sheet = (expressions: string[]): { id: string; front: TestSide; back: TestSide } => ({
  id: "l7-t13-s03",
  front: {
    rows: [{ id: "a-practice", shape: collect }],
    fixedPractice: { CA: expressions.map(expression => ({ rowId: "a-practice", question: { expression }, answers: [] })) },
  },
  back: { rows: [], fixedPractice: { CA: [] } },
});

describe("levelSevenPrintProblems", () => {
  it("fails a printed 1x an explicit unit multiplier and an already-whole term, and passes the same sums written plainly", () => {
    const problems = levelSevenPrintProblems([sheet(["1x + 8 + 5x", "2x/2 + 7x/2", "x + 8 + 5x", "x/9 + 2x/9", "7x - 1(3x + 6)"])]);
    expect(problems).toEqual([
      expect.stringContaining("question 1: printed-unit-coefficient"),
      expect.stringContaining("question 2: already-whole-term"),
      expect.stringContaining("question 2: reducible-input (2x/2)"),
      expect.stringContaining("question 5: printed-unit-coefficient"),
    ]);
    expect(levelSevenPrintProblems([sheet(["x + 8 + 5x", "x/9 + 2x/9", "7x - x", "7x - (3x + 6)"])])).toEqual([]);
  });

  it("rejects mixed and proper answers with a denominator containing a prime factor above 12", () => {
    const practice = sheet(["3/13 + 4/13 + 9/13", "1/26 + 1/13", "2/9 + 4/9 + 7/9", "1/24 + 1/6", "1/49 + 2/49"]);
    practice.front.rows[0].shape = SHAPES.get("frac.expression")!;
    expect(levelSevenPrintProblems([practice])).toEqual([
      expect.stringContaining("question 1: answer-denominator-prime-factor (1 3/13)"),
      expect.stringContaining("question 2: answer-denominator-prime-factor (3/26)"),
    ]);
  });

  it("fails a loose period in a fixed story prompt", () => {
    const practice = sheet(["2x + 3x"]);
    practice.front.rows[0].shape = {
      ...collect,
      face: () => ({
        kind: "story", tokens: [wordToken("Use"), mathToken("8"), wordToken(".")],
        unit: "pieces", blank: "answer",
      }),
    };
    expect(levelSevenPrintProblems([practice])).toEqual([
      expect.stringContaining("question 1: loose-punctuation"),
    ]);
  });
});

it("checks reduced equation answers against the cap of twelve", () => {
  const practice = sheet([]);
  practice.front.rows[0].shape = SHAPES.get("eq.linear-exact")!;
  practice.front.fixedPractice.CA = ["13x = 1", "12x = 1", "24x = 2"].map(equation =>
    ({ rowId: "a-practice", question: { equation }, answers: [] }));
  expect(levelSevenPrintProblems([practice])).toEqual([
    expect.stringContaining("equation-solution-denominator (1/13)"),
    expect.stringContaining("answer-denominator-prime-factor (1/13)"),
  ]);
});

it("checks cube bases after substitution and grouping", () => {
  const practice = sheet([]);
  practice.front.rows[0].shape = SHAPES.get("alg.substitute-exact")!;
  practice.front.fixedPractice.CA = ["At a = -9, b = 2, (a - b)^3", "At x = -10, x^3", "At x = -11, x^2"].map(prompt =>
    ({ rowId: "a-practice", question: { prompt }, answers: [] }));
  expect(levelSevenPrintProblems([practice])).toEqual([
    expect.stringContaining("question 1: cube-base-limit"),
  ]);
});

it("allows one inline answer rail and rejects a ragged rail", () => {
  expect(inlineAnswerColumnAligned([192, 192, 192])).toBe(true);
  expect(inlineAnswerColumnAligned([192, 192.02, 192])).toBe(false);
  expect(inlineAnswerColumnAligned([192])).toBe(true);
});

it("caps answer denominators without capping the given fractions", () => {
  const practice = sheet(["5/77 + 72/77", "1/64 + 1/32"]);
  practice.front.rows[0].shape = SHAPES.get("frac.expression")!;
  expect(levelSevenPrintProblems([practice])).toEqual([
    expect.stringContaining("question 2: answer-denominator-cap (3/64)"),
  ]);
});

it("checks reduced givens in numeric and grouped algebraic fractions unless the lesson teaches rewriting", () => {
  const practice = sheet(["x/2 + (4x + 2)/6", "x/7 + x/85"]);
  expect(levelSevenPrintProblems([practice])).toEqual([
    expect.stringContaining("question 1: reducible-input ((4x + 2)/6)"),
    expect.stringContaining("question 2: answer-denominator-cap"),
    expect.stringContaining("question 2: answer-denominator-prime-factor"),
  ]);
  const rewritten = sheet(["(2x + 4)/6"]);
  const back = rewritten.back;
  expect(levelSevenPrintProblems([{ ...rewritten, back, front: { ...rewritten.front, instruction: "Rename each fraction." } }])).toEqual([]);
  expect(levelSevenPrintProblems([{ ...rewritten, back, front: { ...rewritten.front, instruction: "Show your work and simplify." } }]))
    .toEqual([expect.stringContaining("reducible-input ((2x + 4)/6)")]);
});

it("checks the signed divisor and accepts the replacement on p-153", () => {
  const practice = sheet(["(-7)^2 ÷ (-7)", "(-12)^2 ÷ (-8)", "11 × 1", "(-4)^2 ÷ 8", "2^2 ÷ 2"]);
  practice.front.rows[0].shape = SHAPES.get("int.expression")!;
  expect(levelSevenPrintProblems([practice])).toEqual([
    expect.stringContaining("question 1: answer-equals-given ((a) final operand (-7)"),
    expect.stringContaining("question 3: answer-equals-given ((a) final operand 11"),
    expect.stringContaining("question 5: answer-equals-given ((a) final operand 2"),
  ]);
});

it("finds shared groups in p-195, including between a pin and the Solution", () => {
  const practice = sheet(["(1/2 - 1/3)(-3/4 + 3/8)", "(1/2 - 3/4)(-3/4 + 3/8)", "(1/3 - 5/6)(-3/4 + 1/2)"]);
  practice.front.rows[0].shape = SHAPES.get("int.expression")!;
  const front = { ...practice.front, authoredExample: {
    equation: "(1/2 - 2/3)(-3/4 + 3/8) = 1/16", explanation: "Calculate each group, then multiply.",
  } };
  expect(levelSevenPrintProblems([{ ...practice, front }])).toEqual([
    expect.stringContaining("Solution and question 1: one-number-change (shared whole part"),
    expect.stringContaining("Solution and question 2: one-number-change (shared whole part"),
    expect.stringContaining("question 1 and question 2: one-number-change (shared whole part"),
  ]);
});

it.each([["4x + 3 = 2x + 7", "5x + 3 = 3x + 9"], ["6x + 3 = 4x + 11", "7x + 3 = 5x + 13"]])(
  "finds a recurring right-hand coefficient in %s and %s",
  (first, second) => {
    const practice = sheet([]);
    practice.front.rows[0].shape = SHAPES.get("eq.linear-exact")!;
    const pin = (equation: string) => ({ rowId: "a-practice", question: { equation }, answers: [] });
    practice.front.fixedPractice.CA = [pin(second)];
    expect(levelSevenPrintProblems([practice])).toEqual([]);
    practice.front.fixedPractice.CA.unshift(pin(first));
    expect(levelSevenPrintProblems([practice])).toEqual([
      expect.stringContaining("question 1 and question 2: answer-equals-given ((b) answer matches given 3"),
    ]);
  },
);

it("checks the authored Solution even on a side without fixed practice", () => {
  const practice = sheet([]);
  const front = {
    rows: [],
    authoredExample: { equation: "6 ÷ 1 = 6", explanation: "A quotient of six and one is six." },
  };
  expect(levelSevenPrintProblems([{ ...practice, front }])).toEqual([
    expect.stringContaining("front side, Solution: answer-equals-given ((a) final operand 6"),
  ]);
});
