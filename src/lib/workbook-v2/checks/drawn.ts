// Every check of a drawing, for a book and for the bank. A drawing that fails is never repaired: the list says what is wrong.
import type { BookItem, PageModel } from "../contract";
import type { Rendering } from "../renderer";
import { drawnRowProblems } from "../layout/row-fit";
import { printedMathPages } from "../layout/printed-maths";
import { checkPage } from "./page-rules";
import { checkFit } from "./fit";
import { checkImages } from "./images";
import { checkPdf } from "./pdf";
import { checkPlaces } from "./place-value";
import { checkPositions } from "./positions";
import { checkRendering } from "./rendering";
import { placeTexts } from "./texts";

/** What is wrong with the drawing of some pages, in plain words. */
export function checkDrawing(pages: readonly PageModel[], items: readonly BookItem[], drawn: Rendering): string[] {
  const missing = checkRendering(pages, drawn);
  if (missing.length > 0) return missing;
  const printed = printedMathPages(pages);
  const placed = placeTexts(printed, drawn.texts);
  return [
    ...checkPositions(pages, drawn.positions),
    ...placed.problems,
    ...checkFit(placed),
    ...drawnRowProblems(printed, placed).map(({ page, problem }) => `Page ${page.page}: ${problem}.`),
    ...pages.filter((page) => page.rowFit).flatMap((page) => checkPage(page, items, false)),
    ...checkPlaces(printed, items, placed),
    ...checkImages(printed, drawn.images),
    ...checkPdf(printed, placed, drawn.pdf),
  ];
}
