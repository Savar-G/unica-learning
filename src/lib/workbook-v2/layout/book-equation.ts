import { faceTokenText, PRINT_RULES, type BookItem, type FaceToken, type Rect } from "../contract";
import { fixedMathWidth, WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathText, worksheetMathWidth } from "./worksheet-math-ink";
import type { ItemPlace, TokenPlace } from "./template-types";
import { REFERENCE_LABEL_GAP } from "./reference-label-gap";

type EquationItem = Pick<BookItem, "face" | "answer" | "number">;
export const bookLinePlace = (place: ItemPlace): place is TokenPlace & { run: "book" | "book-work" } => "run" in place && (place.run === "book" || place.run === "book-work");

function wordsOf({ face, answer }: EquationItem, working: boolean, joinLeadingMinus = false): string[] | null {
  if (face.kind !== "equation") return null;
  const blank = face.tokens.at(-1);
  const prompt = face.tokens.slice(0, -1);
  if (!blank || !("blank" in blank) || blank.blank !== answer.parts[0]?.name) return null;
  if (!prompt.every((token): token is Exclude<FaceToken, { blank: string }> => "text" in token || working && "notation" in token &&
    (token.notation.kind === "frac" || token.notation.kind === "mixed" || token.notation.kind === "num"))) return null;
  const parts = prompt.map(token => working ? faceTokenText(token).replaceAll("⁄", "/") : faceTokenText(token));
  if (joinLeadingMinus) {
    const written = parts.join(" ");
    if (/^(?:[−-]?\d+|\([−-]\d+\))(?: [×÷+−-] (?:\d+|\([−-]\d+\)))+ =$/.test(written)) {
      return [written.slice(0, -2), "="];
    }
  }
  const lex = parts.join("").match(/\d+|[×÷+=−-]/g);
  if (lex?.join("") !== parts.join("").replaceAll(" ", "")) return parts;
  if (joinLeadingMinus && /^[−-]$/.test(lex[0] ?? "") && /^\d+$/.test(lex[1] ?? "")) {
    return [lex[0] + lex[1], ...lex.slice(2)];
  }
  return lex;
}

const textWidth = (place: TokenPlace, text: string): number =>
  place.fixedMathCells ? fixedMathWidth(text) : worksheetMathWidth(text);

function lineStart(place: TokenPlace, item: EquationItem): number {
  return place.slot.x + textWidth(place, `(${item.number})`)
    + (place.leftAnchored ? REFERENCE_LABEL_GAP.equation : WORKSHEET_MATH_GAP);
}

function promptWidth(place: TokenPlace, words: readonly string[]): number {
  return words.reduce((used, word) => used + textWidth(place, word), 0) + (words.length - 1) * WORKSHEET_MATH_GAP;
}

export function bookEquationRails(places: readonly ItemPlace[], items: readonly EquationItem[]): ReadonlyMap<number, number> {
  const rails = new Map<number, number>();
  const limits = new Map<number, number>();
  for (const [i, item] of items.entries()) {
    const place = places[i];
    if (!place || !bookLinePlace(place)) continue;
    const words = wordsOf(item, place.run === "book-work", place.fullEqualsClearance);
    if (!words?.length) continue;
    if (place.run === "book-work") {
      const area = place.forms[0].at(-1)?.area;
      if (!area) continue;
      const edge = area.answer.x + area.answer.w - workingWidth(item);
      if (!place.leftAnchored) {
        rails.set(place.slot.x, Math.min(edge, rails.get(place.slot.x) ?? edge));
        continue;
      }
      limits.set(place.slot.x, Math.min(edge, limits.get(place.slot.x) ?? edge));
    }
    const gap = place.leftAnchored ? worksheetAnswerGap(words[words.length - 1], place.fullEqualsClearance) : WORKSHEET_MATH_GAP;
    const edge = lineStart(place, item) + promptWidth(place, words) + gap;
    rails.set(place.slot.x, Math.max(edge, rails.get(place.slot.x) ?? edge));
  }
  for (const [column, limit] of limits) rails.set(column, Math.min(limit, rails.get(column) ?? limit));
  return rails;
}

function workingWidth(item: EquationItem): number {
  const { minWidth, extra, perCharacter } = PRINT_RULES.answer;
  return Math.max(minWidth, extra + perCharacter * (item.answer.parts[0]?.value.length ?? 0));
}

export function bookEquationFolds(places: readonly ItemPlace[], items: readonly EquationItem[], rails: ReadonlyMap<number, number>, force = false): ReadonlySet<number> {
  const folded = new Set<number>();
  for (const [i, item] of items.entries()) {
    const place = places[i];
    if (!place || !bookLinePlace(place) || (!place.fullEqualsClearance && !force) || place.run !== "book-work") continue;
    const left = rails.get(place.slot.x);
    if (left !== undefined && (force || bookEquationOf(place, item, left)?.folded)) folded.add(place.slot.x);
  }
  return folded;
}

function foldedWorkingLine(place: TokenPlace, item: EquationItem, words: readonly string[], baseAnswer: Rect, name: string) {
  if (words.length < 2 || words.at(-1) !== "=") return null;
  const { slot } = place;
  const combined = words.slice(0, -1).join(" ");
  const moveVariable = place.fullEqualsClearance && combined.endsWith(", x");
  const prompt = (moveVariable ? combined.slice(0, -3) : combined).split(" ");
  const width = promptWidth(place, prompt);
  const left = lineStart(place, item);
  const limit = slot.x + slot.w - WORKSHEET_MATH_GAP - width;
  if (limit < left - 0.01) return null;
  const start = place.leftAnchored ? left : limit;

  const promptBaseline = slot.y + 18;
  let x = start;
  const ink = prompt.map(word => {
    const mark = worksheetMathText(word, x, promptBaseline);
    x += mark.rect.w + WORKSHEET_MATH_GAP;
    return mark;
  });
  const label = worksheetMathText("(" + item.number + ")", slot.x, promptBaseline);
  const answer = { ...baseAnswer, y: slot.y + 27 };
  const reach = { x: answer.x - WORKSHEET_MATH_GAP, y: answer.y - 3.5, w: answer.w + 2 * WORKSHEET_MATH_GAP, h: answer.h + 7 };
  const equalsX = answer.x - worksheetAnswerGap("=", place.fullEqualsClearance) - worksheetMathWidth("=");
  const axis = answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const cueX = moveVariable ? equalsX - WORKSHEET_MATH_GAP - worksheetMathWidth("x") : equalsX;
  if (moveVariable) ink.push(worksheetMathText("x", cueX, axis));
  ink.push(worksheetMathText("=", equalsX, axis));
  const question = { x: left, y: slot.y, w: slot.x + slot.w - left, h: slot.h };
  const work = { x: left, y: slot.y + 24, w: cueX - WORKSHEET_MATH_GAP - left, h: slot.h - 24 };
  return { label, ink, question, area: { answer, reach }, name, work, folded: true };
}

export function bookEquationOf(place: TokenPlace, item: EquationItem, x: number, fold = false) {
  const working = place.run === "book-work";
  const words = wordsOf(item, working, place.fullEqualsClearance), part = item.answer.parts[0];
  const area = place.forms[0].at(-1)?.area;
  if (!words?.length || !part || !working && part.kind !== "whole-number" || !area || item.answer.parts.length !== 1) return null;
  const answerWidth = !working ? area.answer.w : place.leftAnchored ? workingWidth(item) : area.answer.x + area.answer.w - x;
  const width = promptWidth(place, words);
  const gap = worksheetAnswerGap(words.at(-1)!, place.fullEqualsClearance);
  const start = place.fixedMathCells || place.leftAnchored ? lineStart(place, item) : x - gap - width;
  const inlineEnd = start + width + (place.leftAnchored ? gap : 0);
  const answerLeft = working && place.leftWorking && !place.fullEqualsClearance ? Math.min(x, inlineEnd) : x;
  const answer = { ...area.answer, x: fold ? x : answerLeft, w: answerWidth };
  if (working && fold) return foldedWorkingLine(place, item, words, answer, part.name);
  const reach = { x: answerLeft - WORKSHEET_MATH_GAP, y: answer.y - 3.5, w: answer.w + 2 * WORKSHEET_MATH_GAP, h: answer.h + 7 };
  if (reach.x + reach.w > place.slot.x + place.slot.w + 0.01) return null;
  if (start < lineStart(place, item) - 0.01 || inlineEnd > answerLeft + 0.01) {
    return working ? foldedWorkingLine(place, item, words, answer, part.name) : null;
  }
  const axis = answer.y + answer.h / 2;
  const number = `(${item.number})`;
  const label = worksheetMathText(number, place.slot.x, axis + 4, textWidth(place, number));
  let left = start;
  const ink = words.map(word => {
    const text = worksheetMathText(word, left, axis + WORKSHEET_MATH_ROW_BASELINE, textWidth(place, word));
    left += text.rect.w + WORKSHEET_MATH_GAP;
    return text;
  });
  const y = Math.min(...ink.map(mark => mark.rect.y));
  const end = Math.max(...ink.map(mark => mark.rect.y + mark.rect.h));
  const questionWidth = place.fixedMathCells ? x - WORKSHEET_MATH_GAP - start
    : place.leftAnchored ? answerLeft - gap - start : width;
  const question: Rect = { x: start, y, w: questionWidth, h: end - y };
  return { label, ink, question, area: { answer, reach }, name: part.name, work: place.work, folded: false };
}
