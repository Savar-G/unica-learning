import { COVER_PAGES, MAX_TOTAL_PAGES } from "../assemble/plan-book";
import type { BookItem, PageModel } from "../contract";
import type { Rendering } from "../renderer";
import { drawnRowProblems } from "../layout/row-fit";
import { tailOf } from "./blank";
import { finder, placeNamer, withoutPage, BOOK_PLACE, NONE, pagePlace, type BookFinding } from "./findings";
import { flowProblems, mathProblem, textProblem } from "./fit";
import { pageImageProblems } from "./images";
import { checkPage, regionName } from "./page-rules";
import { checkPdf } from "./pdf";
import { checkPlaces } from "./place-value";
import { checkPositions } from "./positions";
import { renderingProblems } from "./rendering";
import { placeTexts, type PlacedFlow } from "./texts";
import { answerGapProblems } from "./compact-answer-gaps";
import { LEVEL_SIX_EQUALS_CLEARANCE } from "../layout/worksheet-math-ink";

const PAGES_A_FOLD = 4;

export interface LayoutCheckInput {
  pages: readonly PageModel[];
  items: readonly BookItem[];
  drawn: Rendering;
  wholeBook: boolean;
}

export function pageCountFindings(pages: readonly PageModel[], wholeBook: boolean): BookFinding[] {
  const found: BookFinding[] = [];
  checkPageCount(pages, wholeBook, finder("layout", found));
  return found;
}

function checkPageCount(pages: readonly PageModel[], wholeBook: boolean, tell: ReturnType<typeof finder>): void {
  const total = pages.length + COVER_PAGES;
  const counted = `the book has ${pages.length} pages and ${COVER_PAGES} cover pages, ${total} in all`;
  if (pages.length === 0) tell("page-count", BOOK_PLACE, "the book has no pages");
  if (wholeBook && total > MAX_TOTAL_PAGES) tell("page-count", BOOK_PLACE, `${counted}, and a book has at most ${MAX_TOTAL_PAGES}`);
  if (wholeBook && total % PAGES_A_FOLD !== 0) tell("page-count", BOOK_PLACE, `${counted}, which is not a multiple of ${PAGES_A_FOLD}`);
}

const UNIT = /^(?:L|kg|km|m|cm|°[CF]|(?:pitcher|vat|trough|hour|minute|second|day|week|point|star|book|can|ticket|lesson|round|cycle|batch|floor|metre|meter|litre|liter)s?)[.,;!?]?$/;

export function wrappedUnits({ page, region, pieces }: PlacedFlow): string[] {
  if (!page.measuredStoryLayout || region.role !== "question") return [];
  return pieces.flatMap((piece, i) => {
    const value = pieces[i - 1];
    const next = pieces[i + 1];
    const phrase = next?.token.kind === "word" &&
      /^(?:equal lengths|per (?:hour|minute|second)s?)[.,;!?]?$/.test(`${piece.text} ${next.text}`);
    if (!value || piece.token.kind !== "word" || (!UNIT.test(piece.text) && !phrase) ||
        !(value.token.kind === "math" || /(?:\d$|^x$)/.test(value.text)) ||
        Math.abs(piece.drawn.start.y - value.drawn.start.y) < 4) return [];
    return [`${value.text} ${piece.text} must stay on one line`];
  });
}

export function checkLayout({ pages, items, drawn, wholeBook }: LayoutCheckInput): BookFinding[] {
  const found: BookFinding[] = [];
  const tell = finder("layout", found);
  checkPageCount(pages, wholeBook, tell);
  const drawing = renderingProblems(pages, drawn);
  for (const { page, problem } of drawing) tell("typesetter", page ? pagePlace(page) : BOOK_PLACE, problem);
  if (drawing.length > 0) return found;

  const named = placeNamer(pages);

  const placed = placeTexts(pages, drawn.texts);
  for (const problem of [...placed.problems, ...checkPositions(pages, drawn.positions)]) tell("fit", named(problem), problem);
  for (const { page, region, gap } of answerGapProblems(placed)) {
    tell("fit", pagePlace(page, tailOf(region.id)),
      `the equals sign has ${gap.toFixed(2)} points to its answer outline and needs ${LEVEL_SIX_EQUALS_CLEARANCE}`);
  }
  for (const { page, problem } of drawnRowProblems(pages, placed)) tell("fit", pagePlace(page), problem);
  for (const one of placed.texts) {
    const problem = textProblem(one);
    if (problem) tell("fit", pagePlace(one.page, tailOf(one.region.id)), `the text "${one.ink.text}" of ${regionName(one.region)} ${problem}`);
  }
  for (const flow of placed.flows) {
    const location = pagePlace(flow.page, tailOf(flow.region.id));
    for (const problem of flowProblems(flow)) tell("fit", location, problem);
    for (const problem of wrappedUnits(flow)) tell("wrapped-unit", location, problem);
  }
  for (const one of placed.maths) {
    const problem = mathProblem(one);
    if (problem) tell("fit", pagePlace(one.page, tailOf(one.region.id)), `the notation "${one.drawn.text}" of ${regionName(one.region)} ${problem}`);
  }
  for (const page of pages) {
    for (const problem of checkPage(page, items)) tell("page-rule", named(problem, page), withoutPage(problem));
    const own = { texts: placed.texts.filter((t) => t.page === page), flows: [], maths: [], problems: [] };
    for (const problem of checkPlaces([page], items, own)) {
      const number = /^Page \d+: question (\d+) /.exec(problem)?.[1];
      tell("fit", number ? named(`"slot-${number}"`, page) : pagePlace(page), withoutPage(problem));
    }
  }
  for (const problem of checkPdf(pages, placed, drawn.pdf)) {
    const page = pages.find((p) => problem.startsWith(`Page ${p.page}: `));
    tell("pdf", page ? pagePlace(page) : BOOK_PLACE, withoutPage(problem));
  }

  pages.forEach((page, i) => { for (const { rule, slot, problem } of pageImageProblems(page, drawn.images[i])) tell(rule, pagePlace(page, slot), problem); });
  return found.map((f) => (f.page === NONE ? { ...f, sheet: NONE, slot: NONE } : f));
}
