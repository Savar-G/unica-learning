import { faceTokenText, tokenText, type Answer, type BookItem, type Face } from "../contract";
import type { SnapshotSheet } from "../bank/snapshot";
import { fixedWorkedExample } from "../layout/example";
import { faceAnswerProblems } from "./printed-answer-keys";
import { checkPinNumbers, type PrintedPin } from "./level-eight-pin-numbers";

const inverseSkill = /\bboth (?:square )?roots\b|\bsquare roots? (?:of|from) (?:the |each )?squar|\bsquare\b.*\b(?:then|and)\b.*\b(?:square )?roots?\b/i;

function printedPrompt(face: Face): string {
  if (face.kind === "story") return face.tokens.map(tokenText).join(" ");
  if (face.kind === "fields" || face.kind === "figure") return face.prompt;
  if (face.kind === "column") return `${face.top} ${face.sign} ${face.bottom}`;
  if (face.kind === "bracket") return `${face.outside})${face.inside}`;
  return face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ");
}

function pin(slot: string, face: Face, answer: Answer, inverseByDesign: boolean, shape?: string): PrintedPin {
  return { slot, prompt: printedPrompt(face), answers: answer.parts.map(part => part.value), units: answer.parts.map(part => part.unit),
    story: face.kind === "story" || shape?.startsWith("word."), shape, inverseByDesign };
}

function pinsForSide(sheet: SnapshotSheet, side: "front" | "back", items: readonly BookItem[]): PrintedPin[] {
  const source = sheet[side];
  const inverseByDesign = inverseSkill.test(source.instruction);
  const fixed = fixedWorkedExample(sheet, side);
  const models = fixed ? [fixed, ...(fixed.second ? [fixed.second] : [])] : [];
  return [...models.map((model, i) => pin("Solution", model.face, model.answer, inverseByDesign,
    (i === 0 ? source.exampleRow ?? source.rows[0] : source.secondExampleRow)?.shape.id)),
    ...items.map(item => pin(`question ${item.number}`, item.face, item.answer, inverseByDesign, item.shape))];
}

export function levelEightFacingStoryProblems(sheet: SnapshotSheet, items: readonly BookItem[]): string[] {
  const sides = (["front", "back"] as const).map(side =>
    pinsForSide(sheet, side, items.filter(item => item.side === side)).filter(row => row.story));
  const problems: string[] = [];
  for (const front of sides[0]) for (const back of sides[1]) {
    checkPinNumbers([{ ...front, slot: `front ${front.slot}` }, { ...back, slot: `back ${back.slot}` }],
      undefined, (rule, detail) => {
        if (rule === "story-one-number-change") problems.push(`Sheet "${sheet.id}": ${rule}: ${detail}`);
      });
  }
  return problems;
}

export function levelEightPinProblems(sheet: SnapshotSheet, side: "front" | "back", items: readonly BookItem[]): string[] {
  const source = sheet[side];
  if (!source.fixedQuestions) return [];
  const pins = pinsForSide(sheet, side, items);
  const authored = source.authoredExample?.equation;
  const problems: string[] = [];
  checkPinNumbers(pins, authored, (rule, detail) => problems.push(`Sheet "${sheet.id}", ${side}: ${rule}: ${detail}`));
  for (const { rule, detail } of faceAnswerProblems(pins.map(({ slot, answers }) => ({ id: slot, answers })))) {
    problems.push(`Sheet "${sheet.id}", ${side}: ${rule === "duplicate-answer" ? "Minor: " : ""}${detail}`);
  }
  return problems;
}
