import { pick } from "../hash";
import { expressionFace } from "./fraction";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, wholeNumber, within, type Range, type Shape } from "./shape";

const ranges = {
  a: { min: 10, max: 999 },
  b: { min: 2, max: 90 },
  product: { min: 20, max: 89910 },
  onesRowCarries: { min: 0, max: 2 },
};
const toggle = ["allowed", "only", "never"] as const;
const modes = { endsInZeroA: toggle, endsInZeroB: toggle, zeroInsideProduct: toggle };
type Limits = Record<keyof typeof ranges, Range> & Record<keyof typeof modes, (typeof toggle)[number]>;
interface Question { a: number; b: number }

const answer = ({ a, b }: Question) => wholeNumber(a * b);
const item = (question: Question) => ({ question: { ...question }, answer: answer(question) });
const supportedFactor = (b: number) => b >= 2 && b <= 90 && (b < 10 || b % 10 === 0);
const factors = [2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90];
const zeroAllowed = (present: boolean, mode: (typeof toggle)[number]) => mode === "allowed" || present === (mode === "only");

function carries(a: number, b: number) {
  const digit = b < 10 ? b : b / 10;
  let count = 0, carry = 0;
  // The leading column writes its full result, so only count carries into another column.
  for (let rest = a; rest >= 10; rest = Math.floor(rest / 10)) {
    carry = Math.floor(((rest % 10) * digit + carry) / 10);
    if (carry > 0) count++;
  }
  return count;
}

function withinLimits({ a, b }: Question, limits: Limits) {
  const product = a * b;
  return supportedFactor(b) && within(a, limits.a) && within(b, limits.b) && within(product, limits.product) &&
    zeroAllowed(a % 10 === 0, limits.endsInZeroA) && zeroAllowed(b % 10 === 0, limits.endsInZeroB) &&
    zeroAllowed(String(product).slice(1, -1).includes("0"), limits.zeroInsideProduct) &&
    within(carries(a, b), limits.onesRowCarries);
}

function difficulty({ a, b }: Question) {
  return String(a).length * 100 + (b >= 10 ? 40 : 0) + carries(a, b) * 10;
}

function width({ a, b }: Question) {
  return String(a * b).length * 10 + String(a).length + String(b).length;
}

function buildSpace(limits: Limits) {
  const questions: Question[] = [];
  let easiest = Infinity, hardest = -Infinity, widest: Question | undefined;
  const multipliers = factors.filter(b => within(b, limits.b));
  for (let a = limits.a.min; a <= limits.a.max; a++) for (const b of multipliers) {
    const question = { a, b };
    if (!withinLimits(question, limits)) continue;
    questions.push(question);
    const score = difficulty(question);
    easiest = Math.min(easiest, score);
    hardest = Math.max(hardest, score);
    if (!widest || width(question) > width(widest)) widest = question;
  }
  return { easiest, hardest, widest, count: questions.length, seedIndependent: true as const, at: (index: number) => item(questions[index]) };
}

const spaces = new WeakMap<Limits, ReturnType<typeof buildSpace>>();
function space(limits: Limits) {
  const previous = spaces.get(limits);
  if (previous) return previous;
  const result = buildSpace(limits);
  spaces.set(limits, result);
  return result;
}

function withoutTrailingZeros(value: number): [number, number] {
  let factor = 1;
  while (value % 10 === 0) {
    value /= 10;
    factor *= 10;
  }
  return [value, factor];
}

export const mulLine: Shape<Limits, Question> = {
  id: "mul.line",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, ranges, modes), limits => space(limits).count),
  count: limits => space(limits).count,
  space,
  generate(limits, seed) {
    const allowed = space(limits);
    return allowed.at(pick(seed, allowed.count));
  },
  contains(question, limits) {
    const q = wholeFields(question, ["a", "b"]);
    return q !== null && isExactly(question, q) && withinLimits(q, limits);
  },
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = space(limits);
    return { easiest, hardest };
  },
  worstCase(limits) {
    const { widest } = space(limits);
    if (!widest) throw Error("No line multiplication meets the limits");
    return item(widest);
  },
  face: ({ a, b }) => expressionFace(`${a} × ${b}`),
  answer,
  solveAgain(rows) {
    const [row] = rows;
    const match = rows.length === 1 && /^([1-9]\d{1,2}) *× *([2-9]|[1-9]0) *=□$/.exec(row);
    if (!match) return null;
    const a = Number(match[1]), b = Number(match[2]);
    let result = 0;
    for (let n = 0; n < b; n++) result += a;
    return { question: { a, b }, answer: wholeNumber(result) };
  },
  steps({ a, b }) {
    const [first, firstFactor] = withoutTrailingZeros(a);
    const [second, secondFactor] = withoutTrailingZeros(b);
    const result = String(a * b), factor = firstFactor * secondFactor;
    const printed = `${a} × ${b}`;
    const lines = factor === 1 ? [`${printed} = ${result}`] : [
      `${printed} = ${first} × ${second} × ${factor}`,
      `${first} × ${second} × ${factor} = ${first * second} × ${factor}`,
      `${first * second} × ${factor} = ${result}`,
    ];
    return [...lines, result].map(text => ({ text, marks: [] }));
  },
};
