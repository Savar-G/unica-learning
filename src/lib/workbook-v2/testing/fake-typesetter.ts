// What a typesetter reports that draws exactly the model, for tests that need no Typst. Each text is a bar of one size.
import type { DrawnText, Ink, PageModel, Position, Rect } from "../contract";
import { roleStyle } from "../type-roles";
import { notationText } from "../notation";

/** The width and the height of each bar. */
export const BAR = 8;
const GAP = 4;
const NATURAL = { w: BAR, capitals: BAR, above: BAR, below: 0 };

type Line = Omit<DrawnText, "sheet">;

/** Fixed-size glyphs and a stroke for the simple fractions used by the full-book fixture. */
export function fractionDrawing({ notation, rect, align, role }: Extract<Ink, { kind: "math" }>) {
  if (notation.kind !== "mixed" && !(notation.kind === "frac" && notation.form === "stacked")) return null;
  const { num, den } = notation;
  if (num.kind !== "num" || den.kind !== "num") return null;
  const whole = notation.kind === "mixed" ? notation.whole.text : "";
  const fractionWidth = BAR * Math.max(num.text.length, den.text.length);
  const fractionOffset = whole.length * BAR + (whole ? GAP : 0);
  const w = fractionOffset + fractionWidth;
  const x = rect.x + { left: 0, center: (rect.w - w) / 2, right: rect.w - w }[align];
  const y = rect.y + rect.h / 2;
  const glyphsOf = (text: string, left: number, baseline: number) =>
    [...text].map((character, i) => ({ character, x: left + BAR * i, y: baseline }));
  const part = (text: string, baseline: number) => glyphsOf(text, x + fractionOffset + (fractionWidth - BAR * text.length) / 2, baseline);
  const glyphs = [...glyphsOf(whole, x, y + 3), ...part(num.text, y - 3), ...part(den.text, y + 10)];
  const bar = { x: x + fractionOffset, y, w: fractionWidth, stroke: 0.65 };
  const report: Line = {
    x: rect.x, y: rect.y, text: notationText(notation), notation, font: "STIX Two Math", size: roleStyle(role).size, weight: 400, tracking: 0,
    start: { x, y }, end: { x: x + w, y }, natural: { w, capitals: 0, above: 11, below: 11 }, flow: null,
  };
  return { glyphs, bar, report };
}

/** The lines of an ink: one for a text, and one for each piece of a flow. */
export function linesOf(ink: Ink): Line[] {
  if (ink.kind !== "text" && ink.kind !== "flow") return [];
  const { rect } = ink;
  const { leading } = roleStyle(ink.role);
  // A token with a role of its own (the bold "Note:") prints in that role, as the real program does.
  const line = (text: string, x: number, y: number, corner: { x: number; y: number }, role = ink.role): Line => {
    const { family: font, size, weight, tracking } = roleStyle(role);
    return { ...corner, text, font, size, weight, tracking, start: { x, y }, end: { x: x + BAR, y }, natural: { ...NATURAL }, flow: ink.kind === "flow" ? { space: GAP, rise: BAR, fall: 0 } : null };
  };
  if (ink.kind === "text") {
    const x = { left: rect.x, center: rect.x + (rect.w - BAR) / 2, right: rect.x + rect.w - BAR }[ink.align];
    return [line(ink.text, x, rect.y + (rect.h + BAR) / 2, { x: rect.x, y: rect.y })];
  }
  const at = { x: rect.x, y: rect.y + BAR };
  const lines = ink.tokens.flatMap(({ pieces, role }) => pieces.map((piece, i) => {
    if (i === 0 && at.x > rect.x) at.x += GAP;
    if (at.x + BAR > rect.x + rect.w) Object.assign(at, { x: rect.x, y: at.y + BAR + leading });
    const one = line(piece, at.x, at.y, { x: at.x, y: at.y - BAR }, role ?? ink.role);
    at.x += BAR;
    return one;
  }));
  if (!ink.middle || lines.length === 0) return lines;
  // A flow with `middle`: the block of its lines, from the top of the first to the baseline of the last, in the middle.
  const down = (rect.h - (at.y - rect.y)) / 2;
  return lines.map((l) => ({ ...l, y: l.y + down, start: { ...l.start, y: l.start.y + down }, end: { ...l.end, y: l.end.y + down } }));
}

export const barOf = ({ start }: Line): Rect => ({ x: start.x, y: start.y - BAR, w: BAR, h: BAR });

export const reportedTexts = (pages: readonly PageModel[]): DrawnText[] =>
  pages.flatMap((p, i) => p.regions.flatMap((r) => r.ink.flatMap((ink) => {
    const fraction = ink.kind === "math" && fractionDrawing(ink);
    return (fraction ? [fraction.report] : linesOf(ink)).map((line) => ({ sheet: i + 1, ...line }));
  })));

export const reportedPositions = (pages: readonly PageModel[]): Position[] =>
  pages.flatMap((p, i) => p.regions.map((r) => ({ id: r.id, sheet: i + 1, rect: { ...r.rect } })));
