import type { WorkedStep } from "./question-package";
import type { KindRules } from "./question-package-math";
import { beyond, fail, isCount, isTwo } from "./question-package-columns";

export type CommonMultipleOperation = { kind: "common-multiple"; operands: [number, number] };
export type MultipleStep =
  | { id: "next"; kind: "next-multiple"; of: number; value: number }
  | { id: "shared"; kind: "shared-multiple"; small: number; big: number; value: number };

const MAX_MULTIPLE = 100;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const multiplesTo = (n: number, last: number): number[] => Array.from({ length: Math.floor(last / n) }, (_, i) => n * (i + 1));

export function multipleSteps([a, b]: readonly [number, number]): MultipleStep[] {
  const [small, big] = a < b ? [a, b] : [b, a];
  const value = (small / gcd(small, big)) * big;
  const shared: MultipleStep = { id: "shared", kind: "shared-multiple", small, big, value };
  return value > 2 * big ? [{ id: "next", kind: "next-multiple", of: big, value: 2 * big }, shared] : [shared];
}

export const COMMON_MULTIPLE_RULES: KindRules<CommonMultipleOperation> = {
  answer: "result", accepted: "same-number", sameNumberWrong: "never",
  problem: (op) => {
    if (!isTwo(op.operands) || !op.operands.every((n) => isCount(n) && (n as number) >= 1)) return fail("a lowest common multiple needs two whole numbers from 1");
    const [a, b] = op.operands as [number, number];
    if (a === b) return fail("a lowest common multiple needs two different numbers");
    return a <= MAX_MULTIPLE && b <= MAX_MULTIPLE ? null : beyond(`code checks lowest common multiples only of numbers up to ${MAX_MULTIPLE}`);
  },
  text: ({ operands: [a, b] }) => `LCM(${a},${b})`,
  steps: ({ operands }) => multipleSteps(operands),
  result: ({ operands: [a, b] }) => ({ type: "number", value: (a / gcd(a, b)) * b }),
};

export function multipleStepText(step: WorkedStep): string | null {
  if (step.kind === "next-multiple") return `Multiples of ${step.of} start with ${step.of}. ${step.of} + ${step.of} = ${step.value}, so ${step.value} is next.`;
  if (step.kind !== "shared-multiple") return null;
  const { small, big, value } = step;
  return `Multiples of ${small}: ${multiplesTo(small, value).join(", ")}. Multiples of ${big}: ${multiplesTo(big, value).join(", ")}. The first shared multiple is ${value}.`;
}
