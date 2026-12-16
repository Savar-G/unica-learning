import type { AuthoredExample } from "../bank/authored-example";
import { answerLine, faceTokenText, tokenText, type BookItem, type Face, type Side } from "../contract";
import type { PlannedSheet } from "../layout/build-pages";
import { printedAnswerKey, workedExample } from "../layout/example";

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
    case "figure": return operands(face.figure.parts.join(" "));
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

export function authoredAnswerOverlap(example: AuthoredExample, questions: readonly BookItem[]): BookItem | undefined {
  const final = (equation: string) => printedAnswerKey(equation.split(" · ").at(-1)!.split(" = ").at(-1)!);
  const answer = final(example.equation);
  const companion = example.companion && final(example.companion.equation);
  const lcmException = example.allowSharedLcmAnswer && example.equation.startsWith("LCM(");
  return questions.find(question => {
    const key = printedAnswerKey(answerLine(question.answer));
    return key === companion || (key === answer && !(lcmException && question.shape === "lcm.pair"));
  });
}

function authoredOperands(example: AuthoredExample): string[] {
  if (example.storyPrompt) {
    return [...operands(example.storyPrompt.map(tokenText).join(" ")), ...equationOperands(example.equation)];
  }
  return [example, ...(example.companion ? [example.companion] : [])].flatMap(worked => equationOperands(worked.equation));
}

const sharingOperands = (keys: readonly string[], questions: readonly BookItem[]): BookItem | undefined =>
  questions.find(item => faceOperandKeys(item.face).some(key => keys.includes(key)));

/** The first question on the page with the numbers of this Solution, whatever its operation. */
export const authoredOperandOverlap = (example: AuthoredExample, questions: readonly BookItem[]): BookItem | undefined =>
  sharingOperands(authoredOperands(example), questions);

export function solutionOverlapProblem(entry: PlannedSheet, side: Side): string | undefined {
  const { template, authoredExample } = entry.sheet[side];
  if (!template.sides[side].example) return undefined;
  const questions = entry.items.filter(item => item.side === side);
  const worked = authoredExample ? null : workedExample(entry.sheet, side, questions);
  const exampleKeys = authoredExample ? authoredOperands(authoredExample) : worked ? faceOperandKeys(worked.face) : [];
  const repeated = sharingOperands(exampleKeys, questions);
  if (repeated) {
    return `Sheet "${entry.sheet.id}", ${side}, Solution uses the same operands as a question on the page (question ${repeated.number}).`;
  }
  const shared = authoredExample && authoredAnswerOverlap(authoredExample, questions);
  if (shared) {
    return `Sheet "${entry.sheet.id}", ${side}, Solution gives the same printed answer as a question on the page (question ${shared.number}).`;
  }
  return undefined;
}

export function solutionOverlapProblems(entries: readonly PlannedSheet[]): string[] {
  return entries.flatMap(entry => sides.flatMap(side => solutionOverlapProblem(entry, side) ?? []));
}
