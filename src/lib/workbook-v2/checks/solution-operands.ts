import type { AuthoredExample } from "../bank/authored-example";
import { answerLine, faceTokenText, tokenText, type BookItem, type Face, type Side } from "../contract";
import type { PlannedSheet } from "../layout/build-pages";
import { printedAnswerKey } from "../layout/example";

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

function faceOperandKeys(face: Face): string[] {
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

type Asked = Pick<BookItem, "face" | "answer">;

function givesAnswer(example: AuthoredExample, question: Asked): boolean {
  const answer = example.equation.split(" · ").at(-1)!.split(" = ").at(-1)!;
  return printedAnswerKey(answerLine(question.answer)) === printedAnswerKey(answer);
}

function authoredOperands(example: AuthoredExample): string[] {
  if (example.storyPrompt) {
    return [...operands(example.storyPrompt.map(tokenText).join(" ")), ...equationOperands(example.equation)];
  }
  return equationOperands(example.equation);
}

const sharingOperands = <Q extends Asked>(keys: readonly string[], questions: readonly Q[]): Q | undefined =>
  questions.find(item => faceOperandKeys(item.face).some(key => keys.includes(key)));

/** Whether a question has the numbers of a stored Solution, whatever its operation, or its answer. Its page never asks it. */
export const sharesWithSolution = (example: AuthoredExample, question: Asked): boolean =>
  givesAnswer(example, question) || sharingOperands(authoredOperands(example), [question]) !== undefined;

/** A question beside a stored Solution that has its numbers or its answer. The rows already leave those questions out. */
function solutionOverlapProblem(entry: PlannedSheet, side: Side): string | undefined {
  const { template, authoredExample } = entry.sheet[side];
  if (!template.sides[side].example || !authoredExample) return undefined;
  const questions = entry.items.filter(item => item.side === side);
  const repeated = sharingOperands(authoredOperands(authoredExample), questions);
  if (repeated) {
    return `Sheet "${entry.sheet.id}", ${side}, Solution uses the same operands as a question on the page (question ${repeated.number}).`;
  }
  const shared = questions.find(question => givesAnswer(authoredExample, question));
  return shared && `Sheet "${entry.sheet.id}", ${side}, Solution gives the same printed answer as a question on the page (question ${shared.number}).`;
}

export function solutionOverlapProblems(entries: readonly PlannedSheet[]): string[] {
  return entries.flatMap(entry => sides.flatMap(side => solutionOverlapProblem(entry, side) ?? []));
}
