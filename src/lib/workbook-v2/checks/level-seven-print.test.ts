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
