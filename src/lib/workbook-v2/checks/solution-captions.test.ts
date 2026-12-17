import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { SHAPES } from "../shapes";
import { expressionFace } from "../shapes/fraction";
import { SHAPE_REGISTRATIONS } from "../testing/shape-registrations";
import { fitProblem, TEMPLATES } from "../layout/templates";
import { fractionSumCaptions, solutionMethodFor } from "./solution-captions";
import { statesSolutionMethod } from "./solution-rules";

// ---------- Arithmetic of this test alone: whole-number fractions read from the printed text, with none of the engine's code ----------

type Exact = [bigint, bigint];
function valueOf(text: string): Exact {
  const tokens = text.replaceAll("−", "-").replaceAll("⁄", "/").match(/\d+ \d+\/\d+|\d+\/\d+|\d+|[+×÷()-]/g) ?? [];
  let at = 0;
  const number = (): Exact => {
    const token = tokens[at++];
    if (token === "(") { const inside = sum(); at++; return inside; }
    const [whole, part] = token.includes(" ") ? token.split(" ") : ["0", token];
    const [top, bottom = "1"] = part.split("/");
    return [BigInt(whole) * BigInt(bottom) + BigInt(top), BigInt(bottom)];
  };
  const product = (): Exact => {
    let left = number();
    while (tokens[at] === "×" || tokens[at] === "÷") {
      const times = tokens[at++] === "×", [c, d] = number();
      left = times ? [left[0] * c, left[1] * d] : [left[0] * d, left[1] * c];
    }
    return left;
  };
  function sum(): Exact {
    let left = product();
    while (tokens[at] === "+" || tokens[at] === "-") {
      const sign = tokens[at++] === "+" ? BigInt(1) : BigInt(-1), [c, d] = product();
      left = [left[0] * d + sign * c * left[1], left[1] * d];
    }
    return left;
  }
  return sum();
}
const equal = (a: Exact, b: Exact) => a[0] * b[1] === b[0] * a[1];

/** What a sum or difference needs, found by counting up and trying each divisor. */
function needs(add: boolean, a: [number, number], b: [number, number]) {
  let common = 1;
  while (common % a[1] || common % b[1]) common++;
  const left = a[0] * common / a[1], right = b[0] * common / b[1];
  const wholeParts = common;
  let top = add ? left + right : left - right;
  const carry = add && top >= wholeParts, borrow = top < 0;
  if (carry) top -= wholeParts;
  if (borrow) top += wholeParts;
  const simplify = top > 0 && Array.from({ length: common - 1 }, (_, i) => i + 2).some(n => top % n === 0 && common % n === 0);
  return { rename: a[1] !== common || b[1] !== common, carry, borrow, simplify };
}

describe("the method line of a generated Solution", () => {
  it("names every step of every small fraction sum and difference, and no other step", () => {
    const fractions = Array.from({ length: 11 }, (_, i) => i + 2).flatMap(bottom => Array.from({ length: bottom - 1 }, (_, i): [number, number] => [i + 1, bottom]));
    let checked = 0;
    for (const a of fractions) for (const b of fractions) for (const add of [true, false]) {
      const text = `3 ${a[0]}/${a[1]} ${add ? "+" : "-"} 1 ${b[0]}/${b[1]}`;
      const want = needs(add, a, b);
      for (const caption of fractionSumCaptions(text)) {
        const says = { rename: /Rename|Match/.test(caption), carry: /Carry/.test(caption), borrow: /Borrow/.test(caption), simplify: /Simplify/.test(caption) };
        if (JSON.stringify(says) !== JSON.stringify(want)) throw new Error(`${text}: ${caption}`);
        if (!(add ? /\badd\b/i : /\bsubtract\b/i).test(caption) || !statesSolutionMethod(caption)) throw new Error(`${text}: ${caption}`);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(17_000);
  });

  it.each([
    ["5 8/9 + 1/2", "Rename both fractions. Add. Carry one whole."],
    ["3 5/16 + 5 1/16", "Add the whole numbers. Then add the top numbers. Simplify."],
    ["11/15 + 3/5", "Match bottom numbers. Add. Carry one whole. Simplify."],
    ["4 - 2 2/5", "Borrow one whole. Subtract."],
    ["1 + 3 5/7", "Add the whole numbers. Keep the fraction part."],
    ["5 + 8/11", "Write the whole and fraction together."],
  ])("teaches %s as: %s", (expression, caption) => {
    expect(fractionSumCaptions(expression)[0]).toBe(caption);
    expect(solutionMethodFor(expressionFace(expression), "frac.add")).toBe(caption);
  });

  it.each([
    ["int.signed", "(-9) + 3", "Subtract without the signs. Use the sign of the number farther from zero."],
    ["int.signed", "(-4) + (-4)", "Add the numbers without their signs. Write a minus sign."],
    ["int.signed", "12 - (-18)", "Change subtraction to adding the opposite number."],
    ["int.signed", "156 ÷ (-12)", "Divide the numbers. One minus sign gives a negative answer."],
    ["int.signed", "(-18) × (-16)", "Multiply the numbers. Two minus signs give a positive answer."],
    ["int.expression", "4 ÷ 2", "Divide the numbers. Numbers with the same sign give a positive answer."],
    ["int.expression", "3 - 5", "Subtract the smaller number from the larger. Write a minus sign."],
    ["int.expression", "-(3)^2 + 3", "Calculate the power first. Keep the minus sign in front of it. Then add."],
    ["int.expression", "(-3/5) + 1/5", "Subtract without the signs. Use the sign of the number farther from zero."],
    ["decimal.column", "3.5 × 2", "Multiply as whole numbers. Then place the decimal point."],
    ["decimal.to-fraction", "7 + 0.32", "Write the decimal as a fraction in simplest form. Keep the whole number."],
    ["decimal.from-fraction", "3/8 + 0.75", "Write the fraction as a decimal. Then add."],
    ["decimal.expression", "1/4 + 0.1 + 2/5", "Write the numbers in the same form. Work from left to right."],
    ["frac.expression", "2 - 1/2 - 1/4", "Use the order of the signs. Add or subtract from left to right."],
    ["alg.collect-terms", "(x + 3)/3", "Divide each term on the top by the bottom number."],
    ["mul.line-tens-first", "20 × 806", "Multiply by the tens digit. Then multiply by ten."],
    ["missing.addend", "2 + = 13", "Subtract the known number from the whole."],
  ])("gives %s the method of %s", (shape, expression, caption) => {
    expect(solutionMethodFor(expressionFace(expression), shape)).toBe(caption);
    expect(statesSolutionMethod(caption)).toBe(true);
  });

  it("gives a fraction caption to no question with a letter, a root, a sign or a decimal", () => {
    for (const expression of ["x/3 + 1/2", "sqrt(5/4) + 1/2", "(-3/8) + 1/8", "0.5 + 1/2"]) {
      expect(solutionMethodFor(expressionFace(expression), "invented.shape"), expression).toBeUndefined();
    }
  });
});

describe("the generated Solutions of a new book", () => {
  // One invented two-page sheet per question type. The Solution comes from the same builder as a published book.
  const corrected: ReadonlyMap<string, RegExp> = new Map([
    ["int.signed", /sign|opposite/], ["int.expression", /sign|power|parentheses|ones first/], ["int.signed-rewrite", /opposite|sign/],
    ["decimal.column", /decimal/], ["decimal.to-fraction", /decimal/], ["decimal.from-fraction", /decimal|bottom/], ["decimal.expression", /same form|fraction|parentheses|Multiply and divide/],
    ["alg.collect-terms", /term/], ["eq.linear-exact", /both sides/], ["eq.literal", /both sides/], ["eq.fraction-inverse", /opposite operations|in place of x/],
    ["quad.rational-solve", /Factor/], ["quadratic.formula", /quadratic formula/], ["root.combine", /root/], ["inequality.intersection", /common|every side/],
    ["sys2.two-variable", /equations/], ["missing.addend", /Subtract/], ["missing.factor", /Divide/], ["mul.line-tens-first", /tens digit/],
  ]);
  const arithmetic = ["frac.add", "frac.sub", "frac.add-guided", "frac.add-both-guided", "frac.mul", "frac.div", "frac.mul-div-review", "frac.add-sub-review", "div.check"];

  function* solutions(id: string) {
    const registration = SHAPE_REGISTRATIONS.find(registration => registration.id === id)!;
    const shape = SHAPES.get(id)!;
    for (const { limits } of [...registration.cases, ...registration.smallSpaces].slice(0, 14)) {
      const read = shape.readLimits(limits);
      if (!read.ok) continue;
      const worst = shape.worstCase(read.limits);
      const fits = [...TEMPLATES].filter(([name, template]) => !name.startsWith("example") && !name.endsWith("-open")
        && fitProblem(template, shape.face(worst.question), worst.answer) === null).slice(0, 4);
      for (const [template] of fits) {
        const side = (row: string) => ({ template, instruction: "Write each answer. Reduce to simplest form.", rowOrder: "authored", rows: [{ id: row, shape: id, items: 1, limits }] });
        const plan = planBook({
          snapshot: { format: 1, id: "invented", level: { id: "l", name: "9", contentRules: "source-content-v1" }, topics: [{ id: "t", code: "9-2", title: "T", sheets: ["s"] }], sheets: [{ id: "s", firstPage: 21, front: side("a"), back: side("b") }] },
          book: { bookId: "b", childId: "c", sheets: [{ sheetId: "s", attempt: 1, qr: { front: "f", back: "b" } }] },
        });
        const example = plan.ok ? plan.source.sheets[0].sheet.front.authoredExample : undefined;
        if (example) yield example;
      }
    }
  }

  it.each([...corrected])("prints the method of %s", (id, method) => {
    const found = [...solutions(id)];
    expect(found.length).toBeGreaterThan(0);
    for (const { equation, explanation } of found) expect(explanation, equation).toMatch(method);
  });

  it.each(arithmetic)("prints a true equation at every step of %s, and names the steps it prints", (id) => {
    const found = [...solutions(id)];
    expect(found.length).toBeGreaterThan(0);
    for (const { equation, explanation } of found) {
      const terms = equation.split(" = ");
      for (const term of terms) expect(equal(valueOf(term), valueOf(terms[0])), `${equation}: ${term}`).toBe(true);
      const sum = /^(?:\d+ )?(\d+)\/(\d+) ([+-]) (?:\d+ )?(\d+)\/(\d+)$/.exec(terms[0].replaceAll("−", "-"));
      if (sum) {
        const want = needs(sum[3] === "+", [Number(sum[1]), Number(sum[2])], [Number(sum[4]), Number(sum[5])]);
        expect({ carry: /Carry/.test(explanation), borrow: /Borrow/.test(explanation), simplify: /Simplify/.test(explanation) }, `${equation}: ${explanation}`)
          .toEqual({ carry: want.carry, borrow: want.borrow, simplify: want.simplify });
      }
      if (id === "div.check") expect(equation).toMatch(/^\(\d+ × \d+\) \+ \d+ = \d+$/);
    }
  });
});
