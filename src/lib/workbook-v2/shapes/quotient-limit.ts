import type { Notation } from "../contract";
import { expressionFace, fraction, fractionAnswer, simplestText } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { shift: Range; input: Range }
interface Question { shift: number; input: number }

const bounds = { min: 1, max: 9 };
const values = ({ min, max }: Range) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const number = (n: number) => ({ kind: "num", text: String(n) } as const);
const answer = ({ shift, input }: Question) =>
  fractionAnswer("fraction", simplestText(fraction(input ** 2 + shift, input + shift)));

function notation({ shift, input }: Question): Notation {
  const x = { kind: "var", name: "x" } as const;
  const plus = { kind: "sign", sign: "+" } as const;
  return {
    kind: "limit", variable: x, to: number(input),
    body: {
      kind: "frac", form: "stacked",
      num: { kind: "row", items: [{ kind: "power", base: x, exponent: number(2) }, plus, number(shift)] },
      den: { kind: "row", items: [x, plus, number(shift)] },
    },
  };
}

export const quotientLimit: Shape<Limits, Question> = {
  id: "limit.quotient-substitution",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { shift: bounds, input: bounds }, {}),
    ({ shift, input }) => values(shift).length * values(input).length,
  ),
  ...smallSpace({
    list: ({ shift, input }: Limits) => values(shift).flatMap(c => values(input).map(x => ({ shift: c, input: x }))),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ shift, input }) => shift + input,
    width: question => answer(question).parts[0].value.length,
  }),
  face: question => expressionFace(notation(question)),
  answer,
  solveAgain(rows) {
    const printed = expressionOf(rows);
    const match = printed && /^lim\(x→([1-9])\) \(x\^2 \+ ([1-9])\)⁄\(x \+ ([1-9])\)$/.exec(printed);
    if (!match || match[2] !== match[3]) return null;
    const [, target, numeratorShift, denominatorShift] = match;
    const value = valueOf(`(${target} × ${target} + ${numeratorShift}) ÷ (${target} + ${denominatorShift})`);
    const text = value && simplestOf(value);
    if (!text) return null;
    return { question: { shift: Number(numeratorShift), input: Number(target) }, answer: fractionAnswer("fraction", text) };
  },
  steps(question) {
    const { shift, input } = question;
    const denominator = input + shift;
    const value = answer(question).parts[0].value;
    return [
      `${input} + ${shift} = ${denominator}`,
      `(${input} × ${input} + ${shift}) ÷ ${denominator} = ${value}`,
      value,
    ].map(text => ({ text, marks: [] }));
  },
};
