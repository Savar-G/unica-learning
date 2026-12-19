import { faceTokenText, PRINT_RULES, type BookItem, type FaceToken, type Ink, type Rect } from "../contract";
import type { TokenPlace } from "./template-types";
import { FRACTION_BOX } from "./stacked-fraction-geometry";
import { FRACTION_GAP, fractionAtomWidth, paintFractionAtom, type FractionAtom } from "./stacked-fraction-line";
import { rect } from "../page-geometry";
import { REFERENCE_LABEL_GAP } from "./reference-label-gap";
import { WORKSHEET_MATH_GAP, worksheetMathText, worksheetMathWidth } from "./worksheet-math-ink";

type Equation = Pick<BookItem, "face" | "answer" | "number">;
type PromptAtom = Exclude<FractionAtom, { kind: "blank" }>;
const CLEAR = 3.5;
export const STACKED_WORKING_EQUALS_GAP = 6;
const FORMULA_ATOMS = /(?:\d+ )?\d+\/\d+|\d+(?:\.\d+)?|\. Work out\b|, (?:x|value)$|[^\s]/gu;
const FRACTION = /^(?:(\d+) )?(\d+)\/(\d+)$/;

function promptAtoms(item: Equation): PromptAtom[] | null {
  if (item.face.kind !== "equation" || item.answer.parts.length !== 1) return null;
  const blank = item.face.tokens.at(-1);
  const connector = item.face.tokens.at(-2);
  if (!blank || !("blank" in blank) || blank.blank !== item.answer.parts[0].name || !connector || !("text" in connector) ||
      connector.text !== "=" && !(connector.text === "→" && item.answer.parts[0].kind === "place-name")) return null;
  const promptTokens = item.face.tokens.slice(0, -2);
  if (!promptTokens.every((token): token is Exclude<FaceToken, { blank: string }> => !("blank" in token))) return null;
  const prompt = promptTokens.map(faceTokenText).join("").replaceAll("⁄", "/");
  const pieces = prompt.includes("/") ? prompt.match(FORMULA_ATOMS) ?? [] : [prompt];
  return pieces.map(piece => {
    const fraction = FRACTION.exec(piece);
    return fraction ? { kind: "fraction", top: fraction[2], bottom: fraction[3], ...(fraction[1] && { whole: fraction[1] }) }
      : { kind: "text", text: piece.trimStart() };
  });
}

const atomWidth = (atom: PromptAtom) => atom.kind === "text" ? worksheetMathWidth(atom.text) : fractionAtomWidth(atom);
const after = (atom: PromptAtom, next: PromptAtom | undefined) =>
  (atom.kind === "text" && atom.text === "(") ||
  (next?.kind === "text" && (next.text === ")" || /^[,.]/.test(next.text))) ? 0 : FRACTION_GAP;
const promptWidth = (atoms: PromptAtom[]) => atoms.reduce((width, atom, i) =>
  width + atomWidth(atom) + (i + 1 === atoms.length ? 0 : after(atom, atoms[i + 1])), 0);
const promptStart = (slot: Rect, number: number) => slot.x + worksheetMathWidth(`(${number})`) + REFERENCE_LABEL_GAP.equation;
const equalsWidth = worksheetMathWidth("=");
const join = equalsWidth + WORKSHEET_MATH_GAP;

export function workingAnswerX(place: TokenPlace, item: Equation): number | null {
  const terms = promptAtoms(item);
  if (!terms?.length || !place.stackedWorking) return null;
  const end = place.slot.x + place.slot.w - WORKSHEET_MATH_GAP - place.stackedWorking.w;
  const edge = promptStart(place.slot, item.number) + promptWidth(terms) + STACKED_WORKING_EQUALS_GAP + join;
  return Math.min(edge, end);
}

export function stackedWorkingEquation(place: TokenPlace, item: Equation, x: number) {
  const terms = promptAtoms(item);
  const box = place.stackedWorking;
  if (!terms?.length || !box) return null;
  const { slot } = place;
  const start = promptStart(slot, item.number);
  const width = promptWidth(terms);
  if (start + width + STACKED_WORKING_EQUALS_GAP + join > x + 0.01) return null;
  const answer = rect(x, slot.y + CLEAR, box.w, box.h);
  const reach = rect(x - WORKSHEET_MATH_GAP, slot.y, box.w + 2 * WORKSHEET_MATH_GAP, box.h + 2 * CLEAR);
  const workTop = reach.y + reach.h;
  const workHeight = slot.y + slot.h - workTop;
  if (workHeight < PRINT_RULES.workLine - 0.01 || reach.x + reach.w > slot.x + slot.w + 0.01) return null;
  const axis = answer.y + answer.h / 2;
  const label = worksheetMathText(`(${item.number})`, slot.x, axis + 5);
  let left = start;
  const ink: Ink[] = [];
  for (const [i, atom] of terms.entries()) {
    ink.push(...(atom.kind === "text" ? [worksheetMathText(atom.text, left, axis + 5)] : paintFractionAtom(atom, left, axis)));
    left += atomWidth(atom) + after(atom, terms[i + 1]);
  }
  const connector = item.face.kind === "equation" ? item.face.tokens.at(-2) : undefined;
  const joinMark = connector && "text" in connector ? connector.text : "=";
  ink.push(worksheetMathText(joinMark, start + width + WORKSHEET_MATH_GAP, axis + 5));
  const question = rect(start, answer.y, x + box.w - start, answer.h);
  const work = rect(start, workTop, slot.x + slot.w - start, workHeight);
  return { label, ink, question, area: { answer, reach }, name: item.answer.parts[0].name, work };
}

export const workingAnswerBox = (items: readonly BookItem[]): Readonly<Pick<Rect, "w" | "h">> => {
  const { perCharacter, extra } = PRINT_RULES.answer;
  return { ...FRACTION_BOX, w: Math.max(FRACTION_BOX.w, ...items.map(item => {
    const part = item.answer.parts[0];
    return part && part.kind !== "fraction" && part.kind !== "improper-fraction" ? part.value.length * perCharacter + extra : 0;
  })) };
};
