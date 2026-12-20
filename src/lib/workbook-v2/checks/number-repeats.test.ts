import { describe, expect, it } from "vitest";
import { checkPinNumbers, type PrintedPin } from "./number-repeats";

function findings(items: readonly [string, string][], solution?: string, inverseByDesign = false) {
  const pins: PrintedPin[] = items.map(([prompt, answer], index) => ({
    slot: `slot-${index + 1}`, prompt, answers: [answer], inverseByDesign,
  }));
  const results: { rule: string; message: string; slot?: string }[] = [];
  checkPinNumbers(pins, solution, (rule, message, slot) => results.push({ rule, message, slot }));
  return results;
}

describe("one-number-change", () => {
  it("requires the same shell, at least three givens and exactly one changed position", () => {
    expect(findings([["2x + 3 = 11", "4"], ["2x + 5 = 11", "3"]])).toEqual([
      expect.objectContaining({ rule: "one-number-change", slot: "slot-2", message: expect.stringContaining("one given") }),
    ]);
    expect(findings([["2x(x + 3)=□", "2x^2+6x"], ["3x(x + 4)=□", "3x^2+12x"]])).toEqual([]);
    expect(findings([["2x + 3 = 10", "7/2"], ["3x + 4 = 10", "2"]])).toEqual([]);
    expect(findings([["4x^2 + 6x", "2x(2x+3)"], ["6x^2 + 9x", "3x(2x+3)"]])).toEqual([]);
    expect(findings([["z² − 16", "(z−4)(z+4)"], ["z² − 25", "(z−5)(z+5)"]])).toEqual([]);
    expect(findings([["(x − 3)² = 9", "0, 6"], ["(x − 3)² = 16", "−1, 7"]])).toEqual([]);
    expect(findings([["Square 4 and give both roots=□", "±4"], ["Square 5 and give both roots=□", "±5"]])
      .filter(finding => finding.rule === "one-number-change")).toEqual([]);
  });

  it("passes the L9 p351 triangle label and other numbered labels", () => {
    expect(findings([["45-45-90: leg 1; hypotenuse=□", "sqrt(2)"],
      ["45-45-90: leg 2; hypotenuse=□", "2sqrt(2)"]])).toEqual([]);
    expect(findings([["30°–60°–90°: hyp. 2; short leg=□", "1"],
      ["30°–60°–90°: hyp. 4; short leg=□", "2"]])).toEqual([]);
    expect(findings([["Step 3: 2nd term of 2x + 1", "5"],
      ["Step 4: 3rd term of 3x + 1", "10"]])).toEqual([]);
    expect(findings([["Step 3: 2nd term of 2x + 1 = 5", "2"],
      ["Step 4: 3rd term of 3x + 1 = 5", "4/3"]])).toEqual([
      expect.objectContaining({ rule: "one-number-change", slot: "slot-2" }),
    ]);
  });

  it("still reports the one changed coefficient on L9 p289", () => {
    expect(findings([["Vertex of y=2x²+16x+29=□", "(-4, -3)"],
      ["Vertex of y=2x²+16x+30=□", "(-4, -2)"]])).toEqual([
      expect.objectContaining({ rule: "one-number-change", slot: "slot-2" }),
    ]);
  });

  it("finds the whole shared L7 p-195 factor regardless of its position", () => {
    const first: [string, string] = ["(1/2 − 1/3)(−3/4 + 3/8)", "−1/16"];
    const second: [string, string] = ["(1/2 − 3/4)(−3/4 + 3/8)", "3/32"];
    expect(findings([first, second])).toEqual([
      expect.objectContaining({ rule: "one-number-change", message: expect.stringContaining('whole part "-3/4+3/8"') }),
    ]);
    expect(findings([first, ["(−3/4 + 3/8) ÷ (1/2 − 3/4)", "3/2"]])).toHaveLength(1);
    expect(findings([first, ["(1/2 − 3/4) + (−3/4 + 3/8)", "−5/8"]])).toEqual([]);
  });

  it("finds a whole shared equation even when multiple givens change elsewhere", () => {
    const first: [string, string] = ["2x + y = 10; x − y = −1", "(3, 4)"];
    for (const second of ["2x + y = 13; x − y = −1", "x − y = −1 | 3x + y = 17"]) {
      expect(findings([first, [second, "(4, 5)"]])).toEqual([
        expect.objectContaining({ rule: "one-number-change", message: expect.stringContaining('whole part "x-y=-1"') }),
      ]);
    }
  });
});

describe("answer-equals-given", () => {
  it.each([
    ["(−7)² ÷ (−7)", "−7"],
    ["3/4 × 1", "0.75"],
    ["8 ÷ 1", "8"],
    ["Multiply (1/2) by 1.", "0.5"],
    ["4 + 3 × 0", "4"],
    ["1 × (x + 3)", "x+3"],
  ])("finds a given operand of the final operation in %s", (prompt, answer) => {
    expect(findings([[prompt, answer]])).toEqual([
      expect.objectContaining({ rule: "answer-equals-given", message: expect.stringContaining("(a)") }),
    ]);
  });

  it("ignores intermediate operands, a different sign and single coincidences", () => {
    expect(findings([["5x + 3 = 3x + 9, x=□", "3"]])).toEqual([]);
    expect(findings([["(3 + 4) × 1", "7"]])).toEqual([]);
    expect(findings([["(−7)^2 ÷ 7", "7"], ["6 ÷ (−1)", "−6"]])).toEqual([
      expect.objectContaining({ slot: "slot-1", message: expect.stringContaining("(a)") }),
    ]);
    expect(findings([["(−7)^2 ÷ (−1)", "−49"]])).toEqual([]);
    expect(findings([["(4 + 1) × 3 − 11", "4"]])).toEqual([]);
  });

  it.each([
    [["4x + 3 = 2x + 7, x=□", "2"], ["5x + 3 = 3x + 9, x=□", "3"]],
    [["6x + 3 = 4x + 11, x=□", "4"], ["7x + 3 = 5x + 13, x=□", "5"]],
  ] as [string, string][][])("detects the recurring right coefficient on L9 p29 and p30", (...items) => {
    expect(findings(items)).toEqual([
      expect.objectContaining({ rule: "answer-equals-given", message: expect.stringContaining("(b)") }),
    ]);
  });

  it("excludes inverse-by-design pins only from the recurring relation", () => {
    const inverse: [string, string][] = [["Square 4 and give both roots=□", "16, ±4"],
      ["Square 5 and give both roots=□", "25, ±5"]];
    expect(findings(inverse)).toHaveLength(1);
    expect(findings(inverse, undefined, true)).toEqual([]);
    expect(findings([["8 ÷ 1", "8"]], undefined, true)).toHaveLength(1);
    expect(findings([["2x + 3 = 11", "4"], ["2x + 5 = 11", "3"]], undefined, true)).toHaveLength(1);
  });

  it("passes different coincidences on one face", () => {
    expect(findings([["4x + 3 = 2x + 7", "2"], ["5x + 3 = 2x + 12", "3"]])).toEqual([]);
    expect(findings([["2x² − 2x − 4 = 0", "−1, 2"], ["2x² − 4x − 16 = 0", "−2, 4"]])).toEqual([]);
  });

  it("includes authored Solutions, without treating intermediate working as original givens", () => {
    expect(findings([], "−7 = (−7)² ÷ (−7)")).toEqual([
      expect.objectContaining({ rule: "answer-equals-given", slot: "solution", message: expect.stringContaining("(a)") }),
    ]);
    expect(findings([], "(3 + 4) × 1 = 7 × 1 = 7")).toEqual([]);
    expect(findings([["(1/2 − 3/4)(−3/4 + 3/8)=□", "3/32"]], "(1/2 − 1/3)(−3/4 + 3/8) = −1/16")).toEqual([
      expect.objectContaining({ rule: "one-number-change", message: expect.stringContaining("solution") }),
    ]);
  });
});

describe("Level 9 coefficient and factored pin regressions", () => {
  it.each([
    ["p155", "x^2/2-x/2=1, x=□", "x^2/2-x/2=3, x=□", "x^2/3-x/4=3, x=□"],
    ["p313", "Vertex of y=x^2/2+4x+5=□", "Vertex of y=x^2/2+4x+6=□", "Vertex of y=x^2/3+6x+6=□"],
    ["p150", "x^2+x/2=15/16, x=□", "x^2+x/2=24/16, x=□", "x^2+x/3=2/9, x=□"],
    ["p077", "(sqrt(2)+1)(sqrt(2)+2)+sqrt(2)", "(sqrt(2)+1)(sqrt(2)+2)-sqrt(2)", "(sqrt(3)-1)(sqrt(3)+4)-sqrt(3)"],
  ])("fails the old %s pair and passes a varied pair", (_page, first, old, revised) => {
    expect(findings([[first, "100"], [old, "101"]])).toEqual([
      expect.objectContaining({ rule: "one-number-change" }),
    ]);
    expect(findings([[first, "100"], [revised, "101"]])).toEqual([]);
  });

  it("compares exact Solution and duplicate answers without joining mixed-number digits", () => {
    const rules: { rule: string; slot?: string }[] = [];
    checkPinNumbers([
      { slot: "slot-1", prompt: "Reduce 28/22", answers: ["1 3/11"] },
      { slot: "slot-2", prompt: "Reduce 39/33", answers: ["13/11"] },
      { slot: "slot-3", prompt: "Reduce 56/44", answers: ["14/11"] },
      { slot: "slot-4", prompt: "Convert 6/4", answers: ["1.50"] },
    ], undefined, (rule, _message, slot) => rules.push({ rule, slot }), [], ["1 1/2"]);
    expect(rules.filter(({ rule }) => rule === "duplicate-answer" || rule === "answer-equals-solution"))
      .toEqual([{ rule: "duplicate-answer", slot: "slot-3" }, { rule: "answer-equals-solution", slot: "slot-4" }]);
    const matches: string[] = [];
    checkPinNumbers([
      { slot: "slot-1", prompt: "Reduce 28/22", answers: ["1 3/11"] },
      { slot: "slot-2", prompt: "Reduce 39/33", answers: ["13/11"] },
    ], undefined, (rule, _message, slot) => { if (rule === "answer-equals-solution" && slot) matches.push(slot); }, [], ["13/11"]);
    expect(matches).toEqual(["slot-2"]);
  });

  it("passes the different tasks on p100 when unrelated givens coincide on the same face", () => {
    const rules: string[] = [];
    const strips = "Two equal-width strips share an area of 20 square decimetres. Their width is sqrt(5).";
    const ribbons = "A ribbon measures 5 decimetres. The second measures 2sqrt(7) decimetres.";
    checkPinNumbers([
      { slot: "slot-1", prompt: strips, answers: ["2sqrt(5)"], story: true },
      { slot: "slot-2", prompt: ribbons, answers: ["Second"], story: true },
    ], undefined, rule => rules.push(rule));
    expect(rules).toEqual([]);
  });

  it("does not compare two-number stories and flags a three-number facing echo without shared wording", () => {
    const story = (prompt: string, value: string, unit = "L"): PrintedPin => ({
      slot: "slot-1", prompt, answers: [value], story: true, shape: "story", answerParts: [{ value, unit }],
    });
    const facing = [story("A tank holds 18 litres. Five pails each take 2 litres.", "8")];
    const check = (pin: PrintedPin) => {
      const rules: string[] = [];
      checkPinNumbers([pin], undefined, rule => rules.push(rule), facing);
      return rules;
    };
    expect(check(story("Split 18 litres among 5 benches. Reserve 3 litres for the last group.", "1 2/9"))).toEqual([
      "story-answer-realism", "story-one-number-change",
    ]);
    expect(check(story("Split 18 litres among 5 benches.", "1 1/6"))).toEqual([]);
  });
});
