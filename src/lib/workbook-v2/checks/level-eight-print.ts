import { faceTokenText, tokenText, type Answer, type BookItem, type Face } from "../contract";
import type { SnapshotSheet } from "../bank/snapshot";
import { fixedWorkedExample } from "../layout/example";
import { checkPinNumbers, type PrintedPin } from "./level-eight-pin-numbers";

const inverseSkill = /\bboth (?:square )?roots\b|\bsquare roots? (?:of|from) (?:the |each )?squar|\bsquare\b.*\b(?:then|and)\b.*\b(?:square )?roots?\b/i;

function printedPrompt(face: Face): string {
  if (face.kind === "story") return face.tokens.map(tokenText).join(" ");
  if (face.kind === "fields" || face.kind === "figure") return face.prompt;
  if (face.kind === "column") return `${face.top} ${face.sign} ${face.bottom}`;
  if (face.kind === "bracket") return `${face.outside})${face.inside}`;
  return face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ");
}

function pin(slot: string, face: Face, answer: Answer, inverseByDesign: boolean): PrintedPin {
  return { slot, prompt: printedPrompt(face), answers: answer.parts.map(part => part.value), inverseByDesign };
}

export function levelEightPinProblems(sheet: SnapshotSheet, side: "front" | "back", items: readonly BookItem[]): string[] {
  const source = sheet[side];
  if (!source.fixedQuestions) return [];
  const inverseByDesign = inverseSkill.test(source.instruction);
  const fixed = fixedWorkedExample(sheet, side);
  const models = fixed ? [fixed, ...(fixed.second ? [fixed.second] : [])] : [];
  const pins = [...models.map(model => pin("Solution", model.face, model.answer, inverseByDesign)),
    ...items.map(item => pin(`question ${item.number}`, item.face, item.answer, inverseByDesign))];
  const authored = source.authoredExample?.equation;
  const problems: string[] = [];
  checkPinNumbers(pins, authored, (rule, detail) => problems.push(`Sheet "${sheet.id}", ${side}: ${rule}: ${detail}`));
  return problems;
}
