import { CONTENT_WIDTH, PRINT_RULES, contentLeft, type Answer, type Face, type Ink, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { frame } from "./page-frame";
import { roleTextWidth } from "./text-width";
import type { AnswerArea, PageTemplate, PlaceFrame } from "./template-types";

export const REWRITE_TEMPLATES = {
  "fraction-rewrite-singles-2x6": "slash",
  "fraction-rewrite-stacked-1x6": "stack",
  "fraction-rewrite-pairs-2x4": "pair",
} as const;
export type RewriteStyle = (typeof REWRITE_TEMPLATES)[keyof typeof REWRITE_TEMPLATES];
export const rewriteStyle = (id: string): RewriteStyle | undefined => Object.hasOwn(REWRITE_TEMPLATES, id) ? REWRITE_TEMPLATES[id as keyof typeof REWRITE_TEMPLATES] : undefined;
export const REWRITE_BOX = { w: 42, h: 34 };
export const REWRITE_GAP = 4;
const BELOW_BOX = 2;
const SUBROW = 74;
const TEXT_HEIGHT = PRINT_RULES.textHeight;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;

export interface RewritePlace extends PlaceFrame { rewrite: RewriteStyle }
interface Term { numerator: string; denominator: string; blank: string; target: string }

/** The native single or double rewrite face retains its slash notation for replay. */
export function rewriteTerms(face: Face): Term[] | null {
  if (face.kind !== "equation" || (face.tokens.length !== 5 && face.tokens.length !== 10)) return null;
  const terms: Term[] = [];
  for (let at = 0; at < face.tokens.length; at += 5) {
    const [source, equals, blank, slash, suffix] = face.tokens.slice(at, at + 5);
    const values = "text" in source && /^([1-9]\d?)\/([1-9]\d?)$/.exec(source.text);
    if (!values || !("text" in equals) || equals.text !== "=" || !("blank" in blank) ||
        !("text" in slash) || slash.text !== "/" || !("text" in suffix) || !/^[1-9]\d{0,2}$/.test(suffix.text)) return null;
    terms.push({ numerator: values[1], denominator: values[2], blank: blank.blank, target: suffix.text });
  }
  return terms;
}

const termCount = (style: RewriteStyle) => style === "pair" ? 2 : 1;
const labelWidth = (number: number) => roleTextWidth(`(${number})`, PRINTED_ROLES.number);
const textHeightAt = (axis: number) => axis - TEXT_HEIGHT / 2;
type DrawnText = Extract<Ink, { kind: "text" }>;

function text(value: string, x: number, y: number, w = roleTextWidth(value, tokenRole(value)), align: DrawnText["align"] = "left"): DrawnText {
  return { kind: "text", text: value, role: tokenRole(value), rect: rect(x, y, w, TEXT_HEIGHT), align };
}

/** The answer's bottom edge is the only bar over the given denominator. */
export function numeratorReach(answer: Rect, style: RewriteStyle): Rect {
  const { top, bottom: margin } = PRINT_RULES.reach;
  return rect(answer.x - REWRITE_GAP, answer.y - top, answer.w + 2 * REWRITE_GAP, answer.h + top + (style === "slash" ? margin : BELOW_BOX));
}

function drawTerm(term: Term, style: RewriteStyle, x: number, y: number): { ink: Ink[]; area: AnswerArea } {
  const stacked = style !== "slash";
  const boxTop = y + 10;
  const axis = stacked ? boxTop + REWRITE_BOX.h : boxTop + REWRITE_BOX.h / 2;
  const lineTop = textHeightAt(axis);
  const slashPrompt = `${term.numerator}/${term.denominator}`;
  const sourceWidth = stacked ? Math.max(roleTextWidth(term.numerator, tokenRole(term.numerator)), roleTextWidth(term.denominator, tokenRole(term.denominator))) + 4
    : roleTextWidth(slashPrompt, tokenRole(slashPrompt));
  const equals = text("=", x + sourceWidth + REWRITE_GAP, lineTop);
  const answer = rect(right(equals.rect) + REWRITE_GAP, boxTop, REWRITE_BOX.w, REWRITE_BOX.h);
  const reach = numeratorReach(answer, style);
  const source: Ink[] = stacked ? [
    text(term.numerator, x, axis - TEXT_HEIGHT - 2, sourceWidth, "center"),
    { kind: "fill", rect: rect(x, axis - PRINT_RULES.line.height / 2, sourceWidth, PRINT_RULES.line.height), color: "black" },
    text(term.denominator, x, bottom(reach), sourceWidth, "center"),
  ] : [text(slashPrompt, x, lineTop)];
  const suffix = stacked
    ? [text(term.target, answer.x, bottom(reach), answer.w, "center")]
    : [text("/", right(reach), lineTop), text(term.target, right(reach) + roleTextWidth("/", tokenRole("/")), lineTop)];
  return { ink: [...source, equals, ...suffix], area: { answer, reach } };
}

export function placeRewrite(place: RewritePlace, face: Face, key: Answer, number: number): { label: Rect; question: Rect; ink: Ink[]; areas: (AnswerArea & { part: string })[] } | null {
  const { slot, rewrite: style } = place;
  const terms = rewriteTerms(face);
  if (!terms || terms.length !== termCount(style) || key.parts.length !== terms.length ||
      !key.parts.every((part, i) => part.name === terms[i].blank && part.kind === "whole-number" && /^\d{1,2}$/.test(part.value))) return null;
  const width = labelWidth(number);
  const x = slot.x + width + REWRITE_GAP;
  const draws = terms.map((term, i) => drawTerm(term, style, x, slot.y + i * SUBROW));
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

function layoutOf(id: string, rewrite: RewriteStyle, columns: number, rows: number, pitch: number): PageTemplate<RewritePlace> {
  const step = (CONTENT_WIDTH + 10) / columns;
  const sideOf = (side: Side) => ({ frame: frame(side), places: Array.from({ length: columns * rows }, (_, i): RewritePlace => {
    const slot = rect(contentLeft(side) + i % columns * step, 90 + Math.floor(i / columns) * pitch, step - 10, pitch);
    return { rewrite, slot, label: rect(slot.x, slot.y, PRINT_RULES.label.w, TEXT_HEIGHT), question: slot };
  }) });
  return {
    id, faces: ["equation"], holds: { "places in its line": termCount(rewrite) * 5, "characters in a number": 5, "characters in an answer": 2 },
    sides: { front: sideOf("front"), back: sideOf("back") },
  };
}
export const rewriteLayouts: readonly PageTemplate<RewritePlace>[] = [
  layoutOf("fraction-rewrite-singles-2x6", "slash", 2, 6, 100),
  layoutOf("fraction-rewrite-stacked-1x6", "stack", 1, 6, 100),
  layoutOf("fraction-rewrite-pairs-2x4", "pair", 2, 4, 148),
];
