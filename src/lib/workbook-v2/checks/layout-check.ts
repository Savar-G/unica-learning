import { COVER_PAGES, MAX_TOTAL_PAGES } from "../assemble/plan-book";
import type { BookItem, PageModel } from "../contract";
import type { Rendering } from "../renderer";
import { drawnRowProblems } from "../layout/row-fit";
import { tailOf } from "./blank";
import { finder, placeNamer, withoutPage, BOOK_PLACE, NONE, pagePlace, type BookFinding } from "./findings";
import { flowProblems, mathProblem, textProblem } from "./fit";
import { pageImageProblems } from "./images";
import { answerGapProblems } from "./compact-answer-gaps";
import { checkPage, regionName } from "./page-rules";
import { checkPdf } from "./pdf";
import { checkPlaces } from "./place-value";
import { checkPositions } from "./positions";
import { renderingProblems } from "./rendering";
import { referenceFactGutterProblem } from "./reference-fact-gutter";
import { placeTexts } from "./texts";
import { titleInstructionGaps } from "./title-instruction-gap";
import { levelSixPrintProblems } from "./level-six-layout";
import { EPSILON } from "./rects";

const PAGES_A_FOLD = 4;

export interface LayoutCheckInput {
  pages: readonly PageModel[];
  items: readonly BookItem[];
  drawn: Rendering;
  wholeBook: boolean;
  compactAnswerClearance?: true;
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

export function checkLayout({ pages, items, drawn, wholeBook, compactAnswerClearance }: LayoutCheckInput): BookFinding[] {
  const found: BookFinding[] = [];
  const tell = finder("layout", found);
  checkPageCount(pages, wholeBook, tell);
  const drawing = renderingProblems(pages, drawn);
  for (const { page, problem } of drawing) tell("typesetter", page ? pagePlace(page) : BOOK_PLACE, problem);
  if (drawing.length > 0) return found;

  const named = placeNamer(pages);

  const placed = placeTexts(pages, drawn.texts);
  for (const problem of [...placed.problems, ...checkPositions(pages, drawn.positions)]) tell("fit", named(problem), problem);
  for (const { page, problem } of drawnRowProblems(pages, placed)) tell("fit", pagePlace(page), problem);
  for (const { page, measured, minimum } of titleInstructionGaps(pages, placed)) {
    if (measured === undefined || minimum === undefined) tell("title-gap", pagePlace(page, "instruction"), "could not measure the title-to-instruction gap");
    else if (measured < minimum - EPSILON) tell("title-gap", pagePlace(page, "instruction"),
      `the title leaves ${measured.toFixed(2)} points before the instruction and a single-line title leaves ${minimum.toFixed(2)} points`);
  }
  if (compactAnswerClearance) {
    for (const { page, region, gap } of answerGapProblems(placed)) {
      tell("fit", pagePlace(page, tailOf(region.id)), `the equals sign leaves ${gap.toFixed(2)} points before the answer box and needs the compact gap`);
    }
  }
  for (const one of placed.texts) {
    const problem = textProblem(one);
    if (problem) tell("fit", pagePlace(one.page, tailOf(one.region.id)), `the text "${one.ink.text}" of ${regionName(one.region)} ${problem}`);
  }
  for (const flow of placed.flows) for (const problem of flowProblems(flow)) tell("fit", pagePlace(flow.page, tailOf(flow.region.id)), problem);
  for (const one of placed.maths) {
    const problem = mathProblem(one);
    if (problem) tell("fit", pagePlace(one.page, tailOf(one.region.id)), `the notation "${one.drawn.text}" of ${regionName(one.region)} ${problem}`);
  }
  for (const page of pages) {
    for (const problem of levelSixPrintProblems(page, items, placed)) tell("page-rule", pagePlace(page), problem);
    for (const problem of checkPage(page, items)) tell("page-rule", named(problem, page), withoutPage(problem));
    const gutter = page.sourceLayout ? referenceFactGutterProblem(page) : undefined;
    if (gutter) tell("page-rule", pagePlace(page), gutter);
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
