import { answerLine, type Answer, type EquationFace } from "../contract";
import { fractionText, lcm, type Fraction } from "./fraction";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["one", "pair", "any"] as const;
type Mode = (typeof modes)[number];
interface Limits { bottom: Range; target: Range; mode: Mode }
interface Question { operands: [Fraction] | [Fraction, Fraction]; target: number }

const bounds = { bottom: { min: 2, max: 20 }, target: { min: 2, max: 380 } };
const partName = (index: number) => `blank-${index + 1}`;
const show = (operand: Fraction) => fractionText(operand.top, operand.bottom);
const answer = ({ operands, target }: Question): Answer => ({
  parts: operands.map(({ top, bottom }, i) => ({
    name: partName(i), kind: "whole-number", value: String(top * (target / bottom)),
  })),
});

function list({ bottom, target, mode }: Limits): Question[] {
  const questions: Question[] = [];
  for (let a = bottom.min; a <= bottom.max; a++) {
    if (mode !== "pair") {
      for (let d = 2 * a; d <= target.max; d += a) {
        if (d < target.min) continue;
        for (let top = 1; top < a; top++) questions.push({ operands: [{ top, bottom: a }], target: d });
      }
    }
    if (mode === "one") continue;
    for (let b = bottom.min; b <= bottom.max; b++) {
      if (a === b) continue;
      const d = lcm(a, b);
      if (!within(d, target)) continue;
      for (let top = 1; top < a; top++) {
        for (let other = 1; other < b; other++) questions.push({ operands: [{ top, bottom: a }, { top: other, bottom: b }], target: d });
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

export const fractionRewrite: Shape<Limits, Question> = {
  id: "frac.rewrite",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { mode: modes }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.target,
    form: q => String(q.operands.length),
    width: q => q.operands.length * 10000 + Math.max(String(q.target).length, ...q.operands.map(f => show(f).length)) * 100 +
      Math.max(...answer(q).parts.map(part => part.value.length)),
  }),
  answer,
  face: ({ operands, target }): EquationFace => ({
    kind: "equation",
    tokens: operands.flatMap((operand, index) => [
      { text: show(operand) }, { text: "=" }, { blank: partName(index) }, { text: "/" }, { text: String(target) },
    ]),
  }),
  solveAgain,
  steps(question) {
    const key = answer(question);
    const work = question.operands.flatMap((operand, index) => {
      const value = key.parts[index].value;
      return [
        `${operand.top} × ${question.target / operand.bottom} = ${value}`,
        `${show(operand)} = ${value}/${question.target}`,
      ];
    });
    return [...work, answerLine(key)].map(text => ({ text, marks: [] }));
  },
};
