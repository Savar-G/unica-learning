import { tokenText, type DrawnText } from "../contract";
import { roleStyle, type TypeRoleName } from "../type-roles";
import { regionName } from "./page-rules";
import { bottom, EPSILON, near, right } from "./rects";
import type { PlacedFlow, PlacedMath, PlacedPiece, PlacedText, PlacedTexts } from "./texts";

const show = (n: number) => Math.round(n * 100) / 100;
const atMost = (a: number, b: number): boolean => a <= b + EPSILON;

function lineProblem({ start, end, natural, font, size, weight, tracking }: DrawnText, { role }: { role: TypeRoleName }): string | null {
  const style = roleStyle(role);
  if (font.toLowerCase() !== style.family.toLowerCase() || !near(size, style.size) || weight !== style.weight) return `is ${font} of the size ${show(size)} and the weight ${weight}, and its role "${role}" is ${style.family} of ${style.size} and ${style.weight}`;
  if (!near(tracking, style.tracking)) return `has tracking of ${tracking} points and its role "${role}" requires ${style.tracking}`;
  if (!near(start.y, end.y)) return "is not on one line";
  if (!near(end.x - start.x, natural.w)) return `is drawn ${show(end.x - start.x)} points wide and wants ${show(natural.w)}`;
  return null;
}

export function textProblem({ ink, drawn, lineRect }: PlacedText): string | null {
  const rect = lineRect ?? ink.rect;
  const align = ink.displayAlign ?? ink.align;
  const { natural: { w, capitals, above, below }, start } = drawn;
  if (!atMost(w, rect.w)) return `is ${show(w)} points wide and its place is ${show(rect.w)}`;
  const high = 2 * Math.max(above - capitals / 2, capitals / 2 + below);
  if (!atMost(high, rect.h)) return `is ${show(high)} points high and its place is ${show(rect.h)}`;
  const problem = lineProblem(drawn, { role: ink.displayRole ?? ink.role });
  if (problem) return problem;
  const [x, y] = [rect.x + { left: 0, center: (rect.w - w) / 2, right: rect.w - w }[align], rect.y + (rect.h + capitals) / 2];
  return near(start.x, x) && near(start.y, y) ? null : `starts at (${show(start.x)}, ${show(start.y)}) and the model puts it at (${show(x)}, ${show(y)})`;
}

export function mathProblem({ ink, drawn, lineRect }: PlacedMath): string | null {
  const rect = lineRect ?? ink.rect;
  const align = ink.displayAlign ?? ink.align;
  const { natural: { w, above, below }, start, end, size } = drawn;
  const high = above + below;
  if (!atMost(w, rect.w)) return `is ${show(w)} points wide and its place is ${show(rect.w)}`;
  if (!atMost(high, rect.h)) return `is ${show(high)} points high and its place is ${show(rect.h)}`;
  const wanted = roleStyle(ink.role).size;
  if (!near(size, wanted)) return `has the size ${show(size)}, and its role "${ink.role}" says ${wanted}`;
  if (!near(start.y, end.y) || !near(end.x - start.x, w)) return "is not drawn as one box on one line";
  const [x, y] = [rect.x + { left: 0, center: (rect.w - w) / 2, right: rect.w - w }[align], rect.y + (rect.h - high) / 2 + above];
  return near(start.x, x) && near(start.y, y) ? null : `starts at (${show(start.x)}, ${show(start.y)}) and the model puts it at (${show(x)}, ${show(y)})`;
}

function firstLine({ ink: { rect, role, middle }, pieces }: PlacedFlow, rise: number, fall: number): number {
  if (!middle) return rect.y + rise;
  const lines = new Set(pieces.map((p) => show(p.drawn.start.y))).size;
  const used = lines * (rise + fall) + (lines - 1) * roleStyle(role).leading;
  return rect.y + (rect.h - used) / 2 + rise;
}

function stepProblem(placed: PlacedFlow, before: PlacedPiece | null, { token, drawn }: PlacedPiece): string | null {
  const { ink: { rect, role } } = placed;
  const { start, flow } = drawn;
  if (!flow) return "is not flow text";
  if (!before) return near(start.x, rect.x) && near(start.y, firstLine(placed, flow.rise, flow.fall)) ? null : `does not start at the ${placed.ink.middle ? "left of its place, in the middle of its height" : "corner of its place"}`;
  const last = before.drawn;
  if (near(start.y, last.start.y)) {
    const [gap, wanted] = [start.x - last.end.x, before.token === token ? 0 : flow.space];
    return near(gap, wanted) ? null : `is ${show(gap)} points after the piece before it and must be ${show(wanted)}`;
  }
  const [pitch, wanted] = [start.y - last.start.y, (last.flow?.fall ?? Number.NaN) + roleStyle(role).leading + flow.rise];
  if (!near(pitch, wanted)) return `is on a line ${show(pitch)} points below the one before it and must be ${show(wanted)}`;
  return near(start.x, rect.x) ? null : "starts a line that is not at the left";
}

export function flowProblems(placed: PlacedFlow, named = true): string[] {
  const { ink, pieces } = placed;
  const { rect } = ink;
  return pieces.flatMap((piece, i) => {
    const { token, text, drawn } = piece;
    const { start, end, natural: { w, above, below } } = drawn;
    const problems = [
      atMost(w, rect.w) ? null : `is ${show(w)} points wide${token.pieces.length > 1 ? ` in the part "${text}"` : ""} and its place is ${show(rect.w)}`,
      lineProblem(drawn, { role: token.displayRole ?? token.role ?? ink.role }),
      atMost(rect.y, start.y - above) ? null : "is above its place",
      atMost(start.y + below, bottom(rect)) ? null : "is below its place",
      atMost(rect.x, start.x) && atMost(end.x, right(rect)) ? null : "is not inside its place",
      stepProblem(placed, pieces[i - 1] ?? null, piece),
      drawn.notation && drawn.flow && !(atMost(above, drawn.flow.rise) && atMost(below, drawn.flow.fall)) ? `is ${show(above + below)} points high and a line of its text is ${show(drawn.flow.rise + drawn.flow.fall)}` : null,
    ];
    const where = named ? ` of ${regionName(placed.region)}` : "";
    return problems.flatMap((problem) => (problem === null ? [] : [`the token "${tokenText(token)}"${where} ${problem}`]));
  });
}

export function checkFit({ texts, flows, maths }: PlacedTexts): string[] {
  return [
    ...texts.flatMap((placed) => {
      const problem = textProblem(placed);
      return problem ? [`Page ${placed.page.page}: the text "${placed.ink.text}" of ${regionName(placed.region)} ${problem}.`] : [];
    }),
    ...flows.flatMap((flow) => flowProblems(flow).map((problem) => `Page ${flow.page.page}: ${problem}.`)),
    ...maths.flatMap((placed) => {
      const problem = mathProblem(placed);
      return problem ? [`Page ${placed.page.page}: the notation "${placed.drawn.text}" of ${regionName(placed.region)} ${problem}.`] : [];
    }),
  ];
}
