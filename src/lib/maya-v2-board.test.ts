import { describe, expect, it } from "vitest";
import { v2BoardFrame, v2BoardPlan, v2BoardSafeSteps, type V2BoardPlan } from "./maya-v2-board";
import { mulColumn } from "./workbook-v2/shapes/mul-column";
import { addColumn } from "./workbook-v2/shapes/add-column";
import { subColumn } from "./workbook-v2/shapes/sub-column";
import { divisionSteps } from "./workbook-v2/shapes/division";
import type { Operation } from "./question-package";
import type { Step } from "./workbook-v2/contract";

const one = [{ name: "answer" }];
const two = [{ name: "quotient" }, { name: "remainder" }];
const op = (kind: "add" | "subtract" | "multiply" | "divide", a: number, b: number) => ({ kind, operands: [a, b] }) as Operation;
const plan = (steps: Step[], operation: Operation, parts = one): V2BoardPlan => {
  const p = v2BoardPlan({ workedSteps: steps, parts }, operation);
  expect(p).not.toBeNull();
  return p!;
};
const row = (cells: readonly { row: unknown; place: number; digit: string }[], r: unknown) =>
  cells.filter(c => c.row === r).sort((x, y) => y.place - x.place).map(c => c.digit).join("");

describe("v2 board plan: column multiplication (Level 3-4)", () => {
  const steps = mulColumn.steps({ a: 47, b: 6 });
  const p = plan(steps, op("multiply", 47, 6));

  it("lays out the printed columns and keeps code's carries", () => {
    expect(p.layout).toEqual({ kind: "column", op: "×", top: "47", bottom: "6" });
    expect(p.steps[0]).toEqual(expect.arrayContaining([{ mark: "carry", row: "carry", place: 1, digit: "4" }]));
    expect(row(p.answer.flat(), "answer")).toBe("282");
  });

  it("never gives the frame that completes the answer before it is solved", () => {
    expect(v2BoardSafeSteps(p)).toBe(1);
    expect(row(v2BoardFrame(p, 1)!, "answer")).toBe("2");
    expect(v2BoardFrame(p, 2)).toBeNull();
    expect(v2BoardFrame(p, steps.length)).toBeNull();
    expect(row(v2BoardFrame(p, steps.length, true)!, "answer")).toBe("282");
  });

  it("covers 3- and 4-digit tops", () => {
    for (const [a, b] of [[358, 7], [4096, 9]]) {
      const q = plan(mulColumn.steps({ a, b }), op("multiply", a, b));
      expect(row(q.answer.flat(), "answer")).toBe(String(a * b));
      expect(v2BoardSafeSteps(q)).toBe(String(a).length - 1);
    }
  });
});

describe("v2 board plan: the division bracket (Level 3-4)", () => {
  it("draws quotient, products, what is left and bring-downs, and holds the remainder back", () => {
    const steps = divisionSteps({ dividend: 157, divisor: 4, form: "bracket", parts: 2 }, "39 R 1");
    const p = plan(steps, op("divide", 157, 4), two);
    expect(p.layout).toEqual({ kind: "bracket", divisor: "4", dividend: "157" });
    expect(row(p.answer.flat(), 0)).toBe("39");
    expect(p.answer[1].some(c => c.mark === "rest" && c.digit === "1")).toBe(true);
    expect(p.steps.flat().some(c => c.mark === "bring-down")).toBe(true);
    const safe = v2BoardSafeSteps(p);
    const shown = v2BoardFrame(p, safe)!;
    expect(p.answer.some(part => part.every(a => shown.some(c => c.mark === a.mark && c.row === a.row && c.place === a.place)))).toBe(false);
    expect(row(shown, 0)).toBe("3");
    expect(v2BoardFrame(p, safe + 1)).toBeNull();
  });

  it("a one-digit quotient shows only the bracket before it is solved", () => {
    const p = plan(divisionSteps({ dividend: 37, divisor: 4, form: "bracket", parts: 2 }, "9 R 1"), op("divide", 37, 4), two);
    expect(v2BoardSafeSteps(p)).toBe(0);
  });

  it("with no remainder area, the quotient alone is the answer", () => {
    const p = plan(divisionSteps({ dividend: 84, divisor: 4, form: "line", parts: 1 }, "21"), op("divide", 84, 4));
    expect(p.answer).toHaveLength(1);
    expect(p.answer[0].every(c => c.mark === "quotient")).toBe(true);
    expect(row(p.answer.flat(), 0)).toBe("21");
  });
});

describe("v2 board plan: a last quotient digit of 0", () => {
  it("counts the digit brought down beside what is left as the remainder (81 ÷ 4 = 20 R 1, 40 ÷ 4 = 10 R 0, 101 ÷ 2 = 50 R 1)", () => {
    for (const [a, b] of [[81, 4], [40, 4], [101, 2], [8102, 9]]) {
      const q = `${Math.floor(a / b)} R ${a % b}`;
      const p = plan(divisionSteps({ dividend: a, divisor: b, form: "bracket", parts: 2 }, q), op("divide", a, b), two);
      expect(p.answer).toHaveLength(2);
      const safe = v2BoardFrame(p, v2BoardSafeSteps(p))!;
      for (const part of p.answer) expect(part.every(c => safe.some(x => x.mark === c.mark && x.row === c.row && x.place === c.place))).toBe(false);
    }
  });
});

describe("v2 board plan: addition and subtraction columns", () => {
  it("addition keeps its carries", () => {
    const p = plan(addColumn.steps({ a: 386, b: 247 }), op("add", 386, 247));
    expect(p.layout).toMatchObject({ op: "+" });
    expect(row(p.answer.flat(), "answer")).toBe("633");
    expect(p.steps.flat().filter(c => c.mark === "carry").length).toBeGreaterThan(0);
  });

  it("subtraction keeps cross-outs and borrows on the top number", () => {
    const p = plan(subColumn.steps({ a: 523, b: 187 }), op("subtract", 523, 187));
    expect(row(p.answer.flat(), "answer")).toBe("336");
    expect(p.steps.flat().some(c => c.row === "top" && (c.mark === "cross-out" || c.mark === "borrow"))).toBe(true);
  });
});

describe("v2 board plan: refusals", () => {
  const steps = mulColumn.steps({ a: 47, b: 6 });
  it("refuses marks that do not spell code's answer", () => {
    expect(v2BoardPlan({ workedSteps: steps, parts: one }, op("multiply", 47, 7))).toBeNull();
  });
  it("refuses a column mark on the bracket, and a bracket mark in columns", () => {
    expect(v2BoardPlan({ workedSteps: steps, parts: one }, op("divide", 282, 6))).toBeNull();
    const div = divisionSteps({ dividend: 84, divisor: 4, form: "line", parts: 1 }, "21");
    expect(v2BoardPlan({ workedSteps: div, parts: one }, op("multiply", 84, 4))).toBeNull();
  });
  it("refuses operations with no board form here, and damaged marks", () => {
    expect(v2BoardPlan({ workedSteps: steps, parts: one }, null)).toBeNull();
    expect(v2BoardPlan({ workedSteps: steps, parts: one }, { kind: "fraction-simplify", operands: [{ type: "fraction", numerator: 2, denominator: 4 }] } as Operation)).toBeNull();
    const bad = steps.map(s => ({ ...s, marks: s.marks.map(m => ({ ...m, digit: "x" })) }));
    expect(v2BoardPlan({ workedSteps: bad, parts: one }, op("multiply", 47, 6))).toBeNull();
    for (const broken of [null, "carry", { mark: "write", place: 0, digit: "2", row: "top" }]) {
      const damaged = [{ text: "x", marks: [broken] }, ...steps] as unknown as Step[];
      expect(v2BoardPlan({ workedSteps: damaged, parts: one }, op("multiply", 47, 6))).toBeNull();
    }
    const div = divisionSteps({ dividend: 157, divisor: 4, form: "bracket", parts: 2 }, "39 R 1");
    const topRest = div.map(s => ({ ...s, marks: s.marks.map(m => (m.mark === "rest" ? { ...m, row: "top" } : m)) })) as unknown as Step[];
    expect(v2BoardPlan({ workedSteps: topRest, parts: two }, op("divide", 157, 4))).toBeNull();
  });
});
