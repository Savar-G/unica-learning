import { answerLine, exactAmount, exactNumber, isPrintable, type AnswerKind, type AnswerPart } from "./contract";

const WHOLE = /^(0|[1-9][0-9]*)$/;
const DIGIT = /^[0-9]$/;

/** The text of a whole number, or null. Every kind reads its number with `exactNumber`, and nothing else. */
const whole = (value: number | null): string | null => (value === null ? null : String(value));
/** A remainder may carry the R that the page prints before its area: 1, R1, R 1, r1 and r 1 are all 1. */
const REMAINDER_SIGN = /^[Rr] ?/;
const remainderForms = (value: string): string[] => [value, `R${value}`, `R ${value}`, `r${value}`, `r ${value}`];

interface AnswerRule {
  value: RegExp;
  name: string;
  unit: boolean;
  region: "box";
  reading: "number" | "text";
  acceptedForms(part: AnswerPart): string[];
  matchAnswer(text: string, part: AnswerPart): string | null;
}

/** The print and marking rules for every answer shape that a v2 snapshot can use. */
export const ANSWER_RULES = {
  "whole-number": {
    value: WHOLE, name: "whole-number", unit: false, region: "box", reading: "number",
    acceptedForms: (part) => (part.name === "remainder" ? remainderForms(part.value) : [part.value]),
    matchAnswer: (text, part) => whole(exactNumber(part.name === "remainder" ? text.replace(REMAINDER_SIGN, "") : text, true)),
  },
  digit: {
    value: DIGIT, name: "digit", unit: false, region: "box", reading: "number",
    acceptedForms: (part) => [part.value],
    matchAnswer: (text) => {
      const value = exactNumber(text, true);
      return value !== null && value <= 9 ? String(value) : null;
    },
  },
  quantity: {
    value: WHOLE, name: "whole-number", unit: true, region: "box", reading: "text",
    acceptedForms: (part) => [part.value, `${part.value} ${part.unit}`],
    matchAnswer: (text, part) => whole(exactAmount(text, part.unit ?? "")),
  },
} satisfies Record<AnswerKind, AnswerRule>;

export function registeredAnswerKind(kind: unknown): kind is AnswerKind {
  return typeof kind === "string" && Object.hasOwn(ANSWER_RULES, kind);
}

const PART_NAME = /^(answer|quotient|remainder|blank-[1-9][0-9]?|thousands|hundreds|tens|ones)$/;
const PLACES = ["thousands", "hundreds", "tens", "ones"];

/**
 * Whether the names of an answer's parts come in their one canonical order: "answer" alone; "quotient", then "remainder";
 * "blank-1", "blank-2" and so on with none left out; or the places of a number from the highest to "ones" with none left out.
 */
export function canonicalPartOrder(names: readonly string[]): boolean {
  const line = names.join();
  if (line === "answer" || line === "quotient,remainder") return true;
  if (names.length > 0 && names.every((name, i) => name === `blank-${i + 1}`)) return true;
  return names.length > 0 && names.length <= PLACES.length && line === PLACES.slice(PLACES.length - names.length).join();
}

export function answerPartProblem(part: unknown, kind: AnswerKind): string | null {
  if (!part || typeof part !== "object") return "has a part that is not a name, a kind and a value";
  const keys = Object.keys(part).sort().join();
  if (keys !== "kind,name,value" && keys !== "kind,name,unit,value") return "has a part that is not a name, a kind and a value";
  const { name, kind: partKind, value, unit } = part as Partial<AnswerPart>;
  if (typeof name !== "string" || !PART_NAME.test(name)) return `has a part with the name ${JSON.stringify(name)}, which is not known`;
  if (!registeredAnswerKind(kind) || partKind !== kind) return `has a part of the kind ${JSON.stringify(partKind)}, which is not "${kind}"`;
  const rule = ANSWER_RULES[kind];
  if (typeof value !== "string" || !rule.value.test(value)) return `has a wrong value: the part "${name}" has the value ${JSON.stringify(value)}, which is no ${rule.name}`;
  if (Object.hasOwn(part, "unit") !== rule.unit) return `the part "${name}" of the kind "${kind}" ${rule.unit ? "has no unit" : "has a unit"}`;
  if (rule.unit && (typeof unit !== "string" || !unit || unit.trim() !== unit || !isPrintable(unit))) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which cannot be printed`;
  // A digit in a unit could join the number that a child writes before it.
  if (rule.unit && /[0-9]/.test(unit!)) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which holds a digit`;
  return null;
}

export function storedAnswerValue(parts: readonly AnswerPart[]): string {
  return parts.length === 1 ? parts[0].value : answerLine({ parts: parts.map(p => ({ ...p, kind: "whole-number" })) });
}

export function acceptedAnswerForms(parts: readonly AnswerPart[]): string[] {
  return parts.length === 1 ? ANSWER_RULES[parts[0].kind].acceptedForms(parts[0]) : [storedAnswerValue(parts)];
}

export function matchAnswer(text: string, part: AnswerPart): { value: string; result: "right" | "wrong" } | null {
  const value = ANSWER_RULES[part.kind].matchAnswer(text, part);
  return value === null ? null : { value, result: value === part.value ? "right" : "wrong" };
}

/** The mark of one answer area: blank, right or wrong, or null when a person must decide. */
export type PartResult = "right" | "wrong" | "blank" | null;

/**
 * The mark of a whole item from the marks of its parts, in the order of the parts; null when a person must decide. Any part
 * that is not certain makes the item unsure; then any wrong part makes it wrong, all right parts right and all blank parts
 * blank. The one exception: a remainder 0 whose area is blank takes the mark of its quotient, so "9" with nothing after R is
 * right when 9 is right, wrong when it is wrong, blank when the quotient is blank too and unsure when it is unsure.
 */
export function itemResult(parts: readonly AnswerPart[], results: readonly PartResult[]): PartResult {
  if (results.length !== parts.length) return null;
  const quotient = parts.findIndex((p) => p.name === "quotient");
  const own = results.map((r, i) => (parts[i].name === "remainder" && parts[i].value === "0" && r === "blank" && quotient >= 0 ? results[quotient] : r));
  if (own.some((r) => r === null)) return null;
  if (own.some((r) => r === "wrong")) return "wrong";
  if (own.every((r) => r === "right")) return "right";
  return own.every((r) => r === "blank") ? "blank" : null;
}
