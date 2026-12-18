import type { Answer, Face, FaceToken, Step, StepMark } from "../contract";
import { emptyLimitsProblem, isRecord, readRange, type Range, type ReadLimit, type Swapped } from "./shape";

import { divisionAnswer } from "./whole-arithmetic";

export type DivisionForm = "line" | "bracket";
export const FORMS: readonly DivisionForm[] = ["line", "bracket"];

export interface DivisionQuestion { dividend: number; divisor: number; form: DivisionForm; parts: 1 | 2 }

const SAY = {
  less: (part: number, divisor: number) => `${part} is less than ${divisor}`,
  together: (part: number) => `use ${part}`,
  tooMuch: (divisor: number, times: number) => `${divisor} × ${times} = ${divisor * times} is too much`,
  write: (digit: number) => `write ${digit}`,
  bringDown: (digit: number, now: number) => `bring down ${digit}, now ${now}`,
};

interface Place { part: number; times: number; rest: number; next: number | null }

export function placesOf(dividend: number, divisor: number): Place[] {
  const digits = [...String(dividend)].map(Number);
  let first = 0;
  let rest = 0;
  while (first + 1 < digits.length && rest * 10 + digits[first] < divisor) {
    rest = rest * 10 + digits[first];
    first++;
  }
  return digits.slice(first).map((digit, i): Place => {
    const part = rest * 10 + digit;
    const times = Math.floor(part / divisor);
    rest = part - times * divisor;
    return { part, times, rest, next: digits.at(first + i + 1) ?? null };
  });
}

export function answerOf({ dividend, divisor, parts }: DivisionQuestion): Answer {
  return divisionAnswer(dividend, divisor, parts);
}

export const identity = ({ dividend, divisor }: DivisionQuestion): unknown => ({ dividend, divisor });

const mark = (kind: "quotient" | "product" | "rest" | "bring-down", row: number, place: number, digit: number | string): StepMark => ({ mark: kind, row, place, digit: String(digit) });

export function divisionSteps(question: DivisionQuestion, end: string): Step[] {
  const { dividend, divisor } = question;
  const places = placesOf(dividend, divisor);
  const digits = String(dividend).length;
  const steps: Step[] = [];
  const skipped = digits - places.length;
  if (digits > 2) {
    const text = String(dividend);
    for (let end = 1; end <= skipped; end++) {
      steps.push({ text: `${SAY.less(Number(text.slice(0, end)), divisor)}, ${SAY.together(Number(text.slice(0, end + 1)))}`, marks: [] });
    }
  }
  let row = 0;
  places.forEach(({ part, times, rest, next }, i) => {
    const place = places.length - 1 - i;
    const down = next === null ? "" : `, ${SAY.bringDown(next, rest * 10 + next)}`;
    const downMark = (): StepMark[] => (next === null ? [] : [mark("bring-down", row, place - 1, next)]);
    const quotient = mark("quotient", 0, place, times);
    if (times === 0) return void steps.push({ text: `${SAY.less(part, divisor)}, ${SAY.write(0)}${down}`, marks: [quotient, ...downMark()] });
    const product = [...String(times * divisor)];
    row += 1;
    steps.push({ text: `${divisor} × ${times} = ${times * divisor}, ${SAY.tooMuch(divisor, times + 1)}, ${SAY.write(times)}`, marks: [quotient, ...product.map((d, at) => mark("product", row, place + product.length - 1 - at, d))] });
    row += 1;
    const left = [...String(rest)];
    steps.push({ text: `${part} - ${times * divisor} = ${rest}${down}`, marks: [...left.map((digit, at) => mark("rest", row, place + left.length - 1 - at, digit)), ...downMark()] });
  });
  return [...steps, { text: end, marks: [] }];
}

export const workLinesOf = ({ dividend, divisor }: DivisionQuestion): number => 2 * placesOf(dividend, divisor).length;

export function faceOf({ dividend, divisor, form, parts }: DivisionQuestion, workLines: number): Face {
  const blanks: FaceToken[] = parts === 1 ? [{ blank: "answer" }] : [{ blank: "quotient" }, { text: "R" }, { blank: "remainder" }];
  if (form === "bracket") return { kind: "bracket", above: blanks, outside: String(divisor), inside: String(dividend), workLines };
  return { kind: "equation", tokens: [{ text: String(dividend) }, { text: "÷" }, { text: String(divisor) }, { text: "=" }, ...blanks] };
}

export function swappedOf(question: DivisionQuestion, isInside: (turned: DivisionQuestion) => boolean): Swapped<DivisionQuestion> | null {
  const { dividend, divisor } = question;
  const other = dividend / divisor;
  if (other === divisor || other < 2) return null;
  const turned = { ...question, divisor: other };
  return { question: turned, inLimits: isInside(turned) };
}

export type RemainderLimit = "none" | "any" | "some" | Range;
const REMAINDERS: Range = { min: 0, max: 8 };
const WORDS: Readonly<Record<string, Range>> = { none: { min: 0, max: 0 }, any: REMAINDERS, some: { min: 1, max: 8 } };

export const remainderRange = (limit: RemainderLimit): Range => (typeof limit === "string" ? WORDS[limit] : limit);
export const partsOf = (limit: RemainderLimit): 1 | 2 => (limit === "none" ? 1 : 2);

export const readRemainder: ReadLimit = (raw, name) => {
  const value = Object.hasOwn(raw, name) ? raw[name] : undefined;
  if (typeof value === "string" && Object.hasOwn(WORDS, value)) return { value };
  if (!isRecord(value)) return { problem: `${name} must be "none" or "any" or "some" or a range` };
  const range = readRange(raw, name, REMAINDERS);
  if (typeof range === "string") return { problem: range };
  const word = Object.keys(WORDS).find((w) => WORDS[w].min === range.min && WORDS[w].max === range.max);
  return word === undefined ? { value: range } : { problem: `${name} from ${range.min} to ${range.max} must be "${word}"` };
};

export function readDivisionLimits<L>(fields: Record<string, unknown> | string, widest: Partial<L>, count: (limits: L) => number): { ok: true; limits: L } | { ok: false; problem: string } {
  if (typeof fields === "string") return { ok: false, problem: fields };
  const counted = (limits: Record<string, unknown>) => count(limits as L);
  return counted(fields) > 0 ? { ok: true, limits: fields as L } : { ok: false, problem: emptyLimitsProblem(fields, widest, counted) };
}
