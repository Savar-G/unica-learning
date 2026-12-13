import type { AuthoredExample } from "../bank/authored-example";
import { faceTokenText, tokenText, type Face, type Side } from "../contract";
import type { PlannedSheet } from "../layout/build-pages";

const printedNumbers = /(?:\d+\s+)?\d+\s*[/⁄]\s*\d+|\d+(?:\.\d+)?|\.\d+/g;

function operands(text: string): string | undefined {
  const numbers = text.match(printedNumbers)?.map(number => number.trim().replaceAll("⁄", "/").replace(/\s*\/\s*/g, "/")).sort();
  return numbers?.length ? JSON.stringify(numbers) : undefined;
}

export function faceOperands(face: Face): string | undefined {
  switch (face.kind) {
    case "column": return operands(face.top + " " + face.bottom);
    case "bracket": return operands(face.inside + " " + face.outside);
    case "story": return operands(face.tokens.map(tokenText).join(" "));
    case "equation": return operands(face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ").split("=", 1)[0]);
    default: return undefined;
  }
}

const sides: readonly Side[] = ["front", "back"];

export function pageOperands(entry: PlannedSheet, side: Side): ReadonlySet<string | undefined> {
  return new Set(entry.items.filter(item => item.side === side).map(item => faceOperands(item.face)));
}

function authoredOperands(example: AuthoredExample): string | undefined {
  const prompt = example.storyPrompt?.map(tokenText).join(" ") ?? example.equation.split("=", 1)[0];
  return operands(prompt);
}

export function solutionOverlapProblems(entries: readonly PlannedSheet[]): string[] {
  return entries.flatMap(entry => sides.flatMap(side => {
    const { template, authoredExample } = entry.sheet[side];
    if (!template.sides[side].example || !authoredExample) return [];
    const key = authoredOperands(authoredExample);
    return key !== undefined && pageOperands(entry, side).has(key)
      ? [`Sheet "${entry.sheet.id}", ${side}, Solution uses the same operands as a question on the page.`]
      : [];
  }));
}
