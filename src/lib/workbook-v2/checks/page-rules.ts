// The layout rules of a page. They read the page model and the items, never the templates, so a wrong template fails. The
// level check proves that each question stands in the place that its planned template gives it.
import { CONTENT_WIDTH, contentLeft, isExampleTemplate, isPracticeFacts, labelInset, isOpenTemplate, isPrintable, PAPER, ROUND_CORNERS, partRegionName, PRINT_RULES, SCAN_QR_QUIET_MODULES, templateFamily, tokenText, wordToken, type AnswerPart, type BookItem, type FlowToken, type Ink, type PageModel, type Rect, type Region, type RegionRole } from "../contract";
import { isTypeRole, PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { faceBlanks, faceText, printProblems, type Area } from "./face-print";
import { framePrintProblems, labelProblems, timeLogProblems } from "./frame-print";
import { pageCoverageProblems } from "./page-coverage";
import { bottom, EPSILON, inside, isBefore, near, outlineLines, overlaps, right } from "./rects";
import { LINE_GRAPH_TEMPLATE, lineGraphOf } from "../line-graph";
import { graphInk } from "../layout/graph-ink";
import { needsLongPrompt } from "../layout/fraction-places";
import { isAcross, ROWS_BOTTOM } from "../layout/beside-frame";
import { notationNumbers, notationText, readNotation } from "../notation";

const { spineZone, outerMargin, qrMin, reach: CLEAR, answer: ANSWER } = PRINT_RULES;

/** An answer may not stand in a blank space: its question ends at most this far above it. */
const MAX_GAP_ABOVE_ANSWER = 24;
/** An answer that stands in the line of its question starts at most this far after it. */
const MAX_GAP_BESIDE_ANSWER = 24;
/** The QR code may stand beside the scan mark of its corner. */
const QR_CORNER_ROOM = 24;
const ONE_LINE_HEIGHT = 24;

/** The last part of the id of a region, as problems show it. */
export const regionName = (region: Region) => `"${region.id.slice(region.id.lastIndexOf("/") + 1)}"`;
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

const regionLocation = (region: Region): string => {
  const { x, y, w, h } = region.rect;
  return `${regionName(region)} at (${size(x)}, ${size(y)}, ${size(w)} by ${size(h)})`;
};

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
function isInLine(question: Region, area: Region, withWork: boolean): boolean {
  const role = area.role === "answer" || area.role === "reach" || (withWork && area.role === "work");
  return question.role === "question" && role && inside(area.rect, question.rect) && question.ink.every((i) => !overlaps(i.rect, area.rect));
}

/** Slots, reaches and their parts lie inside each other on purpose; everything else is apart. `stories` are items of word problems. */
/**
 * A part of a question may go below the bottom of the rows only where it does not stand over the QR code across the page:
 * a row that a note moves runs beside the QR code (beside-frame.ts). checkOverlaps keeps it off the QR code with its quiet
 * zone and off the page number.
 */
function checkBelowRows(page: PageModel, tell: Tell): void {
  const qr = page.regions.find((r) => r.role === "qr");
  if (!qr) return;
  for (const region of page.regions) {
    if (region.item !== null && bottom(region.rect) > ROWS_BOTTOM + EPSILON && isAcross(region.rect, qr.rect)) tell(`${regionName(region)} goes below the bottom of the rows at ${ROWS_BOTTOM} points over the QR code`);
  }
}

function checkOverlaps(page: PageModel, inLine: ReadonlySet<string | null>, stories: ReadonlySet<string | null>, tell: Tell): void {
  page.regions.forEach((a, i) => {
    for (const b of page.regions.slice(i + 1)) {
      if (!overlaps(a.rect, b.rect)) continue;
      const sameItem = a.item !== null && a.item === b.item;
      if (sameItem && (a.role === "slot" || b.role === "slot")) continue;
      if (sameItem && inLine.has(a.item) && (isInLine(a, b, stories.has(a.item)) || isInLine(b, a, stories.has(a.item)))) continue;
      const reach = a.role === "reach" ? a : b.role === "reach" ? b : null;
      const other = reach === a ? b : a;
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
  const heading = checkPart(page, "heading", `${page.topicCode} ${page.topicTitle}`, tell);
  const instruction = checkPart(page, "instruction", page.instruction, tell);
  const footer = checkPart(page, "footer", footerText(page), tell);
  if (heading && bottom(heading.rect) > Math.min(instruction?.rect.y ?? firstSlot, firstSlot) + EPSILON) tell("the heading must be above the instruction and the questions");
  if (instruction) {
    const place = regionLocation(instruction);
    if (!page.instruction.trim()) tell(`the instruction must contain text in ${place}`);
    if (bottom(instruction.rect) > firstSlot + EPSILON) tell(`the instruction must be above the questions in ${place}`);
    if (instruction.rect.h > ONE_LINE_HEIGHT) tell(`the instruction must be one line in ${place}`);
    if (page.instruction.length > PRINT_RULES.maxInstructionCharacters) tell(`the instruction has ${page.instruction.length} characters and the limit is ${PRINT_RULES.maxInstructionCharacters} in ${place}`);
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

/**
 * `open` is a page of the answer-box test whose areas print with no box. `rightClear` is the clear space on the right of the
 * box: a word problem has its unit after the box, so its reach ends before the ink of the unit. `topClear` is the clear
 * space above it: the reach of a stack ends below its rule.
 */
function checkArea(answer: Region, reach: Region, part: AnswerPart, open: boolean, tell: Tell, rightClear: number = CLEAR.right, topClear: number = CLEAR.top): void {
  const { rect } = answer;
  const needed = Math.max(ANSWER.minWidth, part.value.length * ANSWER.perCharacter + ANSWER.extra);
  if (rect.w < needed - EPSILON || rect.h < ANSWER.minHeight - EPSILON) tell(`${regionName(answer)} is ${size(rect.w)} by ${size(rect.h)} points and needs ${size(needed)} by ${ANSWER.minHeight}`);
  const space: [boolean, string][] = [
    [rect.x - reach.rect.x < CLEAR.left - EPSILON, "on the left of"],
    [right(reach.rect) - right(rect) < rightClear - EPSILON, "on the right of"],
    [rect.y - reach.rect.y < topClear - EPSILON, "above"],
    [bottom(reach.rect) - bottom(rect) < CLEAR.bottom - EPSILON, "below"],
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

/** Whether a question stands below another one in its column. */
function isBelowAnother(page: PageModel, item: BookItem): boolean {
  const slots = page.regions.filter((r) => r.role === "slot");
  const own = slots.find((r) => r.item === item.id);
  return own !== undefined && slots.some(({ rect }) => bottom(rect) <= own.rect.y + EPSILON && rect.x < right(own.rect) - EPSILON && right(rect) > own.rect.x + EPSILON);
}

/** The work area of a stack is beside it and of a fixed size. The one of a bracket is below all digits, with room for each line of work. */
function checkWork(work: Region, { face, answer }: BookItem, question: Region, areas: ReadonlyMap<string, Area>, qr: Rect | undefined, tell: Tell): void {
  const { rect } = work;
  if (face.kind === "column" || face.kind === "story") {
    // The work of a stack in a row that runs beside the QR code below the bottom of the rows is cut at its edge (beside-frame.ts).
    const cutAtQr = face.kind === "column" && qr !== undefined && bottom(rect) > ROWS_BOTTOM + EPSILON && (near(right(rect), qr.x) || near(rect.x, right(qr)));
    const least = face.kind === "column" ? { ...PRINT_RULES.stackWork, ...(cutAtQr ? { w: PRINT_RULES.stackWork.besideQr } : {}) } : PRINT_RULES.storyWork;
    if (rect.w < least.w - EPSILON || rect.h < least.h - EPSILON) tell(`${regionName(work)} is ${size(rect.w)} by ${size(rect.h)} points and needs ${least.w} by ${least.h}`);
  }
  // The work of a word problem stands below its text, so that nothing is written over the story.
  const flow = question.ink.find((i) => i.kind === "flow");
  if (face.kind === "story" && (!flow || rect.y < bottom(flow.rect) - EPSILON)) tell(`${regionName(work)} is not below the text of its question`);
  if (face.kind !== "bracket") return;
  const needed = face.workLines * PRINT_RULES.workLine;
  if (rect.h < needed - EPSILON) tell(`${regionName(work)} is ${size(rect.h)} points high and ${face.workLines} lines of work need ${needed}`);
  const gap = rect.y - bottom(question.rect);
  if (gap < -EPSILON || gap > MAX_GAP_ABOVE_ANSWER) tell(`${regionName(work)} is not below its question`);
  const digits = areas.get(answer.parts[0]?.name)?.answer;
  if (digits && (rect.x > digits.x - PRINT_RULES.bracket.sign + EPSILON || right(rect) < right(digits) - EPSILON)) tell(`${regionName(work)} does not stand below all digits of its question`);
}

/** Each part of the answer has one answer area with one reach, and the areas come in the order of the parts. */
function checkParts(page: PageModel, item: BookItem, question: Region | undefined, tell: Tell): ReadonlyMap<string, Area> {
  const { parts } = item.answer;
  const names = parts.map((p) => p.name);
  if (parts.length === 0) tell(`question ${item.number} has no answer part`);
  if (new Set(names).size < names.length) tell(`question ${item.number} has two answer parts with one name`);
  const blanks = faceBlanks(item.face);
  if (blanks && (blanks.length !== names.length || blanks.some((b, i) => b !== names[i]))) tell(`question ${item.number} has the blanks ${blanks.join(", ")} and the answer parts ${names.join(", ")}`);
  const own = page.regions.filter((r) => r.item === item.id);
  const areas: Region[] = [];
  const byPart = new Map<string, Area>();
  for (const part of parts) {
    const [answer, reach] = (["answer", "reach"] as const).map((role) => {
      const found = own.filter((r) => r.role === role && r.part === part.name);
      if (found.length !== 1) tell(`question ${item.number} has ${found.length === 0 ? "no" : found.length} "${role}" ${found.length === 0 ? "rectangle" : "rectangles"} for the part "${part.name}"`);
      return found.length === 1 ? found[0] : null;
    });
    if (!answer || !reach) continue;
    areas.push(answer);
    byPart.set(part.name, { answer: answer.rect, reach: reach.rect });
    checkArea(answer, reach, part, isOpenTemplate(page.template), tell, item.face.kind === "story" ? PRINT_RULES.story.answer.reach : CLEAR.right, item.face.kind === "column" ? CLEAR.stackTop : item.face.kind === "story" ? PRINT_RULES.story.answer.above : CLEAR.top);
    if (question && item.face.kind === "column") checkBelow(answer, question, tell);
    else if (question) checkInLine(answer, question, item.face.kind === "equation" && item.face.tokens.some((token) => "notation" in token), tell);
    if (item.face.kind === "bracket" && areas.length === 1 && item.face.inside.length * PRINT_RULES.cell.w > answer.rect.w + EPSILON) tell(`${regionName(answer)} is not directly above the number in its bracket`);
    if (item.face.kind === "bracket" && !near(answer.rect.y, areas[0].rect.y)) tell(`${regionName(answer)} is not in the line of ${regionName(areas[0])}`);
  }
  areas.slice(1).forEach((area, i) => {
    if (!isBefore(areas[i].rect, area.rect)) tell(`${regionName(area)} must come after ${regionName(areas[i])}`);
  });
  for (const region of own) {
    const hasPart = region.role === "answer" || region.role === "reach";
    if (hasPart ? region.part === null || !names.includes(region.part) : region.part !== null) tell(`${regionName(region)} belongs to ${region.part === null ? "no answer part" : `the answer part "${region.part}"`}`);
  }
  return byPart;
}

const ITEM_ROLES = ["slot", "label", "question"] as const;

function checkItem(page: PageModel, item: BookItem, tell: Tell): void {
  const parts = new Map<RegionRole, Region>();
  // A stack and a bracket with lines of work are worked on the page. Other brackets may still sit in a template with a work area; all other faces are worked in the head and have none.
  const workLines = item.face.kind === "bracket" ? item.face.workLines : 0;
  const needsWork = item.face.kind === "column" || item.face.kind === "story" || workLines > 0;
  const mayHaveWork = needsWork || item.face.kind === "bracket";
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
  if (question) {
    const printed = texts(question.ink).join("");
    const wanted = faceText(item.face);
    if (printed !== wanted) tell(`question ${item.number} prints "${printed}" and must print "${wanted}"`);
  }
  const areas = checkParts(page, item, question, tell);
  if (!question) return;
  if (label && slot) for (const problem of labelProblems(item.face, label, slot, question, areas, item.number, labelInset(page.template))) tell(`question ${item.number}: ${problem}`);
  const height = slot ? (graphs[0]?.rect.y ?? bottom(slot.rect)) - slot.rect.y : 0;
  // (A staggered fraction row is right-aligned; an equation too long for it takes the full row from the left.)
  const align = templateFamily(page.template) !== "fractions" ? "center" : needsLongPrompt(item.face) ? "left" : "right";
  if (item.face.kind === "equation" && item.face.tokens.some((token) => "notation" in token) && !near(question.rect.h, height)) {
    tell(`question ${item.number} must give its notation the height of its equation row`);
  }
  for (const problem of printProblems(item.face, question, areas, isBelowAnother(page, item), { height, align, line: isPracticeFacts(page.template) })) tell(`question ${item.number} ${problem}`);
  const work = parts.get("work");
  if (work) checkWork(work, item, question, areas, page.regions.find((r) => r.role === "qr")?.rect, tell);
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

function checkColumns(page: PageModel, onPage: readonly BookItem[], tell: Tell): void {
  const columns: Region[][] = [];
  for (const region of page.regions) {
    if (region.role !== "answer") continue;
    const column = columns.find(([{ rect }]) => near(rect.x, region.rect.x));
    if (column) column.push(region);
    else columns.push([region]);
  }
  const limit = onPage.some((i) => i.face.kind === "figure" || i.face.kind === "story") ? 1 : PRINT_RULES.maxAnswerColumns;
  if (columns.length <= limit) return;
  // The extra column is the one with the fewest areas: the area that left the column of the others.
  const [extra] = columns.reduce((fewest, column) => (column.length < fewest.length ? column : fewest));
  tell(`there are ${columns.length} answer columns and the limit is ${limit}. The extra column starts at ${regionLocation(extra)}`);
}

/**
 * Short facts with at least two questions can reach both outer quarters of the printable width. This holds for every
 * template of the fact grid: with or without answer boxes, and on an example sheet. A question uses what it prints and
 * its answer areas, which print nothing on a page with no answer boxes.
 */
function checkFactWidth(page: PageModel, live: Rect, count: number, tell: Tell): void {
  if (templateFamily(page.template) !== "facts" || count < 2) return;
  const used = page.regions.filter((r) => r.item !== null).flatMap((r) => [...r.ink.map((ink) => ink.rect), ...(r.role === "answer" ? [r.rect] : [])]);
  const quarter = live.w / 4;
  if (!used.some((r) => r.x < live.x + quarter) || !used.some((r) => right(r) > right(live) - quarter)) {
    tell("the facts leave a large unused side margin");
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
  const left = contentLeft(page.side);
  for (const panel of panels) {
    const place = regionLocation(panel);
    const box = { x: left + E.outline / 2, y: E.top, w: CONTENT_WIDTH - E.outline, h: E.h };
    if (!sameRect(panel.rect, box)) tell(`${place} must be ${size(box.w)} by ${box.h} points at (${size(box.x)}, ${box.y})`);
    const instruction = page.regions.find((r) => r.role === "instruction");
    if (instruction && panel.rect.y < bottom(instruction.rect) - EPSILON) tell(`${place} must be below the instruction`);
    const slots = page.regions.filter((r) => r.role === "slot");
    if (slots.some((s) => s.rect.y < bottom(panel.rect) + PRINT_RULES.frame.gap - EPSILON)) tell(`${place} must be at least ${PRINT_RULES.frame.gap} points above the questions`);
    const [border, caption] = panel.ink;
    const isBorder = border?.kind === "outline" && border.width === E.outline && border.radius === E.radius && sameRect(border.rect, panel.rect);
    const captionSize = TYPE_ROLES[PRINTED_ROLES.exampleCaption].size;
    const isCaption = caption?.kind === "text" && caption.text !== "" && caption.role === PRINTED_ROLES.exampleCaption && caption.align === "left"
      && near(caption.rect.x, panel.rect.x + E.caption.x) && near(caption.rect.y + caption.rect.h / 2 + 0.355 * captionSize, panel.rect.y + E.caption.baseline);
    if (!isBorder || !isCaption) tell(`${place} must print first its border with round corners and its caption (role "${PRINTED_ROLES.exampleCaption}", left, ${E.caption.x} points inside its left side)`);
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
export function checkPage(page: PageModel, items: readonly BookItem[], requireFullPage = templateFamily(page.template) === "fractions"): string[] {
  const problems: string[] = [];
  const tell: Tell = (problem) => {
    const text = `Page ${page.page}: ${problem}.`;
    if (!problems.includes(text)) problems.push(text);
  };
  const live = liveArea(page);
  checkFrameParts(page, live, tell);
  const onPage = items.filter((i) => i.sheetId === page.sheetId && i.side === page.side && i.id.startsWith(`${page.id}/`));
  checkColumns(page, onPage, tell);
  checkFactWidth(page, live, onPage.length, tell);
  if (requireFullPage) for (const problem of pageCoverageProblems(page)) tell(problem);
  checkBelowRows(page, tell);
  checkOverlaps(page, new Set(onPage.filter((i) => i.face.kind !== "column").map((i) => i.id)), new Set(onPage.filter((i) => i.face.kind === "story").map((i) => i.id)), tell);
  checkIds(page, new Map(onPage.map((i) => [i.id, i])), tell);
  if (onPage.length === 0) tell("the page has no question");
  for (const item of onPage) checkItem(page, item, tell);
  return problems;
}
