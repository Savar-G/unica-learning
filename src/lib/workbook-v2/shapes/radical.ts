import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { factor: Range }
interface Question { factor: number; base: number }
const bounds = { min: 2, max: 15 };
const bases = [2, 3, 5, 7];
const key = (kind: "radical" | "simplest-radical", factor: number, base: number): Answer =>
  ({ parts: [{ name: "answer", kind, value: `${factor}sqrt(${base})` }] });

function radicalShape(simplify: boolean): Shape<Limits, Question> {
  const kind = simplify ? "simplest-radical" : "radical";
  const prompt = ({ factor, base }: Question) => simplify
    ? `Simplify sqrt(${factor ** 2 * base})`
    : `sqrt(${factor ** 2}) × sqrt(${base})`;
  const answer = (q: Question) => key(kind, q.factor, q.base);
  function list({ factor }: Limits) {
    return Array.from({ length: factor.max - factor.min + 1 }, (_, i) =>
      bases.map(base => ({ factor: factor.min + i, base }))).flat();
  }
  return {
    id: simplify ? "root.simplify" : "root.product", version: 1, answerKind: kind,
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { factor: bounds }, {}), limits => list(limits).length),
    ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
      difficulty: q => q.factor ** 2 * q.base, width: q => prompt(q).length }),
    answer, face: q => expressionFace(prompt(q)),
    steps(q) {
      return [`${q.factor} × ${q.factor} × ${q.base} = ${q.factor ** 2 * q.base}`, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const text = expressionOf(rows) ?? "";
      const m = (simplify ? /^Simplify sqrt\(([1-9]\d{0,3})\)$/ : /^sqrt\(([1-9]\d{0,2})\) × sqrt\(([2357])\)$/).exec(text);
      if (!m) return null;
      const radicand = Number(m[1]) * Number(m[2] ?? 1);
      // Remove the largest square divisor and check that squaring restores the operand.
      for (let factor = Math.floor(Math.sqrt(radicand)); factor >= 2; factor--) {
        if (radicand % (factor * factor)) continue;
        const base = radicand / (factor * factor);
        if (factor > bounds.max || !bases.includes(base) || (!simplify && Number(m[2]) !== base)) return null;
        return { question: { factor, base }, answer: key(kind, factor, base) };
      }
      return null;
    },
  };
}
export const simplifyRadical = radicalShape(true);
export const radicalProduct = radicalShape(false);
