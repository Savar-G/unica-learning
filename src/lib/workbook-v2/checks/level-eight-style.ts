import { PRINT_RULES, type Ink, type PageModel } from "../contract";
import { bottom } from "./rects";

const MATH_TEXT = /[=+−×÷⁰¹²³⁴⁵⁶⁷⁸⁹]|\d\s*[/^*]\s*[\d(]|\d[a-z]\b|\b[a-z]\s*[-+*/^]\s*[a-z\d(]/i;
const ASCII_OPERATOR = /[\d)a-z]\s*-(?:\s*[\d(a-z]|$)|(^|\s)-\s*\d|[\d)a-z]\s*\*\s*[\d(a-z]/i;

function plainMath(mark: Ink, question: boolean): boolean {
  if (mark.kind === "flow") return mark.tokens.some(token =>
    token.kind === "math" ? !token.notation : MATH_TEXT.test(token.pieces.join("")));
  return mark.kind === "text" && (MATH_TEXT.test(mark.text) ||
    question && /^(?:[a-z]|\d+(?:\.\d+)?)$/i.test(mark.text.trim()));
}

export function levelEightMathStyle(page: PageModel): string[] {
  return page.regions.filter(region => ["example", "question", "note"].includes(region.role)).flatMap(region =>
    region.ink.flatMap(mark => plainMath(mark, region.role === "question") ||
      mark.kind === "text" && ASCII_OPERATOR.test(mark.text) && !/\b[a-z]{2,}-[a-z]{2,}\b/i.test(mark.text)
      ? [`${region.id} prints untypeset math`] : []));
}

export function solutionClearances(page: PageModel) {
  const instruction = page.regions.find(region => region.role === "instruction");
  return page.regions.filter(region => region.role === "example").flatMap(region => {
    const frames = region.ink.filter(mark => mark.kind === "outline" || mark.kind === "fill");
    const frame = frames.find(mark => mark.rect.w === region.rect.w);
    const lines = region.ink.filter(mark => mark.kind === "text" || mark.kind === "math" || mark.kind === "flow");
    if (!instruction || !frame || !lines.length) return [];
    return [{
      instructionGap: frame.rect.y - Math.max(...instruction.ink.map(ink => bottom(ink.rect))),
      bottomReserve: bottom(frame.rect) - Math.max(...lines.map(ink => bottom(ink.rect))),
      instructionLines: instruction.ink.length,
    }];
  });
}

export function levelEightClearance(page: PageModel): string[] {
  return solutionClearances(page).flatMap(({ instructionGap, bottomReserve, instructionLines }) => [
    ...(instructionLines !== 1 || page.instruction.length > PRINT_RULES.maxInstructionCharacters || instructionGap < 4
      ? [`instruction has ${instructionLines} lines and ${instructionGap.toFixed(2)} pt to the Solution box`] : []),
    ...(bottomReserve < 4 ? [`Solution leaves ${bottomReserve.toFixed(2)} pt under the last line (minimum 4 pt)`] : []),
  ]);
}
