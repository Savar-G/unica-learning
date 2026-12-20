import { levelNinePrintedInk } from "../layout/level-nine-style";
import { EXPRESSION_GRID } from "../layout/expression-places";
import { practiceInk, practiceKind } from "../layout/practice-ink";
import { geometryWorksheet, geometryWorksheetAnswerFromDiagram } from "../shapes/geometry-worksheet";
import { isoscelesHeight, isoscelesHeightAnswerFromDiagram } from "../shapes/triangle-side-tests";
import { triangleAnswerFromDiagram } from "../shapes/triangle-lengths";
import { solidAnswerFromDiagram, solidDistance, solidRadicalDistance } from "../shapes/solid-distance";
import { AREA_PROOF_TEMPLATE, PROOF_SHAPE, WORKING_MIXED, isStoryPairTemplate, isSystemTemplate, isWorkedLinearEquation, isWorkedPolynomial, EXAMPLE_WORKING_STORIES, isWorkingMath, FULL_WIDTH_WIDE_ANSWER, isFullWidthMath, FULL_WIDTH_MATH_PROMPT_HEIGHT, MIXED_DIVISION_TEMPLATE, isMixedBookDivision, pairedDivisionTemplate } from "../contract";
import { compactCaption } from "../layout/example";
import { exampleBox } from "../layout/variants";
import { CONTENT_WIDTH, DIVISION_REVIEW, contentLeft, isExampleTemplate, isBookMathLine, isPracticeFacts, labelInset, isPrintable, MIXED_REWRITE_TEMPLATE, PAPER, ROUND_CORNERS, partRegionName, PRINT_RULES, SCAN_QR_QUIET_MODULES, templateFamily, tokenText, wordToken, type BookItem, type FlowToken, type Ink, type PageModel, type Rect, type Region, type RegionRole } from "../contract";
import { isTypeRole, PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { isLongResponseStoryTemplate, isRationalStoryTemplate } from "../layout/rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, isFractionStoryTemplate } from "../layout/story-place";
import { checkStoryPairPrint } from "./story-pair-print";
import { checkSystemPrint } from "./system-print";
import { faceTextProblem, printProblems } from "./face-print";
import { workedEquationPrint } from "./worked-equation-print";
import { MIXED_DIVISION_INSTRUCTION_MAX } from "../layout/division-review";
import { DIVISION_REVIEW as CONTINUATION_LAYOUT, isDivisionReviewTemplate } from "../layout/division-continuations";
import { checkGuidedFinalColumn, guidedFractionPrint } from "./guided-fraction-print";
import { framePrintProblems, labelProblems, timeLogProblems } from "./frame-print";
import { checkFactWidth, pageCoverageProblems } from "./page-coverage";
import { bottom, EPSILON, inside, near, outlineLines, overlaps, regionLocation, regionName, right, sameRect } from "./rects";
import { LINE_GRAPH_TEMPLATE, lineGraphOf } from "../line-graph";
import { bookGuidedPrint } from "./book-guided-print";
import { bookGuidedFinalBlank } from "../layout/book-guided-fraction";
import { LEVEL_FIVE_DENSE_GUIDED_EXAMPLE, GUIDED_FRACTION_TEMPLATE, guidedFinalBlank, isBookFractionTemplate, isCompactBookFraction } from "../layout/guided-fraction";
import { graphInk } from "../layout/graph-ink";
import { checkAnswerRails, checkParts, checkWork } from "./answer-regions";
import { needsLongPrompt } from "../layout/fraction-places";
import { isAcross, ROWS_BOTTOM } from "../layout/beside-frame";
import { worksheetMathInkRect } from "../layout/worksheet-math-ink";
import { dayTitleSplits } from "../layout/page-frame";
import { notationNumbers, notationText, readNotation } from "../notation";
import { rewriteStyle, rewriteTerms, stackedRewriteNumeratorDigits } from "../layout/fraction-rewrite-place";
import { MIXED_REWRITE_NUMERATOR_DIGITS, MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { checkCompactEquationPrint } from "./compact-equation-print";
import { rewritePrintProblems } from "./rewrite-print";

const { spineZone, outerMargin, qrMin } = PRINT_RULES;
const QR_CORNER_ROOM = 24;
const ONE_LINE_HEIGHT = 24;

export { regionName } from "./rects";
const textOf = (ink: Ink): string | null => {
  switch (ink.kind) {
    case "text": return ink.text;
    case "math": return notationText(ink.notation);
    case "flow": return ink.tokens.map(tokenText).join(" ");
    default: return null;
  }
};
const geistText = (ink: Ink, printed: string): string => (ink.kind === "flow" ? ink.tokens.filter((t) => !t.notation).map(tokenText).join(" ") : printed);
const texts = (ink: readonly Ink[]) => ink.flatMap((i) => textOf(i) ?? []);
const size = (n: number) => Math.round(n * 100) / 100;

type Tell = (problem: string) => void;

function liveArea(page: PageModel): Rect {
  const x = page.side === "front" ? spineZone : outerMargin;
  return { x, y: outerMargin, w: PAPER.w - spineZone - outerMargin, h: PAPER.h - 2 * outerMargin };
}

const BLANK_IN_SPINE: ReadonlySet<RegionRole> = new Set(["reach", "slot"]);

function checkEdges(page: PageModel, live: Rect, tell: Tell): void {
  const spineOnLeft = page.side === "front";
  for (const region of page.regions) {
    for (const rect of [region.rect, ...region.ink.map((i) => i.rect)]) {
      const overLeft = rect.x < live.x - EPSILON;
      const overRight = right(rect) > right(live) + EPSILON;
      const mayEnterSpine = BLANK_IN_SPINE.has(region.role) && region.ink.length === 0;
      if ((spineOnLeft ? overLeft : overRight) && !mayEnterSpine) tell(`${regionName(region)} enters the spine zone`);
      const overSpineEdge = spineOnLeft ? rect.x < outerMargin - EPSILON : right(rect) > PAPER.w - outerMargin + EPSILON;
      if ((spineOnLeft ? overRight : overLeft) || (mayEnterSpine && overSpineEdge) || rect.y < live.y - EPSILON || bottom(rect) > bottom(live) + EPSILON) tell(`${regionName(region)} enters the 0.5 inch outer margin`);
    }
  }
}

function isGoodToken(token: FlowToken): boolean {
  const text = tokenText(token);
  if (text === "" || text.trim() !== text) return false;
  return token.kind === "math" ? token.pieces.length === 1 : !text.includes(" ") && wordToken(text).pieces.join("\n") === token.pieces.join("\n");
}

function checkFlows(region: Region, tell: Tell): void {
  for (const ink of region.ink) {
    if (ink.kind !== "flow") continue;
    if (ink.tokens.length === 0) tell(`${regionName(region)} has flow text with no token`);
    for (const token of ink.tokens) if (!isGoodToken(token)) tell(`${regionName(region)} has the token "${tokenText(token)}", which may not be split like that`);
  }
}

const GREY_INKS: Readonly<Partial<Record<RegionRole, { fill?: readonly string[]; outline?: readonly string[] }>>> = {
  graph: { fill: ["graph-grey"] },
  capture: { fill: ["rule-grey"] },
  note: { fill: ["note-grey"] },
  carry: { fill: ["carry-paper"], outline: ["carry-grey"] },
  example: { fill: ["note-grey"], outline: ["rule-grey"] },
};

function checkInk(page: PageModel, tell: Tell): void {
  for (const region of page.regions) {
    if (region.response && (page.template !== AREA_PROOF_TEMPLATE || (region.role !== "answer" && region.role !== "reach"))) {
      tell(`${regionName(region)} has a choice marker outside a proof response`);
    }
    if (region.ink.some((i) => !inside(i.rect, region.rect))) tell(`the ink of ${regionName(region)} is outside it`);
    const isGrey = (i: Ink) => (i.kind === "fill" || i.kind === "outline") && (GREY_INKS[region.role]?.[i.kind] ?? []).includes(i.color);
    if (region.ink.some((i) => i.kind !== "text" && i.kind !== "flow" && i.kind !== "math" && i.color !== "black" && !isGrey(i))) tell(`${regionName(region)} has ink that is not black`);
    for (const ink of region.ink) {
      if ((ink.kind !== "fill" && ink.kind !== "outline") || !ink.radius) continue;
      const allowed = (region.role === "note" && ink.kind === "fill" && ink.radius === ROUND_CORNERS.note) || (region.role === "example" && ink.radius === ROUND_CORNERS.example)
        || (region.role === "answer" && ink.kind === "outline" && ink.radius === ROUND_CORNERS.answer);
      if (!allowed) tell(`${regionName(region)} has a round corner, and only a note, a worked example and an answer box have them`);
    }
    const dashed = region.ink.filter((ink) => ink.kind === "outline" && ink.dash !== undefined);
    if (dashed.some((ink) => (region.role !== "example" && region.role !== "carry") || !isCarryDash(ink))) tell(`${regionName(region)} has a dashed outline, and only the carry boxes of a worked example and the carry places have them, with dashes of ${PRINT_RULES.carry.dash.join(" and ")} points`);
    for (const ink of region.ink) if ((ink.kind === "text" || ink.kind === "flow" || ink.kind === "math") && !isTypeRole(ink.role)) tell(`${regionName(region)} has the text "${textOf(ink)}" in the role "${ink.role}", which is not in the type table`);
    region.ink.forEach((ink, i) => {
      const notation = ink.kind === "math" ? [ink.notation] : ink.kind === "flow" ? ink.tokens.flatMap((token) => token.notation ?? []) : [];
      for (const node of notation) {
        const read = readNotation(node);
        if (!read.ok) tell(`${regionName(region)} has invalid notation: ${read.problem}`);
        else if (notationNumbers(read.notation).some((number) => !/^\d+(?:\.\d+)?$/.test(number))) tell(`${regionName(region)} has an unfilled notation number`);
      }
      const printed = textOf(ink);
      if (printed === null) return;
      if (ink.kind !== "math" && !isPrintable(geistText(ink, printed))) tell(`${regionName(region)} has the text "${printed}", which the fonts cannot print`);
      const isPanel = (other: Ink) => (region.role === "note" || region.role === "example") && other.kind === "fill" && other.color === "note-grey";
      const isOver = (other: Ink) => !isPanel(other) && (other.kind === "outline" ? outlineLines(other.rect, other.width) : [other.rect]).some((rect) => overlaps(ink.rect, rect));
      if (region.ink.some((other, j) => j !== i && isOver(other))) tell(`the text "${printed}" of ${regionName(region)} is over other ink`);
    });
    checkFlows(region, tell);
    const mustBeEmpty = region.role === "answer" ? region.ink.some((i) => i.kind !== "outline") : (region.role === "reach" || region.role === "work" || region.role === "slot") && region.ink.length > 0;
    if (mustBeEmpty) tell(`${regionName(region)} must be empty`);
  }
}

function isInLine(question: Region, area: Region, withWork: boolean, withLabel: boolean): boolean {
  const role = area.role === "answer" || area.role === "reach" || (withWork && area.role === "work") || (withLabel && area.role === "label");
  return question.role === "question" && role && inside(area.rect, question.rect) && question.ink.every((i) => !overlaps(i.rect, area.rect));
}

function fittedCompactRows(page: PageModel): boolean {
  return page.rowFit === "balanced" && ((isBookMathLine(page.template) && !isWorkingMath(page.template)) || isBookFractionTemplate(page.template) ||
    isRationalStoryTemplate(page.template) || page.template === BOOK_FRACTION_STORY_TEMPLATE || page.template === BOOK_STORY_TEMPLATE || rewriteStyle(page.template) !== undefined);
}

function checkBelowRows(page: PageModel, tell: Tell): void {
  const qr = page.regions.find((r) => r.role === "qr");
  if (!qr) return;
  const compact = fittedCompactRows(page);
  for (const region of page.regions) {
    if (region.item === null) continue;
    if (compact && region.role === "slot") continue;
    const bounds = compact && region.role === "question" ? region.ink.map(mark => mark.rect) : [region.rect];
    const limit = compact && region.role !== "answer" ? qr.rect.y - 0.5 : ROWS_BOTTOM;
    if (bounds.some(rect => bottom(rect) > limit + EPSILON && isAcross(rect, qr.rect))) {
      tell(`${regionName(region)} goes below the bottom of the rows at ${limit} points over the QR code`);
    }
  }
}

function checkOverlaps(page: PageModel, inLine: ReadonlySet<string | null>, stories: ReadonlySet<string | null>, tell: Tell, guidedFinals?: ReadonlyMap<string, string | undefined>, guidedRewrites?: ReadonlySet<string>): void {
  const withLabel = pairedDivisionTemplate(page.template);
  const opticalAnswerGap = page.template === WORKING_MIXED || isWorkedLinearEquation(page.template) || isWorkedPolynomial(page.template) || page.template === FULL_WIDTH_WIDE_ANSWER || isSystemTemplate(page.template) || isBookMathLine(page.template) || isMixedBookDivision(page.template) || rewriteStyle(page.template) !== undefined;
  page.regions.forEach((a, i) => {
    for (const b of page.regions.slice(i + 1)) {
      if (!overlaps(a.rect, b.rect)) continue;
      const qr = a.role === "qr" ? a : b.role === "qr" ? b : null;
      const envelope = qr === a ? b : a;
      if (qr && fittedCompactRows(page) && (envelope.role === "slot" ||
          (envelope.role === "question" && envelope.ink.every(mark => !overlaps(mark.rect, qr.rect))))) continue;
      if (page.rowFit && ((a.role === "instruction" && b.item !== null) || (b.role === "instruction" && a.item !== null))) continue;
      const sameItem = a.item !== null && a.item === b.item;
      if (sameItem && (a.role === "slot" || b.role === "slot")) continue;
      if (sameItem && page.template === AREA_PROOF_TEMPLATE) {
        const question = a.role === "question" ? a : b.role === "question" ? b : null;
        const part = question === a ? b : a;
        if (question && (part.role === "answer" || part.role === "reach") &&
            part.response === "choice" && inside(part.rect, question.rect)) continue;
      }
      const withWork = stories.has(a.item) || isWorkingMath(page.template) || page.template === WORKING_MIXED;
      if (sameItem && inLine.has(a.item) && (isInLine(a, b, withWork, withLabel) || isInLine(b, a, withWork, withLabel))) continue;
      const reach = a.role === "reach" ? a : b.role === "reach" ? b : null;
      const other = reach === a ? b : a;
      if (reach && sameItem && (opticalAnswerGap || (reach.item !== null && (guidedRewrites?.has(reach.item) || (reach.part !== null && guidedFinals?.get(reach.item) === reach.part)))) && other.role === "question" &&
          other.ink.every(mark => !overlaps(worksheetMathInkRect(mark), reach.rect))) continue;
      if (!reach) tell(`${regionName(a)} and ${regionName(b)} overlap`);
      else if (!(sameItem && other.role === "answer" && other.part === reach.part)) tell(`${regionName(other)} enters the reach ${regionName(reach)}`);
    }
  });
}

function checkPart(page: PageModel, role: RegionRole, wanted: string | null, tell: Tell): Region | null {
  const found = page.regions.filter((r) => r.role === role);
  if (found.length !== 1) tell(`there must be one ${role}, not ${found.length}`);
  if (found.length === 0) return null;
  const printed = texts(found[0].ink).join(" ");
  if (wanted !== null && printed !== wanted) tell(`the ${role} must be "${wanted}" and it is "${printed}"`);
  return found[0];
}

export const footerText = ({ page, attempt }: Pick<PageModel, "page" | "attempt">): string =>
  [`Page ${page}`, ...(attempt >= 2 ? [`#${attempt}`] : [])].join(" · ");

function checkFrame(page: PageModel, tell: Tell): void {
  const slots = page.regions.filter((r) => r.role === "slot");
  const firstSlot = Math.min(...slots.map((s) => s.rect.y));
  const heading = checkPart(page, "heading", null, tell);
  if (heading) {
    const printed = texts(heading.ink);
    const [code, ...title] = printed;
    const matchesTitle = title.length === 1 ? title[0] === page.topicTitle
      : title.length === 2 && dayTitleSplits(page.topicTitle).some(([a, b]) => a === title[0] && b === title[1]);
    if (code !== page.topicCode || !matchesTitle) {
      tell(`the heading must be "${page.topicCode} ${page.topicTitle}" and it is "${printed.join(" ")}"`);
    }
  }
  const instruction = checkPart(page, "instruction", page.instruction, tell);
  const footer = checkPart(page, "footer", footerText(page), tell);
  if (heading && bottom(heading.rect) > Math.min(instruction?.rect.y ?? firstSlot, firstSlot) + EPSILON) tell("the heading must be above the instruction and the questions");
  if (instruction) {
    const place = regionLocation(instruction);
    if (!page.instruction.trim()) tell(`the instruction must contain text in ${place}`);
    if (!page.rowFit && bottom(instruction.rect) > firstSlot + EPSILON) tell(`the instruction must be above the questions in ${place}`);
    const divisionReview = isDivisionReviewTemplate(page.template);
    const mixedBack = page.template === MIXED_DIVISION_TEMPLATE;
    if (mixedBack && (page.side !== "back" || page.rowFit !== "balanced")) tell(`the mixed division template needs a balanced back in ${place}`);
    if (!mixedBack && !divisionReview && instruction.rect.h > ONE_LINE_HEIGHT) tell(`the instruction must be one line in ${place}`);
    const max = mixedBack ? MIXED_DIVISION_INSTRUCTION_MAX : divisionReview ? CONTINUATION_LAYOUT.maxInstructionCharacters : PRINT_RULES.maxInstructionCharacters;
    if (page.instruction.length > max) tell(`the instruction has ${page.instruction.length} characters and the limit is ${max} in ${place}`);
  }
  if (footer && slots.some((s) => isAcross(s.rect, footer.rect) && footer.rect.y < bottom(s.rect) - EPSILON)) tell("the footer must be below the questions");
  if (page.side === "front" ? page.page % 2 === 0 : page.page % 2 !== 0) tell(`a ${page.side} page must have an ${page.side === "front" ? "odd" : "even"} number`);
}

function checkQr(page: PageModel, live: Rect, tell: Tell): void {
  const qr = checkPart(page, "qr", null, tell);
  if (!qr) return;
  const outward = page.side === "front" ? right(live) - right(qr.rect) : qr.rect.x - live.x;
  const place = regionLocation(qr);
  const corner = page.side === "front" ? "bottom right" : "bottom left";
  if (bottom(live) - bottom(qr.rect) > QR_CORNER_ROOM || outward > QR_CORNER_ROOM || outward < -EPSILON) tell(`the QR code must be in the ${corner} corner, found ${place}`);
  if (Math.min(qr.rect.w, qr.rect.h) < qrMin - EPSILON) tell(`the QR code is smaller than 0.6 inch in ${place}`);
  const [first] = qr.ink;
  if (!first) {
    tell(`the QR code has no squares in ${place}`);
    return;
  }
  const moduleSize = first.rect.h;
  if (!Number.isFinite(moduleSize) || moduleSize < PRINT_RULES.qrModuleMin - EPSILON ||
      qr.ink.some((ink) => ink.kind !== "fill" || !near(ink.rect.h, moduleSize))) {
    tell(`${place} must print rows of equal-sized QR modules`);
    return;
  }
  const border = SCAN_QR_QUIET_MODULES * moduleSize;
  const data = { x: qr.rect.x + border, y: qr.rect.y + border, w: qr.rect.w - 2 * border, h: qr.rect.h - 2 * border };
  if (qr.ink.some(({ rect }) => !inside(rect, data))) {
    tell(`ink enters the quiet zone of ${place}`);
  }
}

function isBelowAnother(page: PageModel, item: BookItem): boolean {
  const slots = page.regions.filter((r) => r.role === "slot");
  const own = slots.find((r) => r.item === item.id);
  return own !== undefined && slots.some(({ rect }) => bottom(rect) <= own.rect.y + EPSILON && rect.x < right(own.rect) - EPSILON && right(rect) > own.rect.x + EPSILON);
}

const ITEM_ROLES = ["slot", "label", "question"] as const;

function checkItem(page: PageModel, item: BookItem, tell: Tell, finalColumn?: number): void {
  const parts = new Map<RegionRole, Region>();
  const workLines = item.face.kind === "bracket" ? item.face.workLines : 0;
  const mixed = isMixedBookDivision(page.template);
  const mixedWorking = page.template === WORKING_MIXED;
  const tripleRewrite = mixedWorking && rewriteTerms(item.face)?.length === 3;
  const compactEquation = isBookMathLine(page.template) || ((mixed || mixedWorking) && item.face.kind === "equation" && !tripleRewrite);
  const pairedDivision = pairedDivisionTemplate(page.template) && item.face.kind === "bracket";
  const compactStory = page.template.startsWith("book-") || page.template === EXAMPLE_WORKING_STORIES || isRationalStoryTemplate(page.template);
  const needsWork = item.face.kind === "column" || item.face.kind === "story" || workLines > 0 || pairedDivision || isFullWidthMath(page.template) || isWorkingMath(page.template) || isWorkedLinearEquation(page.template) || isWorkedPolynomial(page.template) || isStoryPairTemplate(page.template) || isSystemTemplate(page.template) || (mixedWorking && compactEquation);
  const bookGuided = isBookFractionTemplate(page.template);
  const guided = page.template === GUIDED_FRACTION_TEMPLATE;
  const mayHaveWork = needsWork || item.face.kind === "bracket" || guided;
  for (const role of needsWork ? [...ITEM_ROLES, "work" as const] : ITEM_ROLES) {
    const found = page.regions.filter((r) => r.item === item.id && r.role === role);
    if (found.length === 0) tell(`question ${item.number} has no "${role}" rectangle`);
    else if (found.length > 1) tell(`question ${item.number} has ${found.length} "${role}" rectangles`);
    else parts.set(role, found[0]);
  }
  if (!needsWork) {
    const works = page.regions.filter((r) => r.item === item.id && r.role === "work");
    if (!mayHaveWork && works.length > 0) tell(`question ${item.number} is worked in the head and must have no "work" rectangle`);
    else if (works.length > 1) tell(`question ${item.number} has ${works.length} "work" rectangles`);
    else if (works.length === 1) parts.set("work", works[0]);
  }
  const [slot, label, question] = ITEM_ROLES.map((role) => parts.get(role));
  const graphPrint = (ink: Ink[]) => page.printSymbols ? ink.map(levelNinePrintedInk) : ink;
  const graphs = page.regions.filter(r => r.item === item.id && r.role === "graph");
  if (page.template === LINE_GRAPH_TEMPLATE) {
    const graph = lineGraphOf(item.shape, item.question);
    if (!graph || graphs.length !== 1 || JSON.stringify(graphs[0].ink) !== JSON.stringify(graphPrint(graphInk(graphs[0].rect, graph)))) tell(`question ${item.number} must print its coordinate grid and directions`);
  } else if (practiceKind(page.template)) {
    const kind = practiceKind(page.template)!;
    const graph = graphs[0];
    const expected = slot && practiceInk(kind, graph?.rect ?? slot.rect, item);
    if (graphs.length > 1 || Boolean(graph) !== Boolean(expected) ||
        (graph && JSON.stringify(graph.ink) !== JSON.stringify(graphPrint(expected ?? [])))) {
      tell(`question ${item.number} must print the practice drawing for its task`);
    }
    if (graph && page.regions.some(r => (r.role === "reach" || r.role === "answer") && overlaps(graph.rect, r.rect))) {
      tell(`question ${item.number} has practice space overlapping a response`);
    }
    if (graph && (kind === "geometry" || kind === "worksheet-diagram")) {
      const read = item.shape === solidDistance.id || item.shape === solidRadicalDistance.id
        ? solidAnswerFromDiagram(graph.ink, item.shape === solidDistance.id ? "whole-number" : "simplest-radical")
        : item.shape === geometryWorksheet.id ? geometryWorksheetAnswerFromDiagram(graph.ink, item.question)
        : item.shape === isoscelesHeight.id ? isoscelesHeightAnswerFromDiagram(graph.ink)
        : triangleAnswerFromDiagram(item.shape, graph.ink);
      if (JSON.stringify(read) !== JSON.stringify(item.answer)) tell(`question ${item.number} has diagram labels that do not solve to its key`);
    }
  } else if (graphs.length) tell(`question ${item.number} has a graph outside a graph template`);
  if (slot) for (const part of page.regions.filter((r) => r.item === item.id)) if (!inside(part.rect, slot.rect)) tell(`${regionName(part)} is not inside ${regionName(slot)}`);
  if (label && texts(label.ink).join("") !== `(${item.number})`) tell(`question ${item.number} has the label "${texts(label.ink).join("")}"`);
  const mixedRewrite = page.template === MIXED_REWRITE_TEMPLATE && item.number > MIXED_REWRITE_ROWS[0].count;
  const terms = bookGuided ? rewriteTerms(item.face) : null;
  const rewrite = tripleRewrite ? "triple" : mixedRewrite ? "pair" : rewriteStyle(page.template) ?? (terms ? (terms.length === 2 ? "pair" : "stack") : undefined);
  if (rewrite && label && question) {
    const own = page.regions.filter((r) => r.item === item.id);
    const maxDigits = tripleRewrite ? 4 : mixedRewrite ? MIXED_REWRITE_NUMERATOR_DIGITS : stackedRewriteNumeratorDigits(page.template, page.side);
    for (const problem of rewritePrintProblems(rewrite, item, label, question, own, maxDigits, page.leftAnchored && maxDigits === 3)) tell(`question ${item.number} ${problem}`);
    return;
  }
  if (item.face.kind === "figure") {
    const { figure: { parts, totalLabel }, prompt } = item.face;
    if (parts.length === 0) tell(`question ${item.number} has a figure with no bar`);
    parts.forEach((part, i) => {
      if (part.trim() === "") tell(`question ${item.number} has an empty part in bar ${i + 1}`);
      if (part.includes("|")) tell(`question ${item.number} has "|" in bar ${i + 1}`);
    });
    if (totalLabel.trim() === "") tell(`question ${item.number} has an empty label of the total`);
    if (totalLabel.includes("|")) tell(`question ${item.number} has "|" in the label of the total`);
    if (prompt.trim() === "") tell(`question ${item.number} has an empty prompt`);
    if (prompt.includes("|")) tell(`question ${item.number} has "|" in the prompt`);
  }
  if (item.face.kind === "story") {
    if (item.face.tokens.length === 0) tell(`question ${item.number} has no text`);
    if (item.face.unit?.trim() === "" || (item.face.unit === undefined && item.answer.parts.some(part => part.unit !== undefined && part.quantityFormat !== "affine-rule"))) {
      tell(`question ${item.number} has an empty unit`);
    }
  }
  if (item.face.kind === "fields") {
    if (item.face.prompt.trim() === "") tell(`question ${item.number} has an empty prompt`);
    for (const { label, blank } of item.face.rows) if (label.trim() === "") tell(`question ${item.number} has an empty label in the row of "${blank}"`);
  }
  if ((isWorkedLinearEquation(page.template) || isWorkedPolynomial(page.template)) && item.face.kind === "equation" && question) {
    workedEquationPrint(page, item, question, label, parts.get("work"), checkParts(page, item, question, tell), tell);
    return;
  }
  if (page.template === AREA_PROOF_TEMPLATE && item.shape === PROOF_SHAPE) {
    checkParts(page, item, question, tell);
    return;
  }
  if (!isSystemTemplate(page.template) && question && !bookGuided && !isStoryPairTemplate(page.template)) {
    const problem = faceTextProblem(item.face, texts(question.ink).join(""), compactEquation, isWorkingMath(page.template) || mixedWorking);
    if (problem) tell(`question ${item.number} ${problem}`);
  }
  const areas = checkParts(page, item, question, tell);
  if (!question) return;
  if (bookGuided && slot && label) {
    bookGuidedPrint(item, slot, label, question, areas, parts.get("work")?.rect ?? null, tell,
      finalColumn === undefined ? undefined : { left: finalColumn }, isCompactBookFraction(page.template));
    return;
  }
  if (compactEquation) {
    checkCompactEquationPrint(page.template, item.number, label, question, areas.get(item.answer.parts[0]?.name)?.answer, tell, page.leftAnchored);
    return;
  }
  if (isStoryPairTemplate(page.template) && item.face.kind === "fields" && slot && label) {
    checkStoryPairPrint(item.number, item.face, slot, label, question, parts.get("work"), areas, tell, page.template);
    return;
  }
  const geometry = guided && slot && label ? guidedFractionPrint(item, slot, label, question, areas, parts.get("work")?.rect ?? null, tell, finalColumn) : null;
  if (label && slot && !isSystemTemplate(page.template)) for (const problem of labelProblems(item.face, label, slot, question, areas, item.number, labelInset(page.template), pairedDivision, isDivisionReviewTemplate(page.template), geometry?.label.y, mixed)) tell(`question ${item.number}: ${problem}`);
  const fullWidth = isFullWidthMath(page.template);
  if (isSystemTemplate(page.template) && item.face.kind === "fields" && slot && label) {
    checkSystemPrint(page.template, item.number, item.face, slot, label, question, parts.get("work"), areas, tell);
    return;
  }
  const height = fullWidth ? FULL_WIDTH_MATH_PROMPT_HEIGHT : slot ? (graphs[0]?.rect.y ?? (practiceKind(page.template) ? slot.rect.y + EXPRESSION_GRID.pitch : bottom(slot.rect))) - slot.rect.y : 0;
  const align = fullWidth ? "right" : templateFamily(page.template) !== "fractions" ? "center" : needsLongPrompt(item.face) ? "left" : "right";
  if (!geometry && item.face.kind === "equation" && item.face.tokens.some((token) => "notation" in token) && !near(question.rect.h, height)) {
    tell(`question ${item.number} must give its notation the height of its equation row`);
  }
  for (const problem of printProblems(item.face, question, areas, isBelowAnother(page, item), { height, align, opticalGap: page.template === FULL_WIDTH_WIDE_ANSWER, line: isPracticeFacts(page.template), divisionReview: isDivisionReviewTemplate(page.template), fractionStory: isRationalStoryTemplate(page.template) || isFractionStoryTemplate(page.template), compactStory, longStory: isLongResponseStoryTemplate(page.template), measuredStory: page.leftAnchored && compactStory && (page.template === BOOK_STORY_TEMPLATE || page.template === BOOK_FRACTION_STORY_TEMPLATE), guidedCells: geometry?.cells, monoBracket: mixed })) tell(`question ${item.number} ${problem}`);
  const work = parts.get("work");
  if (work) checkWork(work, item, question, areas, page.regions.find((r) => r.role === "qr")?.rect, tell, pairedDivision, item.face.kind === "story" && compactStory);
}

const QUESTION_ROLES: readonly RegionRole[] = ["slot", "label", "question", "answer", "reach", "work", "graph"];

function checkIds(page: PageModel, items: ReadonlyMap<string | null, BookItem>, tell: Tell): void {
  const ids = new Set<string>();
  const name = (region: Region): string => {
    const item = items.get(region.item);
    if (QUESTION_ROLES.includes(region.role)) {
      if (!item) tell(`${regionName(region)} belongs to no question of this page`);
      return item ? partRegionName(region.role, item.number, region.part) : regionName(region).slice(1, -1);
    }
    if (region.item !== null || region.part !== null) tell(`${regionName(region)} must belong to no question`);
    if (region.role === "capture") return page.captures.find((c) => c.id === region.id)?.kind ?? region.role;
    return region.role === "scan-mark" ? regionName(region).slice(1, -1) : region.role;
  };
  for (const region of page.regions) {
    const wanted = `${page.id}/${name(region)}`;
    if (region.id !== wanted) tell(`"${region.id}" must be named "${wanted}"`);
    if (ids.has(region.id)) tell(`two rectangles are named ${regionName(region)}`);
    ids.add(region.id);
  }
}

function checkExample(page: PageModel, tell: Tell): void {
  const panels = page.regions.filter((r) => r.role === "example");
  const wanted = isExampleTemplate(page.template) ? 1 : 0;
  if (panels.length !== wanted) tell(`a page of the template "${page.template}" must have ${wanted === 1 ? "one example" : "no example"}, not ${panels.length}`);
  const E = PRINT_RULES.example;
  const style = page.template === LEVEL_FIVE_DENSE_GUIDED_EXAMPLE ? "dense-fraction" : page.template.startsWith("example-book-") ? page.template.includes("facts") ? "fact" : "fraction" : undefined;
  for (const panel of panels) {
    const place = regionLocation(panel);
    const box = exampleBox(page.side, style);
    const captionPlace = style ? compactCaption : E.caption;
    if (!sameRect(panel.rect, box)) tell(`${place} must be ${size(box.w)} by ${box.h} points at (${size(box.x)}, ${box.y})`);
    const instruction = page.regions.find((r) => r.role === "instruction");
    if (instruction && panel.rect.y < bottom(instruction.rect) - EPSILON) tell(`${place} must be below the instruction`);
    const slots = page.regions.filter((r) => r.role === "slot");
    if (slots.some((s) => s.rect.y < bottom(panel.rect) + (style ? 1.5 : PRINT_RULES.frame.gap) - EPSILON)) tell(`${place} must be at least ${PRINT_RULES.frame.gap} points above the questions`);
    const [border, caption] = panel.ink;
    const isBorder = border?.kind === "outline" && border.width === E.outline && border.radius === E.radius && sameRect(border.rect, panel.rect);
    const captionSize = TYPE_ROLES[PRINTED_ROLES.exampleCaption].size;
    const isCaption = caption?.kind === "text" && caption.text !== "" && caption.role === PRINTED_ROLES.exampleCaption && caption.align === "left"
      && near(caption.rect.x, panel.rect.x + captionPlace.x) && near(caption.rect.y + caption.rect.h / 2 + 0.355 * captionSize, panel.rect.y + captionPlace.baseline);
    if (!isBorder || !isCaption) tell(`${place} must print first its border with round corners and its caption (role "${PRINTED_ROLES.exampleCaption}", left, ${captionPlace.x} points inside its left side)`);
  }
}

function checkNote(page: PageModel, live: Rect, tell: Tell): void {
  const notes = page.regions.filter((r) => r.role === "note");
  if (notes.length > 1) tell(`the page has ${notes.length} notes and may have one`);
  for (const note of notes) {
    const place = regionLocation(note);
    const [panel, words, ...more] = note.ink;
    const isPanel = panel?.kind === "fill" && panel.color === "note-grey" && panel.radius === ROUND_CORNERS.note && sameRect(panel.rect, note.rect);
    const isWords = words?.kind === "flow" && words.role === PRINTED_ROLES.note && words.middle === true && words.tokens[0] !== undefined && tokenText(words.tokens[0]) === PRINT_RULES.note.lead && words.tokens[0].role === PRINTED_ROLES.noteLead;
    const isPair = more.length > 0 && more.every((ink) => (ink.kind === "text" || (ink.kind === "fill" && ink.color === "black" && ink.radius === undefined)) && inside(ink.rect, note.rect));
    if (!isPanel || !isWords || (more.length > 0 && !isPair)) tell(`${place} must print its grey panel with round corners and its words after "${PRINT_RULES.note.lead}", then only its worked pair`);
    const high = more.length > 0 ? PRINT_RULES.note.pair.h : PRINT_RULES.note.h;
    if (!near(note.rect.h, high)) tell(`${place} must be ${high} points high`);
    const qr = page.regions.find((r) => r.role === "qr");
    if (qr && bottom(note.rect) > qr.rect.y + EPSILON) tell(`${place} must be above the QR code`);
    if (note.rect.x < live.x - EPSILON || right(note.rect) > right(live) + EPSILON) tell(`${place} must be inside the content`);
  }
}

const isCarryDash = (ink: Ink): boolean => ink.kind === "outline" && ink.dash?.length === 2 && ink.dash.every((n, i) => n === PRINT_RULES.carry.dash[i]);

function checkCarry(page: PageModel, tell: Tell): void {
  const regions = page.regions.filter((r) => r.role === "carry");
  if (regions.length > 1) tell(`the page has ${regions.length} regions of carry places and may have one`);
  const C = PRINT_RULES.carry;
  for (const region of regions) {
    const place = regionLocation(region);
    if (!page.regions.some((r) => r.role === "example")) tell(`${place} needs a worked example on its page`);
    const squares = region.ink.filter((ink) => ink.kind === "fill");
    const borders = region.ink.filter((ink) => ink.kind === "outline");
    const labels = region.ink.filter((ink) => ink.kind === "text");
    const isSquare = (ink: Ink) => near(ink.rect.w, C.size) && near(ink.rect.h, C.size) && inside(ink.rect, region.rect);
    const good = squares.length > 0 && squares.length === borders.length && labels.length <= 1
      && squares.length + borders.length + labels.length === region.ink.length
      && squares.every((ink, i) => ink.kind === "fill" && ink.color === "carry-paper" && ink.radius === undefined && isSquare(ink)
        && borders[i]?.kind === "outline" && borders[i].color === "carry-grey" && borders[i].width === C.outline && borders[i].radius === undefined && isCarryDash(borders[i]) && sameRect(borders[i].rect, ink.rect))
      && labels.every((ink) => ink.kind === "text" && ink.text === C.label && ink.role === PRINTED_ROLES.exampleLabel && inside(ink.rect, region.rect));
    if (!good) tell(`${place} must print only squares of ${C.size} points with the grey of a carry place, each with its dashed grey border, and at most the label "${C.label}"`);
  }
}

function checkFrameParts(page: PageModel, live: Rect, tell: Tell): void {
  if (page.size.w !== PAPER.w || page.size.h !== PAPER.h) tell(`the paper must be ${PAPER.w} by ${PAPER.h} points`);
  checkEdges(page, live, tell);
  checkInk(page, tell);
  checkFrame(page, tell);
  checkQr(page, live, tell);
  checkExample(page, tell);
  checkNote(page, live, tell);
  checkCarry(page, tell);
  for (const problem of framePrintProblems(page)) tell(problem);
  for (const problem of timeLogProblems(page)) tell(problem);
}

export function checkPageFrame(page: PageModel, slotRects: readonly Rect[] = []): string[] {
  const problems: string[] = [];
  const tell: Tell = (problem) => {
    const text = `Page ${page.page}: ${problem}.`;
    if (!problems.includes(text)) problems.push(text);
  };
  const slots: Region[] = slotRects.map((rect, i) => ({
    id: `${page.id}/slot-${i + 1}`, role: "slot", rect, item: `${page.id}/${i + 1}`, part: null, ink: [],
  }));
  const checked: PageModel = slots.length > 0 ? { ...page, regions: [...page.regions, ...slots] } : page;
  const known = new Map<string, BookItem>(slots.map((s, i) => [s.item!, { number: i + 1 } as BookItem]));
  checkFrameParts(checked, liveArea(checked), tell);
  checkOverlaps(checked, new Set(), new Set(), tell);
  checkIds(checked, known, tell);
  return problems;
}

export function checkPage(page: PageModel, items: readonly BookItem[], requireFullPage = templateFamily(page.template) === "fractions" || page.template === GUIDED_FRACTION_TEMPLATE): string[] {
  const problems: string[] = [];
  const tell: Tell = (problem) => {
    const text = `Page ${page.page}: ${problem}.`;
    if (!problems.includes(text)) problems.push(text);
  };
  const live = liveArea(page);
  checkFrameParts(page, live, tell);
  const onPage = items.filter((i) => i.sheetId === page.sheetId && i.side === page.side && i.id.startsWith(`${page.id}/`));
  if (page.template === DIVISION_REVIEW.template && onPage.length % 2 !== 0) tell("long-division review questions must come in pairs");
  if ([undefined, "triple"].includes(rewriteStyle(page.template))) checkAnswerRails(page, onPage, tell);
  checkFactWidth(page, live, onPage.length, tell);
  if (requireFullPage) for (const problem of pageCoverageProblems(page)) tell(problem);
  checkBelowRows(page, tell);
  const guided = page.template === GUIDED_FRACTION_TEMPLATE;
  const bookGuided = isBookFractionTemplate(page.template);
  const bookAnswers = bookGuided ? new Map(onPage.map(item => [item.id, bookGuidedFinalBlank(item.face, item.answer)])) : null;
  const guidedFinals = guided ? new Map(onPage.map(item => [item.id, guidedFinalBlank(item.face, item.answer)]))
    : bookAnswers ?? undefined;
  const guidedRewrites = bookGuided ? new Set(onPage.filter(item => rewriteTerms(item.face)).map(item => item.id)) : undefined;
  checkOverlaps(page, new Set(onPage.filter((i) => i.face.kind !== "column").map((i) => i.id)), new Set(onPage.filter((i) => i.face.kind === "story" || isStoryPairTemplate(page.template)).map((i) => i.id)), tell, guidedFinals, guidedRewrites);
  checkIds(page, new Map(onPage.map((i) => [i.id, i])), tell);
  if (onPage.length === 0) tell("the page has no question");
  const bookEdges = bookAnswers ? page.regions.flatMap(region =>
    region.role === "answer" && region.item && bookAnswers.get(region.item) === region.part ? [region.rect.x] : []) : [];
  if (bookEdges.length && !near(Math.min(...bookEdges), Math.max(...bookEdges))) tell("the final answer boxes must start in one column");
  const finalColumn = guided ? checkGuidedFinalColumn(page, onPage, tell) : bookEdges.length ? Math.max(...bookEdges) : undefined;
  for (const item of onPage) checkItem(page, item, tell, finalColumn);
  return problems;
}
