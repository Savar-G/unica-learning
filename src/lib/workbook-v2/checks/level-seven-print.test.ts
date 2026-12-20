import { describe, expect, it } from "vitest";
import { mathToken, wordToken } from "../contract";
import { SHAPES } from "../shapes";
import { levelSevenPrintProblems } from "./level-seven-print";

const collect = SHAPES.get("alg.collect-terms")!;
const sheet = (expressions: string[]) => ({
  id: "l7-t13-s03",
  front: {
    rows: [{ id: "a-practice", shape: collect }],
    fixedPractice: { CA: expressions.map(expression => ({ rowId: "a-practice", question: { expression }, answers: [] })) },
  },
  back: { rows: [], fixedPractice: { CA: [] } },
});

describe("levelSevenPrintProblems", () => {
  it("fails a printed 1x and an already-whole term, and passes the same sums written plainly", () => {
    const problems = levelSevenPrintProblems([sheet(["1x + 8 + 5x", "2x/2 + 7x/2", "x + 8 + 5x", "x/9 + 2x/9"])]);
    expect(problems).toEqual([
      expect.stringContaining("question 1: printed-unit-coefficient"),
      expect.stringContaining("question 2: already-whole-term"),
    ]);
    expect(levelSevenPrintProblems([sheet(["x + 8 + 5x", "x/9 + 2x/9", "7x - x"])])).toEqual([]);
  });

  it("rejects mixed and proper answers with a denominator containing a prime factor above 12", () => {
    const practice = sheet(["3/13 + 4/13 + 9/13", "1/26 + 2/26", "2/9 + 4/9 + 7/9", "1/24 + 4/24", "1/49 + 2/49"]);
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
