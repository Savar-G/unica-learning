import { methodRef } from "@/lib/reference-method/identity";
import type { TopicMethodRecord } from "@/lib/reference-method/types";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { addMath, addSequence, emptyMathIndex, solvedForm, type MathIndex } from "./expressions";

// The text that the page records and method records print, collected for the leak check. Everything here is raw
// reference text: it never goes into the checkout.
export interface RawTexts {
  // Instructions, printed items, worked-example steps and captions, scaffold text, method sentences.
  texts: string[];
  // Short worked-example captions (three words or more), matched as whole phrases.
  phrases: string[];
  // Short printed math, matched as normalised expressions.
  math: MathIndex;
  // Refs of the page records and method records that were read.
  pageRefs: Set<string>;
  methodRefs: Set<string>;
}

export const emptyRawTexts = (): RawTexts => ({ texts: [], phrases: [], math: emptyMathIndex(), pageRefs: new Set(), methodRefs: new Set() });

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const SIGN: Record<string, string> = { add: "+", sub: "−", mul: "×", div: "÷" };

// "a op b" from a structured expression with number operands, for worked-example parts that print no text.
function exprText(expr: unknown): string | null {
  if (!isPlainObject(expr) || typeof expr.op !== "string" || !Object.hasOwn(SIGN, expr.op)) return null;
  const operands = list(expr.operands);
  if (operands.length < 2 || !operands.every((n) => typeof n === "number")) return null;
  return operands.join(` ${SIGN[expr.op]} `);
}

function addPrinted(raw: RawTexts, ref: string, printed: string | null): void {
  if (printed === null) return;
  raw.texts.push(printed);
  addMath(raw.math, ref, printed);
}

function addItem(raw: RawTexts, ref: string, item: Record<string, unknown>): void {
  const printed = text(item.printed);
  addPrinted(raw, ref, printed);
  if (isPlainObject(item.expr)) {
    addPrinted(raw, ref, text(item.expr.text));
    if (item.expr.kind === "chain" && printed !== null) addSequence(raw.math, ref, (printed.match(/\d+/g) ?? []).map(Number));
  }
  const answers = list(item.responses).map((r) => (isPlainObject(r) && typeof r.answer === "string" ? r.answer.trim() : ""));
  const solved = printed === null ? null : solvedForm(printed, answers);
  if (solved !== null) addMath(raw.math, ref, solved);
}

function addExample(raw: RawTexts, ref: string, example: Record<string, unknown>): void {
  for (const key of ["text", "label"]) addPrinted(raw, ref, text(example[key]));
  for (const step of list(example.steps)) if (isPlainObject(step)) addPrinted(raw, ref, text(step.printed));
  for (const part of list(example.parts)) {
    if (!isPlainObject(part)) continue;
    const caption = text(part.caption);
    if (caption !== null) {
      raw.texts.push(caption);
      if (caption.trim().split(/\s+/).length >= 3) raw.phrases.push(caption);
    }
    const math = exprText(part.expr);
    const answer = typeof part.shown_answer === "string" ? part.shown_answer : null;
    if (math !== null) addMath(raw.math, ref, answer === null ? math : `${math} = ${answer}`);
  }
}

function addScaffold(raw: RawTexts, ref: string, scaffold: Record<string, unknown>): void {
  for (const key of ["text", "template", "description"]) addPrinted(raw, ref, text(scaffold[key]));
  const values = list(scaffold.values);
  if (values.every((v) => typeof v === "number")) addSequence(raw.math, ref, values as number[]);
}

export function addPageRecord(raw: RawTexts, record: Record<string, unknown>): void {
  const ref = typeof record.source_ref === "string" ? record.source_ref : "";
  raw.pageRefs.add(ref);
  for (const example of list(record.examples)) if (isPlainObject(example)) addExample(raw, ref, example);
  for (const section of list(record.sections)) {
    if (!isPlainObject(section)) continue;
    addPrinted(raw, ref, text(section.instruction));
    for (const item of list(section.items)) if (isPlainObject(item)) addItem(raw, ref, item);
    for (const scaffold of list(section.scaffolds)) if (isPlainObject(scaffold)) addScaffold(raw, ref, scaffold);
  }
}

export function addMethodRecord(raw: RawTexts, record: TopicMethodRecord): void {
  const ref = methodRef(record);
  raw.methodRefs.add(ref);
  for (const sentence of record.summary) addPrinted(raw, ref, sentence.text);
}

// The page and method records must be the ones of the checked level: every photographed or unverified page of the
// topic map, and the method record of every topic, read from the given folders.
export function checkCoverage(
  map: { source: string; level: string; topics: ReadonlyArray<{ photographed: string[]; notVerified: string[]; method: { ref: string } }> },
  source: string,
  raw: RawTexts,
  given: { records: boolean; methods: boolean },
): string[] {
  const problems: string[] = [];
  if (map.source !== source) problems.push(`--source ${source} is not the source of the topic map (${map.source})`);
  const prefix = `${map.source}:${map.level}:`;
  if (given.records) {
    const pages = map.topics.flatMap((t) => [...t.photographed, ...t.notVerified]);
    const missing = pages.filter((ref) => !raw.pageRefs.has(ref)).length;
    const other = [...raw.pageRefs].filter((ref) => !ref.startsWith(prefix)).length;
    if (raw.pageRefs.size === 0) problems.push("--records holds no page record");
    else if (missing > 0) problems.push(`--records does not cover the topic map: ${missing} of ${pages.length} pages are missing`);
    if (other > 0) problems.push(`--records holds ${other} page records of another source or level`);
  }
  if (given.methods) {
    const missing = map.topics.filter((t) => !raw.methodRefs.has(t.method.ref)).length;
    const other = [...raw.methodRefs].filter((ref) => !ref.startsWith(prefix)).length;
    if (raw.methodRefs.size === 0) problems.push("--methods holds no method record");
    else if (missing > 0) problems.push(`--methods does not cover the topic map: ${missing} of ${map.topics.length} topics have no method record`);
    if (other > 0) problems.push(`--methods holds ${other} method records of another source or level`);
  }
  return problems;
}
