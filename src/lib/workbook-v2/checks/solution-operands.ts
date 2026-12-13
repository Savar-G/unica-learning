import type { AuthoredExample } from "../bank/authored-example";
import { faceTokenText, tokenText, type Face, type Side } from "../contract";
import type { PlannedSheet } from "../layout/build-pages";
import { workedExample } from "../layout/example";

const printedNumbers = /(?:\d+\s+)?\d+\s*[/⁄]\s*\d+|\d+(?:\.\d+)?|\.\d+/g;
const rewrite = /(\d+\s*\/\s*\d+)\s*=\s*(?:□|\d+)\s*\/\s*(\d+)/g;

function operands(text: string): string[] {
  const numbers = text.match(printedNumbers)?.map(number => number.trim().replaceAll("⁄", "/").replace(/\s*\/\s*/g, "/")).sort();
  return numbers?.length ? [JSON.stringify(numbers)] : [];
}

/** An expansion gives both the source fraction and the target denominator. Each pair contains two exercises. */
function equationOperands(text: string): string[] {
  const rewrites = [...text.replaceAll("⁄", "/").matchAll(rewrite)];
  if (rewrites.length && !text.replaceAll("⁄", "/").replace(rewrite, "").trim()) {
    return rewrites.map(([, source, target]) => JSON.stringify(["rewrite", source.replace(/\s/g, ""), target]));
  }
  return operands(text.split("=", 1)[0]);
}

export function faceOperandKeys(face: Face): string[] {
  switch (face.kind) {
    case "column": return operands(face.top + " " + face.bottom);
    case "bracket": return operands(face.inside + " " + face.outside);
    case "story": return operands(face.tokens.map(tokenText).join(" "));
    case "equation": return equationOperands(face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" "));
    case "fields": return [face.prompt, ...face.rows.map(row => row.label)].flatMap(equationOperands);
    default: return [];
  }
}

const sides: readonly Side[] = ["front", "back"];

export function pageOperands(entry: PlannedSheet, side: Side): ReadonlySet<string> {
  return new Set(entry.items.filter(item => item.side === side).flatMap(item => faceOperandKeys(item.face)));
}

function authoredOperands(example: AuthoredExample): string[] {
  if (example.storyPrompt) {
    return [...operands(example.storyPrompt.map(tokenText).join(" ")), ...equationOperands(example.equation)];
  }
  return [example, ...(example.companion ? [example.companion] : [])].flatMap(worked => equationOperands(worked.equation));
}

export function solutionOverlapProblem(entry: PlannedSheet, side: Side): string | undefined {
  const { template, authoredExample } = entry.sheet[side];
  if (!template.sides[side].example) return undefined;
  const questions = entry.items.filter(item => item.side === side);
  const worked = authoredExample ? null : workedExample(entry.sheet, side, questions);
  const exampleKeys = authoredExample ? authoredOperands(authoredExample) : worked ? faceOperandKeys(worked.face) : [];
  const repeated = questions.find(item => faceOperandKeys(item.face).some(key => exampleKeys.includes(key)));
  if (repeated) {
    return `Sheet "${entry.sheet.id}", ${side}, Solution uses the same operands as a question on the page (question ${repeated.number}).`;
  }
  return undefined;
}

export function solutionOverlapProblems(entries: readonly PlannedSheet[]): string[] {
  return entries.flatMap(entry => sides.flatMap(side => solutionOverlapProblem(entry, side) ?? []));
}
