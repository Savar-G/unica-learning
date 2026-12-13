import { PRINT_RULES, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { referenceMathTextLeft, REFERENCE_LABEL_GAP } from "./reference-label-gap";
import { roleAdvanceWidth, roleOverhang } from "./text-width";
import { worksheetMathBaseline, worksheetMathInkRect } from "./worksheet-math-ink";

const EPSILON = 0.01;
const TOLERANCE = 0.5;
const MIN_INLINE_LABEL_GAP = 4;
// Refit very tight rows, with an extra two points of space so a digit next to ")" reads as a new operand.
const TIGHT_INLINE_LABEL_GAP = MIN_INLINE_LABEL_GAP + TOLERANCE;
const FITTED_INLINE_LABEL_GAP = REFERENCE_LABEL_GAP.equation + 2;
const signs = new Set(["+", "−", "-", "×", "÷"]);
const right = (rect: Rect) => rect.x + rect.w;
const bottom = (rect: Rect) => rect.y + rect.h;
const centered = (ink: Ink | undefined) => ink?.kind === "text" && ink.align === "center";
const near = (a: number, b: number) => Math.abs(a - b) < EPSILON;

type Atom = { kind: "stack" | "whole" | "fixed" | "mark"; start: number; end: number; rect: Rect };
type Row = { region: Region; atoms: Atom[]; protectedAreas: Region[]; slot: Region; labelEnd?: number; inlineRail?: number };

/** Plain binary facts use separate whole-number operands and end at their printed equals sign. */
function inlineFact(ink: Ink[]): boolean {
  if (ink.length !== 4 || !ink.every(mark => mark.kind === "text" && mark.role === PRINTED_ROLES.tokens)) return false;
  const [first, operator, second, equals] = ink;
  return first.kind === "text" && operator.kind === "text" && second.kind === "text" && equals.kind === "text" &&
    /^\d+$/.test(first.text) && /^\d+$/.test(second.text) && signs.has(operator.text) && equals.text === "=" &&
    ink.every(mark => near(worksheetMathBaseline(mark.rect), worksheetMathBaseline(first.rect)));
}

/** A fitted fact uses right-aligned operand cells and leaves its answer rail at the original position. */
export function isFittedInlineFact(ink: Ink[]): boolean {
  const [first, , second] = ink;
  return inlineFact(ink) && first?.kind === "text" && first.align === "right" && second?.kind === "text" && second.align === "right";
}

function atomsFor(ink: Ink[], protectedAreas: Region[], inline: boolean): Atom[] {
  if (inline) return ink.map((mark, i) => ({
    kind: i === 0 || i === 2 ? "whole" : "mark", start: i, end: i + 1, rect: mark.rect,
  }));
  const atoms: Atom[] = [];
  for (let i = 0; i < ink.length; i++) {
    const mark = ink[i], bar = ink[i + 1], denominator = ink[i + 2];
    const stack = centered(mark) && bar?.kind === "fill" && centered(denominator) &&
      [mark, denominator].every(part => near(part.rect.x, bar.rect.x) && near(part.rect.w, bar.rect.w));
    if (stack) {
      atoms.push({ kind: "stack", start: i, end: i + 3, rect: bar.rect });
      i += 2;
      continue;
    }
    const fixed = centered(mark) && protectedAreas.some(area => area.role === "answer" &&
      near(mark.rect.x, area.rect.x) && near(mark.rect.w, area.rect.w) && mark.rect.y > area.rect.y);
    atoms.push({ kind: fixed ? "fixed" : "mark", start: i, end: i + 1, rect: mark.rect });
  }
  return atoms;
}

function rowForm(row: Row): string {
  const origin = row.atoms[0].rect.y;
  return JSON.stringify([row.slot.rect.x, row.atoms.map(atom => {
    const mark = row.region.ink[atom.start];
    const sign = mark.kind === "text" && ["+", "−", "-", "×", "÷", "="].includes(mark.text) ? mark.text : null;
    return [atom.kind, mark.kind, sign, row.inlineRail === undefined ? Math.round(atom.rect.y - origin) : 0];
  })]);
}

/** The painted advance can be shorter than the question label's reserved cell. */
export function inlineLabelEnd(label: Region): number {
  return Math.max(...label.ink.flatMap(mark => mark.kind === "text" && mark.align === "left"
    ? [mark.rect.x + roleAdvanceWidth(mark.text, mark.role) + roleOverhang(mark.role)] : []));
}

function rowsFor(page: PageModel): Row[][] {
  const slots = new Map(page.regions.filter(region => region.role === "slot").map(region => [region.item, region]));
  const protectedAreas = page.regions.filter(region =>
    region.role === "answer" || region.role === "reach" || region.role === "capture");
  const labelEnds = new Map<number, number>();
  for (const region of page.regions) {
    if (region.role !== "label") continue;
    const slot = slots.get(region.item);
    if (!slot) continue;
    const lane = slot.rect.x;
    const end = inlineLabelEnd(region);
    if (Number.isFinite(end)) labelEnds.set(lane, Math.max(end, labelEnds.get(lane) ?? lane));
  }
  const groups = new Map<string, Row[]>();
  for (const region of page.regions) {
    if (region.role !== "question" || !region.ink.length) continue;
    const slot = slots.get(region.item);
    if (!slot) continue;
    const labelEnd = labelEnds.get(slot.rect.x);
    const inlineRail = labelEnd !== undefined && inlineFact(region.ink) ? labelEnd + FITTED_INLINE_LABEL_GAP : undefined;
    const atoms = atomsFor(region.ink, protectedAreas.filter(area => area.item === region.item), inlineRail !== undefined);
    if (inlineRail === undefined && !atoms.some(atom => atom.kind === "stack")) continue;
    const row: Row = { region, atoms, protectedAreas, slot, labelEnd, inlineRail };
    const key = rowForm(row);
    const peers = groups.get(key) ?? [];
    peers.push(row);
    groups.set(key, peers);
  }
  return [...groups.values()].filter(rows => rows.length > 1);
}

function unequalWidths(rows: Row[], kind: "stack" | "whole") {
  return rows[0].atoms.flatMap((atom, index) => {
    if (atom.kind !== kind) return [];
    const widths = rows.map(row => row.atoms[index].rect.w);
    return Math.max(...widths) - Math.min(...widths) > TOLERANCE ? [{ index, widths }] : [];
  });
}

export function checkStackedOperandWidths(page: PageModel) {
  return rowsFor(page).flatMap(rows => unequalWidths(rows, "stack").map(({ index, widths }) => ({
    page: page.page, index,
    rows: rows.map((row, i) => ({ item: row.region.item, width: widths[i] })),
  })));
}

function inlineLabelGap(row: Row): number {
  const first = row.region.ink[0];
  return first.kind === "text" && row.labelEnd !== undefined
    ? referenceMathTextLeft(first) - roleOverhang(first.role) - row.labelEnd : Infinity;
}

/** Find inline questions whose first ink is closer than four points to the widest label in their column. */
export function checkInlineOperandLabelGaps(page: PageModel) {
  return rowsFor(page).flatMap(rows => rows.flatMap(row => {
    const gap = row.inlineRail === undefined ? Infinity : inlineLabelGap(row);
    return gap < MIN_INLINE_LABEL_GAP ? [{ page: page.page, item: row.region.item, gap }] : [];
  }));
}

/** Check each fitted row against the shared cell geometry of its own column and form. */
export function fittedInlineRailProblems(page: PageModel): string[] {
  return rowsFor(page).flatMap(rows => {
    if (!rows.some(row => isFittedInlineFact(row.region.ink))) return [];
    const sameCells = rows[0].atoms.every((atom, index) => rows.every(row =>
      near(row.atoms[index].rect.x, atom.rect.x) && near(row.atoms[index].rect.w, atom.rect.w)));
    return sameCells && rows.every(row => row.inlineRail !== undefined &&
      near(row.atoms[0].rect.x, row.inlineRail) && inlineLabelGap(row) >= MIN_INLINE_LABEL_GAP && isFittedInlineFact(row.region.ink))
      ? [] : ["same-form facts must share their label, operand and operator rails"];
  });
}

function overlap(a: Rect, b: Rect): number {
  if (Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) <= EPSILON) return 0;
  return Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x));
}

function boundsIssues(row: Row, mark: Ink, old: Rect): string[] {
  if (mark.rect.x < row.slot.rect.x - EPSILON || right(mark.rect) > right(row.slot.rect) + EPSILON) return [row.slot.id];
  return row.protectedAreas.flatMap(area => {
    const enters = overlap(mark.rect, area.rect) > overlap(old, area.rect) + EPSILON ? [area.id] : [];
    if (area.item !== row.region.item || area.role !== "answer" || mark.kind !== "text" ||
        !mark.text.endsWith("=") || area.rect.x <= old.x ||
        Math.min(bottom(mark.rect), bottom(area.rect)) - Math.max(mark.rect.y, area.rect.y) <= EPSILON) return enters;
    const gap = area.rect.x - PRINT_RULES.answer.outline / 2 - right(worksheetMathInkRect(mark));
    return gap < (row.inlineRail === undefined ? 3 - EPSILON : 3) ? [...enters, `${area.id}: equals gap ${gap.toFixed(2)} pt`] : enters;
  });
}

function fitSegment(rows: Row[], start: number, end: number, widths: Map<number, number>) {
  const gaps = rows[0].atoms.slice(start + 1, end).map((_, offset) => {
    const i = start + 1 + offset;
    return Math.min(...rows.map(row => row.atoms[i].rect.x - right(row.atoms[i - 1].rect)));
  });
  const cellWidths = rows[0].atoms.slice(start, end).map((atom, index) =>
    widths.get(start + index) ?? (atom.kind === "mark" ? Math.max(...rows.map(row => row.atoms[start + index].rect.w)) : atom.rect.w));
  const placements = rows.map(row => {
    let x = start === 0 ? row.inlineRail ?? row.atoms[start].rect.x : row.atoms[start].rect.x;
    const adjustments = row.atoms.slice(start, end).flatMap((atom, index) => {
      const w = cellWidths[index];
      const marks = row.region.ink.slice(atom.start, atom.end);
      const moved = marks.map((mark, i) => ({ index: atom.start + i, mark: {
        ...mark,
        ...(atom.kind === "whole" && mark.kind === "text" ? { align: "right" as const } : {}),
        rect: { ...mark.rect, x: mark.rect.x + x - atom.rect.x, w: atom.kind === "stack" || atom.kind === "whole" ? w : mark.rect.w },
      } }));
      x += w + (gaps[index] ?? 0);
      return moved;
    });
    const block = adjustments.flatMap(({ index, mark }) => boundsIssues(row, mark, row.region.ink[index].rect));
    return { row, adjustments, block: [...new Set(block)] };
  });
  return placements;
}

/** Align stacked fractions and inline whole-number cells. Leave a segment alone if any row cannot fit around the existing boxes. */
export function fitStackedOperandRails(page: PageModel) {
  const inkById = new Map<string, Ink[]>();
  const blocked: Array<{ page: number; items: Array<string | null>; obstructed: Array<{ item: string | null; areas: string[] }>; start: number; end: number }> = [];
  for (const rows of rowsFor(page)) {
    const inline = rows[0].inlineRail !== undefined;
    const widths = new Map(unequalWidths(rows, inline ? "whole" : "stack").map(({ index, widths }) => [index, Math.max(...widths)]));
    const tightLabel = inline && rows.some(row => inlineLabelGap(row) < TIGHT_INLINE_LABEL_GAP);
    if (inline && (tightLabel || [1, 3].some(index => {
      const positions = rows.map(row => row.atoms[index].rect.x);
      return Math.max(...positions) - Math.min(...positions) > TOLERANCE;
    }))) {
      for (const index of [0, 2]) widths.set(index, Math.max(...rows.map(row => row.atoms[index].rect.w)));
    }
    if (!widths.size) continue;
    const bounds = rows[0].atoms.flatMap((atom, i) => {
      if (atom.kind === "fixed") return [i, i + 1];
      const previous = rows[0].atoms[i - 1];
      return previous && Math.abs(atom.rect.y - previous.rect.y) > 25 ? [i] : [];
    });
    const edges = [0, ...bounds, rows[0].atoms.length];
    for (let i = 0; i + 1 < edges.length; i++) {
      const start = edges[i], end = edges[i + 1];
      if (![...widths.keys()].some(index => index >= start && index < end)) continue;
      const placements = fitSegment(rows, start, end, widths);
      const obstructed = placements.filter(result => result.block.length).map(result => ({ item: result.row.region.item, areas: result.block }));
      if (obstructed.length) {
        blocked.push({ page: page.page, items: rows.map(row => row.region.item), obstructed, start, end });
        continue;
      }
      for (const { row, adjustments } of placements) {
        const ink = inkById.get(row.region.id) ?? row.region.ink.slice();
        for (const { index, mark } of adjustments) {
          const old = row.region.ink[index];
          if (!near(mark.rect.x, old.rect.x) || !near(mark.rect.w, old.rect.w) ||
              (mark.kind === "text" && old.kind === "text" && mark.align !== old.align)) ink[index] = mark;
        }
        if (ink.some((mark, index) => mark !== row.region.ink[index])) inkById.set(row.region.id, ink);
      }
    }
  }
  return {
    page: { ...page, regions: page.regions.map(region => {
      const ink = inkById.get(region.id);
      if (!ink) return region;
      if (!inlineFact(ink)) return { ...region, ink };
      const x = Math.min(region.rect.x, ...ink.map(mark => mark.rect.x));
      const end = Math.max(right(region.rect), ...ink.map(mark => right(mark.rect)));
      return { ...region, rect: { ...region.rect, x, w: end - x }, ink };
    }) },
    blocked,
  };
}
