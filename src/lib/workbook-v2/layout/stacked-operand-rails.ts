import { PRINT_RULES, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { worksheetMathInkRect } from "./worksheet-math-ink";

const EPSILON = 0.01;
const TOLERANCE = 0.5;
const right = (rect: Rect) => rect.x + rect.w;
const bottom = (rect: Rect) => rect.y + rect.h;
const centered = (ink: Ink | undefined) => ink?.kind === "text" && ink.align === "center";
const near = (a: number, b: number) => Math.abs(a - b) < EPSILON;

type Atom = { kind: "stack" | "fixed" | "mark"; start: number; end: number; rect: Rect };
type Row = { region: Region; atoms: Atom[]; protectedAreas: Region[]; slot: Region };

function atomsFor(ink: Ink[], protectedAreas: Region[]): Atom[] {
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
    return [atom.kind, mark.kind, sign, Math.round(atom.rect.y - origin)];
  })]);
}

function rowsFor(page: PageModel): Row[][] {
  const slots = new Map<string | null, Region>();
  const protectedAreas: Region[] = [];
  for (const region of page.regions) {
    if (region.role === "slot") slots.set(region.item, region);
    if (region.role === "answer" || region.role === "reach" || region.role === "capture") protectedAreas.push(region);
  }
  const groups = new Map<string, Row[]>();
  for (const region of page.regions) {
    if (region.role !== "question" || !region.ink.length) continue;
    const slot = slots.get(region.item);
    if (!slot) continue;
    const atoms = atomsFor(region.ink, protectedAreas.filter(area => area.item === region.item));
    if (!atoms.some(atom => atom.kind === "stack")) continue;
    const row = { region, atoms, protectedAreas, slot };
    const key = rowForm(row);
    const peers = groups.get(key) ?? [];
    peers.push(row);
    groups.set(key, peers);
  }
  return [...groups.values()].filter(rows => rows.length > 1);
}

function unequalWidths(rows: Row[]) {
  return rows[0].atoms.flatMap((atom, index) => {
    if (atom.kind !== "stack") return [];
    const widths = rows.map(row => row.atoms[index].rect.w);
    return Math.max(...widths) - Math.min(...widths) > TOLERANCE ? [{ index, widths }] : [];
  });
}

export function checkStackedOperandWidths(page: PageModel) {
  return rowsFor(page).flatMap(rows => unequalWidths(rows).map(({ index, widths }) => ({
    page: page.page, index,
    rows: rows.map((row, i) => ({ item: row.region.item, width: widths[i] })),
  })));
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
    return gap < 3 - EPSILON ? [...enters, `${area.id}: equals gap ${gap.toFixed(2)} pt`] : enters;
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
    let x = row.atoms[start].rect.x;
    const adjustments = row.atoms.slice(start, end).flatMap((atom, index) => {
      const w = cellWidths[index];
      const marks = row.region.ink.slice(atom.start, atom.end);
      const moved = marks.map((mark, i) => ({ index: atom.start + i, mark: {
        ...mark, rect: { ...mark.rect, x: mark.rect.x + x - atom.rect.x, w: atom.kind === "stack" ? w : mark.rect.w },
      } }));
      x += w + (gaps[index] ?? 0);
      return moved;
    });
    const block = adjustments.flatMap(({ index, mark }) => boundsIssues(row, mark, row.region.ink[index].rect));
    return { row, adjustments, block: [...new Set(block)] };
  });
  return placements;
}

/** Resolve same-form widths against the existing boxes. Leave an entire segment alone if any row cannot fit. */
export function fitStackedOperandRails(page: PageModel) {
  const inkById = new Map<string, Ink[]>();
  const blocked: Array<{ page: number; items: Array<string | null>; obstructed: Array<{ item: string | null; areas: string[] }>; start: number; end: number }> = [];
  for (const rows of rowsFor(page)) {
    const widths = new Map(unequalWidths(rows).map(({ index, widths }) => [index, Math.max(...widths)]));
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
          if (!near(mark.rect.x, old.rect.x) || !near(mark.rect.w, old.rect.w)) ink[index] = mark;
        }
        if (ink.some((mark, index) => mark !== row.region.ink[index])) inkById.set(row.region.id, ink);
      }
    }
  }
  return {
    page: { ...page, regions: page.regions.map(region => {
      const ink = inkById.get(region.id);
      return ink ? { ...region, ink } : region;
    }) },
    blocked,
  };
}
