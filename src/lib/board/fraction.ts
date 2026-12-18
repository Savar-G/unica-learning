import type { GlyphSet, Point } from "@/lib/board/glyphs";
import { add, ceil, mul, rational, readNumber, sub, times, toNumber, type Rational } from "@/lib/board/rational";
import { glyphStrokes, isRefusal, missingGlyphs, refuse, type LocalStroke, type LocalTarget, type RefusalBody, type Representation } from "@/lib/board/representation";
import type { FractionCommand, FractionPart, Ink, Rect, Target } from "@/lib/board/types";

export interface NumberParts {
  sign: "" | "+" | "−";
  whole: string | null;
  fraction: { numerator: string; denominator: string } | null;
}

export interface NumberLayout {
  exact: { w: Rational; h: Rational };
  w: number;
  h: number;
  charW: number;
  sign: Rect | null;
  whole: Rect | null;
  numerator: Rect | null;
  denominator: Rect | null;
  bar: [Point, Point] | null;
}

const CHAR_W = rational(4, 5);
const CHAR_H = rational(17, 20);
const GAP = rational(1, 5);
const BAR_OVERHANG = rational(1, 5);
const POINT_SPACE = rational(3, 10);
const SIGN_SPACE = rational(3, 5);
const space = (char: string, stacked: boolean): Rational =>
  char === "." ? POINT_SPACE : (char === "−" || char === "+") && !stacked ? SIGN_SPACE : rational(1);
const spaces = (text: string, stacked: boolean) => [...text].reduce((sum, c) => add(sum, space(c, stacked)), rational(0));

export function layoutNumber(parts: NumberParts, size: Rational): NumberLayout {
  const stacked = parts.fraction !== null;
  const barChars = parts.fraction ? Math.max(parts.fraction.numerator.length, parts.fraction.denominator.length) : 0;
  const [signSpace, wholeSpace] = [spaces(parts.sign, stacked), spaces(parts.whole ?? "", stacked)];
  const chars = add(add(signSpace, wholeSpace), rational(barChars));
  const gaps = stacked && parts.whole !== null ? GAP : rational(0);
  const overhang = stacked ? times(BAR_OVERHANG, 2) : rational(0);
  const exact = {
    w: mul(size, add(add(mul(CHAR_W, chars), gaps), overhang)),
    h: mul(size, stacked ? add(times(CHAR_H, 2), times(GAP, 3)) : CHAR_H),
  };
  const [cw, ch, gap] = [CHAR_W, CHAR_H, GAP].map((r) => toNumber(mul(size, r)));
  const h = toNumber(exact.h);
  const mid = h / 2;
  let x = 0;
  const box = (chars: number, y: number): Rect => ({ x, y, w: chars * cw, h: ch });
  const out: NumberLayout = { exact, w: toNumber(exact.w), h, charW: cw, sign: null, whole: null, numerator: null, denominator: null, bar: null };
  if (parts.sign) {
    out.sign = box(toNumber(signSpace), mid - ch / 2);
    x += out.sign.w;
  }
  if (parts.whole !== null) {
    out.whole = box(toNumber(wholeSpace), mid - ch / 2);
    x += out.whole.w + (stacked ? gap : 0);
  }
  if (parts.fraction) {
    const { numerator, denominator } = parts.fraction;
    const barW = barChars * cw + toNumber(mul(size, overhang));
    const left = x;
    const centred = (chars: number, y: number): Rect => ({ x: left + (barW - chars * cw) / 2, y, w: chars * cw, h: ch });
    out.numerator = centred(numerator.length, gap / 2);
    out.bar = [
      [left, mid],
      [left + barW, mid],
    ];
    out.denominator = centred(denominator.length, h - ch - gap / 2);
    x += barW;
  }
  return out;
}

export function numberText(parts: NumberParts): string {
  const fraction = parts.fraction ? `${parts.fraction.numerator}/${parts.fraction.denominator}` : "";
  return parts.sign + [parts.whole, fraction].filter(Boolean).join(" ");
}

export const numberChars = (parts: NumberParts) => parts.sign + (parts.whole ?? "") + (parts.fraction ? parts.fraction.numerator + parts.fraction.denominator : "");

export function refuseMissing(glyphs: GlyphSet, chars: string): RefusalBody | null {
  const missing = missingGlyphs(glyphs, chars);
  return missing.length > 0 ? refuse("unsupported", `The board pen cannot write ${missing.join(" ")} yet.`) : null;
}

export function numberStrokes(
  ctx: { glyphs: GlyphSet },
  parts: NumberParts,
  layout: NumberLayout,
  at: { dx: number; dy: number },
  base: Omit<LocalStroke, "key" | "kind" | "glyph" | "pts" | "target">,
  targetOf: (part: FractionPart | "sign") => Target | null,
  keyPrefix: string,
): LocalStroke[] {
  const move = (r: Rect): Rect => ({ ...r, x: r.x + at.dx, y: r.y + at.dy });
  const out: LocalStroke[] = [];
  const stacked = parts.fraction !== null;
  const text = (t: string, r: Rect | null, p: FractionPart | "sign", key: string) => {
    if (!r) return;
    let x = r.x;
    [...t].forEach((char, i) => {
      const w = layout.charW * toNumber(space(char, stacked));
      const at = move({ ...r, x: x + (w - layout.charW) / 2, w: layout.charW });
      x += w;
      const strokes = glyphStrokes(ctx.glyphs, char, at, { ...base, target: targetOf(p) }, "");
      out.push(...strokes.map((s, j) => ({ ...s, key: `${keyPrefix}/${key}/${i}/${j}` })));
    });
  };
  text(parts.sign, layout.sign, "sign", "sign");
  if (parts.whole !== null) text(parts.whole, layout.whole, "whole_number", "whole");
  if (parts.fraction && layout.bar) {
    text(parts.fraction.numerator, layout.numerator, "numerator", "num");
    const [[x0, y0], [x1, y1]] = layout.bar;
    out.push({ ...base, key: `${keyPrefix}/bar`, kind: "rule", target: targetOf("bar"), width: base.width * 0.9, pts: [[x0 + at.dx, y0 + at.dy], [x1 + at.dx, y1 + at.dy]] });
    text(parts.fraction.denominator, layout.denominator, "denominator", "den");
  }
  return out;
}

export interface FractionState {
  parts: NumberParts & { fraction: { numerator: string; denominator: string } };
  ink: Ink;
  seq: number;
}

const DIGIT_WIDTH = 0.07;

function layoutOf(state: FractionState) {
  const layout = layoutNumber(state.parts, rational(1));
  const size = { w: ceil(layout.exact.w), h: ceil(layout.exact.h) };
  const half = (cells: number, r: Rational) => toNumber(sub(rational(cells), r)) / 2;
  return { layout, size, dx: half(size.w, layout.exact.w), dy: half(size.h, layout.exact.h) };
}

export const fraction: Representation<FractionState, FractionCommand> = {
  op: "fraction",
  create(cmd, ctx) {
    const whole = cmd.whole ?? null;
    if (whole === "0") return refuse("not_allowed", `A mixed number has a whole number of at least 1: write ${cmd.numerator}/${cmd.denominator} as a fraction.`);
    const parts: FractionState["parts"] = { sign: "", whole, fraction: { numerator: cmd.numerator, denominator: cmd.denominator } };
    const read = readNumber(numberText(parts));
    if (isRefusal(read)) return read;
    const cannot = refuseMissing(ctx.glyphs, numberChars(parts));
    if (cannot) return cannot;
    const state: FractionState = { parts, ink: cmd.ink ?? "blue", seq: ctx.seq };
    return { state, size: layoutOf(state).size };
  },
  targets(state, objectId) {
    const { layout, size, dx, dy } = layoutOf(state);
    const at = (r: Rect): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });
    const { numerator, denominator } = state.parts.fraction;
    const out: LocalTarget[] = [
      { target: { objectId, part: "whole" }, label: objectId, writable: false, value: numberText(state.parts), rect: { x: 0, y: 0, ...size } },
      { target: { objectId, part: "numerator" }, label: `${objectId} numerator`, writable: false, value: numerator, rect: at(layout.numerator!) },
    ];
    const [[x0, y], [x1]] = layout.bar!;
    out.push({ target: { objectId, part: "bar" }, label: `${objectId} fraction bar`, writable: false, value: null, rect: at({ x: x0, y: y - 0.1, w: x1 - x0, h: 0.2 }) });
    out.push({ target: { objectId, part: "denominator" }, label: `${objectId} denominator`, writable: false, value: denominator, rect: at(layout.denominator!) });
    if (state.parts.whole !== null)
      out.push({ target: { objectId, part: "whole_number" }, label: `${objectId} whole number`, writable: false, value: state.parts.whole, rect: at(layout.whole!) });
    return out;
  },
  draw(state, objectId, ctx) {
    const { layout, dx, dy } = layoutOf(state);
    const base = { objectId, layer: "math" as const, ink: state.ink, width: DIGIT_WIDTH, seq: state.seq };
    return numberStrokes(ctx, state.parts, layout, { dx, dy }, base, (p) => (p === "sign" ? null : { objectId, part: p }), "frac");
  },
};
