import { isLinearModel, matchLinearModel } from "./linear-model";
import { SOLUTION_KINDS } from "./discriminant";
import { validExpression, matchExpression, expressionForms } from "./polynomial-answer";
import { quadraticSurdAnswer } from "./quadratic-surd-answer";
import { complexValue, quadraticSolutions, inequalityValue, inequalityNote, validRadical, matchRadical } from "./advanced-answers";
import { SYSTEM_VARIABLE_PAIRS, answerLine, exactAmount, exactNumber, greatestCommonDivisor, isPrintable, writtenFraction, type AnswerKind, type AnswerPart, type WrittenFraction } from "./contract";

const WHOLE = /^(0|[1-9][0-9]*)$/;
// Compare decimal digits as written so rounding cannot turn a nearby value into the key.
function decimalValue(text: string): string | null {
  if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(text)) return null;
  const [integer, fraction = ""] = text.split(".");
  const whole = integer.replace(/^0+/, "") || "0";
  const places = fraction.replace(/0+$/, "");
  return places ? `${whole}.${places}` : whole;
}

const DIGIT = /^[0-9]$/;

/** The text of a whole number, or null. Every kind reads its number with `exactNumber`, and nothing else. */
const whole = (value: number | null): string | null => (value === null ? null : String(value));
/** A remainder may carry the R that the page prints before its area: 1, R1, R 1, r1 and r 1 are all 1. */
const REMAINDER_SIGN = /^[Rr] ?/;
const remainderForms = (value: string): string[] => [value, `R${value}`, `R ${value}`, `r${value}`, `r ${value}`];

/**
 * Why a written answer of the right value is not in the form of its key, so that a child learns the form: "reduce" (a
 * fraction not in lowest terms), "mixed" (an improper fraction where a mixed number was expected) or "whole" (a fraction
 * where a whole number was expected). Such an answer is right, and counts as right (decision of 2026-11-29).
 */
export type AnswerNote = "reduce" | "mixed" | "whole" | "simplify";
interface Matched { value: string; right: boolean; note?: AnswerNote }

interface AnswerRule {
  /** Whether a stored value is one of this kind, in its one canonical form. */
  isValue(value: string): boolean;
  name: string;
  unit: boolean;
  region: "box" | "choice";
  reading: "number" | "text" | "choice";
  acceptedForms(part: AnswerPart): string[];
  /** What a child wrote, read: its value in the canonical form of the kind, and whether it is right. Null when a person must decide. */
  match(text: string, part: AnswerPart): Matched | null;
}

/** A value matches the key, with a whole number read as one canonical text. */
const exactly = (value: string | null, part: AnswerPart): Matched | null => (value === null ? null : { value, right: value === part.value });

const isLowest = (top: number, bottom: number) => greatestCommonDivisor(top, bottom) === 1;
/** The canonical text of a fraction in its simplest form: a whole number, a proper fraction or a mixed number. */
function simplestText({ top, bottom }: WrittenFraction["value"]): string {
  const whole = Math.floor(top / bottom), rest = top % bottom;
  if (rest === 0) return String(whole);
  return whole === 0 ? `${rest}/${bottom}` : `${whole} ${rest}/${bottom}`;
}
const FRACTION_FORM = /^(?:(0|[1-9]\d*)|(?:([1-9]\d*) )?([1-9]\d*)\/([1-9]\d*))$/;
function isSimplest(value: string): boolean {
  const found = FRACTION_FORM.exec(value);
  if (!found) return false;
  if (found[1] !== undefined) return Number.isSafeInteger(Number(found[1]));
  const read = writtenFraction(value);
  return read !== null && simplestText(read.value) === value;
}
function isImproper(value: string): boolean {
  const found = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
  const [top, bottom] = found ? [Number(found[1]), Number(found[2])] : [0, 0];
  return found !== null && Number.isSafeInteger(top) && Number.isSafeInteger(bottom) && bottom > 1 && top > bottom && isLowest(top, bottom);
}
const sameValue = (a: WrittenFraction["value"], b: WrittenFraction["value"]) => a.top === b.top && a.bottom === b.bottom;

/**
 * A fraction in its simplest form. Any written form of the same value is right; a form that is not the simplest one gets
 * the note that says what to change. A whole number written as a fraction says "whole", any improper fraction "mixed",
 * and a fraction that is only not in lowest terms "reduce".
 */
function matchSimplest(text: string, expected: string): Matched | null {
  const written = writtenFraction(text), key = writtenFraction(expected);
  if (!written || !key) return null;
  if (!sameValue(written.value, key.value)) return { value: written.text, right: false };
  if (written.text === expected) return { value: written.text, right: true };
  const fraction = written.fraction!;
  const note: AnswerNote = key.fraction === null ? "whole" : fraction.top >= fraction.bottom ? "mixed" : "reduce";
  return { value: written.text, right: true, note };
}

/** A leading sign applies to the entire fraction or mixed number. */
function matchSignedFraction(text: string, expected: string): Matched | null {
  const normalized = text.trim().replace(/[−–]/g, "-").replace(/^\((.*)\)$/, "$1").trim();
  const [, sign, magnitude] = /^([+-]?)\s*(.+)$/.exec(normalized) ?? [];
  if (magnitude === undefined) return null;
  const keyNegative = expected.startsWith("-");
  const match = matchSimplest(magnitude, keyNegative ? expected.slice(1) : expected);
  if (!match) return null;
  const negative = sign === "-" && writtenFraction(magnitude)?.value.top !== 0;
  const value = negative ? `-${match.value}` : match.value;
  return match.right && negative === keyNegative ? { ...match, value } : { value, right: false };
}

/** An improper fraction: a whole number or a mixed number is the form that the question asked to leave, and is wrong. */
function matchImproper(text: string, part: AnswerPart): Matched | null {
  const written = writtenFraction(text), key = writtenFraction(part.value);
  if (!written || !key) return null;
  if (written.fraction === null || written.whole !== null || !sameValue(written.value, key.value)) return { value: written.text, right: false };
  return written.text === part.value ? { value: written.text, right: true } : { value: written.text, right: true, note: "reduce" };
}

const SIGNED = /^(0|-?[1-9]\d*)$/;
/**
 * A whole number with or without a sign, as a child writes it: -7, −7, – 7, (−7), +7 and 7. One pair of brackets around
 * it and spaces after the sign do not count. A decimal point, a fraction or any other word stays unread.
 */
function signedValue(text: string): string | null {
  let written = text.trim().replace(/[−–]/g, "-");
  const bracketed = /^\((.*)\)$/.exec(written);
  if (bracketed) written = bracketed[1].trim();
  written = written.replace(/^([+-]) +/, "$1");
  if (!/^[+-]?\d/.test(written) || written.includes(".")) return null;
  const value = exactNumber(written, false);
  return value === null ? null : String(value === 0 ? 0 : value);
}

/** Canonicalize an integer or a written fraction inside a coordinate pair. */
function rationalCoordinate(text: string): string | null {
  const integer = signedValue(text);
  if (integer !== null) return integer;
  const found = /^([+-]?)\s*(.+)$/.exec(text.trim());
  if (!found) return null;
  const [, sign, magnitude] = found;
  const written = writtenFraction(magnitude);
  if (!written?.fraction) return null;
  return (sign === "-" && written.value.top !== 0 ? "-" : "") + simplestText(written.value);
}

/** An ordered pair, or both labelled coordinates in either order. */
function coordinatesIn(text: string): [string, string] | null {
  const value = text.trim().replace(/[−–]/g, "-");
  const ordered = /^\(\s*([^,]+)\s*,\s*([^,]+)\s*\)$/.exec(value);
  const labelled = /^([xy])\s*=\s*([^,]+)\s*,\s*([xy])\s*=\s*([^,]+)$/.exec(value);
  if (ordered) return [ordered[1], ordered[2]];
  if (!labelled || labelled[1] === labelled[3]) return null;
  return labelled[1] === "x" ? [labelled[2], labelled[4]] : [labelled[4], labelled[2]];
}

function solutionPair(text: string): string | null {
  const coordinates = coordinatesIn(text);
  if (!coordinates) return null;
  const [x, y] = coordinates.map(rationalCoordinate);
  return x === null || y === null ? null : `(${x}, ${y})`;
}

function matchExactDecimal(text: string, expected: string): Matched | null {
  const found = /^([+-]?)\s*(.+)$/.exec(text.trim().replace(/[−–]/g, "-"));
  if (!found || !found[2].includes(".")) return null;
  const [, sign, magnitude] = found;
  const decimal = decimalValue(magnitude);
  const keyNegative = expected.startsWith("-");
  const key = writtenFraction(keyNegative ? expected.slice(1) : expected);
  if (decimal === null || !key) return null;
  const [whole, places = ""] = decimal.split(".");
  const negative = sign === "-" && decimal !== "0";
  const { top, bottom } = key.value;
  // Compare the written decimal as an exact fraction, even beyond Number precision.
  const right = negative === keyNegative &&
    BigInt(whole + places) * BigInt(bottom) === BigInt(top) * BigInt(10) ** BigInt(places.length);
  return { value: right ? expected : (negative ? "-" : "") + decimal, right };
}

/** Solve prompts store a fraction key in a labelled variable box and accept any exact written value. */
function matchFractionSolution(text: string, expected: string, variable: string): Matched | null {
  const value = text.trim().replace(new RegExp(`^${variable}\\s*=\\s*`), "");
  return matchExactDecimal(value, expected) ?? matchSignedFraction(value, expected);
}

function matchCoordinate(text: string, expected: string): Matched | null {
  const integer = signedValue(text);
  if (integer !== null) return { value: integer, right: integer === expected };
  const decimal = matchExactDecimal(text, expected);
  if (decimal) return decimal;
  const value = rationalCoordinate(text);
  if (value === null) return null;
  const fraction = matchSignedFraction(text, expected);
  return fraction && { ...fraction, value };
}

function matchSolutionPair(text: string, part: AnswerPart): Matched | null {
  const written = coordinatesIn(text), key = coordinatesIn(part.value);
  if (!written || !key) return null;
  const x = matchCoordinate(written[0], key[0]), y = matchCoordinate(written[1], key[1]);
  if (!x || !y) return null;
  const right = x.right && y.right;
  return { value: `(${x.value}, ${y.value})`, right, note: right ? x.note ?? y.note : undefined };
}

/** A square followed by both opposite whole-number roots, in either order or with ±. */
function squareAndRootsValue(text: string): string | null {
  const written = /^(\d{1,9})\s*(?:[,;]|\band\b)\s*(.+)$/.exec(text.trim());
  if (!written) return null;
  const roots = quadraticSolutions(written[2]);
  if (!roots) return null;
  const pair = /^-([1-9]\d*), ([1-9]\d*)$/.exec(roots.value);
  if (!pair || pair[1] !== pair[2] || roots.reduce) return null;
  return `${Number(written[1])}, ±${pair[2]}`;
}

function exactWrittenRule(name: string, canonical: (v: string) => string | null): AnswerRule {
  return { name, unit: false, region: "box", reading: "text", isValue: value => canonical(value) === value,
    acceptedForms: part => [part.value], match: (text, part) => exactly(canonical(text), part) };
}

function radicalRule(simplestRequired: boolean): AnswerRule {
  return { name: "simplest square root", unit: false, region: "box", reading: "text", isValue: validRadical,
    acceptedForms: part => [part.value], match: (text, part) => matchRadical(text, part.value, simplestRequired) };
}


function matchQuantity(text: string, part: AnswerPart): Matched | null {
  const unit = part.unit ?? "";
  if (!part.fractionQuantity && !part.decimalQuantity) return exactly(whole(exactAmount(text, unit)), part);
  const trimmed = text.trim();
  const bare = unit && trimmed.toLowerCase().endsWith(unit.toLowerCase())
    ? trimmed.slice(0, -unit.length)
    : trimmed;
  if (part.decimalQuantity) return exactly(decimalValue(bare.trim()), part);
  return matchSignedFraction(bare, part.value);
}

const solutionKind = (text: string): string | null => SOLUTION_KINDS.find(label => label === text.trim()) ?? null;

/** The print and marking rules for every answer shape that a v2 snapshot can use. */
export const ANSWER_RULES = {
  "whole-number": {
    isValue: (v) => WHOLE.test(v), name: "whole-number", unit: false, region: "box", reading: "number",
    acceptedForms: (part) => (part.name === "remainder" ? remainderForms(part.value) : [part.value]),
    match: (text, part) => exactly(whole(exactNumber(part.name === "remainder" ? text.replace(REMAINDER_SIGN, "") : text, true)), part),
  },
  digit: {
    isValue: (v) => DIGIT.test(v), name: "digit", unit: false, region: "box", reading: "number",
    acceptedForms: (part) => [part.value],
    match: (text, part) => {
      const value = exactNumber(text, true);
      return exactly(value !== null && value <= 9 ? String(value) : null, part);
    },
  },
  quantity: {
    isValue: (v) => WHOLE.test(v), name: "whole-number", unit: true, region: "box", reading: "text",
    acceptedForms: (part) => [part.value, `${part.value} ${part.unit}`],
    match: matchQuantity,
  },
  fraction: {
    isValue: value => value.startsWith("-") ? value !== "-0" && isSimplest(value.slice(1)) : isSimplest(value),
    name: "fraction in its simplest form", unit: false, region: "box", reading: "text",
    acceptedForms: (part) => [part.value],
    match(text, part) {
      if (SYSTEM_VARIABLE_NAME.test(part.name)) return matchFractionSolution(text, part.value, part.name);
      return part.value.startsWith("-") ? matchSignedFraction(text, part.value) : matchSimplest(text, part.value);
    },
  },
  "place-name": {
    name: "decimal place name", unit: false, region: "box", reading: "text",
    isValue: (value) => ["tenths", "hundredths", "thousandths"].includes(value),
    acceptedForms: (part) => [part.value],
    match(text, part) {
      const name = text.toLowerCase();
      return exactly(this.isValue(name) ? name : null, part);
    },
  },
  decimal: {
    isValue: (value) => decimalValue(value) === value && exactNumber(value, false) !== null, name: "exact decimal", unit: false, region: "box", reading: "text",
    acceptedForms: (part) => [part.value],
    match: (text, part) => exactly(decimalValue(text), part),
  },
  "improper-fraction": {
    isValue: isImproper, name: "improper fraction in lowest terms", unit: false, region: "box", reading: "text",
    acceptedForms: (part) => [part.value],
    match: matchImproper,
  },
  "simplified-expression": {
    isValue: validExpression, name: "collected polynomial", unit: false, region: "box", reading: "text",
    acceptedForms: part => expressionForms(part.value),
    match: (text, part) => matchExpression(part.name === "x" ? text.replace(/^\s*x\s*=\s*/, "") : text, part.value),
  },
  "linear-model": {
    isValue: isLinearModel, name: "linear model equation", unit: false, region: "box", reading: "text",
    acceptedForms: part => [part.value],
    match(text, part): Matched | null {
      const right = matchLinearModel(text, part.value);
      return right === null ? null : { value: text.trim(), right };
    },
  },
  "complex-number": exactWrittenRule("complex number", complexValue),
  "quadratic-solutions": {
    name: "set of quadratic roots", unit: false, region: "box", reading: "text",
    isValue: value => (quadraticSolutions(value) ?? quadraticSurdAnswer(value))?.value === value,
    acceptedForms: part => [part.value],
    match(text, part) {
      const roots = part.value.includes("√") ? quadraticSurdAnswer(text) : quadraticSolutions(text);
      if (!roots) return null;
      const right = roots.value === part.value;
      return { value: roots.value, right, ...(right && roots.reduce && { note: "reduce" as const }) };
    },
  },
  "square-and-roots": exactWrittenRule("square and both roots", squareAndRootsValue),
  "linear-inequality": {
    ...exactWrittenRule("linear inequality", inequalityValue),
    match(text, part) {
      const matched = exactly(inequalityValue(text), part);
      const note = matched?.right ? inequalityNote(text, part.value) : null;
      return matched && note ? { ...matched, note } : matched;
    },
  },
  radical: radicalRule(false),
  "simplest-radical": radicalRule(true),
  "solution-kind": {
    isValue: value => solutionKind(value) === value, name: "quadratic solution kind", unit: false, region: "choice", reading: "choice",
    acceptedForms: part => [part.value],
    match: (text, part) => exactly(solutionKind(text), part),
  },
  "solution-pair": {
    isValue: v => solutionPair(v) === v, name: "ordered number pair", unit: false, region: "box", reading: "text",
    acceptedForms: part => {
      const [x, y] = part.value.slice(1, -1).split(", ");
      return [part.value, `x = ${x}, y = ${y}`, `y = ${y}, x = ${x}`];
    },
    match: matchSolutionPair,
  },
  "signed-number": {
    isValue: (v) => SIGNED.test(v) && Number.isSafeInteger(Number(v)), name: "whole number with or without a minus sign", unit: false, region: "box", reading: "text",
    acceptedForms: (part) => part.name === "x" ? [part.value, `x = ${part.value}`] : [part.value],
    match: (text, part) => exactly(signedValue(part.name === "x" ? text.trim().replace(/^x\s*=\s*/, "") : text), part),
  },
} satisfies Record<AnswerKind, AnswerRule>;

export function registeredAnswerKind(kind: unknown): kind is AnswerKind {
  return typeof kind === "string" && Object.hasOwn(ANSWER_RULES, kind);
}

const SYSTEM_VARIABLE_NAME = /^[abmnpqwxyz]$/;
const PART_NAME = /^(answer|discriminant|solution-kind|quotient|remainder|blank-[1-9][0-9]?|thousands|hundreds|tens|ones)$/;
const PLACES = ["thousands", "hundreds", "tens", "ones"];

/**
 * Whether the names of an answer's parts come in their one canonical order: "answer" alone; "quotient", then "remainder";
 * "blank-1", "blank-2" and so on with none left out; or the places of a number from the highest to "ones" with none left out.
 */
export function canonicalPartOrder(names: readonly string[]): boolean {
  const line = names.join();
  if (line === "discriminant,solution-kind" || line === "blank-1,x" || line === "x" || line === "answer" || line === "quotient,remainder") return true;
  if (names.length === 2 && SYSTEM_VARIABLE_PAIRS.some(pair => pair.split("").join() === line)) return true;
  if (names.length > 2 && line === ["x", "y", "z", "w"].slice(0, names.length).join()) return true;
  if (names.length > 0 && names.every((name, i) => name === `blank-${i + 1}`)) return true;
  return names.length > 0 && names.length <= PLACES.length && line === PLACES.slice(PLACES.length - names.length).join();
}

export function answerPartProblem(part: unknown, kind: AnswerKind): string | null {
  if (!part || typeof part !== "object") return "has a part that is not a name, a kind and a value";
  const keys = Object.keys(part).sort().join();
  const { name, kind: partKind, value, unit, fractionQuantity, decimalQuantity } = part as Partial<AnswerPart>;
  const fractional = kind === "quantity" && fractionQuantity === true && keys === "fractionQuantity,kind,name,unit,value";
  const decimal = kind === "quantity" && decimalQuantity === true && keys === "decimalQuantity,kind,name,unit,value";
  if (!fractional && !decimal && keys !== "kind,name,value" && keys !== "kind,name,unit,value") return "has a part that is not a name, a kind and a value";
  if (typeof name !== "string" || (!PART_NAME.test(name) && !SYSTEM_VARIABLE_NAME.test(name))) return `has a part with the name ${JSON.stringify(name)}, which is not known`;
  if (!registeredAnswerKind(kind) || partKind !== kind) return `has a part of the kind ${JSON.stringify(partKind)}, which is not "${kind}"`;
  const rule = fractional ? ANSWER_RULES.fraction : decimal ? ANSWER_RULES.decimal : ANSWER_RULES[kind];
  if (typeof value !== "string" || !rule.isValue(value)) {
    return `has a wrong value: the part "${name}" has the value ${JSON.stringify(value)}, which is no ${rule.name}`;
  }
  const takesUnit = ANSWER_RULES[kind].unit;
  if (Object.hasOwn(part, "unit") !== takesUnit) return `the part "${name}" of the kind "${kind}" ${takesUnit ? "has no unit" : "has a unit"}`;
  if (takesUnit && (typeof unit !== "string" || !unit || unit.trim() !== unit || !isPrintable(unit))) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which cannot be printed`;
  // A digit in a unit could join the number that a child writes before it.
  if (takesUnit && /[0-9]/.test(unit!)) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which holds a digit`;
  return null;
}

export function storedAnswerValue(parts: readonly AnswerPart[]): string {
  return parts.length === 1 ? parts[0].value : answerLine({ parts: parts.map(p => ({ ...p, kind: "whole-number" })) });
}

export function acceptedAnswerForms(parts: readonly AnswerPart[]): string[] {
  return parts.length === 1 ? ANSWER_RULES[parts[0].kind].acceptedForms(parts[0]) : [storedAnswerValue(parts)];
}

/**
 * What a child wrote in one answer area, read against its key: the value as read, right or wrong, and for a right answer
 * in another form than the key, the note that says what to change. Null when a person must decide.
 */
export function matchAnswer(text: string, part: AnswerPart): { value: string; result: "right" | "wrong"; note?: AnswerNote } | null {
  const found = ANSWER_RULES[part.kind].match(text, part);
  if (found === null) return null;
  return { value: found.value, result: found.right ? "right" : "wrong", ...(found.note && { note: found.note }) };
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
