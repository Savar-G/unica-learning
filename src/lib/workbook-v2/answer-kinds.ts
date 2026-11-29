import { answerLine, isPrintable, type AnswerKind, type AnswerPart } from "./contract";

const WHOLE = /^(0|[1-9][0-9]*)$/;
const DIGIT = /^[0-9]$/;

function wholeReading(text: string): string | null {
  const groups = /^[1-9][0-9]{0,2}(?:(?:,[0-9]{3})+|(?: [0-9]{3})+)$/;
  const digits = groups.test(text) ? text.replace(/[, ]/g, "") : text;
  return /^[0-9]+$/.test(digits) ? digits.replace(/^0+(?=[0-9])/, "") : null;
}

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
    acceptedForms: (part) => [part.value],
    matchAnswer: (text) => wholeReading(text),
  },
  digit: {
    value: DIGIT, name: "digit", unit: false, region: "box", reading: "number",
    acceptedForms: (part) => [part.value],
    matchAnswer: (text) => DIGIT.test(text) ? text : null,
  },
  quantity: {
    value: WHOLE, name: "whole-number", unit: true, region: "box", reading: "text",
    acceptedForms: (part) => [part.value, `${part.value} ${part.unit}`],
    matchAnswer: (text, part) => {
      const suffix = ` ${part.unit}`;
      return wholeReading(text.endsWith(suffix) ? text.slice(0, -suffix.length) : text);
    },
  },
} satisfies Record<AnswerKind, AnswerRule>;

export function registeredAnswerKind(kind: unknown): kind is AnswerKind {
  return typeof kind === "string" && Object.hasOwn(ANSWER_RULES, kind);
}

const PART_NAME = /^(answer|quotient|remainder|blank-[1-9][0-9]?|thousands|hundreds|tens|ones)$/;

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
