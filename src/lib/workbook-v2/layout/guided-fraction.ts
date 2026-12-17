import { CONTENT_WIDTH, contentLeft, faceTokenText, PRINT_RULES, type Answer, type AnswerPart, type BookItem, type EquationFace, type Face, type Rect, type Side } from "../contract";
import type { ItemPlace, PageTemplate, TokenCell } from "./template-types";
import { tokenRole } from "../type-roles";
import { frame } from "./page-frame";
import { roleTextWidth } from "./text-width";
import { WORKSHEET_MATH_GAP, worksheetAnswerGap, worksheetMathWidth } from "./worksheet-math-ink";

export const GUIDED_FRACTION_TEMPLATE = "guided-fractions-1x6";
export const LEVEL_FIVE_FRACTIONS = "book-compact-fractions";
export const LEVEL_FIVE_FRACTION_EXAMPLE = "example-book-compact-fractions";
export const LEVEL_FIVE_GUIDED_EXAMPLE = "example-book-compact-guided-fractions";
export const LEVEL_FIVE_DENSE_GUIDED_EXAMPLE = "example-book-compact-dense-guided-fractions";
export const isCompactBookFraction = (id: string) =>
  id === LEVEL_FIVE_FRACTIONS || id === LEVEL_FIVE_FRACTION_EXAMPLE || id === LEVEL_FIVE_GUIDED_EXAMPLE || id === LEVEL_FIVE_DENSE_GUIDED_EXAMPLE;
export const isBookFractionTemplate = (id: string): boolean => id === "book-guided-fractions" || id === "example-book-guided-fractions" || id === "example-book-fractions-1x8" || isCompactBookFraction(id);
export const isGuidedFractionTemplate = (id: string): boolean => id === GUIDED_FRACTION_TEMPLATE || isBookFractionTemplate(id);
export const NUMERATOR_RIGHT_REACH = 5;
export const NUMERATOR_LEFT_REACH = 8;

const { answer: box, reach, textHeight, label } = PRINT_RULES;
const inset = label.w;
const rowStart = 10;
const secondLineStart = 39;
const right = ({ x, w }: Rect) => x + w;
const bottom = ({ y, h }: Rect) => y + h;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

export const isNumerator = (part: AnswerPart) => part.kind === "whole-number";

export function guidedFinalBlank(face: Face, answer: Answer): string | undefined {
  if (face.kind !== "equation") return undefined;
  const equals = face.tokens.at(-2), last = face.tokens.at(-1), part = answer.parts.at(-1);
  return equals && "text" in equals && equals.text === "=" &&
    last && "blank" in last && part?.kind === "fraction" && part.name === last.blank ? part.name : undefined;
}

export function guidedBoxWidth(part: AnswerPart): number {
  return Math.max(isNumerator(part) ? 24 + 12 * part.value.length : box.minWidth, (part.value.length + 1) * box.perCharacter);
}

export interface GuidedFractionPlace {
  guidedFraction: true;
  bookFraction?: true;
  leftAnchored?: boolean;
  sourceLayout?: true;
  slot: Rect;
  label: Rect;
  question: Rect;
}

export function guidedFractionSlots(side: Side, count: number, start = 103, bookFraction?: true, leftAnchored = false, end = 696): GuidedFractionPlace[] {
  const band = rect(contentLeft(side), start, CONTENT_WIDTH, end - start);
  return Array.from({ length: count }, (_, i) => {
    const h = band.h / count, y = band.y + i * h;
    return {
      guidedFraction: true,
      ...(bookFraction && { bookFraction }),
      ...(leftAnchored && { leftAnchored }),
      slot: rect(band.x, y, band.w, h),
      label: rect(band.x, y, label.w, textHeight),
      question: rect(band.x + inset, y, band.w - inset, h),
    };
  });
}

function isFractionPrompt({ tokens: [first] }: EquationFace): boolean {
  if (!first || "blank" in first) return false;
  if ("text" in first) return /^[1-9]\d*\/[1-9]\d*$/.test(first.text);
  const row = first.notation;
  if (row.kind !== "row" || row.items.length !== 3) return false;
  const [left, sign, right] = row.items;
  return left.kind === "frac" && right.kind === "frac" && sign.kind === "sign" && sign.sign === "+";
}

export function guidedFractionPlace(place: ItemPlace, face: EquationFace, answer: Answer, finalColumn?: number) {
  if (!("guidedFraction" in place) || !isFractionPrompt(face)) return null;
  const { slot } = place;
  const { tokens } = face;
  const finalBlank = guidedFinalBlank(face, answer);
  const parts = new Map(answer.parts.map(part => [part.name, part]));
  const leftReach = (part: AnswerPart) => isNumerator(part) ? NUMERATOR_LEFT_REACH : reach.left;
  const widthOf = (token: EquationFace["tokens"][number]) => {
    if ("blank" in token) {
      const part = parts.get(token.blank);
      return part ? leftReach(part) + guidedBoxWidth(part) + (isNumerator(part) ? NUMERATOR_RIGHT_REACH : reach.right) : Infinity;
    }
    const text = faceTokenText(token);
    return "notation" in token ? text.length * 10 + 1 : roleTextWidth(text, tokenRole(text)) + 6;
  };
  const widths = tokens.map(widthOf);
  const available = slot.w - inset;
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  const left = slot.x + inset;
  const finalAdvance = widths.at(-1) ?? 0;
  const inlineFinal = left + totalWidth - finalAdvance + reach.left;
  const needsFold = totalWidth > available || (finalBlank !== undefined && finalColumn !== undefined && finalColumn < inlineFinal - 1e-8);
  const guided = answer.parts.length > 1 && answer.parts.at(-1)?.kind === "fraction";
  const split = guided && (answer.parts.length === 3 || needsFold)
    ? tokens.findIndex(token => "text" in token && token.text === "=") + 1 : 0;
  const finalLineWidth = widths.slice(split).reduce((sum, part) => sum + part, 0);
  // Move the whole line ending in the result, so its working stays together.
  const finalLineStart = finalBlank !== undefined && finalColumn !== undefined
    ? finalColumn - finalLineWidth + finalAdvance - reach.left
    : left + (split ? Math.max(0, (available - finalLineWidth) / 2) : 0);
  if (finalLineStart < left - 1e-8) return null;
  const lineTop = slot.y + (split ? 0 : rowStart + (box.minHeight - textHeight) / 2);
  const rowY = (i: number) => slot.y + (split === 0 ? rowStart : i < split ? -(box.minHeight - textHeight) / 2 : secondLineStart);
  let x = left;
  let end = x;
  const cells: TokenCell[] = [];
  for (const [i, token] of tokens.entries()) {
    if (i === split) x = finalLineStart;
    const y = rowY(i), width = widths[i];
    if (!Number.isFinite(width) || x + width > right(slot) + 1e-8) return null;
    if ("blank" in token) {
      const part = parts.get(token.blank)!;
      const answerX = x + leftReach(part);
      const trim = part.name === finalBlank ? reach.left - WORKSHEET_MATH_GAP : 0;
      cells.push({ text: null, area: {
        answer: rect(answerX, y, guidedBoxWidth(part), box.minHeight),
        reach: rect(x + trim, y - reach.top, width - trim, box.minHeight + reach.top + reach.bottom),
      } });
    } else if (finalBlank !== undefined && i === tokens.length - 2) {
      const equalsWidth = worksheetMathWidth("=");
      const equalsX = x + width + reach.left - worksheetAnswerGap("=") - equalsWidth;
      cells.push({ area: null, align: "left", text: rect(equalsX, y + (box.minHeight - textHeight) / 2, equalsWidth, textHeight) });
    } else {
      const previous = tokens[i - 1];
      const denominator = ("text" in token && token.text.startsWith("/")) || (previous && "text" in previous && previous.text === "/");
      const h = "notation" in token ? box.minHeight : textHeight;
      cells.push({ area: null, align: denominator ? "left" : undefined, text: rect(x, y + (box.minHeight - h) / 2, width, h) });
    }
    x += width;
    end = Math.max(end, x);
  }

  const y = rowY(tokens.length - 1) + box.minHeight + reach.bottom;
  if (y > bottom(slot) + 1e-8) return null;
  const workingHeight = bottom(slot) - y;
  return {
    cells,
    label: { ...place.label, y: lineTop },
    question: rect(slot.x + inset, slot.y, end - slot.x - inset, y - slot.y),
    work: workingHeight >= PRINT_RULES.workLine ? rect(slot.x + inset, y, available, workingHeight) : null,
  };
}

/** Use the widest natural row where possible, reserving enough space for every result and its reach. */
export function guidedFinalColumn(places: readonly (ItemPlace | undefined)[], items: readonly Pick<BookItem, "face" | "answer">[]): number | undefined {
  let left: number | undefined;
  let limit = Infinity;
  for (const [i, { face, answer }] of items.entries()) {
    const place = places[i];
    if (!place || !("guidedFraction" in place) || place.bookFraction || face.kind !== "equation" || guidedFinalBlank(face, answer) === undefined) continue;
    const area = guidedFractionPlace(place, face, answer)?.cells.at(-1)?.area;
    if (!area) continue;
    const edge = area.answer.x;
    left = Math.max(edge, left ?? edge);
    limit = Math.min(limit, right(place.slot) - (right(area.reach) - edge));
  }
  return left === undefined ? undefined : Math.min(left, limit);
}

const guidedSide = (side: Side) => ({ frame: frame(side), places: guidedFractionSlots(side, 6) });
export const guidedFractions: PageTemplate<GuidedFractionPlace> = {
  id: GUIDED_FRACTION_TEMPLATE, faces: ["equation"],
  holds: { "places in its line": 11, "characters in a number": 30, "characters in an answer": 7 },
  sides: { front: guidedSide("front"), back: guidedSide("back") },
};
