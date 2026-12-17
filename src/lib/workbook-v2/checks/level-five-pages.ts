import { physicalPageNumber } from "../assemble/physical-schedule";
import { contentLeft, isBookMathLine, isMixedBookDivision, MIXED_REWRITE_TEMPLATE, practiceTemplate, PRINT_RULES, templateFamily, type DrawnText, type PageModel, type Rect, type Region } from "../contract";
import { drawnRowGapSpreads } from "../layout/row-fit";
import { placeTexts } from "./texts";
import { GUIDED_FRACTION_TEMPLATE, isCompactBookFraction } from "../layout/guided-fraction";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE } from "../layout/story-place";
import { NUMERATOR_BOX } from "../layout/stacked-fraction-geometry";
import { BOOK_NUMBER_BOX } from "../layout/book-math-layout";
import { WORKSHEET_EQUALS_RIGHT_BEARING, worksheetMathWidth } from "../layout/worksheet-math-ink";
import { REFERENCE_LABEL_GAP, referenceMathTextLeft } from "../layout/reference-label-gap";
import { PRINTED_ROLES } from "../type-roles";
import { bottom, EPSILON, near, right } from "./rects";

// In the Level 5 reference, the expression advance ends 4 pt before the equals
// on sums, and 4.85 pt before it on stacked rewrites. The compact printed
// equals-to-outline gap measured 4.85 pt at 1440 dpi.
const EXPRESSION_GAP = 4;
const REWRITE_EXPRESSION_GAP = 4.85;
const VISIBLE_BOX_GAP = 4.85;
// Equal clear gaps on the fitted reference rows, within one pixel at 144 dpi.
const ROW_GAP_TOLERANCE = 0.5;
// The reference's 4.3–6.4 pt visible label clearance comes from a 4 pt
// gap between the model rectangles of the label and the expression.
const LABEL_GAP = 4;
const STORY_BOTTOM = 699.14;

const verticalMiddle = (rect: Rect) => rect.y + rect.h / 2;
const spread = (values: readonly number[]) => values.length ? Math.max(...values) - Math.min(...values) : 0;
const columns = (values: readonly number[]) => [...new Set(values.map(value => Math.round(value * 100) / 100))].sort((a, b) => a - b);

function itemGaps(ink: Region["ink"], answers: readonly Region[]) {
  const expression: number[] = [], inline: number[] = [], final: number[] = [];
  const lastEquals = ink.findLastIndex(mark => mark.kind === "text" && mark.text === "=");
  const finalAnswer = answers.find(answer => answer.rect.h !== NUMERATOR_BOX.h);
  for (const [i, mark] of ink.entries()) {
    if (mark.kind !== "text" || mark.text !== "=") continue;
    const equals = mark.rect;
    const y = verticalMiddle(equals);
    const prior = [...ink.slice(0, i).filter(term => term.kind !== "text" || term.align !== "center"), ...answers]
      .filter(term => right(term.rect) <= equals.x + EPSILON && term.rect.y <= y + 2 && bottom(term.rect) >= y - 2)
      .map(term => right(term.rect));
    if (prior.length) expression.push(equals.x - Math.max(...prior));
    const nextMark = ink[i + 1];
    // An earlier equals introduces a rewrite. It may point to an inline
    // numerator, but it must never be measured against the finished answer.
    const terminal = i === lastEquals ? finalAnswer : undefined;
    const numerator = answers.find(({ rect }) => rect.h === NUMERATOR_BOX.h &&
      rect.x >= right(equals) - EPSILON && y >= rect.y - EPSILON && y <= bottom(rect) + EPSILON);
    const answer = terminal ?? numerator;
    if (answer && (terminal || !nextMark || answer.rect.x <= nextMark.rect.x + EPSILON || nextMark.rect.y >= bottom(answer.rect))) {
      const gap = answer.rect.x - right(equals) + WORKSHEET_EQUALS_RIGHT_BEARING - PRINT_RULES.answer.outline / 2;
      (terminal ? final : inline).push(gap);
    }
  }
  return { expression, inline, final };
}

const singleColumn = (template: string) => isCompactBookFraction(template) ||
  template === "book-lcm-1x8" || template === "example-book-lcm-1x8" ||
  template === MIXED_REWRITE_TEMPLATE || template === "book-rewrite-pairs-1x8";

const isStory = (template: string) => template === BOOK_FRACTION_STORY_TEMPLATE || template === BOOK_STORY_TEMPLATE;

function usesWorksheetType(page: PageModel): boolean {
  if (!isCompactBookFraction(page.template) && !page.template.includes("book-lcm")) return true;
  return page.regions.every(region => (region.role !== "question" && region.role !== "label") ||
    region.ink.every(mark => mark.kind === "fill" || (mark.kind === "text" && mark.role === PRINTED_ROLES.tokens)));
}

function lcmBoxesFit(page: PageModel): boolean {
  const { template, regions } = page;
  if (!template.includes("book-lcm") && template !== MIXED_REWRITE_TEMPLATE) return true;
  const lcmItems = new Set(regions.flatMap(region => region.role === "question" &&
    region.ink.some(mark => mark.kind === "text" && mark.text.startsWith("LCM(")) ? [region.item] : []));
  return regions.every(region => region.role !== "answer" || (template === MIXED_REWRITE_TEMPLATE && !lcmItems.has(region.item)) ||
    (near(region.rect.w, BOOK_NUMBER_BOX.w) && near(region.rect.h, BOOK_NUMBER_BOX.h)));
}

function labelGaps(template: string, labels: readonly Region[], questions: readonly Region[], answers: readonly Region[]) {
  return labels.flatMap(label => {
    const question = questions.find(region => region.item === label.item);
    const marks = question?.ink;
    const printedLabel = label.ink[0];
    if (!printedLabel || !marks?.length || !marks.some(mark => mark.kind === "text" && mark.text === "=")) return [];
    const labelEnd = right(printedLabel.rect);
    const left = Math.min(...marks.map(({ rect }) => rect.x));
    const equals = marks.filter(mark => mark.kind === "text" && mark.text === "=");
    const [first, last] = [equals[0], equals.at(-1)!];
    const folded = Math.abs(last.rect.y - first.rect.y) > EPSILON;
    const foldedLeft = folded ? Math.min(...marks
      .slice(marks.indexOf(first) + 1).map(({ rect }) => rect.x)) : left;
    const guided = answers.some(answer => answer.item === label.item && answer.rect.h === NUMERATOR_BOX.h);
    const stacked = (template === MIXED_REWRITE_TEMPLATE || template === "book-rewrite-pairs-1x8") &&
      marks[0].kind === "text" && marks[0].align === "center" && printedLabel.kind === "text";
    const expected = stacked ? REFERENCE_LABEL_GAP.stackedRewrite : isCompactBookFraction(template) ||
      template === "fraction-rewrite-singles-2x6" ? LABEL_GAP : REFERENCE_LABEL_GAP.equation;
    const stackedLeft = stacked ? Math.min(...marks.slice(0, 3).flatMap(mark => mark.kind === "text" ? [referenceMathTextLeft(mark)] : [])) : left;
    const gap = stacked ? stackedLeft - printedLabel.rect.x - worksheetMathWidth(printedLabel.text) : left - labelEnd;
    const final = answers.some(answer => answer.item === label.item && answer.rect.h !== NUMERATOR_BOX.h);
    return [{ gap, expected, guideOffset: foldedLeft - left, guided, final }];
  });
}

/** A page without `sourceLayout` is judged by the positions of the books issued before the source content rules. */
export function levelFivePageMeasurements(page: PageModel) {
  const { regions, sourceLayout = false } = page;
  const template = practiceTemplate(page.template);
  const labels = regions.filter(region => region.role === "label");
  const answers = regions.filter(region => region.role === "answer");
  const questions = regions.filter(region => region.role === "question");
  const anchors = labelGaps(template, labels, questions, answers);
  const compactFraction = isCompactBookFraction(template);
  const mixed = compactFraction && anchors.some(row => row.final && row.guided) && anchors.some(row => row.final && !row.guided);
  const guidedPage = compactFraction && anchors.some(({ guided }) => guided);
  const finalAnswers = answers.filter(region => region.rect.h !== NUMERATOR_BOX.h);
  const questionColumns = columns(labels.map(({ rect }) => rect.x));
  const finalBoxColumns = columns(finalAnswers.map(({ rect }) => rect.x));
  const compact = compactFraction || isBookMathLine(template) || isMixedBookDivision(template) ||
    sourceLayout && (template === "fraction-rewrite-singles-2x6" || template === "book-rewrite-pairs-1x8");
  const gaps = compact ? questions
    .filter(region => region.ink.some(mark => mark.kind === "text" && mark.role === PRINTED_ROLES.tokens && mark.text === "="))
    .map(region => {
      const boxes = answers.filter(answer => answer.item === region.item);
      const gaps = itemGaps(region.ink, boxes);
      const rewriteOnly = boxes.every(answer => answer.rect.h === NUMERATOR_BOX.h);
      return { ...gaps, column: labels.find(label => label.item === region.item)?.rect.x, limit: rewriteOnly ? REWRITE_EXPRESSION_GAP : EXPRESSION_GAP };
    }) : [];
  const equationGaps = gaps.flatMap(gap => gap.expression);
  const boxGaps = gaps.flatMap(gap => [...gap.inline, ...gap.final]);
  // Where the questions start beside their numbers, a short one leaves a wider gap before its box. The widest question of each
  // column still meets the box, and so does every equals sign before an inline numerator box. On a page with guided and
  // plain rows a longer fraction bar takes up the difference, so each row meets its box.
  const boxesInColumn = sourceLayout && page.leftAnchored && !mixed;
  const nearGaps = !boxesInColumn ? boxGaps : [...gaps.flatMap(gap => gap.inline),
    ...columns(gaps.flatMap(gap => gap.final.length && gap.column !== undefined ? [gap.column] : [])).map(x =>
      Math.min(...gaps.filter(gap => gap.column !== undefined && near(gap.column, x)).flatMap(gap => gap.final)))];
  const solution = regions.some(region => region.role === "example" &&
    region.ink.some(mark => mark.kind === "text" && mark.role === PRINTED_ROLES.exampleCaption && mark.text === "Solution") &&
    region.ink.some(mark => mark.kind === "text" && mark.role !== PRINTED_ROLES.exampleCaption && mark.text.trim() !== ""));
  return {
    page: page.page, template: page.template, alignment: questionColumns.length === 1 ? "one column" : "two columns",
    questionColumns, finalBoxColumns, solution,
    maxLabelGap: anchors.length ? Math.max(...anchors.map(({ gap }) => gap)) : null,
    hasOffsetExpression: anchors.some(({ gap, expected }) => Math.abs(gap - expected) > REFERENCE_LABEL_GAP.tolerance),
    hasOffsetGuidedRow: guidedPage && anchors.some(({ gap, expected, guideOffset }) => Math.abs(gap - expected) > REFERENCE_LABEL_GAP.tolerance || !near(guideOffset, 0)),
    firstLabelTop: labels.length ? Math.min(...labels.map(({ rect }) => rect.y)) : null,
    lastBoxBottom: answers.length ? Math.max(...answers.map(({ rect }) => bottom(rect))) : null,
    maxExpressionGap: equationGaps.length ? Math.max(...equationGaps) : null,
    maxBoxGap: nearGaps.length ? Math.max(...nearGaps) : null,
    expressionGapSpread: spread(equationGaps),
    hasWideExpressionGap: gaps.some(({ expression, limit }) => expression.some(gap => gap > limit + EPSILON)),
    boxGapSpread: spread(boxGaps),
  };
}

export function levelFivePageProblems(pages: readonly PageModel[], drawn?: readonly DrawnText[]): string[] {
  const gapSpreads = drawn && drawnRowGapSpreads(pages, placeTexts(pages, drawn));
  return pages.flatMap((page, i) => {
    const measured = levelFivePageMeasurements(page);
    const template = practiceTemplate(page.template);
    const problems: string[] = [];
    const wanted = physicalPageNumber(i);
    if (page.page !== wanted) problems.push(`the physical page number must be ${wanted}`);
    // On the new content rules a page with no stored Solution prints without a panel. A panel it does print is never empty.
    const needsSolution = page.sourceLayout ? page.regions.some(region => region.role === "example") : pages[i - 1]?.topicCode !== page.topicCode;
    if (needsSolution && !measured.solution) problems.push(page.sourceLayout ? "the panel needs a worked Solution" : "the topic opener needs a worked Solution");
    if (templateFamily(page.template) === "fractions" || page.template === GUIDED_FRACTION_TEMPLATE) {
      problems.push("fraction practice must use the compact stacked worksheet");
    }
    if (!usesWorksheetType(page)) problems.push("fraction and LCM questions must use the worksheet type");
    if (!lcmBoxesFit(page)) problems.push("each LCM answer must use the 72 by 40 point box");
    const fitRows = singleColumn(template) || page.sourceLayout && (isStory(template) || isBookMathLine(template) || isMixedBookDivision(template));
    if (fitRows && page.rowFit !== "balanced") problems.push("the rows must use measured equal gaps");
    const spreadPt = gapSpreads?.[i];
    if (page.rowFit && spreadPt !== undefined && spreadPt > ROW_GAP_TOLERANCE) {
      problems.push(`the clear row gaps differ by ${spreadPt.toFixed(2)} pt`);
    }
    if (singleColumn(template)) {
      if (measured.questionColumns.length !== 1 || !near(measured.questionColumns[0], contentLeft(page.side))) {
        problems.push("the questions must use one left-aligned column");
      }
      if (measured.finalBoxColumns.length > 1) problems.push("the final answers must use one column");
    }
    if (page.leftAnchored && measured.hasOffsetExpression) problems.push("each expression must match the reference gap after its question number");
    if (page.leftAnchored && measured.hasOffsetGuidedRow) problems.push("guided and plain rows on the same page must start from their labels without an inset");
    if (page.leftAnchored && drawn && isStory(template) &&
        (measured.lastBoxBottom === null || Math.abs(measured.lastBoxBottom - STORY_BOTTOM) > ROW_GAP_TOLERANCE)) {
      problems.push("the last story answer must meet the 699.14-point bottom line");
    }
    if (measured.hasWideExpressionGap) {
      problems.push(`the expression is too far from its equals sign (${measured.maxExpressionGap?.toFixed(2)} pt on ${page.template})`);
    }
    if ((page.sourceLayout || !page.leftAnchored) && measured.maxBoxGap !== null && measured.maxBoxGap > VISIBLE_BOX_GAP + EPSILON) {
      problems.push(`the equals sign is too far from its answer box (${measured.maxBoxGap.toFixed(2)} pt on ${page.template})`);
    }
    return problems.map(problem => `Page ${page.page}: ${problem}.`);
  });
}
