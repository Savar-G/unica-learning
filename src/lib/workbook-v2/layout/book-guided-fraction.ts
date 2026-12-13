import { PRINT_RULES, type Answer, type AnswerPart, type BookItem, type EquationFace, type Face, type Ink, type Rect } from "../contract";
import type { AnswerArea, ItemPlace } from "./template-types";
import { FRACTION_GAP, fractionAtomWidth, fractionAtoms, fractionDenominator, fractionReach, resultReach, monoText, monoWidth, paintFractionAtom } from "./stacked-fraction-line";

import { FRACTION_BOX, NUMERATOR_BOX } from "./stacked-fraction-geometry";
import { WORKSHEET_EQUALS_BOX_GAP } from "./worksheet-math-ink";

const { reach } = PRINT_RULES;
const right = ({ x, w }: Rect) => x + w;
const bottom = ({ y, h }: Rect) => y + h;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

const isNumerator = (part: AnswerPart) => part.kind === "whole-number";

/** The finished result is the final blank. A numerator in a rewrite stays with its given denominator. */
export function bookGuidedFinalBlank(face: Face, answer: Answer): string | undefined {
  const last = face.kind === "equation" ? face.tokens.at(-1) : undefined;
  const part = answer.parts.at(-1);
  return last && "blank" in last && part?.name === last.blank && !isNumerator(part) ? part.name : undefined;
}
export interface GuidedFinalRail { left: number }

export function bookGuidedPlace(place: ItemPlace, face: EquationFace, answer: Answer, finalColumn?: GuidedFinalRail, number = 1, axisHint?: number) {
  if (!("guidedFraction" in place) || !place.bookFraction) return null;
  const { slot } = place;
  const terms = fractionAtoms(face.tokens);
  if (!terms?.some(term => term.kind === "fraction")) return null;
  const hasGuide = terms.some(term => term.kind === "blank" && term.denominator);
  const splitAt = hasGuide ? terms.findIndex(term => term.kind === "text" && term.text === "=") + 1 : terms.length;
  const final = bookGuidedFinalBlank(face, answer);
  const labelText = `(${number})`;
  const left = slot.x + monoWidth(labelText) + FRACTION_GAP;
  const widths = terms.map((term, i) => fractionAtomWidth(term, i >= splitAt));
  const needed = (widths.reduce((sum, w) => sum + w + FRACTION_GAP, 0) - FRACTION_GAP);
  const finish = right(slot) - reach.right;
  const folds = left + needed > finish && splitAt < terms.length;
  const finalLine = folds ? splitAt : 0;
  const equals = terms.at(-2);
  const finalEquals = final && equals?.kind === "text" && equals.text === "=" && finalLine <= terms.length - 2
    ? terms.length - 2 : undefined;
  const naturalAnswer = left + widths.slice(finalLine, -1).reduce((sum, width) => sum + width + FRACTION_GAP, 0);
  const alignedLeft = finalEquals !== undefined && finalColumn ? left + finalColumn.left - naturalAnswer : left;
  const axis = axisHint ?? slot.y + (slot.h - (folds ? 31 : 0)) / 2 + (hasGuide ? 2 : 0);
  const numberInk = monoText(labelText, slot.x, axis + 4);
  const ink: Ink[] = [];
  const areas: (AnswerArea & { part: string })[] = [];
  const optical = FRACTION_GAP - WORKSHEET_EQUALS_BOX_GAP;
  const finalStart = alignedLeft + (place.opticalLine && finalEquals !== undefined ? optical : 0);
  let x = folds ? left : finalStart;
  for (const [i, term] of terms.entries()) {
    if (folds && i === splitAt) x = finalStart;
    const y = axis + (folds && i >= splitAt ? 31 : 0);
    const w = widths[i];
    if (term.kind === "blank") {
      const part = answer.parts.find(key => key.name === term.name);
      if (!part || Boolean(term.denominator) !== isNumerator(part)) return null;
      const box = term.denominator ? NUMERATOR_BOX : FRACTION_BOX;
      if (term.name === final && finalColumn) x = finalColumn.left;
      else if (term.name === final && place.opticalLine && finalEquals !== undefined) x -= optical;
      const area = rect(x, y - (term.denominator ? box.h : box.h / 2), box.w, box.h);
      const clear = term.denominator ? fractionReach : resultReach;
      areas.push({ part: part.name, answer: area,
        reach: rect(x - clear.left, area.y - clear.top, area.w + clear.left + clear.right, area.h + clear.top + clear.bottom) });
      if (term.denominator) ink.push(fractionDenominator(term.denominator, area));
    } else {
      const opticalOffset = !place.opticalLine && i === finalEquals ? optical : 0;
      ink.push(...paintFractionAtom(term, x + opticalOffset, y, i >= splitAt));
    }
    x += w + FRACTION_GAP;
  }
  const rects = [...ink.map(mark => mark.rect), ...areas.map(area => area.reach)];
  const top = Math.min(...rects.map(rect => rect.y));
  const end = Math.max(...rects.map(right));
  const low = Math.max(...rects.map(bottom));
  if (end > right(slot) + 0.01 || top < slot.y - 0.01 || low > bottom(slot) + 0.01) return null;
  return { ink, areas, label: numberInk.rect, numberInk, question: rect(left - FRACTION_GAP, top, end - left + FRACTION_GAP, low - top), work: null };
}

/** Use the widest finished expression, leaving the numerator boxes inline. */
export function bookGuidedColumn(places: readonly (ItemPlace | undefined)[], items: readonly Pick<BookItem, "face" | "answer" | "number">[]): GuidedFinalRail | undefined {
  let left: number | undefined;
  for (const [i, { face, answer, number }] of items.entries()) {
    const place = places[i];
    if (!place || !("guidedFraction" in place) || !place.bookFraction || face.kind !== "equation") continue;
    const final = bookGuidedFinalBlank(face, answer);
    if (!final) continue;
    const x = bookGuidedPlace(place, face, answer, undefined, number)?.areas.find(area => area.part === final)?.answer.x;
    if (x !== undefined) left = Math.max(x, left ?? x);
  }
  return left === undefined ? undefined : { left };
}
