import { equivalent, isRightAnswer, sameValue, type AnswerValue, type OperationKind, type OperationPackage, type WorkedStep } from "@/lib/question-package";
import type { ReadOptions } from "./numbers";
import { evaluateSteps } from "./evaluate";

const FRACTION_KINDS: readonly OperationKind[] = ["fraction-add", "fraction-subtract", "fraction-multiply", "fraction-divide", "fraction-simplify", "fraction-equivalent"];

const EQUAL_FORM_KINDS: readonly OperationKind[] = ["fraction-add", "fraction-subtract"];

export const TAUGHT_STEP_KINDS: readonly WorkedStep["kind"][] = [
  "add-column", "subtract-column", "multiply-digit", "partial-product", "place-point", "divide-digit",
  "common-denominator", "combine-numerators", "simplify", "to-mixed", "result",
  "combine-wholes", "regroup-fraction", "borrow-whole",
  "read-digit",
  "bigger", "place-worth",
  "missing-frame", "drop-zeros", "try-factor",
  "operate",
  "claim-compare",
  "count-on", "comparison", "comparison-count",
  "next-multiple", "shared-multiple",
];

export const untaughtSteps = (pkg: OperationPackage): string[] =>
  [...new Set([...pkg.steps, ...pkg.easierExample.steps].map((s) => s.kind).filter((k) => !TAUGHT_STEP_KINDS.includes(k)))];

export const teachSteps = (pkg: OperationPackage): WorkedStep[] =>
  evaluateSteps(pkg) ?? pkg.steps.filter((s) => s.kind !== "result" && s.kind !== "to-mixed" && s.kind !== "missing-frame" && s.kind !== "drop-zeros"
    && (s.kind !== "simplify" || asksSimplest(pkg)));

export const isFractionQuestion = (pkg: OperationPackage) => FRACTION_KINDS.includes(pkg.operation.kind);

export const readOptionsFor = (pkg: OperationPackage | null): ReadOptions => ({
  fractions: pkg !== null && isFractionQuestion(pkg),
  ...(pkg !== null && pkg.operation.kind === "time-add" ? { times: true } : {}),
  ...(pkg !== null && pkg.operation.kind === "common-multiple" ? { multiples: pkg.operation.operands } : {}),
  ...(pkg !== null && pkg.answer.value.type === "remainder" ? { remainders: true } : {}),
  ...(pkg !== null && stepForms(pkg).length > 0 ? { stepForms: stepForms(pkg) } : {}),
  known: pkg === null ? [] : knownNumbers(pkg),
  carries: pkg === null ? [] : [...pkg.steps, ...(evaluateSteps(pkg) ?? [])].flatMap((st) => ("carryOut" in st && st.carryOut > 0 ? [st.carryOut] : [])),
});

const stepForms = (pkg: OperationPackage): number[] => [...pkg.steps, ...pkg.easierExample.steps].flatMap((st) =>
  st.kind === "borrow-whole" ? [st.left, st.to.numerator, st.to.denominator]
    : st.kind === "regroup-fraction" ? [st.whole, st.from.numerator, st.from.denominator] : []);

function knownNumbers(pkg: OperationPackage): number[] {
  const out = new Set<number>();
  const walk = (x: unknown) => {
    if (typeof x === "number") out.add(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(pkg.operation.operands);
  walk(pkg.steps);
  walk(evaluateSteps(pkg) ?? []);
  return [...out];
}

const ASKS_SIMPLEST = /\b(?:simplest|lowest terms|simplify|simplified)\b/i;

const wholeAnswer = (v: AnswerValue) => v.type === "number" || (v.type === "fraction" && v.numerator % v.denominator === 0);

const v2LowestTerms = (pkg: OperationPackage) =>
  pkg.id.startsWith("v2:") && EQUAL_FORM_KINDS.includes(pkg.operation.kind) && !wholeAnswer(pkg.answer.value);

export const asksSimplest = (pkg: OperationPackage) => pkg.operation.kind === "fraction-simplify" || ASKS_SIMPLEST.test(pkg.text) || v2LowestTerms(pkg);

export const simplestWords = (pkg: OperationPackage) => (/\blowest terms\b/i.test(pkg.text) ? "lowest terms" : "simplest form");

const isFractionForm = (v: AnswerValue) => v.type === "fraction" || v.type === "mixed";

export function rightForQuestion(pkg: OperationPackage, value: AnswerValue): boolean {
  if (isRightAnswer(pkg.operation, pkg.answer, value)) return true;
  return EQUAL_FORM_KINDS.includes(pkg.operation.kind) && isFractionForm(value) && equivalent(value, pkg.answer.value) &&
    !asksSimplest(pkg) && !pkg.wrongAnswers.some((w) => sameValue(w.value, value));
}

export const isEqualForm = (pkg: OperationPackage, value: AnswerValue): boolean =>
  asksSimplest(pkg) && EQUAL_FORM_KINDS.includes(pkg.operation.kind) && isFractionForm(value) && equivalent(value, pkg.answer.value) && !rightForQuestion(pkg, value);
