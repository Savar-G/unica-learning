import { heldReason } from "@/lib/maya";
import { claimView } from "@/lib/maya/claim";
import { checkQuestionPackage, operationResult, sameValue, workedSteps, type AnswerValue, type Operation, type OperationPackage, type QuestionPackage } from "@/lib/question-package";
import { withTeachingOperation } from "@/lib/workbook-maya-operation";
import { givesAway } from "./examples";
import { MAYA_TEACHING_LIMITS, TEACHING_SOURCE } from "./limits";
import { readTopicQuestion } from "./topic-claims";
import { claimOperation, claimReading, resultOf } from "./topic-claim";
import type { Deriver } from "./index";

function printedNumbers(text: string): number[] {
  return [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

function examplesGiveAway(numbers: number[], got: number, own: number[], answer: number): boolean {
  const same = (x: number, y: number) => Math.abs(x - y) < 1e-9;
  const tenfold = [1, 10, 100, 1000, 10000].some((p) => same(got * p, answer) || same(got, answer * p));
  return [...numbers, got].some((x) => x <= 0 || own.some((y) => same(x, y))) || tenfold ||
    givesAway({ type: "number", value: answer }, { type: "number", value: got });
}

export function moneyExamples(operation: Operation, printed: number[]): Operation[] {
  if (operation.kind !== "decimal-add") return [];
  const [d, q] = operation.operands as number[];
  const answer = d + q;
  const own = [...printed, d, q, answer];
  const out: Operation[] = [];
  for (const dollars of [5, 4, 3, 2, 1, 10, 30, 50]) for (const quarters of [0.5, 0.75, 0.25]) {
    const got = Math.round((dollars + quarters) * 100) / 100;
    if (examplesGiveAway([dollars, quarters], got, own, answer)) continue;
    out.push({ kind: "decimal-add", operands: [dollars, quarters] });
  }
  return out;
}

function freshPairs(operation: Operation, own: ReadonlySet<number>): Operation[] {
  if (operation.kind !== "add" && operation.kind !== "multiply") return [];
  const [a, b] = operation.operands as [number, number];
  const result = operation.kind === "add" ? a + b : a * b;
  const out: Operation[] = [];
  const low = 1;
  for (let x = low; x <= 9; x++) for (let y = low; y <= x; y++) {
    const got = operation.kind === "add" ? x + y : x * y;
    if (own.has(x) || own.has(y) || own.has(got)) continue;
    if (got < result) out.push({ kind: operation.kind, operands: [x, y] });
  }
  return operation.kind === "multiply" ? out.sort((a, b) => Number((a.operands as number[]).includes(1)) - Number((b.operands as number[]).includes(1))) : out;
}

function claimNumbers(printed: QuestionPackage, reading: NonNullable<ReturnType<typeof claimReading>>): Set<number> {
  const own = new Set(printedNumbers(printed.text));
  const works = reading.topic === "area" ? reading.work : reading.topic === "marbles" ? [reading.work] : [];
  for (const w of works) { const v = resultOf(w); if (v !== null) own.add(v); }
  if (reading.topic === "marbles") own.add(reading.left);
  return own;
}

function exampleFresh(made: QuestionPackage, own: ReadonlySet<number>): boolean {
  const view = claimView(made as OperationPackage);
  const compare = view.easierExample.steps.find((st) => st.kind === "claim-compare");
  if (!compare || compare.kind !== "claim-compare") return false;
  return !own.has(compare.value) && !own.has(compare.shown);
}

export function minuteExamples(operation: Operation, printed: number[]): Operation[] {
  const m = /^(\d+) × 5 \+ (\d+)$/.exec(operation.kind === "evaluate" ? operation.operands[0] : "");
  if (!m) return [];
  const [k, x] = [Number(m[1]), Number(m[2])];
  const answer = k * 5 + x;
  const own = [...printed, k, x, k * 5, answer];
  const numbers = [...Array.from({ length: k - 1 }, (_, i) => k - 1 - i), ...Array.from({ length: Math.max(0, 11 - k) }, (_, i) => k + 1 + i)];
  const out: Operation[] = [];
  for (const a of numbers) for (const b of [1, 2, 3, 4]) {
    if (examplesGiveAway([a, b, a * 5], a * 5 + b, own, answer)) continue;
    out.push({ kind: "evaluate", operands: [`${a} × 5 + ${b}`] });
  }
  return out;
}

export function scaleExamples(operation: Operation): Operation[] {
  const m = /^(\d+) \+ (\d+) × (\d+)$/.exec(operation.kind === "evaluate" ? operation.operands[0] : "");
  if (!m) return [];
  const own = [Number(m[1]), Number(m[2]), Number(m[3])];
  const answer = own[0] + own[1] * own[2];
  const tenfold = (x: number) => [10, 100, 1000, 10000].some((p) => x * p === answer);
  const out: Operation[] = [];
  for (const start of [10, 20, 30, 40, 4, 6, 8]) for (const step of [5, 2, 10, 3, 4]) for (const count of [2, 3, 4]) {
    const got = start + count * step;
    const numbers = [start, count, step];
    if (numbers.some((x) => x <= 1 || own.includes(x) || x === answer) || got === answer || tenfold(got)) continue;
    if (givesAway({ type: "number", value: answer }, { type: "number", value: got })) continue;
    out.push({ kind: "evaluate", operands: [`${start} + ${count} × ${step}`] });
  }
  return out;
}

export function deriveTopicClaim(printed: QuestionPackage): QuestionPackage | null {
  const reading = claimReading(printed);
  if (!reading || !readTopicQuestion(printed)) return null;
  const operation = claimOperation(reading);
  const value = operation && resultOf(operation);
  if (!operation || value === null) return null;
  if (reading.topic === "money" && !sameValue(operationResult(reading.work), { type: "number", value })) return null;
  const answer = { type: "number" as const, value };
  const pairs = reading.topic === "marbles" || reading.topic === "area";
  const own = pairs ? claimNumbers(printed, reading) : new Set<number>();
  const printedNow = printedNumbers(printed.text);
  const examples = pairs ? freshPairs(operation, own) : reading.topic === "money" ? moneyExamples(operation, printedNow)
    : reading.topic === "scale" ? scaleExamples(operation) : minuteExamples(operation, printedNow);
  for (const example of examples) {
    const made = withTeachingOperation(printed, operation, answer, { source: TEACHING_SOURCE, limits: MAYA_TEACHING_LIMITS, examples: [example] });
    if (!made?.easierExample || givesAway(answer, made.easierExample.answer) || heldReason(made) !== null) continue;
    if (!pairs || exampleFresh(made, own)) return made;
  }
  return null;
}

type Clock = Extract<AnswerValue, { type: "time" }>;
const clock = (hours: number, minutes: number): Clock => ({ type: "time", hours, minutes, period: null });
const timeAdd = (from: Clock, minutes: number): Operation => ({ kind: "time-add", operands: [from, { type: "quantity", value: minutes, unit: "min" }] });

function clockExamples(operation: Operation): Operation[] {
  if (operation.kind !== "time-add") return [];
  const [from, d] = operation.operands;
  const end = operationResult(operation);
  if (d.type !== "quantity" || end.type !== "time") return [];
  const crosses = from.minutes !== 0 && from.minutes + d.value > 60;
  const own = new Set([from.hours, from.minutes, d.value, end.hours, end.minutes, ...countMinutes(operation)]);
  const fresh = (example: Operation) => {
    const got = operationResult(example);
    return got.type === "time" && got.minutes !== end.minutes && got.hours !== end.hours && countMinutes(example).every((n) => !own.has(n));
  };
  const out: Operation[] = [];
  for (const h of [2, 3, 4, 5]) {
    if (own.has(h)) continue;
    const starts = crosses ? [55, 56, 57, 58] : [0];
    for (const m of starts) for (const add of crosses ? [8, 7, 9, 6] : [5, 4, 3, 6, 7, 8, 2]) {
      if (own.has(add) || (m !== 0 && own.has(m)) || (m + add > 60) !== crosses) continue;
      const example = timeAdd(clock(h, m), add);
      if (fresh(example)) out.push(example);
    }
  }
  return out;
}

const countMinutes = (op: Operation): number[] => workedSteps(op).flatMap((st) => (st.kind === "count-on" ? [st.minutes] : []));

export function deriveClockTime(printed: QuestionPackage): QuestionPackage | null {
  const reading = readTopicQuestion(printed);
  if (reading?.topic !== "time") return null;
  const operation = reading.work;
  const answer = operationResult(operation);
  if (answer.type !== "time" || operation.kind !== "time-add") return null;
  const [from, d] = operation.operands;
  const steps = workedSteps(operation);
  const times = [from, answer, ...steps.flatMap((st) => (st.kind === "count-on" ? [st.from, st.to] : []))];
  if (times.some((t) => t.type !== "time" || t.hours < 1 || t.hours > 12)) return null;
  if (d.type !== "quantity" || (from.minutes !== 0 && from.minutes + d.value === 60)) return null;
  const wrong = from.hours !== answer.hours ? clock(from.hours, answer.minutes) : clock(answer.hours + 1, answer.minutes);
  for (const example of clockExamples(operation)) {
    const candidate: QuestionPackage = {
      ...printed,
      operationSource: TEACHING_SOURCE,
      operation,
      answer: { value: answer, accepted: [], unit: null },
      steps: workedSteps(operation),
      wrongAnswers: [{ value: wrong, cause: "calculation", description: "Keeps the hour or moves it wrongly.", step: null }],
      easierExample: { text: `What time is ${(example.operands[1] as { value: number }).value} minutes after ${clockText(example.operands[0] as Clock)}?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
    };
    if (!checkQuestionPackage(candidate, undefined, MAYA_TEACHING_LIMITS).ok) continue;
    if (heldReason(candidate) === null) return candidate;
  }
  return null;
}

const clockText = (t: Clock) => `${t.hours}:${String(t.minutes).padStart(2, "0")}`;

export const TOPIC_DERIVERS: readonly Deriver[] = [deriveTopicClaim, deriveClockTime];
