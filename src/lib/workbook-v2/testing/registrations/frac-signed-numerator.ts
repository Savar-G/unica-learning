import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const inclusive = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const rows = (top: number, bottom: number, target: number) => line(`-${top}/${bottom} = n/${target}, n`);
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const steps = (top: number, bottom: number, target: number, value: number) =>
  [`${target} ÷ ${bottom} = ${target / bottom}`, `(-${top}) × ${target / bottom} = ${value}`, String(value)].map(said);
const all = { bottom: { min: 2, max: 12 }, target: { min: 4, max: 24 } };
const sample = rows(1, 3, 6), twelfths = rows(2, 3, 12);
const bottomRule = rangeLimit(2, 12), targetRule = rangeLimit(4, 24);

export const signedFractionNumeratorFacts: ShapeRegistration = {
  id: "frac.signed-numerator",
  working: "signed-expressions",
  limits: {
    bottom: { ...bottomRule, values: fc.oneof(bottomRule.values, fc.tuple(fc.integer({ min: 2, max: 5 }), fc.integer({ min: 8, max: 12 })).map(([min, max]) => ({ min, max }))) },
    target: { ...targetRule, values: fc.oneof(targetRule.values, fc.tuple(fc.integer({ min: 4, max: 10 }), fc.integer({ min: 12, max: 24 })).map(([min, max]) => ({ min, max }))) },
  },
  read(printed) {
    const expression = expressionIn(printed) ?? "";
    const found = /^-(\d+)\/(\d+) = n\/(\d+), n$/.exec(expression);
    if (!found) return null;
    const [top, bottom, target] = found.slice(1).map(Number);
    if (top < 1 || top >= bottom || bottom > 12 || target > 24 || target <= bottom || target % bottom !== 0) return null;
    const numerator = inclusive(1 - target, -1).find(value => value * bottom === -top * target);
    if (numerator === undefined) return null;
    return {
      answer: key(numerator),
      features: { bottom, target },
      widths: { characters: expression.length * 10 + String(numerator).length },
      steps: steps(top, bottom, target, numerator),
    };
  },
  space: inclusive(2, 12).flatMap(bottom => inclusive(4, 24).filter(target => target > bottom && target % bottom === 0)
    .flatMap(target => inclusive(1, bottom - 1).map(top => rows(top, bottom, target)))),
  cases: [{ name: "all signed equivalent fractions", limits: all }],
  smallSpaces: [{ name: "thirds go to sixths", limits: { bottom: { min: 3, max: 3 }, target: { min: 6, max: 6 } }, questions: [sample, rows(2, 3, 6)] }],
  witnesses: [
    { limit: "bottom", limits: { ...all, bottom: { min: 3, max: 3 } }, inside: sample, outside: rows(1, 2, 6) },
    { limit: "target", limits: { ...all, target: { min: 6, max: 6 } }, inside: sample, outside: twelfths },
  ],
  harder: [{ name: "use a larger factor", easier: sample, harder: twelfths }],
  examples: [
    { name: "double both terms", rows: sample, answer: key(-2), steps: steps(1, 3, 6, -2) },
    { name: "write a negative numerator in twelfths", rows: twelfths, answer: key(-8), steps: steps(2, 3, 12, -8) },
  ],
  refusedLimits: [{ name: "a target smaller than every denominator", raw: { bottom: { min: 8, max: 9 }, target: { min: 4, max: 6 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "same denominator", rows: rows(1, 6, 6) },
    { name: "no whole-number factor", rows: rows(1, 5, 12) },
    { name: "improper source fraction", rows: rows(5, 3, 12) },
  ],
};
