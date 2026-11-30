import {
  NOT_STATED,
  UNCLEAR,
  type Expr,
  type PageItem,
  type PageSection,
  type PartialWorkingScaffold,
  type ReferenceRecord,
  type SimpleExpr,
} from "@/lib/reference-record";
import { canonicalNotationText, normalizeNotationText } from "./normalize";

const HANDWRITING_MARKER = /\[(?:handwritten|handwriting)\b[^\]]*\]/i;
const SOLUTION_MARKER = /\[Sol\]/i;
const ASSIGNMENT = /^([\p{L}])\s*=\s*([^=<>≤≥≠]+)$/u;
const SCALAR_VALUE = /^[+\-±]?(?:\d+(?:\.\d+)?|\(\([+-]?\d+\)\/\([+-]?\d+\)\)|√(?:\[\d+\])?\(\d+\))$/;

function printedText(text: string): string {
  const index = text.search(HANDWRITING_MARKER);
  return canonicalNotationText(index < 0 ? text : text.slice(0, index).trimEnd()) || UNCLEAR;
}

function displayText<T extends string | null | undefined>(text: T): T | string {
  return typeof text === "string" ? printedText(text) : text;
}

/** Split the explicit marker used in legacy transcriptions of printed questions. */
export function splitPrintedWorking(text: string): { question: string; working: string } | null {
  const index = text.search(SOLUTION_MARKER);
  if (index <= 0) return null;
  const question = text.slice(0, index).trimEnd();
  const working = text.slice(index).trim();
  if (!question || /^\s*(?:□|_)+$/.test(question) || working.length <= "[Sol]".length ||
      /\?|\n\s*(?:\(\d+\)|\d+[.)])\s/.test(working)) return null;
  return { question, working };
}

export function workingKey(text: string): string {
  return normalizeNotationText(text.replace(/^\s*\[Sol\]\s*/i, ""));
}

function canonicalExpr(expr: SimpleExpr, working: readonly string[]): SimpleExpr {
  const questionText = (text: string) => {
    const printed = printedText(text);
    const split = splitPrintedWorking(printed);
    return split && working.some(value => workingKey(value) === workingKey(split.working)) ? split.question : printed;
  };
  if (expr.kind === "notation") return { ...expr, latex: questionText(expr.latex) };
  if (expr.kind !== "word") return expr;
  return { ...expr, text: questionText(expr.text), expr: expr.expr && typeof expr.expr === "object" ? canonicalExpr(expr.expr, working) : expr.expr };
}

function canonicalQuestionExpr(expr: Expr | null, working: readonly string[]): Expr | null {
  if (expr === null) return null;
  if (expr.kind !== "linked") return canonicalExpr(expr, working);
  return { ...expr, pair: [canonicalExpr(expr.pair[0], working), canonicalExpr(expr.pair[1], working)] };
}

/** A bare value can name its variable only when the equation identifies one unknown. */
export function equationUnknown(expr: Expr | null): string | null {
  if (expr?.kind === "word") return equationUnknown(typeof expr.expr === "object" ? expr.expr : null);
  if (expr?.kind !== "notation") return null;
  const math = normalizeNotationText(expr.latex).replace(/(?<![A-Za-z])(?:log|sin|cos|tan|lim)(?![A-Za-z])/g, "");
  if (!/^[^=<>≤≥≠;□]+=[^=<>≤≥≠;□]+$/u.test(math) || math.includes("\\")) return null;
  const letters = new Set(math.match(/\p{L}/gu));
  return letters.size === 1 && !letters.has("π") ? [...letters][0] : null;
}

export function scalarAnswer(text: string): boolean {
  return SCALAR_VALUE.test(normalizeNotationText(text));
}

export function equationAnswers(text: string): string[] {
  return text.split(/,\s+|,\s*(?=\p{L}\s*=)|\s+or\s+/u);
}

function displayAnswer(answer: string, unknown: string | null): string {
  if (answer === UNCLEAR || answer === NOT_STATED) return answer;
  if (HANDWRITING_MARKER.test(answer) || SOLUTION_MARKER.test(answer)) return UNCLEAR;
  const text = canonicalNotationText(answer);
  const parts = equationAnswers(text);
  const assignments = parts.map(part => {
    const explicit = ASSIGNMENT.exec(part.trim());
    if (explicit) return `${explicit[1]} = ${explicit[2].trim()}`;
    return unknown && scalarAnswer(part) ? `${unknown} = ${part.trim()}` : null;
  });
  return assignments.every(value => value !== null) ? assignments.join(", ") : text;
}

function canonicalAnswer(item: PageItem, expr: Expr | null): PageItem["responses"] {
  const unknown = equationUnknown(expr);
  return item.responses.map(response => {
    if (typeof response.answer !== "string") return response;
    const namedPlace = typeof response.cue === "string" ? /^\s*(\p{L})\s*=\s*$/u.exec(response.cue)?.[1] : undefined;
    const answer = displayAnswer(response.answer, response.place || response.unit ? null : namedPlace ?? unknown);
    return { ...response, answer,
      answer_source: answer === UNCLEAR && response.answer_source === "computed" ? "reader" : response.answer_source };
  });
}

function covers(scaffold: PartialWorkingScaffold, n: number, itemCount: number): boolean {
  return (scaffold.applies_to === "all" && itemCount === 1) ||
    (Array.isArray(scaffold.applies_to) && scaffold.applies_to.length === 1 && scaffold.applies_to[0] === n);
}

function canonicalSection(section: PageSection): PageSection {
  const scaffolds = Array.isArray(section.scaffolds) ? section.scaffolds.map(scaffold => {
    if (scaffold.kind === "equation_frame") return { ...scaffold, template: printedText(scaffold.template) };
    if (scaffold.kind !== "partial_working") return scaffold;
    const { description, ...rest } = scaffold;
    if (!rest.printed && typeof description === "string" && /^\s*\[Sol\]/i.test(description)) {
      return { ...rest, printed: printedText(description) };
    }
    return { ...scaffold, ...(typeof scaffold.printed === "string" ? { printed: printedText(scaffold.printed) } : {}) };
  }) : section.scaffolds;
  const items = section.items.map(item => {
    const text = printedText(item.printed);
    const split = Array.isArray(scaffolds) ? splitPrintedWorking(text) : null;
    const own = Array.isArray(scaffolds) ? scaffolds.filter((scaffold): scaffold is PartialWorkingScaffold =>
      scaffold.kind === "partial_working" && covers(scaffold, item.n, section.items.length)) : [];
    if (split && Array.isArray(scaffolds) && !own.some(scaffold => scaffold.printed && workingKey(scaffold.printed) === workingKey(split.working))) {
      const described = own.length === 1 && !own[0].printed ? own[0] : null;
      if (described) described.printed = split.working;
      else scaffolds.push({ kind: "partial_working", applies_to: [item.n], printed: split.working });
    }
    const working = own.flatMap(scaffold => typeof scaffold.printed === "string" ? [scaffold.printed] : []);
    if (split) working.push(split.working);
    const expr = canonicalQuestionExpr(item.expr, working);
    return { ...item, printed: split?.question ?? text, expr, responses: canonicalAnswer(item, expr) };
  });
  return { ...section, scaffolds, items };
}

/** Apply display conventions to a reading before it is written or compared. */
export function canonicalizeReferenceRecord(record: ReferenceRecord): ReferenceRecord {
  if (record.kind !== "page") return record;
  return {
    ...record,
    sections: record.sections.map(canonicalSection),
    ...(Array.isArray(record.examples) ? { examples: record.examples.map(example => ({
      ...example,
      parts: example.parts.map(part => {
        const expr = canonicalQuestionExpr(part.expr, []);
        return {
          ...part, expr,
          ...(part.caption !== undefined ? { caption: displayText(part.caption) } : {}),
          ...(part.shown_answer !== undefined ? { shown_answer: typeof part.shown_answer === "string" ? displayAnswer(part.shown_answer, equationUnknown(expr)) : part.shown_answer } : {}),
        };
      }),
      ...(Array.isArray(example.steps) ? { steps: example.steps.map(step => ({ ...step, printed: displayText(step.printed) })) } : {}),
    })) } : {}),
  };
}
