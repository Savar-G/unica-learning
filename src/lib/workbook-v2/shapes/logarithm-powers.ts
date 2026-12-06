import { expressionFace, fractionAnswer } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["reciprocal-square", "square-root"] as const;
type Mode = typeof modes[number];
interface Limits { base: Range; mode: Mode | "either" }
interface Question { base: number; mode: Mode }

const bases = { min: 2, max: 18 };

function list({ base, mode }: Limits): Question[] {
  return modes.filter(candidate => mode === "either" || candidate === mode).flatMap(mode =>
    Array.from({ length: base.max - base.min + 1 }, (_, i) => ({ base: base.min + i, mode })),
  );
}

const power = ({ mode }: Question) => mode === "reciprocal-square" ? "-2" : "1/2";
const answer = (question: Question) => fractionAnswer("fraction", power(question));
const argument = ({ base, mode }: Question) => mode === "reciprocal-square" ? `(1/${base ** 2})` : `sqrt(${base})`;
const prompt = (question: Question) => `log base ${question.base} of ${argument(question)}`;

export const logarithmPowers: Shape<Limits, Question> = {
  id: "log.evaluate",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { base: bases }, { mode: [...modes, "either"] }),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    difficulty: ({ base, mode }) => base + (mode === "square-root" ? bases.max : 0),
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  solveAgain(rows) {
    const printed = expressionOf(rows);
    const found = printed && /^log base ([1-9]\d?) of (?:\(1\/([1-9]\d{0,2})\)|sqrt\(([1-9]\d?)\))$/.exec(printed);
    if (!found) return null;
    const base = Number(found[1]);
    if (base < bases.min || base > bases.max) return null;
    const [, , denominator, radicand] = found;
    if (denominator !== undefined && Number(denominator) / base === base) {
      return { question: { base, mode: "reciprocal-square" }, answer: fractionAnswer("fraction", "-2") };
    }
    if (Number(radicand) === base) {
      return { question: { base, mode: "square-root" }, answer: fractionAnswer("fraction", "1/2") };
    }
    return null;
  },
  steps(question) {
    const exponent = power(question);
    return [`${argument(question)} = ${question.base}^(${exponent})`, exponent]
      .map(text => ({ text, marks: [] }));
  },
};
