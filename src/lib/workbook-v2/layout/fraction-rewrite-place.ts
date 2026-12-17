import { CONTENT_WIDTH, PRINT_RULES, contentLeft, practiceTemplate, type Answer, type Face, type Ink, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { frame } from "./page-frame";
import { roleTextWidth } from "./text-width";
import type { AnswerArea, PageTemplate, PlaceFrame } from "./template-types";
import { WORKSHEET_EQUALS_BOX_GAP, worksheetMathWidth } from "./worksheet-math-ink";
import { REFERENCE_LABEL_GAP } from "./reference-label-gap";

export const STACKED_REWRITE_TEMPLATE = "book-rewrite-pairs-1x8";
export const TRIPLE_REWRITE_TEMPLATE = "book-rewrite-triples-1x6";
const FITTED_DENOMINATOR_HEIGHT = 15;
export const STACKED_REWRITE_LAST_BOX_BOTTOM = 684.236;
export const isStackedRewriteFront = (id: string, side: Side): boolean => practiceTemplate(id) === STACKED_REWRITE_TEMPLATE && side === "front";
export const stackedRewriteNumeratorDigits = (id: string, side: Side) =>
  id === TRIPLE_REWRITE_TEMPLATE ? 4 as const : isStackedRewriteFront(id, side) ? 3 as const : undefined;

export const REWRITE_TEMPLATES = {
  "fraction-rewrite-singles-2x6": "slash",
  "fraction-rewrite-stacked-1x6": "stack",
  "fraction-rewrite-pairs-2x4": "pair",
  [STACKED_REWRITE_TEMPLATE]: "pair",
  [TRIPLE_REWRITE_TEMPLATE]: "triple",
} as const;
export type RewriteStyle = (typeof REWRITE_TEMPLATES)[keyof typeof REWRITE_TEMPLATES];
export const rewriteStyle = (id: string): RewriteStyle | undefined => {
  const practice = practiceTemplate(id);
  return Object.hasOwn(REWRITE_TEMPLATES, practice) ? REWRITE_TEMPLATES[practice as keyof typeof REWRITE_TEMPLATES] : undefined;
};
export const REWRITE_BOX = { w: 42, h: 34 };
export const rewriteBox = (style: RewriteStyle) => style === "triple" ? { ...REWRITE_BOX, w: 56 } : REWRITE_BOX;
export const REWRITE_GAP = 4;
export const DEFAULT_REWRITE_NUMERATOR_DIGITS = 2;
// Keep the existing box edge while using the real advance of the equals sign.
export const REWRITE_EQUALS_OFFSET = 2 * REWRITE_GAP - WORKSHEET_EQUALS_BOX_GAP
  + roleTextWidth("=", PRINTED_ROLES.tokens) - worksheetMathWidth("=");
const BELOW_BOX = 2;
const SUBROW = 74;
const TEXT_HEIGHT = PRINT_RULES.textHeight;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;

export interface RewritePlace extends PlaceFrame { rewrite: RewriteStyle; pairedOnLine?: true; maxNumeratorDigits?: 3 | 4; leftAnchored?: true; secondTermOffset?: number; issuedLayout?: true }
interface Term { numerator: string; denominator: string; blank: string; target: string }

export function rewriteNumeratorFits(value: string, maxDigits = DEFAULT_REWRITE_NUMERATOR_DIGITS): boolean {
  return value.length <= maxDigits && /^\d+$/.test(value);
}

/** The native single or double rewrite face retains its slash notation for replay. */
export function rewriteTerms(face: Face): Term[] | null {
  if (face.kind !== "equation" || (![5, 10, 15].includes(face.tokens.length))) return null;
  const target = face.tokens.length === 15 ? /^[1-9]\d{0,3}$/ : /^[1-9]\d{0,2}$/;
  const terms: Term[] = [];
  for (let at = 0; at < face.tokens.length; at += 5) {
    const [source, equals, blank, slash, suffix] = face.tokens.slice(at, at + 5);
    const values = "text" in source && /^([1-9]\d?)\/([1-9]\d?)$/.exec(source.text);
    if (!values || !("text" in equals) || equals.text !== "=" || !("blank" in blank) ||
        !("text" in slash) || slash.text !== "/" || !("text" in suffix) || !target.test(suffix.text)) return null;
    terms.push({ numerator: values[1], denominator: values[2], blank: blank.blank, target: suffix.text });
  }
  return terms;
}

export const rewriteTermCount = (style: RewriteStyle) => style === "triple" ? 3 : style === "pair" ? 2 : 1;
const labelWidth = (number: number) => roleTextWidth(`(${number})`, PRINTED_ROLES.tokens);
const stackedWidth = ({ numerator, denominator }: Term) =>
  Math.max(roleTextWidth(numerator, tokenRole(numerator)), roleTextWidth(denominator, tokenRole(denominator))) + 4;
const textHeightAt = (axis: number) => axis - TEXT_HEIGHT / 2;
type DrawnText = Extract<Ink, { kind: "text" }>;

function text(value: string, x: number, y: number, w = roleTextWidth(value, tokenRole(value)), align: DrawnText["align"] = "left"): DrawnText {
  return { kind: "text", text: value, role: tokenRole(value), rect: rect(x, y, w, TEXT_HEIGHT), align };
}

/** The answer's bottom edge is the only bar over the given denominator. */
export function numeratorReach(answer: Rect, style: RewriteStyle): Rect {
  const { bottom: margin } = PRINT_RULES.reach;
  const top = 2.5;
  return rect(answer.x - REWRITE_GAP, answer.y - top, answer.w + 2 * REWRITE_GAP, answer.h + top + (style === "slash" ? margin : BELOW_BOX));
}

function drawTerm(term: Term, style: RewriteStyle, x: number, y: number, compact: boolean, fitted: boolean): { ink: Ink[]; area: AnswerArea } {
  const stacked = style !== "slash";
  const height = compact ? 16 : TEXT_HEIGHT;
  const print = (value: string, x: number, y: number, width?: number, align?: DrawnText["align"], h = height): DrawnText => {
    const ink = text(value, x, y, width, align);
    return { ...ink, rect: { ...ink.rect, h } };
  };
  const box = rewriteBox(style);
  const boxTop = y + 10;
  const axis = stacked ? boxTop + box.h : boxTop + box.h / 2;
  const lineTop = axis - height / 2;
  const slashPrompt = `${term.numerator}/${term.denominator}`;
  const sourceWidth = style === "triple" ? roleTextWidth("99", tokenRole("99")) + 4
    : stacked ? stackedWidth(term)
      : roleTextWidth(slashPrompt, tokenRole(slashPrompt));
  const equals = print("=", x + sourceWidth + REWRITE_EQUALS_OFFSET, lineTop, worksheetMathWidth("="));
  const answer = rect(right(equals.rect) + WORKSHEET_EQUALS_BOX_GAP, boxTop, box.w, box.h);
  const reach = numeratorReach(answer, style);
  const denominatorTop = bottom(reach);
  const denominatorHeight = fitted ? FITTED_DENOMINATOR_HEIGHT : height;
  const source: Ink[] = stacked ? [
    print(term.numerator, x, axis - height - 2, sourceWidth, "center"),
    { kind: "fill", rect: rect(x, axis - PRINT_RULES.line.height / 2, sourceWidth, PRINT_RULES.line.height), color: "black" },
    print(term.denominator, x, denominatorTop, sourceWidth, "center", denominatorHeight),
  ] : [print(slashPrompt, x, lineTop)];
  const suffix = stacked
    ? [print(term.target, answer.x, denominatorTop, answer.w, "center", denominatorHeight)]
    : [print("/", right(reach), lineTop), print(term.target, right(reach) + roleTextWidth("/", tokenRole("/")), lineTop)];
  return { ink: [...source, equals, ...suffix], area: { answer, reach } };
}

export function placeRewrite(place: RewritePlace, face: Face, key: Answer, number: number): { label: Rect; question: Rect; ink: Ink[]; areas: (AnswerArea & { part: string })[] } | null {
  const { slot, rewrite: style, maxNumeratorDigits } = place;
  const terms = rewriteTerms(face);
  if (!terms || terms.length !== rewriteTermCount(style) || key.parts.length !== terms.length ||
      !key.parts.every((part, i) => part.name === terms[i].blank && part.kind === "whole-number" && rewriteNumeratorFits(part.value, maxNumeratorDigits))) return null;
  const width = labelWidth(number);
  const first = terms[0];
  const inset = (stackedWidth(first) - Math.max(worksheetMathWidth(first.numerator), worksheetMathWidth(first.denominator))) / 2;
  const x = slot.x + (place.leftAnchored
    ? worksheetMathWidth(`(${number})`) + REFERENCE_LABEL_GAP.stackedRewrite - inset : width + REWRITE_GAP);
  const draws = terms.map((term, i) => drawTerm(
    term, style, place.secondTermOffset !== undefined && i === 1 && !place.issuedLayout
      ? slot.x + place.secondTermOffset
      : x + (place.pairedOnLine ? i * (CONTENT_WIDTH / rewriteTermCount(style)) : 0),
    slot.y + (place.pairedOnLine ? 0 : i * SUBROW), place.pairedOnLine === true, place.pairedOnLine === true && maxNumeratorDigits !== undefined,
  ));
  const ink = draws.flatMap((draw) => draw.ink);
  const high = Math.max(...ink.map((mark) => bottom(mark.rect)), ...draws.map((draw) => bottom(draw.area.reach)));
  const wide = Math.max(...ink.map((mark) => right(mark.rect)), ...draws.map((draw) => right(draw.area.reach)));
  if (high > bottom(slot) + 0.001 || wide > right(slot) + 0.001) return null;
  const axis = style === "slash" ? draws[0].area.answer.y + REWRITE_BOX.h / 2 : bottom(draws[0].area.answer);
  return {
    label: rect(slot.x, textHeightAt(axis), width, TEXT_HEIGHT),
    question: rect(x, slot.y, wide - x, high - slot.y),
    ink,
    areas: draws.map((draw, i) => ({ ...draw.area, part: terms[i].blank })),
  };
}

function layoutOf(id: string, rewrite: RewriteStyle, columns: number, rows: number, pitch: number, pairedOnLine = false): PageTemplate<RewritePlace> {
  const step = (CONTENT_WIDTH + 10) / columns;
  const sideOf = (side: Side) => {
    const maxNumeratorDigits = stackedRewriteNumeratorDigits(id, side);
    const pageFrame = frame(side);
    return { frame: pageFrame, places: Array.from({ length: columns * rows }, (_, i): RewritePlace => {
      const x = contentLeft(side) + i % columns * step;
      // Keep the approved spacing of the paired terms and leave the QR column outside the fitted row envelope.
      const width = id === STACKED_REWRITE_TEMPLATE && maxNumeratorDigits ? pageFrame.qr.x - PRINT_RULES.line.gap - x : step - 10;
      const slot = rect(x, 90 + Math.floor(i / columns) * pitch, width, pitch);
      // Keep each equation compact and give the second one its own column.
      const secondTermOffset = id === STACKED_REWRITE_TEMPLATE ? 3 * CONTENT_WIDTH / 4 - REWRITE_BOX.w : undefined;
      return { rewrite, secondTermOffset, ...(pairedOnLine && { pairedOnLine: true as const }), ...(maxNumeratorDigits && { maxNumeratorDigits }),
        slot, label: rect(slot.x, slot.y, PRINT_RULES.label.w, TEXT_HEIGHT), question: slot };
    }) };
  };
  return {
    id, faces: ["equation"], holds: { "places in its line": rewriteTermCount(rewrite) * 5, "characters in a number": 5, "characters in an answer": rewrite === "triple" ? 4 : DEFAULT_REWRITE_NUMERATOR_DIGITS },
    sides: { front: sideOf("front"), back: sideOf("back") },
  };
}
export const rewriteLayouts: readonly PageTemplate<RewritePlace>[] = [
  layoutOf("fraction-rewrite-singles-2x6", "slash", 2, 6, 100),
  layoutOf("fraction-rewrite-stacked-1x6", "stack", 1, 6, 100),
  layoutOf("fraction-rewrite-pairs-2x4", "pair", 2, 4, 148),
  layoutOf(STACKED_REWRITE_TEMPLATE, "pair", 1, 8, 75, true),
  layoutOf(TRIPLE_REWRITE_TEMPLATE, "triple", 1, 6, 100, true),
];
