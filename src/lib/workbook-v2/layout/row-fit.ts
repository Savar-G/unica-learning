import { printedMathPages } from "./printed-maths";
import { FULL_WIDTH_WIDE_ANSWER, isBookMathLine, isMixedBookDivision, isWorkingMath, isWorkedPolynomial, MIXED_REWRITE_TEMPLATE } from "../contract";
import { isBookFractionTemplate, LEVEL_FIVE_DENSE_GUIDED_EXAMPLE, LEVEL_FIVE_FRACTIONS, LEVEL_FIVE_GUIDED_EXAMPLE } from "./guided-fraction";
import { isRationalStoryTemplate } from "./rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE } from "./story-place";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { fitStoryRows } from "./fit-story-rows";
import { BRACKET_SIGN, DIVISION_REVIEW, PRINT_RULES, type DrawnText, type PageModel, type Rect, type Region } from "../contract";
import { bottom } from "../checks/rects";
import { inlineQuestionMarks } from "../checks/compact-answer-gaps";
import { placeTexts, type PlacedTexts } from "../checks/texts";
import { RenderError, type Renderer } from "../renderer";
import { ROWS_BOTTOM } from "./beside-frame";
import { isStackedRewriteFront, STACKED_REWRITE_LAST_BOX_BOTTOM } from "./fraction-rewrite-place";
import { PRINTED_ROLES } from "../type-roles";
import { WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import { shiftInlineAnswerColumn } from "./expression-places";

export const ROW_FIT = {
  headerGap: 8.5,
  rasterClearance: 0.5,
  bottom: ROWS_BOTTOM - PRINT_RULES.reach.bottom - 0.5,
  minimumGap: 4,
  mixedBracketGap: 23,
  mixedBracketWork: 113.109,
  tolerance: 0.01,
  measuredTolerance: 0.5,
} as const;

export interface RowBounds {
  top: number;
  bottom: number;
  clearAbove: number;
  clearBelow: number;
}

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

function paintedRegions(placed: PlacedTexts, models?: ReadonlyMap<string, Region>): ReadonlyMap<Region, Span[]> {
  const ink = new Map<Region, Span[]>();
  const add = (inkRegion: Region, drawn: DrawnText) => {
    const region = models?.get(inkRegion.id) ?? inkRegion;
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
  const isBracket = (region: Region) => !isWorkedPolynomial(page.template) &&
    region.role === "question" && region.ink.some((ink) => ink.kind === "text" && ink.text === BRACKET_SIGN);
  const mixed = [...byItem.values()].some((parts) => parts.some(isBracket)) && [...byItem.values()].some((parts) => !parts.some(isBracket));
  return [...byRow.entries()].sort(([a], [b]) => a - b).map(([, groups]) => {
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
    const protectedWork = mixed && bracketEnd !== null ? bracketEnd + ROW_FIT.mixedBracketWork : -Infinity;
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
  const instructionBottom = extent(measured).bottom;
  let first = exampleRowTop ?? instructionBottom + ROW_FIT.headerGap;
  const referenceBrackets = page.leftAnchored && page.template === DIVISION_REVIEW.template;
  if (page.template === DIVISION_REVIEW.template) {
    const quotients = rows[0].groups.flat().filter(region => region.role === "reach" && region.part === "quotient");
    for (const { rect } of quotients) {
      const reachOverhang = rows[0].bounds.top - rect.y;
      first = Math.max(first, instructionBottom + reachOverhang + ROW_FIT.rasterClearance);
    }
    if (referenceBrackets) first += 10.9;
  }
  const mixed = rows.some((r) => r.bracketDepth !== null) && rows.some((r) => r.bracketDepth === null);
  const lastRow = rows[rows.length - 1];
  const answers = lastRow.groups.flat().filter(region => region.role === "answer");
  const compactRewrites = page.template === MIXED_REWRITE_TEMPLATE || isStackedRewriteFront(page.template, page.side)
    || (["book-guided-fractions", LEVEL_FIVE_FRACTIONS].includes(page.template) && answers.every(region => region.rect.h === 34));
  const workingMath = isWorkingMath(page.template);
  const compactRows = isBookFractionTemplate(page.template) || (isBookMathLine(page.template) && !workingMath) ||
    isRationalStoryTemplate(page.template) || page.template === BOOK_FRACTION_STORY_TEMPLATE || page.template === BOOK_STORY_TEMPLATE ||
    page.template === "fraction-rewrite-singles-2x6";
  const finalOutline = referenceBrackets ? 605.4 : isMixedBookDivision(page.template) ? 553.127 : compactRewrites ? STACKED_REWRITE_LAST_BOX_BOTTOM
    : compactRows ? 699.14 : undefined;
  let last = workingMath || isWorkedPolynomial(page.template) ? ROWS_BOTTOM : ROW_FIT.bottom;
  if (finalOutline !== undefined) {
    const current = Math.max(...answers.map(region => bottom(region.rect)));
    if (!Number.isFinite(current)) return { problem: "the final row needs a writing box" };
    last = finalOutline + lastRow.bounds.bottom - current + lastRow.bounds.clearBelow;
  }
  const target = rowTargets(rows.map((row) => row.bounds), first, last, mixed ? ROW_FIT.mixedBracketGap : ROW_FIT.minimumGap);
  return "problem" in target ? target : { rows, tops: target.tops, exampleRowTop };
}

function reserveWorkingLines(page: PageModel): PageModel {
  const lines = isWorkedPolynomial(page.template) ? 3 : isWorkingMath(page.template) ? 2 : 0;
  if (lines === 0) return page;
  const work = new Map<string | null, Rect>();
  const reaches = new Map<string | null, Rect>();
  const stacked = new Set(page.regions.filter(region => region.role === "question" &&
    region.ink.some(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.stack)).map(region => region.item));
  for (const { role, item, rect } of page.regions) {
    if (role === "work") {
      const height = stacked.has(item) ? PRINT_RULES.stackWork.h : lines * PRINT_RULES.workLine;
      work.set(item, { ...rect, h: Math.min(rect.h, height) });
    }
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

function measuringPages(pages: readonly PageModel[]): PageModel[] {
  return pages.map(page => page.mathStyle === "stix" ? printedMathPages([page])[0] : page);
}

export async function fitDrawnRows(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const originals = pages.filter((page) => page.rowFit);
  if (!originals.length) return pages;
  const prepared = originals.map(reserveWorkingLines);
  let measured = measuringPages(prepared);
  const report = await renderer.report(measured);
  let placed = placeTexts(measured, report.texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const sourcePages = new Map(prepared.map(page => [page.id, page]));
  const fitted = fitStoryRows(prepared, placed.flows.map(flow => ({ ...flow, page: sourcePages.get(flow.page.id)! })));
  if (fitted !== prepared) {
    measured = measuringPages(fitted);
    placed = placeTexts(measured, (await renderer.report(measured)).texts);
  }
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const printed = paintedRegions(placed, new Map(fitted.flatMap(page => page.regions.map(region => [region.id, region]))));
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

export function drawnRowGapSpreads(pages: readonly PageModel[], placed: PlacedTexts): number[] {
  const printed = paintedRegions(placed);
  return pages.map(page => {
    const rows = measureRows(page, printed);
    const gaps = rows.slice(1).map(({ bounds }, i) => bounds.top - rows[i].bounds.bottom);
    return gaps.length === 0 ? 0 : Math.max(...gaps) - Math.min(...gaps);
  });
}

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

async function fitInlineAnswerColumns(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const inline = pages.filter(page => page.template === FULL_WIDTH_WIDE_ANSWER && page.fullAdvanceClearance);
  if (!inline.length) return pages;
  const measured = measuringPages(inline).map(page => page.mathStyle !== "stix" ? page : {
    ...page, regions: page.regions.map(region => region.role !== "question" ? region : {
      ...region, ink: region.ink.map(mark => mark.kind === "flow"
        ? { ...mark, rect: { ...mark.rect, w: page.size.w - mark.rect.x } }
        : mark),
    }),
  });
  const report = await renderer.report(measured);
  const placed = placeTexts(measured, report.texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const replacements = new Map(inline.map((page, index) => {
    const { signs, prompts } = inlineQuestionMarks(measured[index], placed);
    if (!signs.length || signs.some(sign => !prompts.some(prompt => prompt.region === sign.region))) throw new RenderError(`Page ${page.page}: the inline questions could not be measured.`);
    const widest = Math.max(...prompts.map(({ drawn }) => drawn.start.x + drawn.natural.w));
    const sign = signs[0];
    const shift = widest + WORKSHEET_MATH_GAP - sign.drawn.start.x;
    const regions = page.regions.map(region => shiftInlineAnswerColumn(region, shift));
    return [page, { ...page, regions }] as const;
  }));
  return pages.map(page => replacements.get(page) ?? page);
}

export async function fitDrawnWorkbookPages(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const headings = await fitDrawnDayHeadings(renderer, pages);
  return fitDrawnRows(renderer, await fitInlineAnswerColumns(renderer, headings));
}
