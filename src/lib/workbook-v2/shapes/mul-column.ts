import { pick } from "../hash";
import type { Answer, Step, StepMark } from "../contract";
import { chooseQuestion, countQuestions, mulColumnHas, mulColumnSpace, scoreRange, widestQuestion, type Kind, type MulColumnLimits, type MulColumnQuestion } from "./mul-column-count";
import { emptyProblem, isRecord, readLimitFields, type Item, type Shape } from "./shape";

import { productAnswer, solveProductRows } from "./whole-arithmetic";

export type { MulColumnLimits, MulColumnQuestion } from "./mul-column-count";

const CARRY = { min: 0, max: 8 };
const RANGES = {
  digits: { min: 2, max: 4 }, a: { min: 10, max: 9999 }, b: { min: 2, max: 9 },
  carries: { min: 0, max: 3 }, carryIntoTens: CARRY, carryIntoHundreds: CARRY, carryIntoThousands: CARRY,
  product: { min: 10, max: 99_999 },
};
const WORDS = { zeroInProduct: ["never", "allowed"], wholeTens: ["never", "allowed", "only"] };

const product = ({ a, b }: MulColumnQuestion) => a * b;
const answer = (q: MulColumnQuestion): Answer => productAnswer(q.a, q.b);
const item = (question: MulColumnQuestion): Item<MulColumnQuestion> => ({ question, answer: answer(question) });

interface Column { digit: number; carry: number; value: number; isLast: boolean }

function columns({ a, b }: MulColumnQuestion): Column[] {
  const digits = [...String(a)].reverse().map(Number);
  let carry = 0;
  return digits.map((digit, place) => {
    const column = { digit, carry, value: b * digit + carry, isLast: place === digits.length - 1 };
    carry = Math.floor(column.value / 10);
    return column;
  });
}

const written = (value: number, place: number): StepMark[] => [...String(value)].reverse().map((digit, i) => ({ mark: "write", place: place + i, digit }));

function columnStep({ digit, carry, value, isLast }: Column, place: number, b: number): Step {
  const product = `${b} × ${digit} = ${b * digit}${carry > 0 ? `, plus ${carry} is ${value}` : ""}`;
  if (isLast) return { text: product, marks: written(value, place) };
  const [ones, next] = [value % 10, Math.floor(value / 10)];
  return {
    text: `${product}, write ${ones}${next > 0 ? `, carry ${next}` : ""}`,
    marks: [...written(ones, place), ...(next > 0 ? [{ mark: "carry" as const, place: place + 1, digit: String(next) }] : [])],
  };
}

const steps = (q: MulColumnQuestion): Step[] => [...columns(q).map((column, place) => columnStep(column, place, q.b)), { text: String(product(q)), marks: [] }];

const score = ({ digits, passes, carries, zero, b }: Kind): number =>
  digits * 2000 + (passes ? 1000 : 0) + carries * 200 + (zero ? 100 : 0) + b * 10;

function difficulty(q: MulColumnQuestion): number {
  const value = String(product(q));
  const all = columns(q);
  return score({ digits: all.length, passes: value.length > all.length, carries: all.filter((c) => c.carry > 0).length, zero: value.slice(1, -1).includes("0"), b: q.b });
}

function readLimits(raw: unknown): { ok: true; limits: MulColumnLimits } | { ok: false; problem: string } {
  const words = isRecord(raw) && Object.hasOwn(raw, "form") ? { ...WORDS, form: ["line"] } : WORDS;
  const read = readLimitFields(raw, RANGES, words);
  if (typeof read === "string") return { ok: false, problem: read };
  const limits = read as unknown as MulColumnLimits;
  if (limits.form && limits.digits.max !== 2) return { ok: false, problem: "line multiplication needs two digits" };
  if (countQuestions(limits) > 0) return { ok: true, limits };
  return { ok: false, problem: emptyProblem(read, RANGES, WORDS, (wider) => countQuestions(wider as unknown as MulColumnLimits)) };
}

export const mulColumn: Shape<MulColumnLimits, MulColumnQuestion> = {
  id: "mul.column",
  version: 2,
  answerKind: "whole-number",
  readLimits,
  generate: (limits, seed) => item(chooseQuestion(limits, (count) => pick(seed, count))),
  answer,
  solveAgain(rows) {
    if (rows.length !== 1) return rows[1]?.length === 2 ? solveProductRows(rows) : null;
    const match = /^([1-9]\d)(×[2-9])=□$/.exec(rows[0]);
    const solved = match && solveProductRows([match[1], match[2]]);
    return solved && { question: { ...solved.question, form: "line" }, answer: solved.answer };
  },
  steps,
  difficulty,
  difficultyRange: (limits) => scoreRange(limits, score),
  worstCase: (limits) => item(widestQuestion(limits)),
  count: countQuestions,
  space(limits) {
    const space = mulColumnSpace(limits);
    return {
      count: space.count, at: (index) => item(space.at(index)),
      containsIdentity: identity => mulColumnHas({ ...limits, form: undefined }, identity),
    };
  },
  contains: (question, limits) => mulColumnHas(limits, question),
  identity: ({ a, b }) => ({ a, b }),
  face: ({ a, b, form }) => form === "line"
    ? { kind: "equation", tokens: [{ text: String(a) }, { text: "×" }, { text: String(b) }, { text: "=" }, { blank: "answer" }] }
    : { kind: "column", top: String(a), sign: "×", bottom: String(b) },
};
