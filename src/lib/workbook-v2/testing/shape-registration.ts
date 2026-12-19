import fc from "fast-check";
import type { TemplateLibrary } from "../bank/snapshot";
import type { Answer, Step, StepMark } from "../contract";
import { registeredShapes, shapeAtVersion, shapeVersionKey, type ShapeLibrary } from "../shapes";
import type { Range } from "../shapes/shape";

export type Rows = readonly string[];
export type Limits = Readonly<Record<string, unknown>>;

export interface Printed {
  answer: Answer;
  features: Readonly<Record<string, unknown>>;
  widths: Readonly<Record<string, number>>;
  steps: readonly Step[];
}

export interface LimitRule {
  values: fc.Arbitrary<unknown>;
  allows(feature: unknown, limit: unknown): boolean;
  widen(one: unknown, other: unknown): unknown;
  bad: readonly unknown[];
  printsOnly?: true;
}

export const wholeAnswer = (value: string): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value }] });

const tenOutside = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function rangeLimit(min: number, max: number): LimitRule {
  const number = fc.integer({ min, max });
  const toRange = ([x, y]: [number, number]): unknown => ({ min: Math.min(x, y), max: Math.max(x, y) });
  const toPair = (range: unknown): [number, number] => {
    const { min: low, max: high, ...more } = range as Range;
    if (!(low <= high) || Object.keys(more).length > 0) throw new Error("not a range");
    return [low, high];
  };
  return {
    values: fc.tuple(number, number).map(toRange, toPair),
    allows: (feature, limit) => typeof feature === "number" && feature >= (limit as Range).min && feature <= (limit as Range).max,
    widen: (one, other) => ({ min: Math.min((one as Range).min, (other as Range).min), max: Math.max((one as Range).max, (other as Range).max) }),
    bad: [
      undefined, null, "wide", [], { min }, { max }, { min, max, more: 1 }, { min: String(min), max }, { min, max: null }, { min: min + 0.5, max },
      ...(min < max ? [{ min: max, max: min }] : []), ...tenOutside.flatMap((n) => [{ min: min - n, max }, { min, max: max + n }]),
    ],
  };
}

export const neverLimit = (): LimitRule => ({
  values: fc.constantFrom("never", "allowed"),
  allows: (feature, limit) => feature === false || (feature === true && limit === "allowed"),
  widen: (one, other) => (one === "allowed" ? one : other),
  bad: [undefined, null, true, "", "sometimes", "Never", "allowed ", ["never"]],
});

export const onlyLimit = (): LimitRule => ({
  values: fc.constantFrom("never", "allowed", "only"),
  allows: (feature, limit) => typeof feature === "boolean" && (limit === "allowed" || limit === (feature ? "only" : "never")),
  widen: (one, other) => (one === other ? one : "allowed"),
  bad: [undefined, null, true, "", "sometimes", "Only", "only ", ["only"]],
});

export function setLimit(min: number, max: number): LimitRule {
  const all = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return {
    values: fc.subarray(all, { minLength: 1 }),
    allows: (feature, limit) => (limit as number[]).includes(feature as number),
    widen: (one, other) => all.filter((n) => [...(one as number[]), ...(other as number[])].includes(n)),
    bad: [undefined, null, "wide", [], { min, max }, [String(min)], [min + 0.5], [min, min], [max, min], [min - 1], [min, max + 1], [null], [min, [max]]],
  };
}

export const choiceLimit = (words: readonly string[], all: string): LimitRule => ({
  values: fc.constantFrom(...words, all),
  allows: (feature, limit) => typeof feature === "string" && words.includes(feature) && (limit === all || limit === feature),
  widen: (one, other) => (one === other ? one : all),
  bad: [undefined, null, true, "", "other", `${all} `, all.toUpperCase(), [all]],
});

export const orderLimit = (): LimitRule => ({ ...choiceLimit(["up", "down"], "mixed"), allows: () => true, printsOnly: true });

export const oftenWide = (rule: LimitRule, widest: unknown): LimitRule =>
  ({ ...rule, values: fc.oneof({ weight: 3, arbitrary: fc.constant(widest) }, { weight: 1, arbitrary: rule.values }) });

export interface LargeSpace {
  count(limits: Limits): number;
  easiest(limits: Limits): Rows;
  hardest(limits: Limits): Rows;
  widest(limits: Limits): Rows;
  listed?: readonly Rows[];
}

const MARK_LETTERS: Readonly<Record<string, StepMark["mark"]>> = { w: "write", c: "carry", x: "cross-out", b: "borrow", q: "quotient", p: "product", r: "rest", d: "bring-down" };

export function step(text: string, marks = ""): Step {
  return { text, marks: marks.split(" ").filter((m) => m !== "").map((m): StepMark => {
    const [, letter, digit, at, row] = /^(?:(?=[wcxbq]\d+@\d+$)|(?=[prd]\d+@\d+#))([wcxbqprd])(\d+)@(\d+)(?:#(\d+))?$/.exec(m) ?? [];
    if (letter === undefined) throw new Error(`"${m}" is no mark of a step`);
    const [mark, place] = [MARK_LETTERS[letter], Number(at)];
    if (mark === "write" || mark === "carry") return { mark, place, digit };
    if (mark === "cross-out" || mark === "borrow") return { mark, row: "top", place, digit };
    return { mark, row: Number(row ?? 0), place, digit };
  }) };
}

export interface ShapeRegistration {
  id: string;
  version?: number;
  working: "columns" | "division" | "lines" | "places" | "fractions" | "signed-expressions" | "place-name" | "polynomial" | "collect-terms" | "polynomial-products" | "polynomial-identities" | "common-bracket" | "polynomial-substitution-factors" | "integer-quadratic-factors" | "root" | "radical" | "inequality" | "complex" | "line-equation" | "point-slope" | "rationalize" | "paired-roots" | "quadratic-surd-formula" | "pythagoras" | "intersection" | "radical-arithmetic" | "quadratic-factor" | "common-base" | "polynomial-quotients" | "log-domain" | "log-power" | "polynomial-derivative" | "monomial-products" | "monomial-powers" | "monomial-distribution" | "monomial-division" | "literal-equations" | "fraction-equations" | "common-monomial-factor" | "quadratic-surd-square" | "labelled-fields" | "story-system" | "system-elimination" | "algebra-columns" | "factoring-scaffold" | "extended-common-bracket";
  limits: Readonly<Record<string, LimitRule>>;
  templates?: TemplateLibrary;
  read(rows: Rows): Printed | null;
  samePrintedRows?(expected: Rows, actual: Rows): boolean;
  ordered?: {
    asked(limits: Limits): boolean;
    next(rows: Rows, limits: Limits): Rows | null;
    lengths?(count: number, limits: Limits): readonly number[];
    capacity?(limits: Limits): number;
  };
  swapped?(rows: Rows): Rows | null;
  swapChangesAnswer?: true;
  space: readonly Rows[] | LargeSpace;
  cases: readonly { name: string; limits: Limits }[];
  smallSpaces: readonly { name: string; limits: Limits; questions: readonly Rows[] }[];
  witnesses: readonly { limit: string; limits: Limits; inside: Rows; outside: Rows }[];
  harder: readonly { name: string; easier: Rows; harder: Rows }[];
  examples: readonly { name: string; rows: Rows; answer: Answer; steps: readonly Step[] }[];
  refusedLimits: readonly { name: string; raw: unknown; problem: string }[];
  refusedRows: readonly { name: string; rows: Rows }[];
}

export function hasFeatures(registration: ShapeRegistration, features: Printed["features"], limits: Limits): boolean {
  for (const name in registration.limits) if (!registration.limits[name].allows(features[name], limits[name])) return false;
  return true;
}
export const isInside = (registration: ShapeRegistration, printed: Printed, limits: Limits): boolean => hasFeatures(registration, printed.features, limits);

export const hasNames = (object: object, names: readonly string[]): boolean => Object.keys(object).length === names.length && names.every((name) => Object.hasOwn(object, name));

export function printedProblem({ limits }: ShapeRegistration, { features, widths }: Printed, widthNames: readonly string[]): string | null {
  const names = Object.keys(limits);
  if (!hasNames(features, names)) return `says the features ${Object.keys(features).join(", ")} and the limits are ${names.join(", ")}`;
  if (widthNames.length === 0) return "says no width";
  return hasNames(widths, widthNames) ? null : `says the widths ${Object.keys(widths).join(", ")} and for other questions ${widthNames.join(", ")}`;
}

const LISTS = ["cases", "smallSpaces", "witnesses", "harder", "examples", "refusedLimits", "refusedRows"] as const;

function listProblems(registration: ShapeRegistration): string[] {
  const names = Object.keys(registration.limits);
  const found: string[] = [...LISTS.filter((list) => registration[list].length === 0), ...(names.length === 0 ? ["limits"] : [])].map((list) => `${list} must not be empty`);
  if (names.some((n) => registration.limits[n].printsOnly) && !registration.ordered) found.push("a limit that only says how a row prints needs the order of a row");
  if (Array.isArray(registration.space) && registration.space.length === 0) found.push("space must not be empty");
  for (const name of names.filter((n) => !registration.limits[n].printsOnly && !registration.witnesses.some((w) => w.limit === n))) found.push(`the limit "${name}" has no witness`);
  for (const name of names.filter((n) => registration.limits[n].bad.length === 0)) found.push(`the limit "${name}" has no bad value`);
  for (const { name, questions } of registration.smallSpaces) if (questions.length === 0) found.push(`the list of "${name}" must not be empty`);
  for (const { name, limits } of [...registration.cases, ...registration.smallSpaces, ...registration.witnesses.map((w) => ({ ...w, name: w.limit }))]) {
    if (!hasNames(limits, names)) found.push(`the limits of "${name}" must be ${names.join(", ")}`);
  }
  return found;
}

export const registeredShape = (shapes: ShapeLibrary, { id, version }: ShapeRegistration) =>
  version === undefined ? shapes.get(id) : shapeAtVersion(shapes, id, version);

export function registryProblems(shapes: ShapeLibrary, registrations: readonly ShapeRegistration[]): string[] {
  const ids = registrations.map((r) => r.version === undefined ? r.id : shapeVersionKey(r.id, r.version));
  const available = registeredShapes(shapes).map(shape => shapes.get(shape.id) === shape ? shape.id : shapeVersionKey(shape.id, shape.version));
  return [
    ...available.filter((id) => !ids.includes(id)).map((id) => `[${id}] registration: the shape is in SHAPES and has no registration`),
    ...ids.filter((id) => !available.includes(id)).map((id) => `[${id}] registration: there is no such shape in SHAPES`),
    ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `[${id}] registration: the shape is registered more than once`),
    ...registrations.flatMap((r) => listProblems(r).map((problem) => `[${r.id}] registration: ${problem}`)),
  ];
}
