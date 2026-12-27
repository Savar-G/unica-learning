import { pick } from "../hash";
import { expressionFace, fractionAnswer, fractionText, simplestText, stackedFraction } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";

const bounds = { bottom: { min: 2, max: 12 } };
const RESULTS = ["any", "proper", "mixed", "whole"] as const;
type Result = (typeof RESULTS)[number];
const OPERATIONS = ["either", "multiply", "divide"] as const;
type Operation = (typeof OPERATIONS)[number];
interface Part { top: number; bottom: number }
interface Question { left: Part; sign: "×" | "÷"; right: Part }
interface Limits { bottom: Range; result: Result; operation: Operation }

function inverted(part: Part): Part {
  return { top: part.bottom, bottom: part.top };
}

function product(a: Part, b: Part): Part {
  return { top: a.top * b.top, bottom: a.bottom * b.bottom };
}
const resultOf = ({ left, sign, right }: Question) => product(left, sign === "×" ? right : inverted(right));
const text = ({ top, bottom }: Part) => fractionText(top, bottom);
const answer = (q: Question) => fractionAnswer("fraction", simplestText(resultOf(q)));
const item = ({ left, sign, right }: Question) => {
  const question = { left: { ...left }, sign, right: { ...right } };
  return { question, answer: answer(question) };
};
const resultKind = ({ top, bottom }: Part): Exclude<Result, "any"> =>
  top % bottom === 0 ? "whole" : top < bottom ? "proper" : "mixed";

const signs = { either: ["×", "÷"], multiply: ["×"], divide: ["÷"] } as const;
function list({ bottom, result, operation }: Limits): Question[] {
  const operands: Part[] = [];
  for (let d = bottom.min; d <= bottom.max; d++) for (let n = 1; n < d; n++) operands.push({ top: n, bottom: d });
  const questions: Question[] = [];
  for (const left of operands) for (const right of operands) for (const sign of signs[operation]) {
    const q = { left, sign, right };
    if (result === "any" || resultKind(resultOf(q)) === result) questions.push(q);
  }
  return questions;
}

const difficulty = ({ left, sign, right }: Question) => Number(sign === "÷") * 200 + left.bottom * right.bottom;
const width = (q: Question) => answer(q).parts[0].value.length * 100 + text(q.left).length + text(q.right).length;

function buildSpace(limits: Limits) {
  const questions = list(limits);
  let easiest = Infinity, hardest = -Infinity, widest: Question | undefined;
  let maxWidth = -1;
  for (const q of questions) {
    const rank = difficulty(q);
    easiest = Math.min(easiest, rank);
    hardest = Math.max(hardest, rank);
    const measured = width(q);
    if (measured > maxWidth) {
      widest = q;
      maxWidth = measured;
    }
  }
  return { count: questions.length, seedIndependent: true as const, easiest, hardest, widest, at: (index: number) => item(questions[index]) };
}

const spaces = new WeakMap<Limits, ReturnType<typeof buildSpace>>();
function space(limits: Limits) {
  const known = spaces.get(limits);
  if (known) return known;
  const created = buildSpace(limits);
  spaces.set(limits, created);
  return created;
}

function readPart(raw: string) {
  const [top, bottom] = raw.split(/[/⁄]/).map(Number);
  return top < bottom && within(bottom, bounds.bottom) ? { top, bottom } : null;
}

export const fractionMulDivReview: Shape<Limits, Question> = {
  id: "frac.mul-div-review",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { result: RESULTS, operation: OPERATIONS }), limits => space(limits).count),
  count: limits => space(limits).count,
  space,
  generate(limits, seed) {
    const allowed = space(limits);
    return allowed.at(pick(seed, allowed.count));
  },
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = space(limits);
    return { easiest, hardest };
  },
  worstCase(limits) {
    const { widest } = space(limits);
    if (!widest) throw Error("No review question meets the limits");
    return item(widest);
  },
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows)?.trim() ?? "";
    const parts = /^([1-9]\d*[/⁄][1-9]\d*) *([×÷]) *([1-9]\d*[/⁄][1-9]\d*)$/.exec(expression);
    if (!parts) return null;
    const left = readPart(parts[1]), right = readPart(parts[3]), sign = parts[2] === "×" ? "×" : "÷";
    if (!left || !right) return null;
    const value = valueOf(expression), key = value && simplestOf(value);
    return key === null ? null : { question: { left, sign, right }, answer: fractionAnswer("fraction", key) };
  },
  steps(q) {
    const { left, sign, right } = q;
    const multiplication = `${text(left)} × ${text(sign === "×" ? right : inverted(right))}`;
    const raw = text(resultOf(q)), key = answer(q).parts[0].value;
    return [
      ...(sign === "÷" ? [`${text(left)} ÷ ${text(right)} = ${multiplication}`] : []),
      `${multiplication} = ${raw}`, ...(raw === key ? [] : [`${raw} = ${key}`]), key,
    ].map(text => ({ text, marks: [] }));
  },
  face(q) {
    return expressionFace({
      kind: "row", items: [stackedFraction(q.left.top, q.left.bottom),
        { kind: "sign", sign: q.sign }, stackedFraction(q.right.top, q.right.bottom)],
    });
  },
};
