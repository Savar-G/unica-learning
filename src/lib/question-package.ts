import type { ComparisonOperation, ComparisonStep } from "./question-package-comparison";
import type { CommonMultipleOperation, MultipleStep } from "./question-package-multiples";
import { BC_SKILL_MAP } from "@/lib/assessment/bc-skill-map";
import { decimalRational } from "@/lib/question-package-columns";
import { defaultItem, itemProblem, type ItemContext, type ItemProblem } from "@/lib/question-package-items";
import { amountOf, amountValueProblem, conversionProblem, dimensionName, sameSize, unknownUnit } from "@/lib/question-package-measures";
import type { CoinGiven } from "@/lib/question-package-givens";
import type { TemplateSource } from "@/lib/question-package-template";
import {
  computation,
  gcd,
  operationCheck,
  operationProblem,
  operationResult,
  operationText,
  valueText,
  workedSteps,
  type OperationLimits,
  type SameNumberWrongRule,
} from "@/lib/question-package-math";

export type { OperationLimits } from "@/lib/question-package-math";
export { operationProblem, operationResult, operationText, stepText, valueText, workedSteps } from "@/lib/question-package-math";
export { coinGiven, type CoinGiven, type CoinGivenSource, type CoinName } from "@/lib/question-package-givens";

export const QUESTION_PACKAGE_VERSION = 2;

export interface WorkbookQuestionRef {
  source: "workbook";
  workbookId: string;
  page: number;
  question: number;
}

export interface AssessmentQuestionRef {
  source: "assessment";
  assessmentId: string;
  questionId: string;
}

export type QuestionRef = WorkbookQuestionRef | AssessmentQuestionRef;

export type Unit = "mm" | "cm" | "m" | "km" | "mg" | "g" | "kg" | "mL" | "L" | "s" | "min" | "h" | "¢" | "$";

export type AnswerValue =
  | { type: "number"; value: number }
  | { type: "fraction"; numerator: number; denominator: number }
  | { type: "mixed"; whole: number; numerator: number; denominator: number }
  | { type: "remainder"; quotient: number; remainder: number }
  | { type: "quantity"; value: number; unit: Unit }
  | { type: "compound"; parts: { value: number; unit: Unit }[] }
  | { type: "time"; hours: number; minutes: number; period: "a.m." | "p.m." | null }
  | { type: "expression"; value: string }
  | { type: "choice"; value: string }
  | { type: "text"; value: string };

export type Quantity = Extract<AnswerValue, { type: "quantity" }>;
export type ClockTime = Extract<AnswerValue, { type: "time" }>;
export type Duration = Quantity | Extract<AnswerValue, { type: "compound" }>;

export interface PackageAnswer {
  value: AnswerValue;
  accepted: AnswerValue[];
  unit: string | null;
}

export type FractionOperand = Extract<AnswerValue, { type: "number" | "fraction" | "mixed" }>;

export interface FractionParts {
  numerator: number;
  denominator: number;
}

export type Operation =
  | KindsOf<"add" | "subtract" | "multiply" | "divide" | "decimal-add" | "decimal-subtract" | "decimal-multiply" | "missing-addend", [number, number]>
  | KindsOf<"fraction-add" | "fraction-subtract" | "fraction-multiply" | "fraction-divide", [FractionOperand, FractionOperand]>
  | { kind: "fraction-simplify"; operands: [Extract<AnswerValue, { type: "fraction" }>] }
  | { kind: "fraction-equivalent"; operands: [Extract<AnswerValue, { type: "fraction" }>]; denominator: number }
  | { kind: "convert"; operands: [Quantity]; unit: Unit }
  | (KindsOf<"quantity-add" | "quantity-subtract", [Quantity, Quantity]> & { unit?: Unit })
  | { kind: "quantity-multiply"; operands: [Quantity, number]; unit?: Unit }
  | { kind: "money-round"; operands: [Quantity] }
  | { kind: "elapsed-time"; operands: [ClockTime, ClockTime]; unit?: Unit }
  | { kind: "time-add"; operands: [ClockTime, Duration] }
  | { kind: "clock-convert"; operands: [ClockTime] }
  | { kind: "evaluate"; operands: [string]; values?: Record<string, number> }
  | { kind: "solve"; operands: [string] }
  | { kind: "place-value"; operands: [number]; ask: "digit" | "value"; place: Place }
  | { kind: "place-value"; operands: [number]; ask: "compare" | "sum"; place: Place; second: Place }
  | { kind: "place-value"; operands: [number, number]; ask: "build"; place: "tenths" }
  | ComparisonOperation
  | CommonMultipleOperation;

type KindsOf<K extends string, O> = K extends string ? { kind: K; operands: O } : never;

export type OperationKind = Operation["kind"];

export type Place =
  | "thousandths" | "hundredths" | "tenths"
  | "ones" | "tens" | "hundreds" | "thousands" | "ten thousands" | "hundred thousands" | "millions";

export type WorkedStep =
  | {
      id: string;
      kind: "add-column";
      place: Place;
      digits: number[];
      carryIn: number;
      total: number;
      write: number;
      carryOut: number;
    }
  | {
      id: string;
      kind: "subtract-column";
      place: Place;
      top: number;
      bottom: number | null;
      lent: boolean;
      regrouped: boolean;
      write: number | null;
      addedZero?: true;
    }
  | {
      id: string;
      kind: "multiply-digit";
      row: Place;
      place: Place;
      top: number | null;
      multiplier: number;
      carryIn: number;
      total: number;
      write: number | null;
      carryOut: number;
    }
  | {
      id: string;
      kind: "partial-product";
      row: Place;
      multiplier: number;
      zeros: number;
      value: number;
    }
  | {
      id: string;
      kind: "place-point";
      product: number;
      decimals: number;
      value: number;
    }
  | {
      id: string;
      kind: "divide-digit";
      place: Place;
      digit: number;
      current: number;
      quotient: number;
      write: number | null;
      product: number;
      remainder: number;
    }
  | { id: string; kind: "to-improper"; from: FractionOperand[]; to: FractionParts[] }
  | { id: string; kind: "common-denominator"; from: FractionParts[]; denominator: number; factors: number[]; to: FractionParts[] }
  | { id: string; kind: "combine-numerators"; op: "add" | "subtract"; numerators: number[]; denominator: number; numerator: number }
  | { id: string; kind: "flip"; from: FractionParts; to: FractionParts }
  | { id: string; kind: "multiply-fractions"; numerators: number[]; denominators: number[]; numerator: number; denominator: number }
  | { id: string; kind: "simplify"; from: FractionParts; divisor: number; to: FractionParts }
  | { id: string; kind: "to-mixed"; from: FractionParts; whole: number; rest: FractionParts }
  | { id: string; kind: "combine-wholes"; op: "add" | "subtract"; wholes: [number, number]; total: number }
  | { id: string; kind: "regroup-fraction"; from: FractionParts; whole: number; rest: FractionParts; total: number }
  | { id: string; kind: "borrow-whole"; whole: number; from: FractionParts; to: FractionParts; left: number }
  | { id: string; kind: "scale-fraction"; from: FractionParts; by: "multiply" | "divide"; factor: number; to: FractionParts }
  | {
      id: string;
      kind: "convert-unit";
      from: Quantity;
      by: "multiply" | "divide";
      factor: number;
      to: Quantity;
    }
  | {
      id: "round";
      kind: "round-cash";
      from: Quantity;
      cents: number;
      to: Quantity;
    }
  | {
      id: string;
      kind: "count-on";
      from: ClockTime;
      to: ClockTime;
      minutes: number;
    }
  | {
      id: "count";
      kind: "count-up";
      from: number;
      to: number;
      said: number[];
    }
  | { id: "total"; kind: "add-durations"; minutes: number[]; total: number }
  | { id: "clock"; kind: "clock-change"; from: ClockTime; to: ClockTime }
  | {
      id: "substitute";
      kind: "substitute";
      values: { name: string; value: number }[];
      expression: string;
    }
  | {
      id: string;
      kind: "operate";
      rule: "brackets" | "multiply-divide" | "add-subtract";
      op: "+" | "−" | "×" | "÷";
      left: number;
      right: number;
      value: number;
      rest: string;
    }
  | {
      id: string;
      kind: "inverse";
      op: "add" | "subtract" | "multiply" | "divide";
      by: number;
      from: number;
      value: number;
      equation: string;
    }
  | {
      id: "check";
      kind: "check";
      name: string;
      value: number;
      expression: string;
      total: number;
    }
  | MissingNumberStep
  | { id: string; kind: "read-digit"; place: Place; digit: number; worth: number }
  | { id: "bigger"; kind: "bigger"; a: number; b: number; bigger: number }
  | { id: string; kind: "place-worth"; place: Place; digit: number; worth: number; value: number }
  | MissingNumberStep
  | {
      id: "claim";
      kind: "claim-compare";
      relation: "equal" | "greater" | "less";
      value: number;
      shown: number;
      holds: boolean;
    }
  | ComparisonStep
  | MultipleStep
  | { id: "result"; kind: "result"; value: AnswerValue };

export type MissingNumberStep =
  | { id: "frame"; kind: "missing-frame"; sign: "×" | "−"; known: number; unknownFirst: boolean; total: number; inverse: "÷" | "−"; from: number; by: number }
  | { id: "zeros"; kind: "drop-zeros"; from: number; by: number; zeros: number; toFrom: number; toBy: number }
  | { id: string; kind: "try-factor"; factor: number; total: number; round: number; tries: { value: number; product: number }[]; value: number };

export interface WrongAnswer {
  value: AnswerValue;
  cause: string;
  description: string;
  step: string | null;
}

export interface EasierExample {
  text: string;
  operation: Operation;
  answer: AnswerValue;
  steps: WorkedStep[];
}

export type Difficulty = 1 | 2 | 3;

export interface QuestionPackage {
  id: string;
  ref: QuestionRef;
  templateId: string | null;
  textSource?: "human" | "code" | "ai";
  text: string;
  item?: Item;
  answer: PackageAnswer | null;
  operation: Operation | null;
  operationSource?: "maya" | "maya-teaching";
  stepsVersion?: number;
  steps: WorkedStep[];
  skill: { standard: string; skills: string[] };
  level: number;
  difficulty: Difficulty;
  wrongAnswers: WrongAnswer[];
  easierExample: EasierExample | null;
}

export type OperationPackage = QuestionPackage & { answer: PackageAnswer; operation: Operation; easierExample: EasierExample };

export const hasOperation = (p: QuestionPackage): p is OperationPackage => p.operation !== null;

export function packageItem(p: QuestionPackage): Item {
  if (p.item) return p.item;
  if (!p.answer) throw new Error("packageItem: a package with no item and no answer has not passed the check");
  return defaultItem(p.answer.value);
}

export type ItemFormat =
  | "write-number" | "write-words" | "boxes" | "fill-table" | "tick-one" | "circle" | "tick-and-number" | "two-ways"
  | "spot-the-error" | "show-work" | "written-reason" | "number-line" | "colour-or-shade" | "match" | "draw" | "hands-on";

export type AnswerRegion =
  | { id: string; kind: "box"; label: string | null; answer: AnswerValue | null }
  | { id: string; kind: "choice"; mark: "tick" | "circle"; label: string | null; choices: string[]; answer: string | null }
  | { id: string; kind: "work"; label: string }
  | { id: string; kind: "lines"; label: string }
  | { id: string; kind: "picture"; label: string | null };

export type NumberValue = Extract<AnswerValue, { type: "number" | "fraction" | "mixed" }>;

export type Term = NumberValue | { region: string };

export interface Equation {
  left: Term;
  op: "+" | "−" | "×" | "÷";
  right: Term;
  result: Term;
}

export type Statement =
  | { kind: "equation"; equation: Equation }
  | { kind: "factor"; factor: number; of: number }
  | { kind: "shown-answer" };

export type ItemCheck =
  | { kind: "operation"; region: string }
  | { kind: "operation-sign"; region: string }
  | { kind: "places"; number: number; parts: { region: string; place: Place }[] }
  | { kind: "order"; numbers: NumberValue[]; direction: "up" | "down"; regions: string[] }
  | { kind: "equations"; equations: Equation[]; different: boolean; numbers: "any" | "whole" | "counting" }
  | { kind: "sequence"; terms: Term[]; step: NumberValue }
  | { kind: "compare"; left: NumberValue; right: NumberValue; region: string }
  | { kind: "yes-no"; statement: Statement; region: string; yes: string; no: string }
  | { kind: "relation"; relation: Relation; numbers: number[]; to: number[]; labels: string[]; region: string }
  | { kind: "count"; region: string }
  | { kind: "pattern"; region: string }
  | { kind: "template"; region: string; source: TemplateSource }
  | { kind: "template-choice"; region: string; source: TemplateSource }
  | { kind: "template-shown"; region: string; source: TemplateSource; shown: string };

export const RELATIONS = ["less-than", "closer", "equal", "more", "fewer"] as const;
export type Relation = (typeof RELATIONS)[number];

export function relationChoices(r: { relation: string; numbers: unknown; to: unknown; labels: unknown }): { choices: string[]; answer: string } | string {
  const whole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 1000;
  const ns = Array.isArray(r.numbers) && r.numbers.every(whole) ? (r.numbers as number[]) : null;
  const to = Array.isArray(r.to) && r.to.every(whole) ? (r.to as number[]) : null;
  if (!ns || !to) return "a relation check needs whole numbers from 0 to 1000";
  switch (r.relation) {
    case "less-than": {
      if (ns.length !== 1 || to.length !== 1) return "a less-than relation needs one number and one benchmark";
      const choices = [`less than ${to[0]}`, `not less than ${to[0]}`];
      return { choices, answer: choices[ns[0] < to[0] ? 0 : 1] };
    }
    case "closer": {
      if (ns.length !== 1 || to.length !== 2 || to[0] === to[1]) return "a closer relation needs one number and two different benchmarks";
      const [a, b] = to;
      const [da, db] = [Math.abs(ns[0] - a), Math.abs(ns[0] - b)];
      if (da === db) return `${ns[0]} is halfway between ${a} and ${b}: it is close to neither`;
      const choices = [`close to ${a}`, `close to ${b}`];
      return { choices, answer: choices[da < db ? 0 : 1] };
    }
    case "equal": {
      if (ns.length !== 2 || to.length !== 0) return "an equal relation needs two numbers";
      return { choices: ["equal", "not equal"], answer: ns[0] === ns[1] ? "equal" : "not equal" };
    }
    case "more": case "fewer": {
      const labels = Array.isArray(r.labels) ? r.labels : [];
      if (ns.length !== 2 || to.length !== 0 || labels.length !== 2) return `a ${r.relation} relation needs two numbers, each with a label`;
      if (!labels.every((l) => typeof l === "string" && /^[A-Za-z][A-Za-z ]{0,15}$/.test(l)) || labels[0] === labels[1]) {
        return `a ${r.relation} relation's labels are two different words of letters, at most 16 characters`;
      }
      if (ns[0] === ns[1]) return `the two numbers are the same: neither has ${r.relation}`;
      const bigger = ns[0] > ns[1] ? 0 : 1;
      return { choices: labels as string[], answer: (labels as string[])[r.relation === "more" ? bigger : 1 - bigger] };
    }
    default:
      return "the relation is not one code checks";
  }
}

export const PATTERN_SHAPES = ["circle", "square", "triangle", "star", "heart", "diamond"] as const;
export type PatternShape = (typeof PATTERN_SHAPES)[number];

export type Figure =
  | { kind: "dots"; groups: number[]; takenAway: number }
  | { kind: "ten-frame"; counters: number[] }
  | { kind: "number-line"; from: number; to: number; step: number }
  | { kind: "base-ten"; hundreds: number; tens: number; ones: number }
  | { kind: "array"; rows: number; columns: number }
  | { kind: "pattern"; core: PatternShape[]; length: number; blank: number };

export interface ShownError {
  answer: AnswerValue;
  step: string | null;
}

export interface Item {
  format: ItemFormat;
  scorable: boolean;
  parentChecked: boolean;
  regions: AnswerRegion[];
  checks: ItemCheck[];
  error: ShownError | null;
  figure?: Figure | null;
  givens?: CoinGiven[];
}

export type UnavailableReason = "unsupported-template" | "invalid-package";

export type QuestionLookup =
  | { status: "found"; package: QuestionPackage }
  | { status: "not-found" }
  | { status: "unavailable"; reason: UnavailableReason; detail: string };

export type PackageCheck =
  | { ok: true; status: "checked"; package: QuestionPackage }
  | { ok: false; status: "failed"; reason: string }
  | { ok: false; status: "unsupported"; reason: string }
  | { ok: false; status: "not-checked"; reason: string; package: QuestionPackage };

export const STEPS_VERSIONS: readonly number[] = [1];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isWhole = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function sameValue(a: AnswerValue, b: AnswerValue): boolean {
  switch (a.type) {
    case "fraction":
      return b.type === "fraction" && a.numerator === b.numerator && a.denominator === b.denominator;
    case "mixed":
      return b.type === "mixed" && a.whole === b.whole && a.numerator === b.numerator && a.denominator === b.denominator;
    case "remainder":
      return b.type === "remainder" && a.quotient === b.quotient && a.remainder === b.remainder;
    case "quantity":
      return b.type === "quantity" && a.value === b.value && a.unit === b.unit;
    case "compound":
      return b.type === "compound" && sameData(a.parts, b.parts);
    case "time":
      return b.type === "time" && a.hours === b.hours && a.minutes === b.minutes && a.period === b.period;
    default:
      return a.type === b.type && a.value === (b as { value: unknown }).value;
  }
}

function sameData(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && sameData(a[k], b[k]));
  }
  return a === b;
}

function rational(v: AnswerValue): [bigint, bigint] | null {
  if (v.type === "remainder") return v.remainder === 0 && Number.isSafeInteger(v.quotient) ? [BigInt(v.quotient), BigInt(1)] : null;
  if (v.type === "fraction" || v.type === "mixed") {
    const whole = v.type === "mixed" ? v.whole : 0;
    if (![whole, v.numerator, v.denominator].every(Number.isInteger) || v.denominator <= 0) return null;
    return [BigInt(whole) * BigInt(v.denominator) + BigInt(v.numerator), BigInt(v.denominator)];
  }
  return v.type === "number" ? decimalRational(v.value) : null;
}

function sameNumber(a: AnswerValue, b: AnswerValue): boolean {
  const x = rational(a);
  const y = rational(b);
  if (x !== null && y !== null) return x[0] * y[1] === y[0] * x[1];
  const p = amountOf(a);
  const q = amountOf(b);
  return p !== null && q !== null && sameSize(p, q);
}

export const equivalent = (a: AnswerValue, b: AnswerValue) => sameValue(a, b) || sameNumber(a, b);

export function isRightAnswer(operation: Operation, answer: PackageAnswer, value: AnswerValue): boolean {
  if ([answer.value, ...answer.accepted].some((r) => sameValue(r, value))) return true;
  const rules = computation(operation);
  return rules.answer === "simplest" && isSimplest(value) && sameNumber(value, rules.exact(operation));
}

function isSimplest(v: AnswerValue): boolean {
  switch (v.type) {
    case "number":
      return Number.isInteger(v.value) && v.value >= 0;
    case "fraction":
      return v.denominator >= 2 && v.numerator >= 0 && gcd(v.numerator, v.denominator) === 1;
    case "mixed":
      return v.whole >= 1 && v.numerator >= 1 && v.numerator < v.denominator && gcd(v.numerator, v.denominator) === 1;
    default:
      return false;
  }
}

function refProblem(ref: unknown): string | null {
  if (!isObject(ref)) return "the reference is missing";
  if (ref.source === "workbook") {
    if (!isText(ref.workbookId)) return "the workbook reference has no workbook id";
    if (!isWhole(ref.page, 1)) return "the workbook reference needs a page number from 1";
    if (!isWhole(ref.question, 1)) return "the workbook reference needs a question number from 1";
    return null;
  }
  if (ref.source === "assessment") {
    if (!isText(ref.assessmentId)) return "the assessment reference has no test id";
    if (!isText(ref.questionId)) return "the assessment reference has no question id";
    return null;
  }
  return "the reference's source is not workbook or assessment";
}

const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

function valueProblem(value: unknown, what: string): string | null {
  if (!isObject(value)) return `${what} is missing`;
  switch (value.type) {
    case "number":
      return typeof value.value === "number" && Number.isFinite(value.value) && Math.abs(value.value) <= Number.MAX_SAFE_INTEGER
        ? null : `${what} is not a finite number in the safe range`;
    case "fraction":
      return Number.isSafeInteger(value.numerator) && isWhole(value.denominator, 1) ? null : `${what} is not a fraction with a whole numerator and a denominator from 1`;
    case "mixed":
      return isWhole(value.whole, 1) && isWhole(value.numerator, 1) && isWhole(value.denominator, 2) && value.numerator < value.denominator
        ? null : `${what} is not a mixed number: a whole number from 1 and a fraction below 1`;
    case "remainder":
      return isCount(value.quotient) && isCount(value.remainder) ? null : `${what} is not a quotient and a remainder of whole numbers`;
    case "quantity":
    case "compound":
    case "time": {
      const problem = amountValueProblem(value);
      return problem && `${what} ${problem}`;
    }
    case "expression":
    case "choice":
    case "text":
      return isText(value.value) ? null : `${what} has no text`;
    default:
      return `${what} has an unknown type`;
  }
}

function partProblem(operation: unknown, answer: unknown, steps: unknown, what: string, limits?: OperationLimits): string | null {
  const problem = operationProblem(operation, limits);
  if (problem) return what === "the question" ? problem : `${what}: ${problem}`;
  const value = valueProblem(answer, `${what}'s answer`);
  if (value) return value;
  const op = operation as Operation;
  const rules = computation(op);
  const given = answer as AnswerValue;
  if (rules.answer === "amount") {
    const problem = amountProblem(given, rules.exact(op), rules.unit(op));
    if (problem) return `${what}'s answer ${problem}`;
  } else {
    const right = rules.answer === "result" ? sameValue(given, operationResult(op)) : isSimplest(given) && sameNumber(given, rules.exact(op));
    if (!right) return `${what}'s answer is not what its operation gives`;
  }
  const computed = workedSteps(op);
  if (!sameData(steps, computed)) {
    const factor = conversionProblem(steps, computed);
    return factor ? `${what}'s worked steps ${factor}` : `${what}'s worked steps are not the steps of its operation`;
  }
  return null;
}

function amountProblem(value: AnswerValue, exact: AnswerValue, unit: Unit | null): string | null {
  const given = amountOf(value);
  const target = amountOf(exact) as NonNullable<ReturnType<typeof amountOf>>;
  if (given === null) {
    return rational(value) !== null && target.dimension !== "clock" ? `has no unit, but its operation gives ${dimensionName(target)}` : `is not ${dimensionName(target)}`;
  }
  if (given.dimension !== target.dimension) return `is ${dimensionName(given)}, but its operation gives ${dimensionName(target)}`;
  if (unit !== null && !(value.type === "quantity" && value.unit === unit)) return `is not in ${unit}, the unit the question asks for`;
  return sameSize(given, target) ? null : "is not what its operation gives";
}

interface Size {
  digits: number;
  steps: number;
  carries: number;
  numbers: number[] | null;
  expressionShape: string | null;
}
const carries = (s: WorkedStep) => ((s.kind === "add-column" || s.kind === "multiply-digit") && s.carryOut > 0)
  || (s.kind === "subtract-column" && s.regrouped) || (s.kind === "clock-change" && s.from.hours !== s.to.hours);
const WHOLE_KINDS: readonly string[] = ["add", "subtract", "multiply", "divide", "common-multiple"];
function fractionNumbers(operands: readonly unknown[]): number[] | null {
  const parts = operands.map((o) => (o && typeof o === "object" && (o as { type?: unknown }).type === "fraction" ? o as { numerator: number; denominator: number } : null));
  return parts.every((f) => f !== null) ? parts.flatMap((f) => [f!.numerator, f!.denominator]).sort((a, b) => a - b) : null;
}
function size(operation: Operation, limits?: OperationLimits): Size {
  const steps = workedSteps(operation);
  const numbers = operation.kind === "missing-addend" ? [operation.operands[1] - operation.operands[0], operation.operands[1]].sort((x, y) => x - y)
    : WHOLE_KINDS.includes(operation.kind) ? [...(operation.operands as number[])].sort((x, y) => x - y)
      : limits?.placeValue === true && operation.kind === "place-value" && operation.ask === "build" ? [operation.operands[0]]
        : limits?.comparison === true && operation.kind === "comparison" && operation.context === "rectangle-areas" ? operation.operands.flat().sort((a, b) => a - b)
          : operation.kind === "fraction-add" || operation.kind === "fraction-subtract" ? fractionNumbers(operation.operands) : null;
  const expression = operation.kind === "evaluate" || operation.kind === "solve" ? operation.operands[0] : null;
  const literals = expression ? operationText(operation).match(/\d+(?:\.\d+)?/g)?.map(Number).sort((a, b) => a - b) ?? null : null;
  return { digits: (operationText(operation).match(/\d/g) ?? []).length, steps: steps.length, carries: steps.filter(carries).length,
    numbers: numbers ?? literals, expressionShape: expression?.replace(/\d+(?:\.\d+)?/g, "#").replace(/\s/g, "") ?? null };
}
const fewer = (a: number[] | null, b: number[] | null) =>
  a !== null && b !== null && a.length === b.length && a.every((x, i) => x <= b[i]) && a.some((x, i) => x < b[i]);
const smaller = (a: Size, b: Size) => a.digits < b.digits || (a.digits === b.digits && (a.steps < b.steps || (a.steps === b.steps
  && (a.carries < b.carries || (a.carries === b.carries && (a.expressionShape === b.expressionShape && fewer(a.numbers, b.numbers)))))));

type Problem = ItemProblem;
const failed = (reason: string | null): Problem | null => (reason ? { status: "failed", reason } : null);

function packageProblem(p: unknown, limits?: OperationLimits): Problem | null {
  if (!isObject(p)) return failed("the package is not an object");
  if (!isText(p.id)) return failed("the package has no id");
  const ref = refProblem(p.ref);
  if (ref) return failed(ref);
  if (p.templateId !== null && !isText(p.templateId)) return failed("the template id is not text or null");
  if (!isText(p.text)) return failed("the question has no text");
  if (p.stepsVersion !== undefined) {
    if (!isWhole(p.stepsVersion, 1)) return failed("the steps version is not a whole number from 1");
    if (!STEPS_VERSIONS.includes(p.stepsVersion)) return { status: "unsupported", reason: `code cannot read worked steps of version ${p.stepsVersion}` };
  }
  if (p.operation === null && p.item !== undefined) return noOperationProblem(p, p.text);
  const operation = operationCheck(p.operation, limits);
  if (operation?.status === "unsupported") return operation;
  const form = unknownForm(p);
  if (form) return { status: "unsupported", reason: form };
  const easier = operation === null && isObject(p.easierExample) && isObject(p.easierExample.operation)
    && p.easierExample.operation.kind === (p.operation as Operation).kind ? operationCheck(p.easierExample.operation, limits) : null;
  if (easier?.status === "unsupported") return { status: "unsupported", reason: `the easier example: ${easier.reason}` };
  const content = failed(contentProblem(p, limits));
  if (content || p.item === undefined) return content;
  const q = p as unknown as QuestionPackage & { answer: PackageAnswer; operation: Operation };
  return itemProblem(p.item, {
    ...VALUE_READERS,
    text: q.text,
    computed: { operation: q.operation, answer: q.answer.value, accepted: q.answer.accepted, wrongAnswers: q.wrongAnswers },
    ...(limits?.templateShown === true ? { templateShown: true } : {}),
  });
}

const VALUE_READERS: Omit<ItemContext, "computed" | "text"> = { valueProblem, sameValue, number: rational };

const ANSWER_TYPES: readonly string[] = ["number", "fraction", "mixed", "remainder", "quantity", "compound", "time", "expression", "choice", "text"];

function unknownForm(p: Record<string, unknown>): string | null {
  const answer = isObject(p.answer) ? p.answer : {};
  const easier = isObject(p.easierExample) ? p.easierExample : {};
  const item = isObject(p.item) ? p.item : {};
  const values = [
    answer.value,
    ...(Array.isArray(answer.accepted) ? answer.accepted : []),
    ...(Array.isArray(p.wrongAnswers) ? p.wrongAnswers.map((w) => (isObject(w) ? w.value : null)) : []),
    easier.answer,
    ...(Array.isArray(item.regions) ? item.regions.map((r) => (isObject(r) && r.kind === "box" ? r.answer : null)) : []),
    isObject(item.error) ? item.error.answer : null,
  ];
  const unknown = values.find((v) => isObject(v) && typeof v.type === "string" && !ANSWER_TYPES.includes(v.type));
  if (unknown) return `code cannot check answers of type ${String((unknown as { type: string }).type)}`;
  const unit = values.map(unknownUnit).find((u) => u !== null);
  return unit ? `code cannot check the unit ${unit}` : null;
}

function contentProblem(p: Record<string, unknown>, limits?: OperationLimits): string | null {
  const answer = p.answer;
  if (!isObject(answer)) return "the answer is missing";
  const work = partProblem(p.operation, answer.value, p.steps, "the question", limits);
  if (work) return work;
  const target = p.operation as Operation;
  const rules = computation(target);
  const exact = rules.exact(target);
  const value = answer.value as AnswerValue;
  if (!Array.isArray(answer.accepted)) return "the accepted forms are not a list";
  if (rules.accepted === "none" && answer.accepted.length > 0) return "this question takes only its answer, with no other forms";
  for (const form of answer.accepted) {
    const problem = valueProblem(form, "an accepted form");
    if (problem) return problem;
    if (rules.accepted === "amount") {
      const amount = amountProblem(form as AnswerValue, exact, rules.unit(target));
      if (amount) return `the accepted form ${valueText(form as AnswerValue)} ${amount === "is not what its operation gives" ? "is not the answer's amount" : amount}`;
      if (sameValue(form as AnswerValue, value)) return "an accepted form repeats the answer";
      continue;
    }
    if (rational(form as AnswerValue) === null) return "an accepted form is not a number or a fraction, so code cannot check it";
    if (sameValue(form as AnswerValue, value)) return "an accepted form repeats the answer";
    if (!sameNumber(form as AnswerValue, exact)) return `the accepted form ${valueText(form as AnswerValue)} is not the answer's number`;
    if (rules.accepted === "simplest" && !isSimplest(form as AnswerValue)) return `the accepted form ${valueText(form as AnswerValue)} is not in simplest form`;
  }
  if (answer.unit !== null && !isText(answer.unit)) return "the unit is not text or null";
  if (answer.unit !== null && amountOf(value) !== null && !(value.type === "quantity" && value.unit === answer.unit)) {
    return `the unit ${answer.unit} is not the unit of the answer ${valueText(value)}`;
  }
  const rightForms = [value, ...answer.accepted] as AnswerValue[];

  const skill = skillProblem(p);
  if (skill) return skill;

  if (!Array.isArray(p.wrongAnswers) || p.wrongAnswers.length === 0) return "the package has no wrong answers";
  const stepIds = (p.steps as WorkedStep[]).map((s) => s.id);
  const seen: AnswerValue[] = [];
  for (const w of p.wrongAnswers) {
    if (!isObject(w)) return "a wrong answer is not an object";
    const problem = valueProblem(w.value, "a wrong answer");
    if (problem) return problem;
    const wrongValue = w.value as AnswerValue;
    if (isRight(wrongValue, rightForms, exact, rules.sameNumberWrong, rules.answer === "amount" ? rules.unit(target) : undefined)) return `the wrong answer ${valueText(wrongValue)} is a right answer`;
    if (seen.some((s) => equivalent(s, wrongValue))) return `the wrong answer ${valueText(wrongValue)} is listed twice`;
    seen.push(wrongValue);
    if (!isText(w.cause) || !isText(w.description)) return "a wrong answer needs a cause and its description";
    if (w.step !== null && !stepIds.includes(w.step as string)) return `the wrong answer ${valueText(wrongValue)} names a step the question does not have`;
  }

  const easier = p.easierExample;
  if (!isObject(easier)) return "the package has no easier example";
  if (!isText(easier.text)) return "the easier example has no text";
  if (!isObject(easier.operation) || easier.operation.kind !== target.kind) return "the easier example is not the same operation";
  const easierWork = partProblem(easier.operation, easier.answer, easier.steps, "the easier example", limits);
  if (easierWork) return easierWork;
  const easierAnswer = easier.answer as AnswerValue;
  if (rightForms.some((r) => equivalent(r, easierAnswer)) || isRight(easierAnswer, rightForms, exact, rules.sameNumberWrong, rules.answer === "amount" ? rules.unit(target) : undefined)) {
    return "the easier example has the question's answer";
  }
  if (!smaller(size(easier.operation as Operation, limits), size(target, limits))) return "the easier example is not smaller than the question";
  return null;
}

function skillProblem(p: Record<string, unknown>): string | null {
  if (!isObject(p.skill) || !isText(p.skill.standard) || !Array.isArray(p.skill.skills)) return "the skill needs a standard and a list of skills";
  const code = p.skill.standard;
  const standard = BC_SKILL_MAP.standards.find((s) => s.code === code);
  if (!standard) return `the standard ${code} is not in the BC skill map`;
  for (const id of p.skill.skills) {
    if (!standard.skills.some((s) => s.id === id)) return `the skill ${String(id)} is not a skill of standard ${standard.code}`;
  }
  if (!isWhole(p.level, 1, 30)) return "the level is not U1 to U30";
  if (p.difficulty !== 1 && p.difficulty !== 2 && p.difficulty !== 3) return "the difficulty is not 1, 2 or 3";
  return null;
}

function noOperationProblem(p: Record<string, unknown>, text: string): Problem | null {
  const form = unknownForm(p);
  if (form) return { status: "unsupported", reason: form };
  if (p.answer !== null || p.easierExample !== null) return failed("a package with no operation has no answer and no easier example: its item holds the answers");
  if (!Array.isArray(p.steps) || p.steps.length > 0 || !Array.isArray(p.wrongAnswers) || p.wrongAnswers.length > 0) {
    return failed("a package with no operation has no worked steps and no wrong answers");
  }
  return failed(skillProblem(p)) ?? itemProblem(p.item, { ...VALUE_READERS, text, computed: null });
}

function isRight(wrong: AnswerValue, rightForms: AnswerValue[], exact: AnswerValue, rule: SameNumberWrongRule, unit?: Unit | null): boolean {
  if (rightForms.some((r) => sameValue(r, wrong))) return true;
  if (!sameNumber(wrong, exact)) return false;
  if (unit !== undefined) return unit === null || (wrong.type === "quantity" && wrong.unit === unit);
  if (rule === "any") return false;
  if (rule === "unsimplified") return (wrong.type === "fraction" || wrong.type === "mixed") ? isSimplest(wrong) : true;
  return true;
}

export function checkQuestionPackage(candidate: unknown, version: number = QUESTION_PACKAGE_VERSION, limits?: OperationLimits): PackageCheck {
  if (version !== 1 && version !== QUESTION_PACKAGE_VERSION) return { ok: false, status: "unsupported", reason: `code cannot read question packages of version ${version}` };
  if (version === 1 && isObject(candidate) && candidate.item !== undefined) return { ok: false, status: "failed", reason: "a version 1 package has no item" };
  const problem = packageProblem(candidate, limits);
  if (!problem) return { ok: true, status: "checked", package: candidate as QuestionPackage };
  if (problem.status === "not-checked") return { ok: false, status: "not-checked", reason: problem.reason, package: candidate as QuestionPackage };
  return { ok: false, status: problem.status, reason: problem.reason };
}
