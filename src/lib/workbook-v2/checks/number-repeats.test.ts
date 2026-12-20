import { describe, expect, it } from "vitest";
import { formOf, numberRepeats, numbersOf, printProblems, type SheetRow } from "./number-repeats";

const rows = (page: number, prompts: string[], answers: string[] = []): SheetRow[] =>
  prompts.map((prompt, i) => ({ id: `${page}:${i + 1}`, prompt, ...(answers[i] !== undefined && { answer: answers[i] }) }));
const rules = (sheet: SheetRow[]) => numberRepeats(sheet).map(f => `${f.rule} ${f.rows.join(" ")}`);

describe("numbersOf", () => {
  it("reads signs, mixed numbers and decimals with their components", () => {
    const read = numbersOf("(-8) + 1 1/3 − 0.25 × -3/4");
    expect(read.map(n => `${n.value.top}/${n.value.bottom}`)).toEqual(["-8/1", "4/3", "1/4", "-3/4"]);
    expect(read[1].parts).toEqual(["1", "1", "3"]);
    expect(formOf("(x + 3)/4 = 3/4, x = □")).toBe("(x+#)/#=#");
    expect(formOf("(-4)^3 × (-2)^2 = □")).toBe("(-#)^3×(-#)^2");
  });
});

describe("numberRepeats", () => {
  it("flags three equal answers on one page and passes three different answers", () => {
    expect(rules(rows(165, ["-6 ÷ 3 + 1", "-4 ÷ 2 + 1", "-8 ÷ 4 + 1", "-9 ÷ 3 + 4"], ["-1", "-1", "-1", "1"])))
      .toContain("repeated-answer 165:1 165:2 165:3");
    expect(rules(rows(165, ["-6 ÷ 3 + 7", "-4 ÷ 2 + 1", "-8 ÷ 4 + 4", "-9 ÷ 3 + 4"], ["5", "-1", "2", "1"])))
      .not.toEqual(expect.arrayContaining([expect.stringMatching(/^repeated-answer/)]));
  });

  it("flags reordered operands and commuted substitutions, not fresh values", () => {
    expect(rules(rows(255, ["x/7 - x/14", "3x/2 - x/6", "x/14 - x/7"]))).toContain("reordered-operands 255:1 255:3");
    expect(rules([...rows(205, ["At x = -7, 9x", "At x = 9, -7x"], ["-63", "-63"])]))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^reordered-operands 205:1 205:2/)]));
    expect(rules(rows(255, ["x/14 - x/7", "3x/2 - 5x/6", "5x/4 - x/12"]))).toEqual([]);
  });

  it("flags a Solution reprinted with renamed variables or one number changed", () => {
    const sheet = [{ id: "221:S", prompt: "a + b = 5 + 6 = 11", solution: true }, ...rows(222, ["At p = 5, q = 6, p + q", "At p = 4, q = 9, 2p + q"])];
    expect(rules(sheet)).toContain("solution-reuse 221:S 222:1");
    expect(rules(sheet)).not.toContain("solution-reuse 221:S 222:2");
    const near = [{ id: "303:S", prompt: "(4x + 5)/5 + x/5 = (5x + 5)/5 = x + 1", solution: true }, ...rows(304, ["(4x + 3)/5 + x/5", "(2x + 7)/3 + x/9"])];
    expect(rules(near)).toContain("solution-reuse 303:S 304:1");
    expect(rules(near)).not.toContain("solution-reuse 303:S 304:2");
  });

  it("flags the same expression given new values and the same result", () => {
    expect(rules(rows(231, ["At a = -9, b = 1, (a + b)^2", "At a = -6, b = -2, (a + b)^2"], ["64", "64"])))
      .toContain("same-value-reassigned 231:1 231:2");
    expect(rules(rows(231, ["At a = -9, b = 1, (a + b)^2", "At a = -6, b = 12, (a + b)^2"], ["64", "36"]))).toEqual([]);
  });

  it("flags a component kept in place across a page and lets a fresh page pass", () => {
    const locked = rules(rows(61, ["1/2 - 1 1/3", "1/3 - 1 1/2", "3/4 - 1 1/4", "2/5 - 1 2/5"]));
    expect(locked).toContain("locked-component 61:1 61:2 61:3 61:4");
    expect(rules(rows(61, ["1/2 - 2 1/3", "1/3 - 1 3/4", "3/4 - 3 1/6", "2/5 - 4 2/3"]))).toEqual([]);
  });

  it("flags three rows that cycle through three values, not three rows with new values", () => {
    expect(rules(rows(243, ["2x + 3x", "5x + 2x", "3x + 5x"]))).toContain("cycled-operands 243:1 243:2 243:3");
    expect(rules(rows(243, ["2x + 7x", "5x + 4x", "3x + 8x"]))).toEqual([]);
    expect(rules(rows(243, ["2x + 3x", "5x + 2x", "3x + 5x", "4x + 4x"]))).toContain("cycled-operands 243:1 243:2 243:3");
    expect(rules(rows(243, ["2x + 3x", "5x + 2x", "3x + 7x", "4x + 4x"]))).not.toEqual(expect.arrayContaining([expect.stringMatching(/^cycled-operands/)]));
  });

  it("compares the two sides of a sheet for near copies, and leaves fresh back-side rows alone", () => {
    const sheet = [...rows(5, ["14/34", "7/8 = x/24"]), ...rows(6, ["12/50", "7/8 = x/16"])];
    expect(rules(sheet)).toContain("cross-side-near-copy 5:2 6:2");
    const fresh = [...rows(5, ["14/34", "7/8 = x/24"]), ...rows(6, ["12/50", "5/6 = x/18"])];
    expect(rules(fresh)).toEqual([]);
  });

  it("flags a fixed relation between positions, an unwritten 1 kept in place and shared fraction parts", () => {
    expect(rules(rows(245, ["8x + 7 + x", "6x + 5 + x", "9x + 8 + x"])))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^locked-relation 245:1 245:2 245:3/)]));
    expect(rules(rows(245, ["8x + 2 + x", "6x + 5 + 3x", "9x + 4 + 2x"]))).toEqual([]);
    expect(rules(rows(291, ["6(8x - y)", "7(4x - y)", "5(7x - y)"]))).toContain("locked-component 291:1 291:2 291:3");
    expect(rules(rows(291, ["6(8x - 3y)", "7(4x - y)", "5(7x - 2y)"]))).toEqual([]);
    expect(rules([...rows(5, ["14/34", "7/49"]), ...rows(6, ["12/50", "28/49"])])).toContain("shared-fraction-part 5:2 6:2");
    expect(rules([...rows(5, ["14/34", "7/49"]), ...rows(6, ["12/50", "28/45"])])).toEqual([]);
  });

  it("flags a value stepping by a constant down one side, not values without a step", () => {
    expect(rules(rows(47, ["(-5) + 4", "(-12) + 1", "(-8) + 3", "(-11) + 6"]))).toContain("counting-sequence 47:1 47:3 47:4");
    expect(rules(rows(47, ["(-5) + 4", "(-12) + 1", "(-8) + 3", "(-13) + 6"]))).toEqual([]);
  });

  it("flags two rows on one side that share all their numbers but one", () => {
    expect(rules(rows(372, ["x - (x - 2)/8 = 12", "x - (x - 2)/8 = 11"]))).toContain("one-number-change 372:1 372:2");
    expect(rules(rows(372, ["x - (x - 2)/8 = 12", "x - (x - 3)/9 = 11"]))).toEqual([]);
    expect(rules(rows(372, ["x - (x - 2)/8 = 12", "x - (x - 12)/8 = 11"]))).toEqual([]);
    expect(rules(rows(7, ["2x + 3x", "2x + 5x"]))).toEqual([]);
  });

  it("flags one value kept in place on three rows of a sheet, not on two", () => {
    const sheet = [...rows(387, ["0.4x + 0.2 = 9.3", "0.6x + 0.4 = 4.7", "0.2x + 0.5 = 4.3", "0.4x + 0.3 = 7.2"]), ...rows(388, ["0.4x + 0.7 = 7.9"])];
    expect(rules(sheet)).toContain("repeated-term 387:1 387:4 388:1");
    const fresh = [...rows(387, ["0.4x + 0.2 = 9.3", "0.6x + 0.4 = 4.7", "0.2x + 0.5 = 4.3", "0.4x + 0.3 = 7.2"]), ...rows(388, ["0.3x + 0.7 = 7.9"])];
    expect(rules(fresh)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^repeated-term/)]));
    const sevenths = rows(107, ["-5 2/3 + 5 1/3 - 2/3", "-2 1/3 + 4 2/3 - 2/3", "-4 2/3 + 3 1/3 - 1/3", "-1 2/3 + 3 1/3 - 2/3"]);
    expect(rules(sevenths)).toContain("repeated-term 107:1 107:2 107:4");
  });

  it("flags substituted values with the same reduced denominator on one side", () => {
    expect(rules(rows(217, ["At x = -3/7, x^2 - x", "At x = -4/5, x^2 - x", "At x = -1/2, x^2 + x", "At x = -8/14, x^2 - x"])))
      .toContain("shared-fraction-part 217:1 217:4");
    expect(rules(rows(217, ["At x = -3/7, x^2 - x", "At x = -4/5, x^2 - x", "At x = -1/2, x^2 + x", "At x = -2/3, x^2 - x"])))
      .not.toEqual(expect.arrayContaining([expect.stringMatching(/^shared-fraction-part/)]));
  });

  it("flags a number fixed across a topic's rows, such as unwritten 1s in ax + y - x", () => {
    expect(rules(rows(251, ["11x + y - x", "5x + y - x", "14x + y - x"])))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^locked-relation 251:1 251:2 251:3$/)]));
    expect(numberRepeats(rows(251, ["11x + y - x", "5x + y - x", "14x + y - x"])).map(f => f.detail).join()).toMatch(/number 2 is always 1/);
    expect(rules(rows(251, ["11x + 2y - x", "5x + y - 3x", "14x + 4y - 2x"]))).toEqual([]);
  });

  it("lets two recall rows repeat each other", () => {
    const sheet = [{ id: "10:1", prompt: "1/2 + 1/3", recall: true }, { id: "11:1", prompt: "1/2 + 1/4", recall: true }];
    expect(rules(sheet)).toEqual([]);
  });
});

describe("printProblems", () => {
  it("flags a printed 1x, loose punctuation, already-whole fractions and unlike denominators where they do not belong", () => {
    expect(printProblems("(x + 14) - (1x - 15) + (2x - 7)").map(f => f.rule)).toEqual(["printed-unit-coefficient"]);
    expect(printProblems("How many shelves are there in all 8 . □").map(f => f.rule)).toEqual(["loose-punctuation"]);
    expect(printProblems("Adjustments of 10 , -12 and 4 points").map(f => f.rule)).toEqual(["loose-punctuation"]);
    expect(printProblems("14/7 + 2/7").map(f => f.rule)).toEqual(["already-whole-term"]);
    expect(printProblems("-4/7 + 3/4", { likeDenominators: true }).map(f => f.rule)).toEqual(["unlike-denominators"]);
    expect(printProblems("(5x + 2)/5 - (x - 1)/2", { likeDenominators: true }).map(f => f.rule)).toEqual(["unlike-denominators"]);
    expect(printProblems("2x/2 + 7x/2").map(f => f.rule)).toEqual(["already-whole-term"]);
    expect(printProblems("2x/2 + 5x/5 = 2/5").map(f => f.rule)).toEqual(["already-whole-term", "already-whole-term"]);
  });

  it("flags an unreduced input fraction unless the row practises reducing", () => {
    expect(printProblems("At x = -8/14, x^2 - x").map(f => f.rule)).toEqual(["reducible-input"]);
    expect(printProblems("28/49", { reducing: true })).toEqual([]);
    expect(printProblems("At x = -4/7, x^2 - x")).toEqual([]);
  });

  it("passes the clean forms", () => {
    expect(printProblems("(x + 14) - (11x - 15) + (2x - 7)")).toEqual([]);
    expect(printProblems("At x = 1, 3x + 1")).toEqual([]);
    expect(printProblems("A shelf holds 8 books. How many shelves?")).toEqual([]);
    expect(printProblems("14/7", { reducing: true })).toEqual([]);
    expect(printProblems("-4/7 + 3/7", { likeDenominators: true })).toEqual([]);
    expect(printProblems("-4/7 + 3/4", { likeDenominators: false })).toEqual([]);
    expect(printProblems("1 1/2 + 2 1/2")).toEqual([]);
    expect(printProblems("(5x + 2)/5 - (x - 1)/5", { likeDenominators: true })).toEqual([]);
    expect(printProblems("3x/2 + 7x/4")).toEqual([]);
  });
});
