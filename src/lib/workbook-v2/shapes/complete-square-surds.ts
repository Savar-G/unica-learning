import type { Answer } from "../contract";
import { quadraticSurdAnswer, quadraticSurdKey } from "../quadratic-surd-answer";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["monic", "divide-first"] as const;
type Form = (typeof forms)[number];
interface Limits { form: Form | "any"; halfLinear: Range; constant: Range }
interface Question { form: Form; halfLinear: number; constant: number }

const bounds = { halfLinear: { min: 1, max: 7 }, constant: { min: 1, max: 15 } };
const square = ({ halfLinear, constant }: Question) => halfLinear ** 2 + constant;
const center = ({ form, halfLinear }: Question) => form === "monic" ? halfLinear : -halfLinear;
const irrational = (q: Question) => !Number.isInteger(Math.sqrt(square(q)));
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value }] });
const answer = (q: Question) => key(quadraticSurdKey(2 * center(q), 4 * square(q)));
const prompt = ({ form, halfLinear, constant }: Question) => form === "monic"
  ? `x^2-${2 * halfLinear}x=${constant}, x`
  : `2x^2+${4 * halfLinear}x=${2 * constant}, x`;

function list({ form, halfLinear, constant }: Limits): Question[] {
  const result: Question[] = [];
  for (const mode of form === "any" ? forms : [form]) {
    for (let h = halfLinear.min; h <= halfLinear.max; h++) {
      for (let c = constant.min; c <= constant.max; c++) {
        const question = { form: mode, halfLinear: h, constant: c };
        if (irrational(question)) result.push(question);
      }
    }
  }
  return result;
}

export const completeSquareSurds: Shape<Limits, Question> = {
  id: "quadratic.complete-square-surds",
  version: 1,
  answerKind: "quadratic-solutions",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { form: [...forms, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => (q.form === "monic" ? 100 : 200) + square(q),
    width: q => Math.max(prompt(q).length, answer(q).parts[0].value.length),
  }),
  answer,
  face: q => expressionFace(prompt(q)),
  steps(q) {
    const { form, halfLinear: h, constant } = q;
    const divided = form === "divide-first" ? [`Divide by 2 to get x^2+${2 * h}x=${constant}`] : [];
    const shift = form === "monic" ? "-" : "+";
    return [
      ...divided,
      `${constant} + ${h * h} = ${square(q)}`,
      `(x${shift}${h})^2 = ${square(q)}`,
      answer(q).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows) ?? "";
    const read = /^(x\^2-|2x\^2\+)([1-9]\d?)x=([1-9]\d?), x$/.exec(text);
    if (!read) return null;
    const divisor = read[1] === "x^2-" ? 1 : 2;
    const halfLinear = Number(read[2]) / (2 * divisor);
    const constant = Number(read[3]) / divisor;
    if (!Number.isInteger(halfLinear) || halfLinear < 1 || halfLinear > bounds.halfLinear.max ||
        !Number.isInteger(constant) || constant < 1 || constant > bounds.constant.max) return null;
    const form = divisor === 1 ? "monic" : "divide-first";
    const shift = divisor === 1 ? halfLinear : -halfLinear;
    // Reconstruct the squared offset from the coefficients read from the page.
    const offset = Number(read[3]) / divisor + shift * shift;
    const computed = quadraticSurdAnswer(`${shift}±√${offset}`);
    return computed ? { question: { form, halfLinear, constant }, answer: key(computed.value) } : null;
  },
};
