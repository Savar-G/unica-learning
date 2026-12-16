import { PRINT_RULES, type Answer, type AnswerPart, type BookItem, type EquationFace, type Face, type Ink, type Rect } from "../contract";
import type { AnswerArea, ItemPlace } from "./template-types";
import { BOOK_REWRITE_ASIDE_LABEL, FRACTION_GAP, fractionAtomWidth, fractionAtoms, fractionDenominator, fractionReach, resultReach, monoText, monoWidth, paintFractionAtom } from "./stacked-fraction-line";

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
export interface GuidedFinalRail { left?: number; rewriteAside?: true }

type FractionRow = Pick<BookItem, "face" | "answer">;
export function hasMixedBookGuides(items: readonly FractionRow[]): boolean {
  let guided = false, plain = false;
  for (const { face, answer } of items) {
    if (!bookGuidedFinalBlank(face, answer)) continue;
    if (answer.parts.length > 1) guided = true;
    else plain = true;
  }
  return guided && plain;
}

export function bookGuidedPlace(place: ItemPlace, face: EquationFace, answer: Answer, finalColumn?: GuidedFinalRail, number = 1, axisHint?: number) {
  if (!("guidedFraction" in place) || !place.bookFraction) return null;
  const { slot } = place;
  const original = fractionAtoms(face.tokens);
  if (!original?.some(term => term.kind === "fraction")) return null;
  const final = bookGuidedFinalBlank(face, answer);
  const rewriteAside = Boolean(final && finalColumn?.rewriteAside);
  const firstEquals = original.findIndex(term => term.kind === "text" && term.text === "=");
  const rewrite = rewriteAside && firstEquals >= 0 ? original.slice(firstEquals + 1, -2) : [];
  const terms = rewrite.length ? [...original.slice(0, firstEquals), ...original.slice(-2)] : original;
  const hasGuide = terms.some(term => term.kind === "blank" && term.denominator);
  const splitAt = hasGuide ? terms.findIndex(term => term.kind === "text" && term.text === "=") + 1 : terms.length;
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
  const rail = finalColumn?.left;
  const optical = FRACTION_GAP - WORKSHEET_EQUALS_BOX_GAP;
  const alignedLeft = finalEquals !== undefined && rail !== undefined
    ? left + rail - naturalAnswer + (place.leftAnchored && !place.issuedLayout ? optical : 0) : left;
  const axis = axisHint ?? slot.y + (slot.h - (folds ? 31 : 0)) / 2 + (hasGuide ? 2 : 0);
  const numberInk = monoText(labelText, slot.x, axis + 4);
  const ink: Ink[] = [];
  const areas: (AnswerArea & { part: string })[] = [];
  // In mixed practice leave the worked rewrite beside the response. A slightly wider
  // final fraction bar takes up the difference between short and long prompts on the rail.
  const bar = rewriteAside ? terms.findLastIndex(term => term.kind === "fraction") : -1;
  const barExtra = bar >= 0 && rail !== undefined ? Math.max(0, rail - naturalAnswer + optical) : 0;
  // Keep label positions and natural fraction widths. Only the line ending
  // at the result uses the rail. Mixed guided pages retain their aside layout.
  const finalStart = rewriteAside || place.leftAnchored && place.issuedLayout ? left : alignedLeft;
  let x = folds ? left : finalStart;
  for (const [i, term] of terms.entries()) {
    if (folds && i === splitAt) x = finalStart;
    const y = axis + (folds && i >= splitAt ? 31 : 0);
    const extra = i === bar ? barExtra : 0;
    const w = widths[i] + extra;
    if (term.kind === "blank") {
      const part = answer.parts.find(key => key.name === term.name);
      if (!part || Boolean(term.denominator) !== isNumerator(part)) return null;
      const box = term.denominator ? NUMERATOR_BOX : FRACTION_BOX;
      if (term.name === final && rail !== undefined) x = rail;
      else if (term.name === final && place.leftAnchored && finalEquals !== undefined) x -= optical;
      const area = rect(x, y - (term.denominator ? box.h : box.h / 2), box.w, box.h);
      const clear = term.denominator ? fractionReach : resultReach;
      areas.push({ part: part.name, answer: area,
        reach: rect(x - clear.left, area.y - clear.top, area.w + clear.left + clear.right, area.h + clear.top + clear.bottom) });
      if (term.denominator) ink.push(fractionDenominator(term.denominator, area));
    } else {
      const opticalOffset = !place.leftAnchored && i === finalEquals ? optical : 0;
      ink.push(...paintFractionAtom(term, x + opticalOffset, y, i >= splitAt, extra));
    }
    x += w + FRACTION_GAP;
  }
  if (rewrite.length) {
    const result = areas.find(area => area.part === final)!;
    const title = BOOK_REWRITE_ASIDE_LABEL;
    let next = right(result.reach) + 6;
    ink.push(monoText(title, next, axis + 5));
    next += monoWidth(title) + FRACTION_GAP;
    for (const term of rewrite) {
      if (term.kind === "blank") {
        if (!term.denominator || !answer.parts.some(part => part.name === term.name && isNumerator(part))) return null;
        const area = rect(next, axis - NUMERATOR_BOX.h, NUMERATOR_BOX.w, NUMERATOR_BOX.h);
        const { left, right, top, bottom } = fractionReach;
        areas.push({ part: term.name, answer: area, reach: rect(next - left, area.y - top, area.w + left + right, area.h + top + bottom) });
        ink.push(fractionDenominator(term.denominator, area));
      } else {
        ink.push(...paintFractionAtom(term, next, axis, true));
      }
      next += fractionAtomWidth(term, true) + FRACTION_GAP;
    }
    areas.sort((a, b) => answer.parts.findIndex(part => part.name === a.part) - answer.parts.findIndex(part => part.name === b.part));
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
  const mixed = places.some(place => place && "guidedFraction" in place && place.bookFraction && place.leftAnchored && !place.issuedLayout) && hasMixedBookGuides(items);
  const rewriteAside = mixed ? { rewriteAside: true as const } : undefined;
  let left: number | undefined;
  for (const [i, { face, answer, number }] of items.entries()) {
    const place = places[i];
    if (!place || !("guidedFraction" in place) || !place.bookFraction || face.kind !== "equation") continue;
    const final = bookGuidedFinalBlank(face, answer);
    if (!final) continue;
    const x = bookGuidedPlace(place, face, answer, rewriteAside, number)?.areas.find(area => area.part === final)?.answer.x;
    if (x !== undefined) left = Math.max(x, left ?? x);
  }
  return left === undefined ? undefined : { left, ...rewriteAside };
}
