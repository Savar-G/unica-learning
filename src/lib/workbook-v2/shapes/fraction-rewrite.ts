import { answerLine, type Answer, type EquationFace } from "../contract";
import { fractionText, gcd, lcm, type Fraction } from "./fraction";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["one", "pair", "any"] as const;
type Mode = (typeof modes)[number];
interface Limits { bottom: Range; target: Range; mode: Mode; practice?: "expand-simplest" }
interface Question { operands: [Fraction] | [Fraction, Fraction] | [Fraction, Fraction, Fraction]; target: number }

const bounds = { bottom: { min: 2, max: 20 }, target: { min: 2, max: 380 } };
const partName = (index: number) => `blank-${index + 1}`;
const show = (operand: Fraction) => fractionText(operand.top, operand.bottom);
const answer = ({ operands, target }: Question): Answer => ({
  parts: operands.map(({ top, bottom }, i) => ({
    name: partName(i), kind: "whole-number", value: String(top * (target / bottom)),
  })),
});

function list({ bottom, target, mode, practice }: Limits): Question[] {
  const questions: Question[] = [];
  for (let a = bottom.min; a <= bottom.max; a++) {
    if (mode !== "pair") {
      for (let d = 2 * a; d <= target.max; d += a) {
        if (d < target.min) continue;
        for (let top = 1; top < a; top++) if (!practice || gcd(top, a) === 1) questions.push({ operands: [{ top, bottom: a }], target: d });
      }
    }
    if (mode === "one") continue;
    for (let b = bottom.min; b <= bottom.max; b++) {
      if (a === b) continue;
      const d = lcm(a, b);
      if (!within(d, target) || (practice && (a === d || b === d))) continue;
      for (let top = 1; top < a; top++) {
        if (practice && gcd(top, a) !== 1) continue;
        for (let other = 1; other < b; other++) if (!practice || gcd(other, b) === 1) {
          questions.push({ operands: [{ top, bottom: a }, { top: other, bottom: b }], target: d });
        }
      }
    }
  }
  return questions;
}

function solveAgain(rows: readonly string[]) {
  if (rows.length < 1 || rows.length > 2) return null;
  const printed = rows.map(row => /^([1-9]\d?)\/([1-9]\d?)=□\/([1-9]\d{0,2})$/.exec(row));
  const [first, second] = printed;
  if (!first || (rows.length === 2 && !second)) return null;
  const target = Number(first[3]);
  if (!within(target, bounds.target)) return null;
  const [a, b] = (second ? [first, second] : [first]).map(match => ({
    top: Number(match[1]), bottom: Number(match[2]), target: Number(match[3]),
  }));
  const operands: Question["operands"] = b ? [{ top: a.top, bottom: a.bottom }, { top: b.top, bottom: b.bottom }]
    : [{ top: a.top, bottom: a.bottom }];
  if (operands.some(f => !within(f.bottom, bounds.bottom) || f.top >= f.bottom || target % f.bottom !== 0)) return null;
  if (b) {
    if (b.target !== target || a.bottom === b.bottom) return null;
    for (let multiple = Math.max(a.bottom, b.bottom); multiple < target; multiple++) {
      if (multiple % a.bottom === 0 && multiple % b.bottom === 0) return null;
    }
  } else if (target <= a.bottom) return null;
  const parts: Answer["parts"] = operands.map(({ top, bottom }, i) => {
    let numerator = 0;
    for (let reached = 0; reached < target; reached += bottom) numerator += top;
    return { name: `blank-${i + 1}`, kind: "whole-number", value: String(numerator) };
  });
  return { question: { operands, target }, answer: { parts } };
}

function face({ operands, target }: Question): EquationFace {
  return {
    kind: "equation",
    tokens: operands.flatMap((operand, index) => [
      { text: show(operand) }, { text: "=" }, { blank: partName(index) }, { text: "/" }, { text: String(target) },
    ]),
  };
}

function steps(question: Question) {
  const key = answer(question);
  const work = question.operands.flatMap((operand, index) => {
    const value = key.parts[index].value;
    return [
      operand.top + " × " + question.target / operand.bottom + " = " + value,
      show(operand) + " = " + value + "/" + question.target,
    ];
  });
  return [...work, answerLine(key)].map(text => ({ text, marks: [] }));
}

export const fractionRewrite: Shape<Limits, Question> = {
  id: "frac.rewrite",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { mode: modes }, {}, {
    practice(fields, name) {
      if (!Object.hasOwn(fields, name)) return { value: undefined };
      return fields[name] === "expand-simplest" ? { value: fields[name] } : { problem: "practice must be expand-simplest" };
    },
  }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.target,
    form: q => String(q.operands.length),
    width: q => q.operands.length * 10000 + Math.max(String(q.target).length, ...q.operands.map(f => show(f).length)) * 100 +
      Math.max(...answer(q).parts.map(part => part.value.length)),
  }),
  answer,
  face,
  solveAgain,
  steps,
};

interface TripleLimits { triples: string[] }
const TRIPLE_TARGET_LIMIT = 9_999;
const proper = /^([1-9]\d?)\/([1-9]\d?)$/;
const operandOf = (term: RegExpExecArray): Fraction => ({ top: Number(term[1]), bottom: Number(term[2]) });

function tripleOf(text: string): Question | null {
  const terms = text.split(", ").map(term => proper.exec(term));
  const [a, b, c] = terms;
  if (terms.length !== 3 || !a || !b || !c) return null;
  const operands: [Fraction, Fraction, Fraction] = [operandOf(a), operandOf(b), operandOf(c)];
  if (operands.some(f => f.top >= f.bottom || !within(f.bottom, bounds.bottom))) return null;
  const target = operands.map(f => f.bottom).reduce(lcm);
  if (target > TRIPLE_TARGET_LIMIT || operands.every(f => f.bottom === operands[0].bottom)) return null;
  return { operands, target };
}

function solveThreeAgain(rows: readonly string[]) {
  const parts = rows.map(row => /^([1-9]\d?)\/([1-9]\d?)=□\/([1-9]\d{0,3})$/.exec(row));
  const [a, b, c] = parts;
  if (parts.length !== 3 || !a || !b || !c || a[3] !== b[3] || b[3] !== c[3]) return null;
  const target = Number(a[3]);
  const operands: [Fraction, Fraction, Fraction] = [operandOf(a), operandOf(b), operandOf(c)];
  const bottoms = operands.map(f => f.bottom);
  if (operands.some(f => !within(f.bottom, bounds.bottom) || f.top >= f.bottom || target % f.bottom) ||
      bottoms.every(d => d === bottoms[0])) return null;
  for (let candidate = Math.max(...bottoms); candidate < target; candidate++) {
    if (bottoms.every(bottom => candidate % bottom === 0)) return null;
  }
  const key: Answer = { parts: operands.map(({ top, bottom }, i) => {
    let result = 0;
    for (let value = 0; value < target; value += bottom) result += top;
    return { name: partName(i), kind: "whole-number", value: String(result) };
  }) };
  return { question: { operands, target }, answer: key };
}

export const fractionRewriteThree: Shape<TripleLimits, Question> = {
  id: "frac.rewrite-three",
  version: 1,
  answerKind: "whole-number",
  readLimits(raw) {
    return readLimitsThat<TripleLimits>(readLimitFields(raw, {}, {}, {}, {
      triples(row) {
        const { triples } = row;
        if (!Array.isArray(triples) || !triples.length || triples.length > 100) return { problem: "triples must contain 1 to 100 questions" };
        for (const [i, text] of triples.entries()) {
          if (typeof text !== "string" || !tripleOf(text) || i && triples[i - 1] >= text) {
            return { problem: "triples must be sorted, distinct sets of three proper fractions with a shared denominator up to 9999" };
          }
        }
        return { value: [...triples] };
      },
    }), limits => limits.triples.length);
  },
  ...smallSpace({
    list: (limits: TripleLimits) => limits.triples.map(text => tripleOf(text)!),
    item: question => ({ question, answer: answer(question) }),
    difficulty: question => question.target,
    width: question => Math.max(String(question.target).length, ...question.operands.map(operand => show(operand).length)),
  }),
  answer,
  face,
  solveAgain: solveThreeAgain,
  steps,
};
