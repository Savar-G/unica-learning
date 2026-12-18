import { operationResult, sameValue, type Operation, type QuestionPackage } from "@/lib/question-package";
import { boxTemplate, withTopicOperation } from "./topic-package";

const FORM = /^Roll a die numbered 1 to ([1-9]\d?)\. How many of the numbers are (odd|even)\?$/;
const TEMPLATE = { answer: "s // 2", check: "s % 2 == 0", derived: [["kind", "'even' if flip == 0 else 'odd'"]] } as const;
const EXAMPLE_DICE = [4, 6] as const;

export function exampleDie(last: number): number | null {
  const answer = last / 2;
  return EXAMPLE_DICE.find((d) => d < last && ![d, 2, d / 2].includes(answer)) ?? null;
}

export function readDieCount(text: string): { last: number; kind: "odd" | "even" } | null {
  const m = FORM.exec(text.trim());
  if (!m) return null;
  return { last: Number(m[1]), kind: m[2] as "odd" | "even" };
}

export const dieCountText = (last: number, kind: "odd" | "even") => `Roll a die numbered 1 to ${last}. How many of the numbers are ${kind}?`;

export function countKind(last: number, kind: "odd" | "even"): number {
  let n = 0;
  for (let x = 1; x <= last; x++) if ((x % 2 === 1) === (kind === "odd")) n++;
  return n;
}

export const dieOperation = (last: number): Operation => ({ kind: "divide", operands: [last, 2] });

export function deriveDieCount(printed: QuestionPackage): QuestionPackage | null {
  if (printed.templateId !== "4.17-predict-outcome#3.2:story") return null;
  const read = readDieCount(printed.text);
  const box = boxTemplate(printed, "write-number");
  const example = read && exampleDie(read.last);
  if (!read || !box || read.last % 2 !== 0 || !example) return null;
  const { source, key, values } = box;
  const sameTemplate = source.answer === TEMPLATE.answer && source.check === TEMPLATE.check
    && JSON.stringify(source.derived) === JSON.stringify(TEMPLATE.derived);
  if (!sameTemplate || values.s !== read.last || values.flip !== (read.kind === "even" ? 0 : 1)) return null;
  const operation = dieOperation(read.last);
  const counted = { type: "number" as const, value: countKind(read.last, read.kind) };
  if (!sameValue(counted, key) || !sameValue(operationResult(operation), counted)) return null;
  return withTopicOperation(printed, operation, counted, { text: dieCountText(example, read.kind), operation: dieOperation(example) });
}
