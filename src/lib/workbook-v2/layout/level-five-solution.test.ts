import { describe, expect, it } from "vitest";
import { answerLine, PRINT_RULES, CONTENT_WIDTH } from "../contract";
import { SHAPES } from "../shapes";
import { PRINTED_ROLES } from "../type-roles";
import { authoredEquationFits, compactCaption } from "./example";
import { practiceSolution } from "./level-five-openers";
import { roleTextWidth } from "./text-width";
import { exampleBox } from "./variants";

const DIVISOR = { min: 2, max: 9 }, DIVIDEND = { min: 12, max: 999 };
const ROOM = CONTENT_WIDTH - PRINT_RULES.example.outline - 2 * compactCaption.x;

/** The value of one printed line of whole numbers, worked out left to right with × and ÷ first. */
function valueOf(expression: string): number {
  const [head, ...rest] = expression.split(/ ([+-]) /);
  const term = (text: string) => { const [a, sign, b] = text.split(" "); return sign === "×" ? Number(a) * Number(b) : Number(a); };
  let value = term(head);
  for (let i = 0; i < rest.length; i += 2) value += (rest[i] === "+" ? 1 : -1) * term(rest[i + 1]);
  return value;
}

function solutions(shapeId: string, rawLimits: unknown) {
  const shape = SHAPES.get(shapeId)!;
  const read = shape.readLimits(rawLimits);
  if (!read.ok) throw new Error(read.problem);
  // Every question of the row where the shape can list them, and a wide sample where it cannot.
  const space = shape.space?.(read.limits);
  return Array.from({ length: space?.count ?? 1500 }, (_, i) => {
    const { question, answer } = space ? space.at(i, `seed-${i}`) : shape.generate(read.limits, `seed-${i}`);
    const solution = practiceSolution({ face: shape.face(question), answer });
    if (!solution) throw new Error(`no Solution for ${JSON.stringify(question)}`);
    return { ...solution, question: question as Record<string, number>, answer };
  });
}

/** Every Solution must fit its panel on one line and say nothing longer than an authored one may. */
function widest(list: readonly { equation: string; explanation: string }[]) {
  for (const { explanation } of list) expect(explanation.length).toBeLessThanOrEqual(125);
  expect(Math.max(...list.map(({ explanation }) => roleTextWidth(explanation, PRINTED_ROLES.exampleStep)))).toBeLessThanOrEqual(ROOM);
  expect(list.every(({ equation }) => authoredEquationFits(equation, exampleBox("front", "fact")))).toBe(true);
}

describe("the Solution of a repeated Level 5 page", () => {
  it("multiplies place by place to the printed product", () => {
    const list = solutions("mul.line-recall", { a: { min: 12, max: 999 }, b: DIVISOR, onesRowCarries: { min: 0, max: 2 } });
    for (const { equation, explanation } of list) {
      const [, a, b, product] = /^(\d+) × (\d) = (\d+)$/.exec(equation)!;
      expect(Number(a) * Number(b)).toBe(Number(product));
      const steps = [...explanation.matchAll(/(?:Ones|Tens|Hundreds): ([\d ×+]+) = (\d+)(?:, carry (\d+))?\./g)];
      expect(steps).toHaveLength(a.length);
      const digits = steps.map(([, work, total], place) => {
        expect(valueOf(work)).toBe(Number(total));
        return place === steps.length - 1 ? Number(total) : Number(total) % 10;
      });
      expect(digits.reduce((sum, digit, place) => sum + digit * 10 ** place, 0)).toBe(Number(product));
    }
    widest(list);
  });

  it("divides digit by digit to the printed quotient and remainder", () => {
    const list = solutions("div.mental-bracket", { dividend: DIVIDEND, divisor: DIVISOR, remainder: "any" });
    for (const { equation, explanation } of list) {
      const [, whole, divisor, quotient, rest = "0"] = /^(\d+) ÷ (\d) = (\d+)(?: R (\d))?$/.exec(equation)!;
      expect(Number(quotient) * Number(divisor) + Number(rest)).toBe(Number(whole));
      expect(Number(rest)).toBeLessThan(Number(divisor));
      const steps = [...explanation.matchAll(/(\d+) ÷ (\d) = (\d+)(?:, (\d) left)?\./g)];
      if (Number(quotient) < 10) continue;
      expect(steps.map(step => step[3]).join("")).toBe(quotient);
      for (const [, part, by, times, left = "0"] of steps) expect(Number(times) * Number(by) + Number(left)).toBe(Number(part));
      expect(steps.at(-1)![4] ?? "0").toBe(rest);
    }
    widest(list);
  });

  it.each([
    ["div.fact", { form: "line", order: "mixed", divisors: [2, 3, 4, 5, 6, 7, 8, 9], quotient: { min: 2, max: 9 } }],
    ["div.check", { dividend: DIVIDEND, divisor: DIVISOR, remainder: "any" }],
    ["frac.rewrite", { mode: "one", bottom: { min: 2, max: 12 }, target: { min: 2, max: 60 } }],
    ["frac.rewrite", { mode: "pair", bottom: { min: 2, max: 20 }, target: { min: 2, max: 380 } }],
  ])("writes only true products and sums for %s", (shape, limits) => {
    const list = solutions(shape, limits);
    for (const { equation, explanation, answer } of list) {
      const lines = explanation.match(/\d+ [×+] \d+ = \d+/g) ?? [];
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) { const [work, result] = line.split(" = "); expect(valueOf(work)).toBe(Number(result)); }
      for (const pair of equation.split(" and ").filter(text => text.includes("/"))) {
        const [a, b, c, d] = pair.match(/\d+/g)!.map(Number);
        expect(a * d).toBe(b * c);
      }
      if (!equation.includes("/")) expect(equation.endsWith(` = ${answerLine(answer)}`)).toBe(true);
    }
    widest(list);
  });
});
