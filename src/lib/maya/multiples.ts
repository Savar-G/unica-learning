import { multipleStepText } from "@/lib/question-package-multiples";
import type { AnswerValue, OperationPackage, WorkedStep } from "@/lib/question-package";
import type { LineId, LineOffer, TemplateKey } from "./lines";

export const MULTIPLE_TEMPLATES = {
  "point.multiple.next": [
    "Let's list the multiples of {b}. The first one is {b}.", "The multiples of {b} start with {b}. Which one is next?",
    "Count by {b}s. The first number is {b}.", "Start a list for {b}. Write {b} first.", "Write the multiples of {b}. {b} goes first.",
  ],
  "operation.multiple.next": [
    "Add {b} more. What is {b} + {b}?", "What is {b} + {b}?", "Start at {b} and add {b}. What do you get?",
    "Work out {b} + {b} for the next one.", "What do you get for {b} + {b}?",
  ],
  "point.multiple.shared": [
    "{b} and {c} are not multiples of {a}. Keep counting by {b}s.", "We need a multiple of {b} that is also a multiple of {a}.",
    "The LCM is the first number in both lists. {b} and {c} are not in the list for {a}.", "Now list the multiples of {a} too. Which numbers are in both lists?",
    "Keep adding {b}. Check each number. Is it a multiple of {a} too?",
  ],
  "operation.multiple.shared": [
    "Count by {b}s. Stop at the first number that is also a multiple of {a}.", "Write the multiples of {a} and of {b}. What is the first number in both lists?",
    "Keep adding {b}. Stop when you reach a multiple of {a}.", "List the multiples of {a}. List the multiples of {b}. Find the first shared multiple.",
    "What comes after {c} when you count by {b}s? Check each number with {a}.",
  ],
  "point.multiple.two": [
    "Start at {b}. Is {b} a multiple of {a}?", "The LCM is the first number in both lists. Start with the list for {b}.",
    "Count by {b}s. Look for a multiple of {a}.", "We need a multiple of {b} that is also a multiple of {a}.", "List the multiples of {b}. Check each one with {a}.",
  ],
  "operation.multiple.two": [
    "{b} is not a multiple of {a}. Try the next multiple of {b}.", "{a} does not go into {b}. What comes next when you count by {b}s?",
    "{b} is not in the list for {a}. Add {b} more and check again.", "What is {b} + {b}? Check if it is a multiple of {a}.", "Go one more step past {b}. What is {b} + {b}?",
  ],
  "point.multiple.big": [
    "Look at the bigger number. Is it a multiple of {a}?", "Check the bigger number first. Can you reach it when you count by {a}s?",
    "The LCM is the first number in both lists. Try the bigger number first.", "Count by {a}s. Do you reach the bigger number?", "Does {a} go into the bigger number?",
  ],
  "operation.multiple.big": [
    "List the multiples of {a}. Stop when you find a multiple of the bigger number too.", "The bigger number is its own first multiple. Is it in the list for {a} too?",
    "Count by {a}s. Stop at the first number that is in both lists.", "Every number is its own first multiple. Check the bigger number with {a}.",
    "Write the multiples of {a}. What is the first one that the bigger number goes into?",
  ],
} as const satisfies Record<string, readonly string[]>;

type Vars = Record<string, string | number>;
type Offer = (line: LineId, key: TemplateKey, vars: Vars, extra: Omit<LineOffer, "line" | "texts" | "key">) => LineOffer;
type Shared = Extract<WorkedStep, { kind: "shared-multiple" }>;

export const multipleWhere = (step: WorkedStep): string | null =>
  step.kind === "next-multiple" ? `the multiples of ${step.of}` : step.kind === "shared-multiple" ? "the first shared multiple" : null;

const facts = ({ small, big, value }: Shared) => `${small} × ${value / small} = ${value} and ${big} × ${value / big} = ${value}`;

export const multipleEquation = (step: WorkedStep): string | null =>
  step.kind === "next-multiple" ? `${step.of} + ${step.of} = ${step.value}` : step.kind === "shared-multiple" ? facts(step) : null;

export function multipleShow(step: WorkedStep, problem: "target" | "example"): string | null {
  return problem === "target" && step.kind === "shared-multiple"
    ? `${facts(step)}. The first shared multiple is ${step.value}.` : multipleStepText(step);
}

export function multipleHelp(step: WorkedStep, offer: Offer): LineOffer[] | null {
  const slots = { step: step.id };
  const at = (line: LineId, key: TemplateKey, vars: Vars, level: 1 | 2, board?: string) => offer(line, key, vars, { slots, level, ...(board ? { board } : {}) });
  if (step.kind === "next-multiple") {
    const b = step.of;
    return [at("step.point", "point.multiple.next", { b }, 1), at("step.operation", "operation.multiple.next", { b }, 2, `${b} + ${b}`)];
  }
  if (step.kind !== "shared-multiple") return null;
  const { small: a, big: b, value } = step;
  if (value === b) return [at("step.point", "point.multiple.big", { a }, 1), at("step.operation", "operation.multiple.big", { a }, 2)];
  if (value === 2 * b) return [at("step.point", "point.multiple.two", { a, b }, 1), at("step.operation", "operation.multiple.two", { a, b }, 2)];
  return [at("step.point", "point.multiple.shared", { a, b, c: 2 * b }, 1), at("step.operation", "operation.multiple.shared", { a, b, c: 2 * b }, 2)];
}

export const multipleAnswers = (step: WorkedStep): AnswerValue[] =>
  step.kind === "next-multiple" || step.kind === "shared-multiple" ? [{ type: "number", value: step.value }] : [];

export function multipleScope(step: WorkedStep, pkg: Pick<OperationPackage, "operation">): ["add" | "multiply" | "divide", number[]][] {
  if (step.kind !== "shared-multiple" || pkg.operation.kind !== "common-multiple") return [];
  const { small, big } = step;
  const tried: ["add" | "multiply" | "divide", number[]][] = [["multiply", [small, big]], ["add", [small, big]], ["divide", [big, small]]];
  return [...tried, ...[small, big].flatMap((n) => Array.from({ length: (small * big) / n }, (_, i) => i + 1)
    .flatMap((k): ["add" | "multiply" | "divide", number[]][] => [["multiply", [n, k]], ["divide", [n * k, n]], ...(k * n < small * big ? [["add", [n * k, n]] as ["add", number[]]] : [])]))];
}
