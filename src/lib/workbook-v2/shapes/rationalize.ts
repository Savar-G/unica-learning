import { greatestCommonDivisor, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["single", "scaled", "fraction", "quotient"] as const;
type Mode = (typeof modes)[number];
interface Question {
  mode: Mode;
  numerator: number;
  base: number;
}
interface Limits {
  mode: Mode | "any";
  numerator: Range;
}

function list({ mode, numerator }: Limits): Question[] {
  const questions: Question[] = [];
  for (const form of modes.filter((m) => mode === "any" || mode === m)) {
    for (let n = numerator.min; n <= numerator.max; n++) {
      for (const base of [2, 3, 5, 7]) questions.push({ mode: form, numerator: n, base });
    }
  }
  // The existing expression answer box holds nine printed characters.
  return questions.filter((question) => rationalized(question).length <= 9);
}
function prompt({ mode, numerator: n, base: b }: Question) {
  switch (mode) {
    case "single":
      return `${n}/sqrt(${b})`;
    case "scaled":
      return `${n}/(2sqrt(${b}))`;
    case "fraction":
      return `sqrt(${n}/${b})`;
    case "quotient":
      return `sqrt(${4 * n})/sqrt(${4 * b})`;
  }
}
function rationalized({ mode, numerator, base }: Question) {
  const rootNumerator = mode === "fraction" || mode === "quotient";
  let coefficient = rootNumerator ? 1 : numerator;
  let radicand = rootNumerator ? numerator * base : base;
  let denominator = mode === "scaled" ? 2 * base : base;
  for (let factor = 2; factor * factor <= radicand; factor++) {
    while (radicand % (factor * factor) === 0) {
      radicand /= factor * factor;
      coefficient *= factor;
    }
  }
  const gcd = greatestCommonDivisor(coefficient, denominator);
  coefficient /= gcd;
  denominator /= gcd;
  const top =
    radicand === 1
      ? String(coefficient)
      : (coefficient === 1 ? "" : String(coefficient)) + `sqrt(${radicand})`;
  return denominator === 1 ? top : `${top}/${denominator}`;
}
const key = (q: Question): Answer => ({
  parts: [{ name: "answer", kind: "simplest-radical", value: rationalized(q) }],
});

export const rationalize: Shape<Limits, Question> = {
  id: "root.rationalize",
  version: 1,
  answerKind: "simplest-radical",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { numerator: { min: 1, max: 10 } }, { mode: [...modes, "any"] }),
      (l) => list(l).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: key(question) }),
    difficulty: (q) => q.numerator + q.base,
    width: (q) => Math.max(prompt(q).length, rationalized(q).length),
  }),
  answer: key,
  face: (q) => expressionFace(prompt(q)),
  steps(q) {
    const top = q.mode === "single" || q.mode === "scaled" ? String(q.numerator) : `sqrt(${q.numerator})`;
    const denominator = (q.mode === "scaled" ? 2 : 1) * q.base;
    return [
      `sqrt(${q.base}) × sqrt(${q.base}) = ${q.base}`,
      `${top} × sqrt(${q.base}) / ${denominator} = ${rationalized(q)}`,
      rationalized(q),
    ].map((text) => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows) ?? "";
    const patterns: [Mode, RegExp][] = [
      ["single", /^(\d+)\/sqrt\(([2357])\)$/],
      ["scaled", /^(\d+)\/\(2sqrt\(([2357])\)\)$/],
      ["fraction", /^sqrt\((\d+)\/([2357])\)$/],
      ["quotient", /^sqrt\(([1-9]\d?)\)\/sqrt\((8|12|20|28)\)$/],
    ];
    for (const [mode, pattern] of patterns) {
      const m = pattern.exec(text);
      if (!m) continue;
      const scale = mode === "quotient" ? 4 : 1;
      const numerator = Number(m[1]) / scale,
        base = Number(m[2]) / scale;
      if (
        String(numerator * scale) !== m[1] ||
        !Number.isInteger(numerator) ||
        numerator < 1 ||
        numerator > 10
      )
        return null;
      // A positive radical is uniquely determined by its square in lowest terms.
      let n = mode === "single" || mode === "scaled" ? numerator ** 2 : numerator;
      let d = mode === "scaled" ? 4 * base : base;
      const common = greatestCommonDivisor(n, d);
      n /= common;
      d /= common;
      const square = n * d;
      let outside = Math.floor(Math.sqrt(square));
      while (square % (outside * outside)) outside--;
      const inside = square / (outside * outside),
        divisor = greatestCommonDivisor(outside, d);
      const top = outside / divisor,
        bottom = d / divisor;
      const root = inside === 1 ? String(top) : (top === 1 ? "" : String(top)) + `sqrt(${inside})`;
      const value = bottom === 1 ? root : root + "/" + bottom;
      if (value.length > 9) return null;
      return {
        question: { mode, numerator, base },
        answer: { parts: [{ name: "answer", kind: "simplest-radical", value }] },
      };
    }
    return null;
  },
};
