import { readComparedQuantity } from "./themes/composed-story";
import { canonicalVertexForm } from "./shapes/complete-square-vertex";
import { readAffineStoryEquation } from "./themes/affine-story";
import { terminatingDecimal } from "./shapes/rational-expression";
import { readLevel9Quadratic, readLevel9Root } from "./level-9-roots";
import { level9Range, readLevel9Line, wholeNumberSet } from "./level-9-linear";
import { matchProofEquation, matchProofExpression, validProofEquation, validProofOptions, validProofReason } from "./proof-answers";
import { SOLUTION_KINDS } from "./discriminant";
import { validExpression, matchExpression, expressionForms, matchPolynomial, validPolynomial } from "./polynomial-answer";
import { quadraticSurdAnswer } from "./quadratic-surd-answer";
import { complexValue, quadraticSolutions, inequalityValue, inequalityNote, validRadical, matchRadical } from "./advanced-answers";
import { ANSWER_KINDS, SYSTEM_VARIABLE_PAIRS, isMixedAnswerProfile, answerLine, exactAmount, exactNumber, greatestCommonDivisor, isPrintable, writtenFraction, type AnswerKind, type AnswerPartKind, type AnswerProfile, type AnswerPart, type WrittenFraction } from "./contract";

const WHOLE = /^(0|[1-9][0-9]*)$/;
function decimalValue(text: string): string | null {
  if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(text)) return null;
  const [integer, fraction = ""] = text.split(".");
  const whole = integer.replace(/^0+/, "") || "0";
  const places = fraction.replace(/0+$/, "");
  return places ? `${whole}.${places}` : whole;
}

const DIGIT = /^[0-9]$/;

const whole = (value: number | null): string | null => (value === null ? null : String(value));
const REMAINDER_SIGN = /^[Rr] ?/;
const remainderForms = (value: string): string[] => [value, `R${value}`, `R ${value}`, `r${value}`, `r ${value}`];

export type AnswerNote = "reduce" | "mixed" | "whole" | "simplify" | "rationalize" | "slope-intercept";
interface Matched { value: string; right: boolean; note?: AnswerNote }

interface AnswerRule {
  isValue(value: string): boolean;
  name: string;
  unit: boolean;
  region: "box" | "choice";
  reading: "number" | "text" | "choice";
  acceptedForms(part: AnswerPart): string[];
  match(text: string, part: AnswerPart): Matched | null;
}

const exactly = (value: string | null, part: AnswerPart): Matched | null => (value === null ? null : { value, right: value === part.value });

const isLowest = (top: number, bottom: number) => greatestCommonDivisor(top, bottom) === 1;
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

function matchSimplest(text: string, expected: string): Matched | null {
  const written = writtenFraction(text), key = writtenFraction(expected);
  if (!written || !key) return null;
  if (!sameValue(written.value, key.value)) return { value: written.text, right: false };
  if (written.text === expected) return { value: written.text, right: true };
  const fraction = written.fraction!;
  const note: AnswerNote = key.fraction === null ? "whole" : fraction.top >= fraction.bottom ? "mixed" : "reduce";
  return { value: written.text, right: true, note };
}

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

function matchImproper(text: string, part: AnswerPart): Matched | null {
  const written = writtenFraction(text), key = writtenFraction(part.value);
  if (!written || !key) return null;
  if (written.fraction === null || written.whole !== null || !sameValue(written.value, key.value)) return { value: written.text, right: false };
  return written.text === part.value ? { value: written.text, right: true } : { value: written.text, right: true, note: "reduce" };
}

const SIGNED = /^(0|-?[1-9]\d*)$/;
function signedValue(text: string): string | null {
  let written = text.trim().replace(/[−–]/g, "-");
  const bracketed = /^\((.*)\)$/.exec(written);
  if (bracketed) written = bracketed[1].trim();
  written = written.replace(/^([+-]) +/, "$1");
  if (!/^[+-]?\d/.test(written) || written.includes(".")) return null;
  const value = exactNumber(written, false);
  return value === null ? null : String(value === 0 ? 0 : value);
}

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
  // External (IEEE 754): compare decimals and fractions as exact BigInt rationals to avoid floating-point precision drift.
  const right = negative === keyNegative &&
    BigInt(whole + places) * BigInt(bottom) === BigInt(top) * BigInt(10) ** BigInt(places.length);
  return { value: right ? expected : (negative ? "-" : "") + decimal, right };
}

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


function exactRootRule(name: string, read: typeof readLevel9Root, requireFinished: boolean): AnswerRule {
  return {
    ...exactWrittenRule(name, text => read(text)?.value ?? null),
    isValue: text => read(text)?.finished === true,
    match(text, part) {
      const actual = read(text), key = read(part.value);
      if (!actual || !key) return null;
      const right = actual.value === key.value && (!requireFinished || actual.finished);
      const note = actual.irrationalDenominator ? "rationalize" : "simplify";
      return { value: actual.value, right, ...(right && !actual.finished && { note }) };
    },
  };
}

function matchQuantity(text: string, part: AnswerPart): Matched | null {
  const unit = part.unit ?? "";
  if (!part.fractionQuantity && !part.decimalQuantity && !part.quantityFormat) return exactly(whole(exactAmount(text, unit)), part);
  const trimmed = text.trim();
  const bare = unit && trimmed.toLowerCase().endsWith(unit.toLowerCase())
    ? trimmed.slice(0, -unit.length)
    : trimmed;
  if (part.quantityFormat === "ordered-coordinates") {
    const source = bare.trim();
    return matchSolutionPair(source.startsWith("(") ? source : `(${source})`, part);
  }
  if (part.quantityFormat === "compared-quantity") {
    const heightComparison = unit && trimmed.toLowerCase().includes(` ${unit.toLowerCase()} `)
      ? trimmed.replace(` ${unit} `, " ") : bare;
    return exactly(readComparedQuantity(heightComparison), part);
  }
  if (part.quantityFormat === "collected-polynomial") return matchPolynomial(bare, part.value);
  if (part.quantityFormat === "finished-root") return exactRootRule("simplest rationalized root", readLevel9Root, true).match(bare, part);
  if (part.quantityFormat === "affine-rule") return exactly(readAffineStoryEquation(bare), part);
  if (part.quantityFormat === "exact-range") return exactly(level9Range(bare), part);
  if (part.quantityFormat === "whole-number-set") {
    const list = wholeNumberSet(bare);
    return list && { value: list.value, right: list.unique && list.value === part.value };
  }
  if (part.decimalQuantity) return exactly(decimalValue(bare.trim()), part);
  const fraction = matchSimplest(bare, part.value);
  if (fraction || !part.decimalEquivalent) return fraction;
  const actual = decimalValue(bare.trim());
  const expected = writtenFraction(part.value);
  return actual !== null && expected ? { value: actual, right: actual === terminatingDecimal(expected.value) } : null;
}

const solutionKind = (text: string): string | null => SOLUTION_KINDS.find(label => label === text.trim()) ?? null;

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
    acceptedForms(part) {
      const forms = [part.value, `${part.value} ${part.unit}`];
      const fraction = part.decimalEquivalent ? writtenFraction(part.value) : null;
      if (!fraction) return forms;
      const decimal = terminatingDecimal(fraction.value);
      const { top, bottom } = fraction.value;
      const equivalents = [...new Set([bottom > 1 ? `${top}/${bottom}` : part.value, decimal].filter((value): value is string => value !== null && value !== part.value))];
      return [...forms, ...equivalents.flatMap(value => [value, `${value} ${part.unit}`])];
    },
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
  "root-value": exactRootRule("exact root value", readLevel9Root, false),
  "finished-root": exactRootRule("simplest rationalized root", readLevel9Root, true),
  "finished-quadratic-root-set": exactRootRule("set of simplest rationalized quadratic roots", readLevel9Quadratic, true),
  "quadratic-root-set": exactRootRule("set of exact quadratic roots", readLevel9Quadratic, false),
  "yes-no": exactWrittenRule("yes or no", text => /^(yes|no)$/i.test(text.trim()) ? text.trim().toLowerCase() : null),
  "vertex-equation": exactWrittenRule("vertex form", canonicalVertexForm),
  "exact-range": exactWrittenRule("exact inequality range", level9Range),
  "line-equation": {
    ...exactWrittenRule("line equation", value => readLevel9Line(value)?.value ?? null),
    match(text, part) {
      const line = readLevel9Line(text);
      if (!line) return null;
      const right = line.value === part.value && (line.standard || line.value.startsWith("y="));
      return { value: line.value, right, ...(right && !line.standard && { note: "slope-intercept" as const }) };
    },
  },
  "ordered-coordinates": {
    ...exactWrittenRule("ordered coordinate pair", solutionPair),
    isValue: value => value.startsWith("(") && solutionPair(value) === value,
    match: (text, part) => text.trim().startsWith("(") ? matchSolutionPair(text, part) : null,
  },
  "whole-number-set": {
    ...exactWrittenRule("set of whole numbers", text => {
      const list = wholeNumberSet(text);
      return list?.unique ? list.value : null;
    }),
    match(text, part) {
      const list = wholeNumberSet(text);
      return list && { value: list.value, right: list.unique && list.value === part.value };
    },
  },
  "proof-expression": {
    ...exactWrittenRule("finished proof expression", text => validExpression(text) ? text : null),
    match: (text, part) => matchProofExpression(text, part.value),
  },
  "proof-equation": {
    ...exactWrittenRule("finished proof equation", text => validProofEquation(text) ? text : null),
    match: (text, part) => matchProofEquation(text, part.value),
  },
  "proof-reason": {
    isValue: validProofReason, name: "proof option ID", unit: false, region: "choice", reading: "choice",
    acceptedForms: part => [part.value],
    match: (text, part) => exactly(part.options?.some(option => option.id === text) ? text : null, part),
  },
} satisfies Record<AnswerPartKind, AnswerRule>;

export function registeredAnswerKind(kind: unknown): kind is AnswerKind {
  return (ANSWER_KINDS as readonly unknown[]).includes(kind);
}

export function registeredAnswerProfile(kind: unknown): kind is AnswerProfile {
  return isMixedAnswerProfile(kind) || (typeof kind === "string" && Object.hasOwn(ANSWER_RULES, kind));
}

const SYSTEM_VARIABLE_NAME = /^[abmnpqwxyz]$/;
const PART_NAME = /^(answer|discriminant|solution-kind|quotient|remainder|blank-[1-9][0-9]?|thousands|hundreds|tens|ones)$/;
const PLACES = ["thousands", "hundreds", "tens", "ones"];

export function canonicalPartOrder(names: readonly string[]): boolean {
  const line = names.join();
  if (line === "discriminant,solution-kind" || line === "x" || line === "answer" || line === "quotient,remainder") return true;
  if (names.length === 2 && SYSTEM_VARIABLE_PAIRS.some(pair => pair.split("").join() === line)) return true;
  if (names.length > 2 && line === ["x", "y", "z", "w"].slice(0, names.length).join()) return true;
  if (names.length > 0 && names.every((name, i) => name === `blank-${i + 1}`)) return true;
  return names.length > 0 && names.length <= PLACES.length && line === PLACES.slice(PLACES.length - names.length).join();
}

export function answerPartProblem(part: unknown, kind: AnswerPartKind): string | null {
  if (!part || typeof part !== "object") return "has a part that is not a name, a kind and a value";
  const keys = Object.keys(part).sort().join();
  const { name, kind: partKind, value, unit, fractionQuantity, decimalQuantity, decimalEquivalent, quantityFormat, options } = part as Partial<AnswerPart>;
  const fractional = kind === "quantity" && fractionQuantity === true &&
    (keys === "fractionQuantity,kind,name,unit,value" ||
      (decimalEquivalent === true && keys === "decimalEquivalent,fractionQuantity,kind,name,unit,value"));
  const decimal = kind === "quantity" && decimalQuantity === true && keys === "decimalQuantity,kind,name,unit,value";
  const formatted = kind === "quantity" && keys === "kind,name,quantityFormat,unit,value" &&
    (quantityFormat === "exact-range" || quantityFormat === "whole-number-set" || quantityFormat === "affine-rule" || quantityFormat === "finished-root" || quantityFormat === "ordered-coordinates" ||
      quantityFormat === "compared-quantity" || quantityFormat === "collected-polynomial");
  const proofReason = kind === "proof-reason" && keys === "kind,name,options,value" &&
    typeof value === "string" && validProofOptions(options, value);
  if (kind === "proof-reason" && !proofReason) return "has no matching printed proof options";
  if (!proofReason && !fractional && !decimal && !formatted && keys !== "kind,name,value" && keys !== "kind,name,unit,value") return "has a part that is not a name, a kind and a value";
  if (typeof name !== "string" || (!PART_NAME.test(name) && !SYSTEM_VARIABLE_NAME.test(name))) return `has a part with the name ${JSON.stringify(name)}, which is not known`;
  if (!Object.hasOwn(ANSWER_RULES, kind) || partKind !== kind) return `has a part of the kind ${JSON.stringify(partKind)}, which is not "${kind}"`;
  const affine = formatted && quantityFormat === "affine-rule";
  const custom = quantityFormat === "compared-quantity" ? { name: "comparison with a difference", isValue: (input: string) => readComparedQuantity(input) === input }
    : quantityFormat === "collected-polynomial" ? { name: "collected polynomial", isValue: validPolynomial } : null;
  const rule = formatted && custom ? custom : affine ? { name: "affine story equation", isValue: (input: string) => readAffineStoryEquation(input) === input }
    : formatted && quantityFormat !== "affine-rule" && quantityFormat !== "compared-quantity" && quantityFormat !== "collected-polynomial" ? ANSWER_RULES[quantityFormat] : fractional ? ANSWER_RULES.fraction : decimal ? ANSWER_RULES.decimal : ANSWER_RULES[kind];
  if (typeof value !== "string" || !rule.isValue(value) || fractional && value.startsWith("-")) {
    return `has a wrong value: the part "${name}" has the value ${JSON.stringify(value)}, which is no ${rule.name}`;
  }
  const takesUnit = ANSWER_RULES[kind].unit;
  if (Object.hasOwn(part, "unit") !== takesUnit) return `the part "${name}" of the kind "${kind}" ${takesUnit ? "has no unit" : "has a unit"}`;
  if (takesUnit && (typeof unit !== "string" || !unit || unit.trim() !== unit || !isPrintable(unit))) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which cannot be printed`;
  if (takesUnit && /[0-9]/.test(unit!)) return `the part "${name}" has the unit ${JSON.stringify(unit)}, which holds a digit`;
  return null;
}

export function storedAnswerValue(parts: readonly AnswerPart[]): string {
  return parts.length === 1 ? parts[0].value : answerLine({ parts: parts.map(p => ({ ...p, kind: "whole-number" })) });
}

export function acceptedAnswerForms(parts: readonly AnswerPart[]): string[] {
  return parts.length === 1 ? ANSWER_RULES[parts[0].kind].acceptedForms(parts[0]) : [storedAnswerValue(parts)];
}

export function matchAnswer(text: string, part: AnswerPart): { value: string; result: "right" | "wrong"; note?: AnswerNote } | null {
  const found: Matched | null = ANSWER_RULES[part.kind].match(text, part);
  if (found === null) return null;
  return { value: found.value, result: found.right ? "right" : "wrong", ...(found.note && { note: found.note }) };
}

export type PartResult = "right" | "wrong" | "blank" | null;

export function itemResult(parts: readonly AnswerPart[], results: readonly PartResult[]): PartResult {
  if (results.length !== parts.length) return null;
  const quotient = parts.findIndex((p) => p.name === "quotient");
  const own = results.map((r, i) => (parts[i].name === "remainder" && parts[i].value === "0" && r === "blank" && quotient >= 0 ? results[quotient] : r));
  if (own.some((r) => r === null)) return null;
  if (own.some((r) => r === "wrong")) return "wrong";
  if (own.every((r) => r === "right")) return "right";
  return own.every((r) => r === "blank") ? "blank" : null;
}
