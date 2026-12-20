import { describe, expect, it } from "vitest";
import { invertsGiven, printedPinFindings } from "./printed-pin-rules";

const rules = (prompts: string[]) => printedPinFindings(prompts.map((prompt, i) => ({ id: String(i + 1), prompt, answers: [] })));

describe("one number changes in the printed prompt", () => {
  it("compares whole equations in a system", () => {
    expect(rules(["2x + y = 10; x − y = −1", "2x + y = 13; x − y = −1"])).toEqual([
      expect.objectContaining({ rule: "one-number-change", detail: expect.stringContaining("shared whole part x-y=-1") }),
    ]);
  });

  it.each([
    ["z² − 16", "z² − 25"],
    ["2x(x + 3)", "3x(x + 4)"],
    ["45-45-90: leg 1 = 4; leg 2 = □", "45-45-90: leg 1 = 5; leg 2 = □"],
    ["Find the 12th term when n = 8", "Find the 13th term when n = 5"],
    ["(-4) × (-10)", "(-4) × (-9)"],
  ])("passes %s and %s", (a, b) => {
    expect(rules([a, b])).toEqual([]);
  });

  it("counts the givens after a label", () => {
    expect(rules(["Vertex of y = 2x² + 16x + 29", "Vertex of y = 2x² + 16x + 30"])).toEqual([
      expect.objectContaining({ rule: "one-number-change" }),
    ]);
  });
});

it("skips only case b on a face that inverts the given", () => {
  const rows = [
    { id: "1", prompt: "Square 4 and give both roots", answers: [{ name: "positive root", value: "4" }] },
    { id: "2", prompt: "Square 5 and give both roots", answers: [{ name: "positive root", value: "5" }] },
  ];
  expect(printedPinFindings(rows)).toEqual([expect.objectContaining({ detail: expect.stringContaining("(b)") })]);
  const inverse = invertsGiven("Square each number, then give both roots.");
  expect(inverse).toBe(true);
  expect(printedPinFindings([...rows, { id: "3", prompt: "6 ÷ 1", answers: [{ name: "answer", value: "6" }] }], inverse))
    .toEqual([expect.objectContaining({ detail: expect.stringContaining("(a)") })]);
});

it("distinguishes two genuine signed operands without counting the exponent", () => {
  expect(printedPinFindings([{ id: "1", prompt: "(-2)² ÷ 2", answers: [{ name: "answer", value: "2" }] }]))
    .toEqual([expect.objectContaining({ detail: expect.stringContaining("final operand 2") })]);
  expect(printedPinFindings([{ id: "1", prompt: "(-2)² + (-2)", answers: [{ name: "answer", value: "2" }] }])).toEqual([]);
});

it("checks the base of a final power without treating the exponent as an operand", () => {
  const base = { id: "1", prompt: "(-1)³", answers: [{ name: "answer", value: "-1" }] };
  expect(printedPinFindings([base])).toEqual([
    expect.objectContaining({ detail: expect.stringContaining("final operand (-1)") }),
  ]);
  expect(printedPinFindings([{ ...base, prompt: "(-1)²", answers: [{ name: "answer", value: "1" }] }])).toEqual([]);
});

it("compares every pair including a shorter Solution and a later practice row", () => {
  const rows = [
    { id: "Solution", prompt: "LCM(4, 6, 10)", shape: "lcm.three", answers: [] },
    { id: "Q1", prompt: "LCM(7, 12)", shape: "lcm.pair", answers: [] },
    { id: "Q2", prompt: "LCM(4, 10)", shape: "lcm.pair", answers: [] },
    { id: "Q3", prompt: "LCM(9, 12)", shape: "lcm.pair", answers: [] },
    { id: "Q4", prompt: "LCM(6, 9, 12)", shape: "lcm.three", answers: [] },
  ];
  expect(printedPinFindings(rows)).toEqual([
    expect.objectContaining({ rule: "one-number-change", rows: ["Solution", "Q2"] }),
    expect.objectContaining({ rule: "one-number-change", rows: ["Q3", "Q4"] }),
  ]);
  expect(printedPinFindings([rows[1], rows[3]])).toEqual([]);
});

it("keeps the printed group distinct in the checked decimal equations on p-397", () => {
  const group = { id: "Q3", prompt: "-0.2(x - 8) = 0.7", shape: "eq.linear-exact", answers: [] };
  const repeat = { ...group, id: "Q4", prompt: "-0.1(x - 8) = 0.4" };
  expect(printedPinFindings([group, repeat])).toEqual([
    expect.objectContaining({ rule: "one-number-change", rows: ["Q3", "Q4"] }),
  ]);
  expect(printedPinFindings([group, { ...repeat, prompt: "-0.1(x - 7) = 0.4" }])).toEqual([]);
});

it("matches exact numeric echoes without joining the digits of a mixed number", () => {
  const check = (prompt: string, value: string) => printedPinFindings([
    { id: "Q1", prompt, answers: [{ name: "answer", value }] },
  ]);
  expect(check("13/11 ÷ 1", "1 3/11")).toEqual([]);
  expect(check("14/11 ÷ 1", "1 3/11")).toEqual([
    expect.objectContaining({ detail: expect.stringContaining("final operand 14/11") }),
  ]);
  expect(check("1.50 ÷ 1", "1 1/2")).toEqual([
    expect.objectContaining({ detail: expect.stringContaining("final operand 1.50") }),
  ]);
});
