import { CONTENT_WIDTH, contentLeft, faceTokenText, PRINT_RULES, type Answer, type AnswerPart, type EquationFace, type Rect, type Side } from "../contract";
import type { ItemPlace, PageTemplate, TokenCell } from "./template-types";
import { tokenRole } from "../type-roles";
import { frame } from "./page-frame";
import { roleTextWidth } from "./text-width";

export const GUIDED_FRACTION_TEMPLATE = "guided-fractions-1x6";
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
export function guidedBoxWidth(part: AnswerPart): number {
  return Math.max(isNumerator(part) ? 24 + 12 * part.value.length : box.minWidth, (part.value.length + 1) * box.perCharacter);
}

export interface GuidedFractionPlace {
  guidedFraction: true;
  slot: Rect;
  label: Rect;
  question: Rect;
}

export function guidedFractionSlots(side: Side, count: number): GuidedFractionPlace[] {
  const band = rect(contentLeft(side), 103, CONTENT_WIDTH, 593);
  return Array.from({ length: count }, (_, i) => {
    const h = band.h / count, y = band.y + i * h;
    return {
      guidedFraction: true,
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

export function guidedFractionPlace(place: ItemPlace, face: EquationFace, answer: Answer) {
  if (!("guidedFraction" in place) || !isFractionPrompt(face)) return null;
  const { slot } = place;
  const { tokens } = face;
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
  const tooWide = widths.reduce((sum, width) => sum + width, 0) > available;
  const guided = answer.parts.length > 1 && answer.parts.at(-1)?.kind === "fraction";
  const split = guided && (answer.parts.length === 3 || tooWide)
    ? tokens.findIndex(token => "text" in token && token.text === "=") + 1 : 0;
  const rewriteWidth = widths.slice(split).reduce((sum, part) => sum + part, 0);
  const lineTop = slot.y + (split ? 0 : rowStart + (box.minHeight - textHeight) / 2);
  const rowY = (i: number) => slot.y + (split === 0 ? rowStart : i < split ? -(box.minHeight - textHeight) / 2 : secondLineStart);
  let x = slot.x + inset;
  let end = x;
  const cells: TokenCell[] = [];
  for (const [i, token] of tokens.entries()) {
    if (split && i === split) x = slot.x + inset + Math.max(0, (available - rewriteWidth) / 2);
    const y = rowY(i), width = widths[i];
    if (!Number.isFinite(width) || x + width > right(slot) + 1e-8) return null;
    if ("blank" in token) {
      const part = parts.get(token.blank)!;
      cells.push({ text: null, area: {
        answer: rect(x + leftReach(part), y, guidedBoxWidth(part), box.minHeight),
        reach: rect(x, y - reach.top, width, box.minHeight + reach.top + reach.bottom),
      } });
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


const guidedSide = (side: Side) => ({ frame: frame(side), places: guidedFractionSlots(side, 6) });
export const guidedFractions: PageTemplate<GuidedFractionPlace> = {
  id: GUIDED_FRACTION_TEMPLATE, faces: ["equation"],
  holds: { "places in its line": 11, "characters in a number": 30, "characters in an answer": 7 },
  sides: { front: guidedSide("front"), back: guidedSide("back") },
};
