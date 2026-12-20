import type { Answer, AnswerKind, Face, Step } from "../contract";
import { isRecord } from "../fields";
export { isRecord, wholeFields } from "../fields";
import { canonicalJson } from "../hash";

export interface Item<Q> { question: Q; answer: Answer }

export const wholeNumber = (value: number | string): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(value) }] });

export interface Swapped<Q> { question: Q; inLimits: boolean }

export interface ShapeSpace<Q> {
  count: number;
  at(index: number, seed: string): Item<Q>;
  containsIdentity?(identity: unknown): boolean;
}

export interface Shape<L = unknown, Q = unknown> {
  id: string;
  version: number;
  answerKind: AnswerKind;
  readLimits(raw: unknown): { ok: true; limits: L } | { ok: false; problem: string };
  generate(limits: L, seed: string): Item<Q>;
  answer(question: Q): Answer;
  solveAgain(rows: readonly string[]): Item<Q> | null;
  steps(question: Q): Step[];
  workedSteps?(question: Q, limits?: L, mathStyle?: "stix"): Step[];
  difficulty(question: Q): number;
  difficultyRange(limits: L): { easiest: number; hardest: number };
  worstCase(limits: L): Item<Q>;
  count(limits: L): number;
  face(question: Q): Face;
  identity?(question: Q): unknown;
  list?(limits: L): Q[];
  space?(limits: L): ShapeSpace<Q>;
  forms?(limits: L): Item<Q>[];
  orderedRuns?(limits: L, items: number): Q[][] | null;
  alwaysOrdered?: true;
  swapped?(question: Q, limits: L): Swapped<Q> | null;
  contains?(question: unknown, limits: L): boolean;
}

export const isExactly = (given: unknown, question: unknown): boolean => canonicalJson(given) === canonicalJson(question);

export const questionKey = (shape: Shape, question: unknown): string => canonicalJson(shape.identity?.(question) ?? question);

export const formsOf = (shape: Shape, limits: unknown): Item<unknown>[] => shape.forms?.(limits) ?? [shape.worstCase(limits)];

const hasOwn = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

export interface Range { min: number; max: number }

export function readRange(raw: Record<string, unknown>, name: string, bounds: Range): Range | string {
  const value = hasOwn(raw, name) ? raw[name] : undefined;
  if (!isRecord(value) || !hasOwn(value, "min") || !hasOwn(value, "max")) return `${name} must have min and max`;
  const extra = Object.keys(value).find((k) => k !== "min" && k !== "max");
  if (extra !== undefined) return `unknown limit "${name}.${extra}"`;
  const { min, max } = value;
  if (typeof min !== "number" || !Number.isSafeInteger(min)) return `${name}.min must be a whole number`;
  if (typeof max !== "number" || !Number.isSafeInteger(max)) return `${name}.max must be a whole number`;
  if (min > max) return `${name}.min is more than ${name}.max`;
  if (min < bounds.min || max > bounds.max) return `${name} must be from ${bounds.min} to ${bounds.max}`;
  return { min, max };
}

export function readSet(raw: Record<string, unknown>, name: string, bounds: Range): number[] | string {
  const value = hasOwn(raw, name) ? raw[name] : undefined;
  if (!Array.isArray(value) || value.length === 0) return `${name} must be a list of 1 or more numbers`;
  for (const [i, n] of (value as unknown[]).entries()) {
    if (typeof n !== "number" || !Number.isSafeInteger(n)) return `${name} must hold whole numbers`;
    if (n < bounds.min || n > bounds.max) return `${name} must be from ${bounds.min} to ${bounds.max}`;
    if (i > 0 && n <= value[i - 1]) return `${name} must rise, with no number twice`;
  }
  return [...value] as number[];
}

export type ReadLimit = (raw: Record<string, unknown>, name: string) => { value: unknown } | { problem: string };

export function readLimitFields(raw: unknown, ranges: Readonly<Record<string, Range>>, words: Readonly<Record<string, readonly string[]>>, sets: Readonly<Record<string, Range>> = {}, others: Readonly<Record<string, ReadLimit>> = {}): Record<string, unknown> | string {
  if (!isRecord(raw)) return "the limits must be an object";
  const unknown = Object.keys(raw).find((k) => ![ranges, words, sets, others].some((known) => hasOwn(known, k)));
  if (unknown !== undefined) return `unknown limit "${unknown}"`;
  const limits: Record<string, unknown> = {};
  for (const [read, all] of [[readRange, ranges], [readSet, sets]] as const) {
    for (const [name, bounds] of Object.entries(all)) {
      const value = read(raw, name, bounds);
      if (typeof value === "string") return value;
      limits[name] = value;
    }
  }
  for (const [name, read] of Object.entries(others)) {
    const found = read(raw, name);
    if ("problem" in found) return found.problem;
    limits[name] = found.value;
  }
  for (const [name, allowed] of Object.entries(words)) {
    const word = hasOwn(raw, name) ? raw[name] : undefined;
    if (typeof word !== "string" || !allowed.includes(word)) return `${name} must be ${allowed.map((w) => `"${w}"`).join(" or ")}`;
    limits[name] = word;
  }
  return limits;
}

export const within = (n: number, { min, max }: Range): boolean => n >= min && n <= max;

export function readLimitsThat<L>(fields: Record<string, unknown> | string, count: (limits: L) => number): { ok: true; limits: L } | { ok: false; problem: string } {
  if (typeof fields === "string") return { ok: false, problem: fields };
  return count(fields as L) > 0 ? { ok: true, limits: fields as L } : { ok: false, problem: "no question meets these limits" };
}

export function emptyProblem(limits: Record<string, unknown>, ranges: Readonly<Record<string, Range>>, words: Readonly<Record<string, readonly string[]>>, count: (limits: Record<string, unknown>) => number): string {
  return emptyLimitsProblem(limits, { ...ranges, ...Object.fromEntries(Object.keys(words).map((name) => [name, "allowed"])) }, count);
}

export function emptyLimitsProblem(limits: Record<string, unknown>, widest: Readonly<Record<string, unknown>>, count: (limits: Record<string, unknown>) => number): string {
  const isNarrow = (name: string) => JSON.stringify(limits[name]) !== JSON.stringify(widest[name]);
  const narrow = Object.keys(widest).filter(isNarrow);
  const alone = narrow.filter((name) => count({ ...limits, [name]: widest[name] }) > 0);
  return `no question meets these limits (${alone.length > 0 ? `a wider ${alone.join(" or ")} has some` : `together they are too narrow: ${narrow.join(", ")}`})`;
}
