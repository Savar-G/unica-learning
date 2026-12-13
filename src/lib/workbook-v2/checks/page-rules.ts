import { WORKED_SYSTEMS, EXAMPLE_WORKING_STORIES, isWorkingMath, FULL_WIDTH_WIDE_ANSWER, isFullWidthMath, FULL_WIDTH_MATH_PROMPT_HEIGHT, WORKED_LINEAR_EQUATIONS, MIXED_DIVISION_TEMPLATE, isMixedBookDivision, pairedDivisionTemplate } from "../contract";
import { compactCaption } from "../layout/example";
import { exampleBox } from "../layout/variants";
// The layout rules of a page. They read the page model and the items, never the templates, so a wrong template fails. The
// level check proves that each question stands in the place that its planned template gives it.
import { CONTENT_WIDTH, DIVISION_REVIEW, contentLeft, isExampleTemplate, isBookMathLine, isPracticeFacts, labelInset, isPrintable, MIXED_REWRITE_TEMPLATE, PAPER, ROUND_CORNERS, partRegionName, PRINT_RULES, SCAN_QR_QUIET_MODULES, templateFamily, tokenText, wordToken, type BookItem, type FlowToken, type Ink, type PageModel, type Rect, type Region, type RegionRole } from "../contract";
import { isTypeRole, PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { isRationalStoryTemplate } from "../layout/rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, isFractionStoryTemplate } from "../layout/story-place";
import { systemLines, systemPlace } from "../layout/system-working";
import { faceText, printProblems } from "./face-print";
import { MIXED_DIVISION_INSTRUCTION_MAX } from "../layout/division-review";
import { DIVISION_REVIEW as CONTINUATION_LAYOUT, isDivisionReviewTemplate } from "../layout/division-continuations";
import { checkGuidedFinalColumn, guidedFractionPrint } from "./guided-fraction-print";
import { framePrintProblems, labelProblems, timeLogProblems } from "./frame-print";
import { checkFactWidth, pageCoverageProblems } from "./page-coverage";
import { bottom, EPSILON, inside, near, outlineLines, overlaps, regionLocation, regionName, right } from "./rects";
import { LINE_GRAPH_TEMPLATE, lineGraphOf } from "../line-graph";
import { bookGuidedPrint } from "./book-guided-print";
import { bookGuidedFinalBlank } from "../layout/book-guided-fraction";
import { GUIDED_FRACTION_TEMPLATE, guidedFinalBlank, isBookFractionTemplate } from "../layout/guided-fraction";
import { graphInk } from "../layout/graph-ink";
import { checkAnswerRails, checkParts, checkWork } from "./answer-regions";
import { needsLongPrompt } from "../layout/fraction-places";
import { isAcross, ROWS_BOTTOM } from "../layout/beside-frame";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathBaseline, worksheetMathInkRect } from "../layout/worksheet-math-ink";
import { dayTitleSplits } from "../layout/page-frame";
import { notationNumbers, notationText, readNotation } from "../notation";
import { rewriteStyle, rewriteTerms, stackedRewriteNumeratorDigits } from "../layout/fraction-rewrite-place";
import { MIXED_REWRITE_NUMERATOR_DIGITS, MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { rewritePrintProblems } from "./rewrite-print";

const { spineZone, outerMargin, qrMin } = PRINT_RULES;

/** The QR code may stand beside the scan mark of its corner. */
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
// Notation is drawn by the math font from checked nodes, so only the plain text around it must be printable by Geist.
const geistText = (ink: Ink, printed: string): string => (ink.kind === "flow" ? ink.tokens.filter((t) => !t.notation).map(tokenText).join(" ") : printed);
const texts = (ink: readonly Ink[]) => ink.flatMap((i) => textOf(i) ?? []);
const size = (n: number) => Math.round(n * 100) / 100;

type Tell = (problem: string) => void;

/** The part of the page that may hold print: inside the margins and outside the spine zone. */
function liveArea(page: PageModel): Rect {
  const x = page.side === "front" ? spineZone : outerMargin;
  return { x, y: outerMargin, w: PAPER.w - spineZone - outerMargin, h: PAPER.h - 2 * outerMargin };
}

/** Blank rectangles that may stand in the spine zone: the clear space round an answer box and the slot that holds it. */
const BLANK_IN_SPINE: ReadonlySet<RegionRole> = new Set(["reach", "slot"]);

function checkEdges(page: PageModel, live: Rect, tell: Tell): void {
  const spineOnLeft = page.side === "front";
  for (const region of page.regions) {
    for (const rect of [region.rect, ...region.ink.map((i) => i.rect)]) {
      const overLeft = rect.x < live.x - EPSILON;
      const overRight = right(rect) > right(live) + EPSILON;
      const mayEnterSpine = BLANK_IN_SPINE.has(region.role) && region.ink.length === 0;
      if ((spineOnLeft ? overLeft : overRight) && !mayEnterSpine) tell(`${regionName(region)} enters the spine zone`);
      // What may enter the spine zone still keeps the outer margin from the edge of the paper on that side.
      const overSpineEdge = spineOnLeft ? rect.x < outerMargin - EPSILON : right(rect) > PAPER.w - outerMargin + EPSILON;
      if ((spineOnLeft ? overRight : overLeft) || (mayEnterSpine && overSpineEdge) || rect.y < live.y - EPSILON || bottom(rect) > bottom(live) + EPSILON) tell(`${regionName(region)} enters the 0.5 inch outer margin`);
    }
  }
}

/** A word is split after each of its hyphens and nowhere else, and math is not split. */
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

/** The grey fills and outlines that a region of each role may have: every other line, fill and outline is black. */
const GREY_INKS: Readonly<Partial<Record<RegionRole, { fill?: readonly string[]; outline?: readonly string[] }>>> = {
  graph: { fill: ["graph-grey"] },
  capture: { fill: ["rule-grey"] },
  note: { fill: ["note-grey"] },
  carry: { fill: ["carry-paper"], outline: ["carry-grey"] },
  example: { fill: ["note-grey"], outline: ["rule-grey"] },
};

function checkInk(page: PageModel, tell: Tell): void {
  for (const region of page.regions) {
    if (region.ink.some((i) => !inside(i.rect, region.rect))) tell(`the ink of ${regionName(region)} is outside it`);
    // A text has the ink of its role; every line, fill and outline is black, but for the grey rules of a graph, the grey
    // rule of the time field, the grey panel of a note, the carry places above stacks, and the grey carry box of a worked example.
    const isGrey = (i: Ink) => (i.kind === "fill" || i.kind === "outline") && (GREY_INKS[region.role]?.[i.kind] ?? []).includes(i.color);
    if (region.ink.some((i) => i.kind !== "text" && i.kind !== "flow" && i.kind !== "math" && i.color !== "black" && !isGrey(i))) tell(`${regionName(region)} has ink that is not black`);
    // Only the panel of a note, the box of a worked example and its carry boxes, and an answer box have round corners.
    for (const ink of region.ink) {
      if ((ink.kind !== "fill" && ink.kind !== "outline") || !ink.radius) continue;
      const allowed = (region.role === "note" && ink.kind === "fill" && ink.radius === ROUND_CORNERS.note) || (region.role === "example" && ink.radius === ROUND_CORNERS.example)
        || (region.role === "answer" && ink.kind === "outline" && ink.radius === ROUND_CORNERS.answer);
      if (!allowed) tell(`${regionName(region)} has a round corner, and only a note, a worked example and an answer box have them`);
    }
    // Only the carry boxes of a worked example and the carry places have dashed outlines, with the dashes of a carry box.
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
      // An outline inks only its border, so a text may stand inside it, as the part of a bar does; the text of a note
      // stands on its grey panel, and the carry of a worked example on its grey box.
      const isPanel = (other: Ink) => (region.role === "note" || region.role === "example") && other.kind === "fill" && other.color === "note-grey";
      const isOver = (other: Ink) => !isPanel(other) && (other.kind === "outline" ? outlineLines(other.rect, other.width) : [other.rect]).some((rect) => overlaps(ink.rect, rect));
      if (region.ink.some((other, j) => j !== i && isOver(other))) tell(`the text "${printed}" of ${regionName(region)} is over other ink`);
    });
    checkFlows(region, tell);
    const mustBeEmpty = region.role === "answer" ? region.ink.some((i) => i.kind !== "outline") : (region.role === "reach" || region.role === "work" || region.role === "slot") && region.ink.length > 0;
    if (mustBeEmpty) tell(`${regionName(region)} must be empty`);
  }
}

/**
 * Whether an answer area or a reach stands in a question that goes round it: then only the print of the question counts.
 * The work area of a word problem stands in its question too, below the text, and no ink of the question may touch it.
 */
function isInLine(question: Region, area: Region, withWork: boolean, withLabel: boolean): boolean {
  const role = area.role === "answer" || area.role === "reach" || (withWork && area.role === "work") || (withLabel && area.role === "label");
  return question.role === "question" && role && inside(area.rect, question.rect) && question.ink.every((i) => !overlaps(i.rect, area.rect));
}

/**
 * A part of a question may go below the bottom of the rows only where it does not stand over the QR code across the page:
 * a row that a note moves runs beside the QR code (beside-frame.ts). checkOverlaps keeps it off the QR code with its quiet
 * zone and off the page number.
 */
function fittedCompactRows(page: PageModel): boolean {
  return page.rowFit === "balanced" && (isBookMathLine(page.template) || isBookFractionTemplate(page.template) ||
    isRationalStoryTemplate(page.template) || page.template === BOOK_FRACTION_STORY_TEMPLATE || page.template === BOOK_STORY_TEMPLATE || rewriteStyle(page.template) !== undefined);
}

function checkBelowRows(page: PageModel, tell: Tell): void {
  const qr = page.regions.find((r) => r.role === "qr");
  if (!qr) return;
  const compact = fittedCompactRows(page);
  for (const region of page.regions) {
    if (region.item === null) continue;
    // A fitted slot has no ink. Check the printed question inside its envelope and keep answer reaches clear of the QR.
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
  const opticalAnswerGap = page.template === WORKED_LINEAR_EQUATIONS || page.template === FULL_WIDTH_WIDE_ANSWER || page.template === WORKED_SYSTEMS || isBookMathLine(page.template) || isMixedBookDivision(page.template) || rewriteStyle(page.template) !== undefined;
  page.regions.forEach((a, i) => {
    for (const b of page.regions.slice(i + 1)) {
      if (!overlaps(a.rect, b.rect)) continue;
      const qr = a.role === "qr" ? a : b.role === "qr" ? b : null;
      const envelope = qr === a ? b : a;
      if (qr && fittedCompactRows(page) && (envelope.role === "slot" ||
          (envelope.role === "question" && envelope.ink.every(mark => !overlaps(mark.rect, qr.rect))))) continue;
      // A balanced page measures the drawn instruction, not its taller line container. The drawing checks still
      // require the precise printed gap and clear writing areas.
      if (page.rowFit && ((a.role === "instruction" && b.item !== null) || (b.role === "instruction" && a.item !== null))) continue;
      const sameItem = a.item !== null && a.item === b.item;
      if (sameItem && (a.role === "slot" || b.role === "slot")) continue;
      if (sameItem && inLine.has(a.item) && (isInLine(a, b, stories.has(a.item), withLabel) || isInLine(b, a, stories.has(a.item), withLabel))) continue;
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

/** The footer of a page: its page, and on a repeated sheet its attempt (`#2`). The first attempt has no mark. */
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
  // A row that runs beside the QR code may end beside the page number, never over it (beside-frame.ts).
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
  // Each fill is a run of modules on one row. Its height is the module size.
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

/** Whether a question stands below another one in its column. */
function isBelowAnother(page: PageModel, item: BookItem): boolean {
  const slots = page.regions.filter((r) => r.role === "slot");
  const own = slots.find((r) => r.item === item.id);
  return own !== undefined && slots.some(({ rect }) => bottom(rect) <= own.rect.y + EPSILON && rect.x < right(own.rect) - EPSILON && right(rect) > own.rect.x + EPSILON);
}

const ITEM_ROLES = ["slot", "label", "question"] as const;

function checkItem(page: PageModel, item: BookItem, tell: Tell, finalColumn?: number): void {
  const parts = new Map<RegionRole, Region>();
  // A stack and a bracket with lines of work are worked on the page. Other brackets may still sit in a template with a work area; all other faces are worked in the head and have none.
  const workLines = item.face.kind === "bracket" ? item.face.workLines : 0;
  const mixed = isMixedBookDivision(page.template);
  const compactEquation = isBookMathLine(page.template) || (mixed && item.face.kind === "equation");
  const pairedDivision = pairedDivisionTemplate(page.template) && item.face.kind === "bracket";
  const compactStory = page.template.startsWith("book-") || page.template === EXAMPLE_WORKING_STORIES;
  const needsWork = item.face.kind === "column" || item.face.kind === "story" || workLines > 0 || pairedDivision || isFullWidthMath(page.template) || isWorkingMath(page.template) || page.template === WORKED_LINEAR_EQUATIONS || page.template === WORKED_SYSTEMS;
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
  const graphs = page.regions.filter(r => r.item === item.id && r.role === "graph");
  if (page.template === LINE_GRAPH_TEMPLATE) {
    const graph = lineGraphOf(item.shape, item.question);
    if (!graph || graphs.length !== 1 || JSON.stringify(graphs[0].ink) !== JSON.stringify(graphInk(graphs[0].rect, graph))) tell(`question ${item.number} must print its coordinate grid and directions`);
  } else if (graphs.length) tell(`question ${item.number} has a graph outside a graph template`);
  if (slot) for (const part of page.regions.filter((r) => r.item === item.id)) if (!inside(part.rect, slot.rect)) tell(`${regionName(part)} is not inside ${regionName(slot)}`);
  if (label && texts(label.ink).join("") !== `(${item.number})`) tell(`question ${item.number} has the label "${texts(label.ink).join("")}"`);
  const mixedRewrite = page.template === MIXED_REWRITE_TEMPLATE && item.number > MIXED_REWRITE_ROWS[0].count;
  const terms = bookGuided ? rewriteTerms(item.face) : null;
  const rewrite = mixedRewrite ? "pair" : rewriteStyle(page.template) ?? (terms ? (terms.length === 2 ? "pair" : "stack") : undefined);
  if (rewrite && label && question) {
    const own = page.regions.filter((r) => r.item === item.id);
    const maxDigits = mixedRewrite ? MIXED_REWRITE_NUMERATOR_DIGITS : stackedRewriteNumeratorDigits(page.template, page.side);
    for (const problem of rewritePrintProblems(rewrite, item, label, question, own, maxDigits)) tell(`question ${item.number} ${problem}`);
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
    if (item.face.unit?.trim() === "" || (item.face.unit === undefined && item.answer.parts.some(part => part.unit !== undefined))) {
      tell(`question ${item.number} has an empty unit`);
    }
  }
  if (item.face.kind === "fields") {
    if (item.face.prompt.trim() === "") tell(`question ${item.number} has an empty prompt`);
    for (const { label, blank } of item.face.rows) if (label.trim() === "") tell(`question ${item.number} has an empty label in the row of "${blank}"`);
  }
  if (page.template === WORKED_LINEAR_EQUATIONS && question) {
    const area = checkParts(page, item, question, tell).get("x");
    const [equation, variable, equals, ...extra] = question.ink;
    const labelMark = label?.ink[0];
    const work = parts.get("work");
    if (!area || !labelMark || !work || extra.length !== 0 ||
        equation?.kind !== "text" || variable?.kind !== "text" || equals?.kind !== "text" ||
        variable.text !== "x" || equals.text !== "=" || `${equation.text}, x=` !== faceText(item.face)) {
      tell(`question ${item.number} needs its equation above the named x answer line`);
      return;
    }
    if ([labelMark, equation, variable, equals].some(mark => mark.kind !== "text" || mark.role !== PRINTED_ROLES.tokens) ||
        right(labelMark.rect) + WORKSHEET_MATH_GAP > equation.rect.x + EPSILON ||
        !near(right(equation.rect), right(question.rect) - WORKSHEET_MATH_GAP) ||
        !near(right(variable.rect) + WORKSHEET_MATH_GAP, equals.rect.x) ||
        !near(right(equals.rect) + worksheetAnswerGap(equals.text), area.answer.x) ||
        !near(worksheetMathBaseline(variable.rect), worksheetMathBaseline(equals.rect)) ||
        !near(worksheetMathBaseline(equals.rect), area.answer.y + area.answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE)) {
      tell(`question ${item.number} must align its equation and keep the four-point gap before the answer box`);
    }
    if (bottom(equation.rect) > area.reach.y + EPSILON || work.rect.y < bottom(area.reach) - EPSILON ||
        work.rect.h < 3 * PRINT_RULES.workLine - EPSILON) {
      tell(`question ${item.number} needs three lines of working separated from the equation and scan reach`);
    }
    return;
  }
  if (page.template !== WORKED_SYSTEMS && question && !bookGuided) {
    const printed = texts(question.ink).join("");
    const wanted = faceText(item.face);
    const comparable = (value: string) => {
      const printed = isWorkingMath(page.template) ? value.replaceAll("⁄", "/") : value;
      return compactEquation ? printed.replaceAll(" ", "") : printed;
    };
    if (comparable(printed) !== comparable(wanted)) tell(`question ${item.number} prints "${printed}" and must print "${wanted}"`);
  }
  const areas = checkParts(page, item, question, tell);
  if (!question) return;
  if (bookGuided && slot && label) {
    bookGuidedPrint(item, slot, label, question, areas, parts.get("work")?.rect ?? null, tell,
      finalColumn === undefined ? undefined : { left: finalColumn });
    return;
  }
  if (compactEquation) {
    const mark = label?.ink[0];
    const last = question.ink.at(-1);
    const answer = areas.get(item.answer.parts[0]?.name)?.answer;
    if (mark?.kind !== "text" || mark.role !== PRINTED_ROLES.tokens ||
        right(mark.rect) + WORKSHEET_MATH_GAP - EPSILON > question.rect.x ||
        question.ink.some(mark => mark.kind !== "text" || mark.role !== PRINTED_ROLES.tokens)) {
      tell(`question ${item.number} must use the worksheet maths type and leave at least four points after its label`);
    }
    if (!answer || (page.template === MIXED_DIVISION_TEMPLATE ? !near(right(question.rect) + WORKSHEET_MATH_GAP, answer.x)
      : last?.kind !== "text" || !near(right(question.rect), right(last.rect)) ||
        !near(right(last.rect) + worksheetAnswerGap(last.text), answer.x))) {
      tell(`question ${item.number} must clear its answer column`);
    }
    if (answer && question.ink.some(mark => !near(worksheetMathBaseline(mark.rect), answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE))) {
      tell(`question ${item.number} must keep its compact equation on one baseline`);
    }
    return;
  }
  const geometry = guided && slot && label ? guidedFractionPrint(item, slot, label, question, areas, parts.get("work")?.rect ?? null, tell, finalColumn) : null;
  if (label && slot && page.template !== WORKED_SYSTEMS) for (const problem of labelProblems(item.face, label, slot, question, areas, item.number, labelInset(page.template), pairedDivision, isDivisionReviewTemplate(page.template), geometry?.label.y, mixed)) tell(`question ${item.number}: ${problem}`);
  const fullWidth = isFullWidthMath(page.template);
  if (page.template === WORKED_SYSTEMS && item.face.kind === "fields" && slot && label) {
    const content = systemLines(item.face);
    const expected = systemPlace(slot.rect, item.face.rows.length);
    const drawing = expected.system;
    const work = parts.get("work");
    const tag = label.ink[0];
    if (!sameRect(label.rect, expected.label) || label.ink.length !== 1 || tag?.kind !== "text" ||
        tag.role !== PRINTED_ROLES.number || tag.align !== "left" || !sameRect(tag.rect, expected.label)) {
      tell(`question ${item.number} must put its number beside the first equation`);
    }
    const wanted = content && drawing ? [...content.map((text, i) => [text, drawing.lines[i]] as const),
      ...item.face.rows.map(({ label }, i) => [label, expected.fields[i].label] as const)] : [];
    if (question.ink.length !== wanted.length || question.ink.some((ink, i) => {
      const part = wanted[i];
      return !part || ink.kind !== "text" || ink.text !== part[0] || ink.role !== PRINTED_ROLES.tokens ||
        ink.align !== "left" || !sameRect(ink.rect, part[1]);
    })) tell(`question ${item.number} must print its full equations and variable labels in order`);
    if (!work || !drawing || !sameRect(work.rect, drawing.work)) tell(`question ${item.number} must leave working below all answer reaches`);
    for (const [i, row] of item.face.rows.entries()) {
      const area = areas.get(row.blank), wantedArea = expected.fields[i].area;
      if (!area || !sameRect(area.answer, wantedArea.answer) || !sameRect(area.reach, wantedArea.reach)) {
        tell(`question ${item.number} must keep the ${row.blank} answer and its reach in the assigned place`);
      }
    }
    return;
  }
  const height = fullWidth ? FULL_WIDTH_MATH_PROMPT_HEIGHT : slot ? (graphs[0]?.rect.y ?? bottom(slot.rect)) - slot.rect.y : 0;
  // (A staggered fraction row is right-aligned; an equation too long for it takes the full row from the left.)
  const align = fullWidth ? "right" : templateFamily(page.template) !== "fractions" ? "center" : needsLongPrompt(item.face) ? "left" : "right";
  if (!geometry && item.face.kind === "equation" && item.face.tokens.some((token) => "notation" in token) && !near(question.rect.h, height)) {
    tell(`question ${item.number} must give its notation the height of its equation row`);
  }
  for (const problem of printProblems(item.face, question, areas, isBelowAnother(page, item), { height, align, opticalGap: page.template === FULL_WIDTH_WIDE_ANSWER, line: isPracticeFacts(page.template), divisionReview: isDivisionReviewTemplate(page.template), fractionStory: isRationalStoryTemplate(page.template) || isFractionStoryTemplate(page.template), compactStory, guidedCells: geometry?.cells, monoBracket: mixed })) tell(`question ${item.number} ${problem}`);
  const work = parts.get("work");
  if (work) checkWork(work, item, question, areas, page.regions.find((r) => r.role === "qr")?.rect, tell, pairedDivision, item.face.kind === "story" && compactStory);
}

const QUESTION_ROLES: readonly RegionRole[] = ["slot", "label", "question", "answer", "reach", "work", "graph"];

/** Each rectangle says by its fields and by its whole id what it is. Two with one id would be one in the record of a page. */
function checkIds(page: PageModel, items: ReadonlyMap<string | null, BookItem>, tell: Tell): void {
  const ids = new Set<string>();
  const name = (region: Region): string => {
    const item = items.get(region.item);
    if (QUESTION_ROLES.includes(region.role)) {
      if (!item) tell(`${regionName(region)} belongs to no question of this page`);
      return item ? partRegionName(region.role, item.number, region.part) : regionName(region).slice(1, -1);
    }
    if (region.item !== null || region.part !== null) tell(`${regionName(region)} must belong to no question`);
    // A capture is named by its kind, as its id in the captures of the page.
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

const sameRect = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/**
 * The box of a worked example. A page of an example sheet (its template id says so) has exactly one, and any other page
 * none. The box is `PRINT_RULES.example.h` high at `top`, across the content width with its border inside it, below the
 * instruction and at least the frame gap above every question. It prints first its border with round corners and its
 * caption (the method of the side, or "Solution"), at the size, weight and place of the print rules, then the working of
 * its question (example.ts).
 */
function checkExample(page: PageModel, tell: Tell): void {
  const panels = page.regions.filter((r) => r.role === "example");
  const wanted = isExampleTemplate(page.template) ? 1 : 0;
  if (panels.length !== wanted) tell(`a page of the template "${page.template}" must have ${wanted === 1 ? "one example" : "no example"}, not ${panels.length}`);
  const E = PRINT_RULES.example;
  const style = page.template.startsWith("example-book-") ? page.template.includes("facts") ? "fact" : "fraction" : undefined;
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

/**
 * The panel of a note: one at most, grey with round corners, with its text in the middle of its height. It starts with the
 * bold lead "Note:". A note stands across the content or the answer boxes of a page of stacks, below the questions it
 * follows and above the QR code; the level check holds it at the place that its side gives it.
 */
function checkNote(page: PageModel, live: Rect, tell: Tell): void {
  const notes = page.regions.filter((r) => r.role === "note");
  if (notes.length > 1) tell(`the page has ${notes.length} notes and may have one`);
  for (const note of notes) {
    const place = regionLocation(note);
    const [panel, words, ...more] = note.ink;
    const isPanel = panel?.kind === "fill" && panel.color === "note-grey" && panel.radius === ROUND_CORNERS.note && sameRect(panel.rect, note.rect);
    const isWords = words?.kind === "flow" && words.role === PRINTED_ROLES.note && words.middle === true && words.tokens[0] !== undefined && tokenText(words.tokens[0]) === PRINT_RULES.note.lead && words.tokens[0].role === PRINTED_ROLES.noteLead;
    // A worked pair (an addition stack "=" a multiplication stack) prints under the words: text and rules, inside the panel.
    const isPair = more.length > 0 && more.every((ink) => (ink.kind === "text" || (ink.kind === "fill" && ink.color === "black" && ink.radius === undefined)) && inside(ink.rect, note.rect));
    if (!isPanel || !isWords || (more.length > 0 && !isPair)) tell(`${place} must print its grey panel with round corners and its words after "${PRINT_RULES.note.lead}", then only its worked pair`);
    const high = more.length > 0 ? PRINT_RULES.note.pair.h : PRINT_RULES.note.h;
    if (!near(note.rect.h, high)) tell(`${place} must be ${high} points high`);
    const qr = page.regions.find((r) => r.role === "qr");
    if (qr && bottom(note.rect) > qr.rect.y + EPSILON) tell(`${place} must be above the QR code`);
    if (note.rect.x < live.x - EPSILON || right(note.rect) > right(live) + EPSILON) tell(`${place} must be inside the content`);
  }
}

/**
 * The carry places above the first row of stacks of a page with a worked example that carries: one region at most, on a
 * page with an example. It prints squares of the paper of a carry place, each with its grey border on the same square, and
 * at most the one label "← carry". The level check holds each square over the tens of its stack.
 */
/** Whether an outline has the dashes of a carry box: each dash and each gap as long as the print rules give them. */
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

/**
 * The frame layout rules of a page (paper, edges, ink, QR, no scan marks, heading/instruction/footer, time log, note, overlaps, ids),
 * optionally including template slot rectangles so question-place bounds are checked against edges, instruction, footer, and
 * other frame regions even before items are generated.
 */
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

/** The problems of one page, in plain words. `items` may hold the items of other pages too. */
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
  if (!rewriteStyle(page.template)) checkAnswerRails(page, onPage, tell);
  checkFactWidth(page, live, onPage.length, tell);
  if (requireFullPage) for (const problem of pageCoverageProblems(page)) tell(problem);
  checkBelowRows(page, tell);
  const guided = page.template === GUIDED_FRACTION_TEMPLATE;
  const bookGuided = isBookFractionTemplate(page.template);
  const bookAnswers = bookGuided ? new Map(onPage.map(item => [item.id, bookGuidedFinalBlank(item.face, item.answer)])) : null;
  const guidedFinals = guided ? new Map(onPage.map(item => [item.id, guidedFinalBlank(item.face, item.answer)]))
    : bookAnswers ?? undefined;
  const guidedRewrites = bookGuided ? new Set(onPage.filter(item => rewriteTerms(item.face)).map(item => item.id)) : undefined;
  checkOverlaps(page, new Set(onPage.filter((i) => i.face.kind !== "column").map((i) => i.id)), new Set(onPage.filter((i) => i.face.kind === "story").map((i) => i.id)), tell, guidedFinals, guidedRewrites);
  checkIds(page, new Map(onPage.map((i) => [i.id, i])), tell);
  if (onPage.length === 0) tell("the page has no question");
  const bookEdges = bookAnswers ? page.regions.flatMap(region =>
    region.role === "answer" && region.item && bookAnswers.get(region.item) === region.part ? [region.rect.x] : []) : [];
  if (bookEdges.length && !near(Math.min(...bookEdges), Math.max(...bookEdges))) tell("the final answer boxes must start in one column");
  const finalColumn = guided ? checkGuidedFinalColumn(page, onPage, tell) : bookEdges.length ? Math.max(...bookEdges) : undefined;
  for (const item of onPage) checkItem(page, item, tell, finalColumn);
  return problems;
}
