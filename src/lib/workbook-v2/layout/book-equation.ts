import type { BookItem, Rect } from "../contract";
import { fixedMathWidth, WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathText, worksheetMathWidth } from "./worksheet-math-ink";
import type { ItemPlace, TokenPlace } from "./template-types";

type EquationItem = Pick<BookItem, "face" | "answer" | "number">;
export const bookLinePlace = (place: ItemPlace): place is TokenPlace & { run: "book" } => "run" in place && place.run === "book";

function wordsOf({ face, answer }: EquationItem): string[] | null {
  if (face.kind !== "equation") return null;
  const blank = face.tokens.at(-1);
  const prompt = face.tokens.slice(0, -1);
  if (!blank || !("blank" in blank) || blank.blank !== answer.parts[0]?.name || !prompt.every(token => "text" in token)) return null;
  const parts = prompt.map(token => token.text);
  const lex = parts.join("").match(/\d+|[×÷+=−-]/g);
  return lex?.join("") === parts.join("").replaceAll(" ", "") ? lex : parts;
}

const textWidth = (place: TokenPlace, text: string): number =>
  place.fixedMathCells ? fixedMathWidth(text) : worksheetMathWidth(text);

function lineStart(place: TokenPlace, item: EquationItem): number {
  return place.slot.x + textWidth(place, `(${item.number})`) + WORKSHEET_MATH_GAP;
}

function promptWidth(place: TokenPlace, words: readonly string[]): number {
  return words.reduce((used, word) => used + textWidth(place, word), 0) + (words.length - 1) * WORKSHEET_MATH_GAP;
}

export function bookEquationRails(places: readonly ItemPlace[], items: readonly EquationItem[]): ReadonlyMap<number, number> {
  const rails = new Map<number, number>();
  for (const [i, item] of items.entries()) {
    const place = places[i];
    if (!place || !bookLinePlace(place)) continue;
    const words = wordsOf(item);
    if (!words?.length) continue;
    const edge = lineStart(place, item) + promptWidth(place, words) + WORKSHEET_MATH_GAP;
    rails.set(place.slot.x, Math.max(edge, rails.get(place.slot.x) ?? edge));
  }
  return rails;
}

export function bookEquationOf(place: TokenPlace, item: EquationItem, x: number) {
  const words = wordsOf(item), part = item.answer.parts[0];
  const area = place.forms[0].at(-1)?.area;
  if (!words?.length || part?.kind !== "whole-number" || !area || item.answer.parts.length !== 1) return null;
  const answer = { ...area.answer, x };
  const reach = { x: x - WORKSHEET_MATH_GAP, y: answer.y - 3.5, w: answer.w + 2 * WORKSHEET_MATH_GAP, h: answer.h + 7 };
  if (reach.x + reach.w > place.slot.x + place.slot.w + 0.01) return null;
  const axis = answer.y + answer.h / 2;
  const number = `(${item.number})`;
  const label = worksheetMathText(number, place.slot.x, axis + 4, textWidth(place, number));
  const width = promptWidth(place, words);
  const start = place.fixedMathCells ? lineStart(place, item) : x - worksheetAnswerGap(words[words.length - 1]) - width;
  if (start < lineStart(place, item) - 0.01 || start + width > x + 0.01) return null;
  let left = start;
  const ink = words.map(word => {
    const text = worksheetMathText(word, left, axis + WORKSHEET_MATH_ROW_BASELINE, textWidth(place, word));
    left += text.rect.w + WORKSHEET_MATH_GAP;
    return text;
  });
  const y = Math.min(...ink.map(mark => mark.rect.y));
  const end = Math.max(...ink.map(mark => mark.rect.y + mark.rect.h));
  const question: Rect = { x: start, y, w: place.fixedMathCells ? x - WORKSHEET_MATH_GAP - start : width, h: end - y };
  return { label, ink, question, area: { answer, reach }, name: part.name };
}
