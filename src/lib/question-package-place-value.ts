import type { AnswerValue, Place, WorkedStep } from "@/lib/question-package";
import type { KindRules, Of } from "@/lib/question-package-math";
import { fail, isOne, type Fields, type OperationProblem } from "@/lib/question-package-columns";
import { isPartsOperation, partsOpeningText } from "@/lib/question-package-place-parts";

export const WHOLE_PLACES: readonly Place[] = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];
export const MAX_PLACE_NUMBER = 9_999_999;

export const placeIndex = (place: unknown): number => WHOLE_PLACES.indexOf(place as Place);
export const digitAt = (n: number, k: number): number => Math.floor(n / 10 ** k) % 10;
export const withCommas = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

type PlaceValue = Of<"place-value">;

function placeValueProblem(op: Fields): OperationProblem | null {
  const operands = op.operands;
  if (!isOne(operands) || !Number.isSafeInteger(operands[0]) || (operands[0] as number) < 1 || (operands[0] as number) > MAX_PLACE_NUMBER) {
    return fail(`a place-value question has one whole number from 1 to ${MAX_PLACE_NUMBER}`);
  }
  if (op.ask !== "digit" && op.ask !== "value") return fail("a place-value question asks for a digit or a value");
  const k = placeIndex(op.place);
  const n = operands[0] as number;
  if (k < 0 || k >= String(n).length) return fail("the place is not a place of the number");
  if (op.ask === "value" && k === 0) return fail("a value question asks about a place from the tens up");
  return null;
}

const digitOf = (op: PlaceValue) => digitAt(op.operands[0], placeIndex(op.place));
const worthOf = (op: PlaceValue) => 10 ** placeIndex(op.place);

export const PLACE_VALUE_RULES: KindRules<PlaceValue> = {
  answer: "result",
  accepted: "same-number",
  sameNumberWrong: "never",
  problem: placeValueProblem,
  text: (op) => `${op.ask === "value" ? "the value of " : ""}the ${op.place} digit of ${withCommas(op.operands[0])}`,
  steps: (op): WorkedStep[] => (op.ask === "value"
    ? [{ id: "digit", kind: "read-digit", place: op.place, digit: digitOf(op), worth: worthOf(op) }]
    : []),
  result: (op): AnswerValue => ({ type: "number", value: op.ask === "value" ? digitOf(op) * worthOf(op) : digitOf(op) }),
  say: (op, value) => (op.ask === "value"
    ? `The value of the ${digitOf(op)} in the ${op.place} place of ${withCommas(op.operands[0])} is ${placeValueText(value)}.`
    : `The digit in the ${op.place} place of ${withCommas(op.operands[0])} is ${placeValueText(value)}.`),
};

const placeValueText = (v: AnswerValue) => (v.type === "number" ? withCommas(v.value) : "");

export const readDigitText = (step: Extract<WorkedStep, { kind: "read-digit" }>): string => `The digit in the ${step.place} place is ${step.digit}.`;

export function placeRelations(op: Of<"place-value">): [number, number][] {
  if (isPartsOperation(op)) return [];
  const n = op.operands[0];
  const k = placeIndex(op.place);
  const digit = digitAt(n, k);
  const out: [number, number][] = [[digit, 10 ** k]];
  if (k + 1 < 7) out.push([digit, 10 ** (k + 1)]);
  if (k >= 1) out.push([digit, 10 ** (k - 1)]);
  for (const j of [k + 1, k - 1]) if (j >= 0 && j < String(n).length) out.push([digitAt(n, j), 10 ** k]);
  return out;
}

export const placeOpeningText = (op: Of<"place-value">): string =>
  (isPartsOperation(op) ? partsOpeningText(op) : `${op.ask === "value" ? "the value of " : ""}the ${op.place} digit`);
