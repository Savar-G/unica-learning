import { TRIPLE_REWRITE_TEMPLATE } from "../layout/fraction-rewrite-place";
import { practiceTemplate, isSystemTemplate, WORKED_SYSTEMS, FULL_WIDTH_WIDE_ANSWER, MIXED_DIVISION_REACH, MIXED_DIVISION_TEMPLATE, MIXED_REWRITE_TEMPLATE, isMixedBookDivision, isMixedReview, pairedDivisionTemplate } from "../contract";
import { isDivisionContinuation, isDivisionReviewTemplate } from "../layout/division-continuations";
import { MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { isRationalStoryTemplate, rationalStoryAnswerWidth } from "../layout/rational-story-place";
import { COMPACT_STORY_WORK, FRACTION_STORY_BOX, isFractionStoryTemplate } from "../layout/story-place";
import { WORKING_MIXED, DIVISION_REVIEW, EXAMPLE_WORKING_STORIES, PRINT_RULES, isWorkedLinearEquation, isWorkedPolynomial, isBookMathLine, isOpenTemplate, type AnswerPart, type BookItem, type PageModel, type Rect, type Region } from "../contract";
import { tokenRole } from "../type-roles";
import { FRACTION_BOX, NUMERATOR_BOX } from "../layout/stacked-fraction-geometry";
import { BOOK_REWRITE_ASIDE_LABEL, fractionReach, resultReach } from "../layout/stacked-fraction-line";
import { isBookFractionTemplate, isGuidedFractionTemplate, guidedFinalBlank, isNumerator, NUMERATOR_RIGHT_REACH } from "../layout/guided-fraction";
import { WORKSHEET_EQUALS_BOX_GAP, WORKSHEET_MATH_GAP } from "../layout/worksheet-math-ink";
import { roleTextWidth } from "../layout/text-width";
import { ROWS_BOTTOM } from "../layout/beside-frame";
import { faceBlanks, type Area } from "./face-print";
import { EPSILON, bottom, inside, isBefore, near, regionLocation, regionName, right } from "./rects";

const { reach: CLEAR, answer: ANSWER } = PRINT_RULES;
const MAX_GAP_ABOVE_ANSWER = 24;
const MAX_GAP_BESIDE_ANSWER = 24;
const size = (n: number) => Math.round(n * 100) / 100;
type Tell = (problem: string) => void;

/**
 * `open` is a page of the answer-box test whose areas print with no box. `rightClear` is the clear space on the right of the
 * box: a word problem has its unit after the box, so its reach ends before the ink of the unit. `topClear` is the clear
 * space above it: the reach of a stack ends below its rule.
 */
function checkArea(answer: Region, reach: Region, part: AnswerPart, open: boolean, tell: Tell, leftClear: number, rightClear: number, topClear: number, pairedDivision: boolean, bottomClear: number, guidedNumerator: boolean, bookGuided: boolean): void {
  const { rect } = answer;
  const dimensions = bookGuided ? (guidedNumerator ? NUMERATOR_BOX : FRACTION_BOX)
    : pairedDivision ? (part.name === "quotient" ? DIVISION_REVIEW.quotient : DIVISION_REVIEW.remainder) : null;
  const needed = dimensions?.w ?? Math.max(guidedNumerator ? 0 : ANSWER.minWidth, part.value.length * ANSWER.perCharacter + ANSWER.extra);
  const height = dimensions?.h ?? ANSWER.minHeight;
  if (dimensions ? !near(rect.w, needed) || !near(rect.h, height) : rect.w < needed - EPSILON || rect.h < height - EPSILON) {
    tell(`${regionName(answer)} is ${size(rect.w)} by ${size(rect.h)} points and needs ${size(needed)} by ${height}`);
  }
  const space: [boolean, string][] = [
    [rect.x - reach.rect.x < leftClear - EPSILON, "on the left of"],
    [right(reach.rect) - right(rect) < rightClear - EPSILON, "on the right of"],
    [rect.y - reach.rect.y < topClear - EPSILON, "above"],
    [bottom(reach.rect) - bottom(rect) < bottomClear - EPSILON, "below"],
  ];
  const [line, ...more] = answer.ink;
  const isOutline = line?.kind === "outline" && near(line.rect.x, rect.x) && near(line.rect.y, rect.y) && near(line.rect.w, rect.w) && near(line.rect.h, rect.h) && line.width === ANSWER.outline && line.radius === ANSWER.radius;
  if (open && answer.ink.length > 0) tell(`${regionName(answer)} is on a page with no answer boxes and must print nothing`);
  if (!open && (!isOutline || more.length > 0)) tell(`${regionName(answer)} must have one outline, which is its rectangle with round corners of ${ANSWER.radius} points`);
  for (const [tooSmall, where] of space) if (tooSmall) tell(`${regionName(reach)} does not leave enough space ${where} ${regionName(answer)}`);
}

function checkBelow(answer: Region, question: Region, tell: Tell): void {
  const { rect } = answer;
  const gap = rect.y - bottom(question.rect);
  const beside = right(question.rect) <= rect.x + EPSILON || question.rect.x >= right(rect) - EPSILON;
  if (gap < -EPSILON || gap > MAX_GAP_ABOVE_ANSWER || beside) tell(`${regionName(answer)} is not directly below its question`);
}

/** The answer area is in the rectangle of its question, or directly after it in the same line. */
function checkInLine(answer: Region, question: Region, notation: boolean, tell: Tell): void {
  const gap = answer.rect.x - right(question.rect);
  const sameLine = notation
    ? near(question.rect.y + question.rect.h / 2, answer.rect.y + answer.rect.h / 2)
    : question.rect.y >= answer.rect.y - EPSILON && bottom(question.rect) <= bottom(answer.rect) + EPSILON;
  if (!inside(answer.rect, question.rect) && !(sameLine && gap >= -EPSILON && gap <= MAX_GAP_BESIDE_ANSWER)) tell(`${regionName(answer)} is not in the line of its question`);
}

/** The work area of a stack is beside it and of a fixed size. The one of a bracket is below all digits, with room for each line of work. */
export function checkWork(work: Region, { face, answer }: BookItem, question: Region, areas: ReadonlyMap<string, Area>, qr: Rect | undefined, tell: Tell, pairedDivision: boolean, compactStory = false): void {
  const { rect } = work;
  if (face.kind === "column" || face.kind === "story") {
    // The work of a stack in a row that runs beside the QR code below the bottom of the rows is cut at its edge (beside-frame.ts).
    const cutAtQr = face.kind === "column" && qr !== undefined && bottom(rect) > ROWS_BOTTOM + EPSILON && (near(right(rect), qr.x) || near(rect.x, right(qr)));
    const least = face.kind === "column" ? { ...PRINT_RULES.stackWork, ...(cutAtQr ? { w: PRINT_RULES.stackWork.besideQr } : {}) } : { ...PRINT_RULES.storyWork, ...(compactStory && { h: COMPACT_STORY_WORK }) };
    if (rect.w < least.w - EPSILON || rect.h < least.h - EPSILON) tell(`${regionName(work)} is ${size(rect.w)} by ${size(rect.h)} points and needs ${least.w} by ${least.h}`);
  }
  // The work of a word problem stands below its text, so that nothing is written over the story.
  const flow = question.ink.find((i) => i.kind === "flow");
  if (face.kind === "story" && (!flow || rect.y < bottom(flow.rect) - EPSILON)) tell(`${regionName(work)} is not below the text of its question`);
  if (face.kind !== "bracket") return;
  const lines = pairedDivision ? Math.max(DIVISION_REVIEW.workLines, face.workLines) : face.workLines;
  const needed = lines * PRINT_RULES.workLine;
  if (rect.h < needed - EPSILON) tell(`${regionName(work)} is ${size(rect.h)} points high and ${lines} lines of work need ${needed}`);
  const gap = rect.y - bottom(question.rect);
  if (gap < -EPSILON || gap > MAX_GAP_ABOVE_ANSWER) tell(`${regionName(work)} is not below its question`);
  const digits = areas.get(answer.parts[0]?.name)?.answer;
  if (digits && (rect.x > digits.x - PRINT_RULES.bracket.sign + EPSILON || right(rect) < right(digits) - EPSILON)) tell(`${regionName(work)} does not stand below all digits of its question`);
}

/** Each part of the answer has one answer area with one reach, and the areas come in the order of the parts. */
export function checkParts(page: PageModel, item: BookItem, question: Region | undefined, tell: Tell): ReadonlyMap<string, Area> {
  const { parts } = item.answer;
  const { template } = page;
  const rationalStory = isRationalStoryTemplate(template);
  const wideStory = rationalStory || isFractionStoryTemplate(template);
  const storyAnswerWidth = rationalStory ? rationalStoryAnswerWidth(template) : FRACTION_STORY_BOX.w;
  const compactLine = (page.template === WORKING_MIXED && item.face.kind === "equation") || isBookMathLine(page.template) || (isMixedBookDivision(page.template) && item.face.kind === "equation");
  const guided = isGuidedFractionTemplate(page.template);
  const bookGuided = isBookFractionTemplate(page.template);
  const finalBlank = guided ? guidedFinalBlank(item.face, item.answer) : undefined;
  const pairedDivision = pairedDivisionTemplate(page.template) && item.face.kind === "bracket";
  const mixedDivision = pairedDivision && isMixedBookDivision(page.template);
  const names = parts.map((p) => p.name);
  if (parts.length === 0) tell(`question ${item.number} has no answer part`);
  if (new Set(names).size < names.length) tell(`question ${item.number} has two answer parts with one name`);
  const blanks = faceBlanks(item.face);
  if (blanks && (blanks.length !== names.length || blanks.some((b, i) => b !== names[i]))) tell(`question ${item.number} has the blanks ${blanks.join(", ")} and the answer parts ${names.join(", ")}`);
  const own = page.regions.filter((r) => r.item === item.id);
  const areas: Region[] = [];
  const byPart = new Map<string, Area>();
  if (item.face.kind === "bracket" && pairedDivision &&
      (!/^[2-9]$/.test(item.face.outside) || names.join("/") !== "quotient/remainder" ||
       !/^\d{1,3}$/.test(parts[0].value) || !/^\d$/.test(parts[1].value))) {
    tell(`question ${item.number} needs a one-digit divisor, a quotient of up to three digits and a one-digit remainder`);
  }
  for (const part of parts) {
    const [answer, reach] = (["answer", "reach"] as const).map((role) => {
      const found = own.filter((r) => r.role === role && r.part === part.name);
      if (found.length !== 1) tell(`question ${item.number} has ${found.length === 0 ? "no" : found.length} "${role}" ${found.length === 0 ? "rectangle" : "rectangles"} for the part "${part.name}"`);
      return found.length === 1 ? found[0] : null;
    });
    if (!answer || !reach) continue;
    if (wideStory && (!near(answer.rect.w, storyAnswerWidth) || !near(answer.rect.h, FRACTION_STORY_BOX.h))) {
      tell(`${regionName(answer)} must fit a mixed-number answer`);
    }
    areas.push(answer);
    byPart.set(part.name, { answer: answer.rect, reach: reach.rect });
    const guidedNumerator = guided && isNumerator(part);
    const workedEquation = item.face.kind === "equation" && (isWorkedLinearEquation(page.template) || isWorkedPolynomial(page.template));
    const leftClear = compactLine || workedEquation || page.template === FULL_WIDTH_WIDE_ANSWER || isSystemTemplate(page.template) || part.name === finalBlank ? WORKSHEET_MATH_GAP : pairedDivision ? DIVISION_REVIEW.gap : CLEAR.left;
    const rightClear = guidedNumerator ? NUMERATOR_RIGHT_REACH : pairedDivision && part.name === "quotient" ? DIVISION_REVIEW.gap : item.face.kind === "story" ? wideStory ? FRACTION_STORY_BOX.reach : PRINT_RULES.story.answer.reach : CLEAR.right;
    const topClear = mixedDivision ? MIXED_DIVISION_REACH.top : item.face.kind === "column" ? CLEAR.stackTop : item.face.kind === "story" ? PRINT_RULES.story.answer.above : CLEAR.top;
    const compactStory = item.face.kind === "story" && (practiceTemplate(page.template).startsWith("book-") || page.template === EXAMPLE_WORKING_STORIES);
    const fractionClear = guidedNumerator ? fractionReach : resultReach;
    checkArea(answer, reach, part, isOpenTemplate(page.template), tell,
      bookGuided ? fractionClear.left : leftClear,
      bookGuided ? fractionClear.right : compactLine ? 4 : rightClear,
      bookGuided ? fractionClear.top : compactLine ? 3.5 : topClear,
      pairedDivision, bookGuided ? fractionClear.bottom : (compactLine || compactStory ? 3.5 : mixedDivision ? MIXED_DIVISION_REACH.bottom : CLEAR.bottom), guidedNumerator, bookGuided);
    if (question && item.face.kind === "column") checkBelow(answer, question, tell);
    else if (question) checkInLine(answer, question, !compactLine && item.face.kind === "equation" && item.face.tokens.some((token) => "notation" in token), tell);
    if (item.face.kind === "bracket" && areas.length === 1 && item.face.inside.length * PRINT_RULES.cell.w > answer.rect.w + EPSILON) tell(`${regionName(answer)} is not directly above the number in its bracket`);
    if (item.face.kind === "bracket" && !pairedDivision) {
      const center = (r: Rect) => r.y + r.h / 2;
      const aligned = isDivisionReviewTemplate(page.template)
        ? near(center(answer.rect), center(areas[0].rect))
        : near(answer.rect.y, areas[0].rect.y);
      if (!aligned) tell(`${regionName(answer)} is not in the line of ${regionName(areas[0])}`);
    }
  }
  const [quotient, remainder] = areas;
  if (pairedDivision && quotient && remainder) {
    const q = quotient.rect;
    const r = remainder.rect;
    const marker = question?.ink.find((ink) => ink.kind === "text" && ink.text === "R");
    const gap = DIVISION_REVIEW.gap;
    if (!marker || !near(marker.rect.x, right(q) + gap) || !near(r.x, right(marker.rect) + gap) ||
        !near(marker.rect.w, roleTextWidth("R", tokenRole("R"))) || !near(q.y + q.h / 2, r.y + r.h / 2)) {
      tell(`question ${item.number} must centre R between the two answer boxes with ${gap} points on each side`);
    }
  }
  const aside = bookGuided && question?.ink.some(ink => ink.kind === "text" && ink.text === BOOK_REWRITE_ASIDE_LABEL);
  const final = areas.at(-1);
  const ordered = aside && final ? [final, ...areas.slice(0, -1)] : areas;
  ordered.slice(1).forEach((area, i) => {
    if (!isBefore(ordered[i].rect, area.rect)) tell(`${regionName(area)} must come after ${regionName(ordered[i])}`);
  });
  for (const region of own) {
    const hasPart = region.role === "answer" || region.role === "reach";
    if (hasPart ? region.part === null || !names.includes(region.part) : region.part !== null) tell(`${regionName(region)} belongs to ${region.part === null ? "no answer part" : `the answer part "${region.part}"`}`);
  }
  return byPart;
}

function checkAnswerColumns(answers: readonly Region[], limit: number, tell: Tell): void {
  const columns: Region[][] = [];
  for (const region of answers) {
    const column = columns.find(([{ rect }]) => near(rect.x, region.rect.x));
    if (column) column.push(region);
    else columns.push([region]);
  }
  if (columns.length <= limit) return;
  // The extra column is the one with the fewest areas: the area that left the column of the others.
  const [extra] = columns.reduce((fewest, column) => (column.length < fewest.length ? column : fewest));
  tell(`there are ${columns.length} answer columns and the limit is ${limit}. The extra column starts at ${regionLocation(extra)}`);
}

export function checkAnswerRails(page: PageModel, onPage: readonly BookItem[], tell: Tell): void {
  if (isGuidedFractionTemplate(page.template)) return;
  const answers = page.regions.filter((r) => r.role === "answer");
  if (page.template === WORKING_MIXED) {
    const stacks = new Set(onPage.filter(item => item.face.kind === "column").map(item => item.id));
    const rewrites = new Set(onPage.filter(item => item.answer.parts.length === 3).map(item => item.id));
    checkAnswerColumns(answers.filter(answer => answer.item && stacks.has(answer.item)), 2, tell);
    checkAnswerColumns(answers.filter(answer => answer.item && rewrites.has(answer.item)), 3, tell);
    checkAnswerColumns(answers.filter(answer => answer.item && !stacks.has(answer.item) && !rewrites.has(answer.item)), 1, tell);
    return;
  }
  const mixed = page.template === MIXED_DIVISION_TEMPLATE;
  if (isMixedBookDivision(page.template)) for (const part of ["quotient", "remainder"]) checkAnswerColumns(answers.filter(r => r.part === part), 2, tell);
  if (mixed) {
    const rails = new Map<number, { answer: number; end: number }>();
    for (const slot of page.regions.filter(r => r.role === "slot")) {
      const answer = answers.find(r => r.item === slot.item && r.part === "answer");
      const row = page.regions.find(r => r.role === "question" && r.item === slot.item);
      if (!answer || !row) continue;
      const end = Math.max(...row.ink.map(mark => right(mark.rect)));
      const rail = rails.get(slot.rect.x);
      if (rail && !near(rail.answer, answer.rect.x)) tell("a worksheet equation column has more than one answer left edge");
      rails.set(slot.rect.x, { answer: answer.rect.x, end: Math.max(rail?.end ?? end, end) });
    }
    for (const { answer, end } of rails.values()) {
      if (!near(end + WORKSHEET_MATH_GAP, answer) && !near(end + WORKSHEET_EQUALS_BOX_GAP, answer)) {
        tell("the answer column must follow its widest expression by four points");
      }
    }
    return;
  }
  const mixedReview = isMixedReview(practiceTemplate(page.template));
  if (isBookMathLine(page.template) || mixedReview || isWorkedLinearEquation(page.template) || isWorkedPolynomial(page.template)) {
    const equations = isWorkedPolynomial(page.template) ? new Set(onPage.filter(({ face }) => face.kind === "equation").map(({ id }) => id)) : null;
    const compactItems = page.template === MIXED_REWRITE_TEMPLATE
      ? new Set(onPage.filter(({ number }) => number <= MIXED_REWRITE_ROWS[0].count).map(({ id }) => id)) : null;
    const rails = new Map<number, number>();
    for (const slot of page.regions.filter(r => r.role === "slot")) {
      const answer = answers.find(r => r.item === slot.item && (mixedReview ? r.part === "answer" : (!equations || equations.has(r.item ?? "")) && (!compactItems || compactItems.has(r.item ?? ""))));
      if (!answer) continue;
      const rail = rails.get(slot.rect.x);
      if (rail !== undefined && !near(rail, answer.rect.x)) tell("a worksheet equation column has more than one answer left edge");
      rails.set(slot.rect.x, answer.rect.x);
    }
    return;
  }

  if (page.template === TRIPLE_REWRITE_TEMPLATE) {
    checkAnswerColumns(answers, 3, tell);
    return;
  }
  if (practiceTemplate(page.template) === DIVISION_REVIEW.template) {
    for (const part of ["quotient", "remainder"]) checkAnswerColumns(answers.filter((r) => r.part === part), 2, tell);
    return;
  }
  if (isSystemTemplate(page.template) && page.template !== WORKED_SYSTEMS) {
    checkAnswerColumns(answers, 3, tell);
    return;
  }
  const limit = onPage.some((i) => i.face.kind === "figure" || i.face.kind === "story") ? 1 : PRINT_RULES.maxAnswerColumns;
  checkAnswerColumns(answers, isDivisionContinuation(page.template) ? 6 : isDivisionReviewTemplate(page.template) ? 4 : limit, tell);
}
