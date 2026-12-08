import { pick } from "../hash";
import { expressionFace, fractionAnswer, fractionText, mixedText, simplestText, stackedMixedNumber } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } };
const ORDERS = ["multiply-first", "divide-first"] as const;
interface Limits { bottom: Range; whole: Range; order: (typeof ORDERS)[number] }
interface Mixed { whole: number; top: number; bottom: number }
interface Question { left: Mixed; sign: "×" | "÷"; right: Mixed }

const numerator = ({ whole, top, bottom }: Mixed) => whole * bottom + top;
const text = ({ whole, top, bottom }: Mixed) => mixedText(whole, top, bottom);
const resultOf = ({ left, sign, right }: Question) => {
  const first = numerator(left), second = numerator(right);
  return sign === "×"
    ? { top: first * second, bottom: left.bottom * right.bottom }
    : { top: first * right.bottom, bottom: left.bottom * second };
};
const answer = (q: Question) => fractionAnswer("fraction", simplestText(resultOf(q)));
const item = ({ left, sign, right }: Question) => {
  const q = { left: { ...left }, sign, right: { ...right } };
  return { question: q, answer: answer(q) };
};

function difficulty({ left, sign, right }: Question) {
  return (left.whole + right.whole) * 2000 + Number(sign === "÷") * 500 + left.bottom * right.bottom;
}
const width = (q: Question) => answer(q).parts[0].value.length * 100 + text(q.left).length + text(q.right).length;

function allOperands({ bottom, whole }: Omit<Limits, "order">): Mixed[] {
  const operands: Mixed[] = [];
  for (let w = whole.min; w <= whole.max; w++) for (let d = bottom.min; d <= bottom.max; d++) {
    for (let n = 1; n < d; n++) operands.push({ whole: w, top: n, bottom: d });
  }
  return operands;
}

const operands = allOperands(bounds);
// Use two shifts across both the whole and denominator parts. Equal operands keep the narrowest bands usable.
const offsets = [0, Math.floor(operands.length / 3) + 7, Math.floor(operands.length / 2) + 23];
const orderedPairs = operands.flatMap((left, index) =>
  offsets.map(offset => ({ left, right: operands[(index + offset) % operands.length] })));

function buildTable({ bottom, whole, order }: Limits) {
  const fits = (part: Mixed) => within(part.whole, whole) && within(part.bottom, bottom);
  // Restrict the same operand pairs as the bands narrow. Widening can only add pairs.
  const pairs = orderedPairs.filter(({ left, right }) => fits(left) && fits(right));
  const shift = Math.ceil(pairs.length / 2);
  const questions = pairs.flatMap((pair, i): Question[] => {
    const multiply = { ...pair, sign: "×" } as const;
    const divide = { ...pairs[(i + shift) % pairs.length], sign: "÷" } as const;
    return order === "multiply-first" ? [multiply, divide] : [divide, multiply];
  });
  let easiest = Infinity, hardest = -Infinity, widest = questions[0];
  let most = -1;
  for (const q of questions) {
    const rank = difficulty(q);
    easiest = Math.min(easiest, rank);
    hardest = Math.max(hardest, rank);
    const measured = width(q);
    if (measured > most) { widest = q; most = measured; }
  }
  return {
    questions, easiest, hardest, widest, count: questions.length,
    at: (index: number) => item(questions[index]),
  };
}

const tables = new WeakMap<Limits, ReturnType<typeof buildTable>>();
function table(limits: Limits) {
  const known = tables.get(limits);
  if (known) return known;
  const made = buildTable(limits);
  tables.set(limits, made);
  return made;
}

function readOperand(whole: string, top: string, bottom: string): Mixed | null {
  const w = Number(whole), n = Number(top), d = Number(bottom);
  return within(w, bounds.whole) && within(d, bounds.bottom) && n < d ? { whole: w, top: n, bottom: d } : null;
}

export const fractionMixedAlternation: Shape<Limits, Question> = {
  id: "frac.mixed-alternation",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { order: ORDERS }), limits => table(limits).count),
  count: limits => table(limits).count,
  space: table,
  generate(limits, seed) {
    const pool = table(limits);
    return pool.at(pick(seed, pool.count));
  },
  alwaysOrdered: true,
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items <= 0) return [];
    const { questions } = table(limits);
    const runs: Question[][] = [];
    for (let i = 0; i + items <= questions.length; i += 2) {
      runs.push(questions.slice(i, i + items).map(({ left, sign, right }) => ({ left: { ...left }, sign, right: { ...right } })));
    }
    return runs;
  },
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = table(limits);
    return { easiest, hardest };
  },
  worstCase: limits => item(table(limits).widest),
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows)?.trim() ?? "";
    const found = /^([1-9]\d*) ([1-9]\d*)[/⁄]([1-9]\d*) *([×÷]) *([1-9]\d*) ([1-9]\d*)[/⁄]([1-9]\d*)$/.exec(expression);
    if (!found) return null;
    const left = readOperand(found[1], found[2], found[3]), right = readOperand(found[5], found[6], found[7]);
    if (!left || !right) return null;
    const key = valueOf(expression), reduced = key && simplestOf(key);
    const sign = found[4] === "×" ? "×" : "÷";
    return reduced ? { question: { left, sign, right }, answer: fractionAnswer("fraction", reduced) } : null;
  },
  steps(q) {
    const { left, sign, right } = q;
    const first = fractionText(numerator(left), left.bottom), second = fractionText(numerator(right), right.bottom);
    const multiplier = sign === "×" ? second : fractionText(right.bottom, numerator(right));
    const original = `${text(left)} ${sign} ${text(right)}`;
    const improper = `${first} ${sign} ${second}`, product = `${first} × ${multiplier}`;
    const raw = resultOf(q), shown = fractionText(raw.top, raw.bottom), key = answer(q).parts[0].value;
    return [`${original} = ${improper}`, ...(sign === "÷" ? [`${improper} = ${product}`] : []),
      `${product} = ${shown}`, ...(shown === key ? [] : [`${shown} = ${key}`]), key]
      .map(text => ({ text, marks: [] }));
  },
  face({ left, sign, right }) {
    return expressionFace({ kind: "row", items: [stackedMixedNumber(left.whole, left.top, left.bottom),
      { kind: "sign", sign }, stackedMixedNumber(right.whole, right.top, right.bottom)] });
  },
};
