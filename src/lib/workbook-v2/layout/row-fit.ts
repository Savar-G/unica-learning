import { isBookMathLine, isMixedBookDivision, isWorkingMath, MIXED_DIVISION_OPENER, MIXED_REWRITE_TEMPLATE, practiceTemplate } from "../contract";
import { isBookFractionTemplate, LEVEL_FIVE_DENSE_GUIDED_EXAMPLE, LEVEL_FIVE_FRACTIONS, LEVEL_FIVE_GUIDED_EXAMPLE } from "./guided-fraction";
import { isRationalStoryTemplate } from "./rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE } from "./story-place";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { fitStoryRows } from "./fit-story-rows";
// Space complete question rows between the heading and footer. Bracket working space is part of the row.
import { BRACKET_SIGN, DIVISION_REVIEW, PRINT_RULES, type DrawnText, type PageModel, type Rect, type Region } from "../contract";
import { bottom } from "../checks/rects";
import { placeTexts, type PlacedTexts } from "../checks/texts";
import { RenderError, type Renderer } from "../renderer";
import { ROWS_BOTTOM } from "./beside-frame";
import { isStackedRewriteFront, STACKED_REWRITE_LAST_BOX_BOTTOM } from "./fraction-rewrite-place";

export const ROW_FIT = {
  headerGap: 8.5,
  rasterClearance: 0.5,
  // The final row clears the protected footer band even with a full marking reach.
  bottom: ROWS_BOTTOM - PRINT_RULES.reach.bottom - 0.5,
  minimumGap: 4,
  mixedBracketGap: 23,
  mixedBracketWork: 113.109,
  // Under a Solution, the first long-division row gives up the height of the panel.
  openerBracketWork: 70,
  // The last long-division row of that page stands 6 pt lower, so every row gap keeps its full 23 pt.
  openerBracketDrop: 6.05,
  tolerance: 0.01,
  measuredTolerance: 0.5,
} as const;

/** The visible extent of a row and the clear space that must travel with it. */
export interface RowBounds {
  top: number;
  bottom: number;
  clearAbove: number;
  clearBelow: number;
}

/**
 * Place rows at equal empty intervals. Clear space can occupy the intervals, but can never overlap the next row's
 * clear space. A caller must change an overfull side's question mix explicitly.
 */
export function rowTargets(
  rows: readonly RowBounds[],
  first: number,
  last: number,
  minimumGap: number,
): { tops: number[] } | { problem: string } {
  const usableBottom = last - (rows.at(-1)?.clearBelow ?? 0);
  const heights = rows.map((row) => row.bottom - row.top);
  const gap = rows.length > 1 ? (usableBottom - first - heights.reduce((sum, h) => sum + h, 0)) / (rows.length - 1) : 0;
  if (rows.length === 1 && first + heights[0] > usableBottom + ROW_FIT.tolerance) return { problem: "the row does not fit above the footer" };
  const required = Math.max(minimumGap, ...rows.slice(1).map((row, i) => rows[i].clearBelow + row.clearAbove));
  if (rows.length > 1 && gap < required - ROW_FIT.tolerance) {
    return { problem: `the rows leave ${gap.toFixed(2)} points between them and need at least ${required.toFixed(2)}` };
  }
  let top = first;
  return { tops: heights.map((h) => {
    const position = top;
    top += h + gap;
    return position;
  }) };
}

const vertically = (r: Rect, dy: number): Rect => ({ ...r, y: r.y + dy });

/** Shift the ink and the marking rectangles together. The slot encloses the translated parts. */
function moveRow(groups: readonly Region[][], dy: number): Region[][] {
  const parts = groups.flat().filter((part) => part.role !== "slot");
  const y = Math.min(...parts.map((part) => part.rect.y)) + dy;
  const h = Math.max(...parts.map((part) => bottom(part.rect))) + dy - y;
  return groups.map((group) => group.map((part) => part.role === "slot"
    ? { ...part, rect: { ...part.rect, y, h } }
    : { ...part, rect: vertically(part.rect, dy), ink: part.ink.map((ink) => ({ ...ink, rect: vertically(ink.rect, dy) })) }));
}

interface Span { top: number; bottom: number }
const extent = (spans: readonly Span[]): Span => ({
  top: Math.min(...spans.map((span) => span.top)),
  bottom: Math.max(...spans.map((span) => span.bottom)),
});
const paintedText = ({ start, natural }: DrawnText): Span => ({ top: start.y - natural.above, bottom: start.y + natural.below });

/** Ink bounds use drawn text, rather than the often much taller line containers in the template. */
function paintedRegions(placed: PlacedTexts): ReadonlyMap<Region, Span[]> {
  const ink = new Map<Region, Span[]>();
  const add = (region: Region, drawn: DrawnText) => {
    const list = ink.get(region) ?? [];
    list.push(paintedText(drawn));
    ink.set(region, list);
  };
  for (const { region, drawn } of [...placed.texts, ...placed.maths]) add(region, drawn);
  for (const { region, pieces } of placed.flows) for (const { drawn } of pieces) add(region, drawn);
  return ink;
}

interface MeasuredRow {
  groups: Region[][];
  bounds: RowBounds;
  bracketDepth: number | null;
}

function measureRows(page: PageModel, printed: ReadonlyMap<Region, Span[]>): MeasuredRow[] {
  const byItem = new Map<string, Region[]>();
  for (const region of page.regions) {
    if (!region.item) continue;
    const parts = byItem.get(region.item) ?? [];
    parts.push(region);
    byItem.set(region.item, parts);
  }
  const byRow = new Map<number, Region[][]>();
  for (const slot of page.regions) {
    if (slot.role !== "slot" || !slot.item) continue;
    const group = byItem.get(slot.item);
    if (!group) continue;
    const items = byRow.get(slot.rect.y) ?? [];
    items.push(group);
    byRow.set(slot.rect.y, items);
  }
  const isBracket = (region: Region) => region.role === "question" && region.ink.some((ink) => ink.kind === "text" && ink.text === BRACKET_SIGN);
  const mixed = [...byItem.values()].some((parts) => parts.some(isBracket)) && [...byItem.values()].some((parts) => !parts.some(isBracket));
  const shortWork = page.template === MIXED_DIVISION_OPENER;
  return [...byRow.entries()].sort(([a], [b]) => a - b).map(([, groups], index) => {
    const parts = groups.flat().filter((part) => part.role !== "slot");
    const outlines = parts.flatMap((r) => r.ink.flatMap((ink) => {
      if (ink.kind !== "outline" && ink.kind !== "fill") return [];
      const edge = ink.kind === "outline" ? ink.width / 2 : 0;
      return [{ top: ink.rect.y - edge, bottom: bottom(ink.rect) + edge }];
    }));
    const writing = parts.flatMap((r) => r.role === "work" ? [bottom(r.rect)] : []);
    const bracket = parts.find(isBracket);
    const bracketEnd = bracket ? extent(printed.get(bracket) ?? []).bottom : null;
    const painted = extent([...outlines, ...parts.flatMap((r) => printed.get(r) ?? [])]);
    const protectedWork = mixed && bracketEnd !== null ? bracketEnd + (shortWork && index < byRow.size - 1 ? ROW_FIT.openerBracketWork : ROW_FIT.mixedBracketWork) : -Infinity;
    const used = Math.max(painted.bottom, protectedWork, ...writing);
    const occupied = extent(parts.map((r) => ({ top: r.rect.y, bottom: bottom(r.rect) })));
    return {
      groups, bracketDepth: bracketEnd === null ? null : used - bracketEnd,
      bounds: {
        top: painted.top, bottom: used,
        clearAbove: Math.max(0, painted.top - occupied.top),
        clearBelow: Math.max(0, occupied.bottom - used),
      },
    };
  });
}

function rowPlan(
  page: PageModel,
  printed: ReadonlyMap<Region, Span[]>,
  checking = false,
): { rows: MeasuredRow[]; tops: number[]; exampleRowTop?: number } | { problem: string } {
  if (page.regions.some((r) => r.role === "carry")) return { problem: "balanced rows need a template without separate carry guides" };
  const rows = measureRows(page, printed);
  const instruction = page.regions.find((r) => r.role === "instruction");
  const measured = instruction && printed.get(instruction);
  if (!measured?.length || rows.some(({ bounds }) => !Number.isFinite(bounds.top) || !Number.isFinite(bounds.bottom))) {
    return { problem: "the instruction or a question row could not be measured" };
  }
  if (rows.length === 0) return { problem: "there is no question row to fit" };
  let exampleRowTop: number | undefined;
  if (page.regions.some((region) => region.role === "example")) {
    const firstBox = page.template === LEVEL_FIVE_DENSE_GUIDED_EXAMPLE ? 143
      : ["example-book-guided-fractions", LEVEL_FIVE_GUIDED_EXAMPLE].includes(page.template) ? 168
      : isBookFractionTemplate(page.template) || page.template === "example-book-lcm-1x8" ? 160
      : page.template === "example-book-facts-2x8" ? 164 : undefined;
    const answerTops = rows[0].groups.flat().filter(region => region.role === "answer").map(region => region.rect.y);
    const fittedTop = firstBox === undefined || answerTops.length === 0 ? rows[0].bounds.top
      : rows[0].bounds.top + firstBox - Math.min(...answerTops);
    exampleRowTop = page.measuredExampleRowTop ?? (checking ? undefined : fittedTop);
    if (exampleRowTop === undefined) return { problem: "the first row below the worked example was not measured before fitting" };
  }
  // A repeated page under a Solution keeps the rows and the last line of its practice page.
  const template = practiceTemplate(page.template);
  const instructionBottom = extent(measured).bottom;
  let first = exampleRowTop ?? instructionBottom + ROW_FIT.headerGap;
  const referenceBrackets = page.leftAnchored && template === DIVISION_REVIEW.template;
  if (template === DIVISION_REVIEW.template) {
    const quotients = rows[0].groups.flat().filter(region => region.role === "reach" && region.part === "quotient");
    // Move the whole row when its full reach extends above the normal painted-ink gap.
    for (const { rect } of quotients) {
      const reachOverhang = rows[0].bounds.top - rect.y;
      first = Math.max(first, instructionBottom + reachOverhang + ROW_FIT.rasterClearance);
    }
    if (referenceBrackets) first += 10.9; // The 21-point bracket pages in the print reference start 10.9 pt lower.
  }
  const mixed = rows.some((r) => r.bracketDepth !== null) && rows.some((r) => r.bracketDepth === null);
  const lastRow = rows[rows.length - 1];
  const answers = lastRow.groups.flat().filter(region => region.role === "answer");
  const compactRewrites = template === MIXED_REWRITE_TEMPLATE || isStackedRewriteFront(template, page.side)
    || (["book-guided-fractions", LEVEL_FIVE_FRACTIONS].includes(template) && answers.every(region => region.rect.h === 34));
  const workingMath = isWorkingMath(template);
  const compactRows = isBookFractionTemplate(template) || (isBookMathLine(template) && !workingMath) ||
    isRationalStoryTemplate(template) || template === BOOK_FRACTION_STORY_TEMPLATE || template === BOOK_STORY_TEMPLATE ||
    template === "fraction-rewrite-singles-2x6";
  const finalOutline = referenceBrackets ? 605.4 : isMixedBookDivision(template) ? 553.127 + (page.template === MIXED_DIVISION_OPENER ? ROW_FIT.openerBracketDrop : 0) : compactRewrites ? STACKED_REWRITE_LAST_BOX_BOTTOM
    : compactRows ? 699.14 : undefined;
  let last = workingMath ? ROWS_BOTTOM : ROW_FIT.bottom;
  if (finalOutline !== undefined) {
    const current = Math.max(...answers.map(region => bottom(region.rect)));
    if (!Number.isFinite(current)) return { problem: "the final row needs a writing box" };
    // Align the outline while keeping the text and marking reach attached to its row.
    last = finalOutline + lastRow.bounds.bottom - current + lastRow.bounds.clearBelow;
  }
  const target = rowTargets(rows.map((row) => row.bounds), first, last, mixed ? ROW_FIT.mixedBracketGap : ROW_FIT.minimumGap);
  return "problem" in target ? target : { rows, tops: target.tops, exampleRowTop };
}

/** Keep two writing lines and shorten the empty question envelope that contains a folded prompt. */
function reserveWorkingLines(page: PageModel): PageModel {
  if (!isWorkingMath(page.template)) return page;
  const work = new Map<string | null, Rect>();
  const reaches = new Map<string | null, Rect>();
  for (const { role, item, rect } of page.regions) {
    if (role === "work") work.set(item, { ...rect, h: Math.min(rect.h, 2 * PRINT_RULES.workLine) });
    if (role === "reach") reaches.set(item, rect);
  }
  const regions = page.regions.map((region) => {
    const writing = work.get(region.item);
    if (!writing) return region;
    if (region.role === "work") return { ...region, rect: writing };
    const reach = reaches.get(region.item);
    if (region.role !== "question" || !reach) return region;
    const end = Math.max(bottom(writing), bottom(reach), ...region.ink.map(({ rect }) => bottom(rect)));
    return { ...region, rect: { ...region.rect, h: Math.min(region.rect.h, end - region.rect.y) } };
  });
  return { ...page, regions };
}

/** Fit only the authored sides that opt in. The same measured placements feed checks and marking. */
export async function fitDrawnRows(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const originals = pages.filter((page) => page.rowFit);
  if (!originals.length) return pages;
  const prepared = originals.map(reserveWorkingLines);
  const report = await renderer.report(prepared);
  let placed = placeTexts(prepared, report.texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const fitted = fitStoryRows(prepared, placed.flows);
  if (fitted !== prepared) placed = placeTexts(fitted, (await renderer.report(fitted)).texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const printed = paintedRegions(placed);
  const replacement = new Map(fitted.map((page, index) => {
    const plan = rowPlan(page, printed);
    if ("problem" in plan) throw new RenderError(`Page ${page.page}: ${plan.problem}.`);
    const moved = plan.rows.flatMap((row, i) => moveRow(row.groups, plan.tops[i] - row.bounds.top).flat());
    const byId = new Map(moved.map((region) => [region.id, region]));
    return [originals[index], {
      ...page,
      ...(plan.exampleRowTop === undefined ? {} : { measuredExampleRowTop: plan.exampleRowTop }),
      regions: page.regions.map((region) => byId.get(region.id) ?? region),
    }];
  }));
  return pages.map((page) => replacement.get(page) ?? page);
}

/** The spread of the clear vertical gaps between the drawn rows, in points. */
export function drawnRowGapSpreads(pages: readonly PageModel[], placed: PlacedTexts): number[] {
  const printed = paintedRegions(placed);
  return pages.map(page => {
    const rows = measureRows(page, printed);
    const gaps = rows.slice(1).map(({ bounds }, i) => bounds.top - rows[i].bounds.bottom);
    return gaps.length === 0 ? 0 : Math.max(...gaps) - Math.min(...gaps);
  });
}

/** Re-measure the finished drawing. A shift of a row with respect to its target fails the production check. */
export function drawnRowProblems(pages: readonly PageModel[], placed: PlacedTexts): { page: PageModel; problem: string }[] {
  const fitted = pages.filter((page) => page.rowFit);
  if (!fitted.length) return [];
  const printed = paintedRegions(placed);
  return fitted.flatMap((page) => {
    const plan = rowPlan(page, printed, true);
    if ("problem" in plan) return [{ page, problem: plan.problem }];
    const missed = plan.rows.findIndex((row, i) => Math.abs(row.bounds.top - plan.tops[i]) > ROW_FIT.measuredTolerance);
    return missed < 0 ? [] : [{ page, problem: `row ${missed + 1} misses its measured vertical placement` }];
  });
}

/** Apply the same measured header and body choices for print, bank admission and the admin review. */
export async function fitDrawnWorkbookPages(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const headings = await fitDrawnDayHeadings(renderer, pages);
  return fitDrawnRows(renderer, headings);
}
