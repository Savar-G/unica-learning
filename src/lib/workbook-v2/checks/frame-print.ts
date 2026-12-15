import { MIXED_DIVISION_TEMPLATE } from "../contract";
// What the frame of a page must print (layout 3, the approved sheets): the heading line with the unit code and the title, the
// instruction, the footer and the number of each question, at its place, in its role of the type table. A page has no scan
// marks. The places follow from the paper, the print rules, the QR code and the print of the question (face-print.ts), never
// from a template. The words are for the rules of the page.
import { CAPTURE_KINDS, CONTENT_WIDTH, DIVISION_REVIEW, contentLeft, PRINT_RULES, TIME_FIELD, type Face, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { dayTitleSplits, WRAPPED_DAY_TITLE } from "../layout/page-frame";
import { mixedDivisionInstruction } from "../layout/division-review";
import { fixedMathWidth, worksheetMathText } from "../layout/worksheet-math-ink";
import { divisionReviewHeading, divisionReviewInstruction, isDivisionReviewTemplate } from "../layout/division-continuations";
import { faceTokens, type Area } from "./face-print";
import { roleTextWidth } from "../layout/text-width";
import { bottom, near } from "./rects";

const { frame: { gap: GAP, heading: HEADING, instruction: INSTRUCTION, footer: FOOTER }, label: LABEL, cell: CELL, line: LINE, textHeight: TEXT_HEIGHT, figure: FIGURE, story: STORY } = PRINT_RULES;

type Style = Pick<Extract<Ink, { kind: "text" }>, "role" | "align">;
/** One part of the frame. A line has no style, and an outline is a line round its rectangle with this width. */
interface Print { rect: Rect; style: Style | null; outline?: number; text?: string }
/** A rectangle of the frame with all that it prints. */
interface Wanted { name: string; rect: Rect; prints: Print[] }

const same = (a: Rect, b: Rect): boolean => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, i) => one === b[i]);
const round = (n: number) => Math.round(n * 100) / 100;
const at = ({ x, y, w, h }: Rect) => `(${round(x)}, ${round(y)}, ${round(w)} by ${round(h)})`;

function isPrint({ rect, style, outline, text }: Print, ink: Ink): boolean {
  const isLine = outline === undefined ? ink.kind === "fill" : ink.kind === "outline" && near(ink.width, outline);
  const isKind = style === null ? isLine : ink.kind === "text" && ink.role === style.role && ink.align === style.align && (text === undefined || ink.text === text);
  return isKind && same(ink.rect, rect);
}

/** What a rectangle of the frame does not print, and what it prints more. */
function regionProblems(region: Region, { name, rect, prints }: Wanted): string[] {
  const left = [...region.ink];
  const missing = prints.filter((wanted) => {
    const found = left.findIndex((ink) => isPrint(wanted, ink));
    if (found >= 0) left.splice(found, 1);
    return found < 0;
  });
  return [
    ...(same(region.rect, rect) ? [] : [`${name} is at ${at(region.rect)} and must be at ${at(rect)}`]),
    ...missing.map((p) => `${name} must print ${p.style !== null ? `a text in the role "${p.style.role}" at the ${p.style.align}` : p.outline === undefined ? "a line" : "an outline"} in ${at(p.rect)}${p.text === undefined ? "" : ` saying "${p.text}"`}`),
    ...left.map((ink) => `${name} prints ${ink.kind === "text" ? `"${ink.text}"` : ink.kind === "flow" ? "flow text" : ink.kind === "outline" ? "an outline" : "a line"} that it does not have there`),
  ];
}

/** A text that fills its rectangle. */
const textIn = (name: string, rect: Rect, role: TypeRoleName, align: Style["align"]): Wanted => ({ name, rect, prints: [{ rect, style: { role, align } }] });
/** A rectangle `h` high whose text of `size` points has its capitals in its middle, with its letters on `baseline`. */
const onBaseline = (x: number, baseline: number, w: number, h: number, size: number): Rect => ({ x, y: baseline - 0.355 * size - h / 2, w, h });

/**
 * The heading line: the unit code at the left of the content, and the title `title.from` right of it, or `title.gap` after
 * a longer code, both with their letters on the baseline of the heading. On the first page of a day the line ends `gap` left
 * of the time field. A code is in a font whose every character has the advance of 0.6 of its size.
 */
function headingWanted(page: PageModel, region: Region, left: number, timeLog: boolean): Wanted {
  const end = timeLog ? TIME_FIELD.rect.x - GAP : left + CONTENT_WIDTH;
  const divisionTitle = divisionReviewHeading(page.template, timeLog, page.topicTitle, page.instruction);
  const rect = { x: left, y: HEADING.top, w: end - left, h: HEADING.h + divisionTitle.extra };
  const codeSize = TYPE_ROLES[ROLE.unitCode].size;
  const code = region.ink.find((i) => i.kind === "text" && i.role === ROLE.unitCode);
  const codeWidth = [...(code?.kind === "text" ? code.text : page.topicCode)].length * 0.6 * codeSize;
  const titleLeft = left + Math.max(HEADING.title.from, codeWidth + HEADING.title.gap);
  const width = end - titleLeft;
  const printed = region.ink.slice(1).map(ink => ink.kind === "text" ? ink.text : null);
  const lines = divisionTitle.compact ? divisionTitle.lines
    : timeLog && !isDivisionReviewTemplate(page.template) && printed.length === 2
      ? dayTitleSplits(page.topicTitle).find(([a, b]) => a === printed[0] && b === printed[1])
      : null;
  const { top, line } = WRAPPED_DAY_TITLE;
  const style = { role: ROLE.heading, align: "left" } as const;
  const title = lines
    ? lines.map((text, i) => ({ rect: { x: titleLeft, y: top + i * line, w: width, h: line }, style, text }))
    : divisionTitle.lines.map((text, i) => ({
      rect: onBaseline(titleLeft, HEADING.baseline + i * divisionTitle.pitch, width, HEADING.text, TYPE_ROLES[ROLE.heading].size), style, text,
    }));
  return {
    name: "the heading", rect: lines ? { ...rect, y: top, h: 2 * line } : rect,
    prints: [
      { rect: onBaseline(left, HEADING.baseline, codeWidth + 1, HEADING.text, codeSize), style: { role: ROLE.unitCode, align: "left" }, text: page.topicCode },
      ...title,
    ],
  };
}

/**
 * What the frame of a page prints. The heading line and the instruction span the content; the footer stands at the inner
 * bottom corner (the left of a front page, the right of a back page) and the QR code at the outer one. A page has no scan mark.
 */
export function framePrintProblems(page: PageModel): string[] {
  const find = (role: Region["role"], name: string = role) => page.regions.find((r) => r.role === role && r.id.endsWith(`/${name}`));
  const left = contentLeft(page.side);
  const marks = page.regions.filter((r) => r.role === "scan-mark");
  const problems = marks.length > 0 ? [`the page prints ${marks.length} scan marks, and the approved page has none`] : [];
  const heading = find("heading");
  const timeLog = page.captures.some((c) => c.kind === "time-log");
  const divisionReview = isDivisionReviewTemplate(page.template);
  const { extra } = divisionReviewHeading(page.template, timeLog, page.topicTitle, page.instruction);
  const instruction = { x: left, y: INSTRUCTION.top + extra, w: CONTENT_WIDTH, h: INSTRUCTION.h * (divisionReview && extra === 0 ? 2 : 1) };
  const mixed = page.template === MIXED_DIVISION_TEMPLATE;
  const lines = mixed ? mixedDivisionInstruction(page.instruction, instruction) : divisionReviewInstruction(instruction, page.instruction);
  const directionBox = mixed ? { ...instruction, h: Math.max(...lines.map(({ rect }) => rect.y + rect.h)) - instruction.y } : instruction;
  const instr = textIn("the instruction", directionBox, ROLE.instruction, "left");
  if (mixed || divisionReview) instr.prints = lines.map(({ rect, text }) => ({ rect, text, style: { role: ROLE.instruction, align: "left" } }));
  const wanted: [Region | undefined, Wanted | null][] = [
    [heading, heading ? headingWanted(page, heading, left, timeLog) : null],
    [find("instruction"), instr],
  ];
  const front = page.side === "front";
  wanted.push([find("footer"), textIn("the footer", { x: front ? left : left + CONTENT_WIDTH - FOOTER.w, y: FOOTER.top, w: FOOTER.w, h: FOOTER.h }, ROLE.footer, front ? "left" : "right")]);
  return [...problems, ...wanted.flatMap(([region, print]) => (region && print ? regionProblems(region, print) : []))];
}

/** The top of the line that a question starts on: its upper number, its line of text, its first term or its number inside. */
function lineTop(face: Face, question: Region, areas: ReadonlyMap<string, Area>): number | null {
  if (face.kind === "column") return question.rect.y;
  if (face.kind === "story") return question.rect.y + PRINT_RULES.story.top;
  const tokens = faceTokens(face);
  const at = tokens.findIndex((t) => "blank" in t && areas.has(t.blank));
  const token = tokens[at];
  const area = token && "blank" in token ? areas.get(token.blank) : undefined;
  if (!area) return null;
  if (face.kind === "bracket") return bottom(area.reach) + LINE.height + LINE.gap;
  if (face.kind === "fields") return area.reach.y - TEXT_HEIGHT;
  // A figure starts with its bars, which stand above the bracket and the line of its area.
  if (face.kind === "figure") return area.answer.y - 2 * FIGURE.gap - FIGURE.tick - FIGURE.bar + (FIGURE.bar - TEXT_HEIGHT) / 2;
  const middle = area.answer.y + area.answer.h / 2;
  return middle - TEXT_HEIGHT / 2 - (face.kind === "sequence" ? at * area.reach.h : 0);
}

/** The number of a stack has its letters this far above the top of the answer box, and stands this far inside its slot. */
const COLUMN_LABEL = { above: 44.3, inset: 4, rule: 6 };
/**
 * The number of a question, "(n)" in the role of a number, stands at the left of its slot, on the line that the question
 * starts on. The number of a stack stands above its upper number, and the number of a word problem on the line of the first
 * line of its text. A line of practice facts sets its number `inset` into the slot (`labelInset`).
 */
export function labelProblems(face: Face, label: Region, slot: Region, question: Region, areas: ReadonlyMap<string, Area>, number?: number, inset = 0, pairedDivision = false, continuation = false, guidedTop?: number, monoBracket = false): string[] {
  const size = TYPE_ROLES[ROLE.number].size;
  const text = number === undefined ? undefined : `(${number})`;
  const wanted = (rect: Rect) => regionProblems(label, { name: "its label", rect, prints: [{ rect, style: { role: ROLE.number, align: "left" }, text }] });
  if (face.kind === "column") {
    const boxTop = bottom(question.rect) - LINE.height + COLUMN_LABEL.rule;
    return wanted(onBaseline(slot.rect.x + COLUMN_LABEL.inset, boxTop - COLUMN_LABEL.above, LABEL.w, 18, size));
  }
  if (face.kind === "story") {
    const flowTop = question.rect.y + STORY.top;
    return wanted(onBaseline(slot.rect.x, flowTop + 1.005 * TYPE_ROLES[ROLE.story].size, LABEL.w, STORY.label, size));
  }
  const quotient = pairedDivision ? areas.get("quotient")?.answer : undefined;
  if (quotient && text) {
    if (monoBracket) {
      const width = fixedMathWidth(text);
      const { rect } = worksheetMathText(text, quotient.x - DIVISION_REVIEW.gap - width, quotient.y + quotient.h / 2 + 4, width);
      return regionProblems(label, { name: "its label", rect, prints: [{ rect, style: { role: ROLE.tokens, align: "left" }, text }] });
    }
    const w = roleTextWidth(text, ROLE.number);
    return wanted({ x: quotient.x - DIVISION_REVIEW.gap - w, y: quotient.y + (quotient.h - CELL.h) / 2, w, h: CELL.h });
  }
  const y = guidedTop ?? (continuation && face.kind === "bracket" ? slot.rect.y : lineTop(face, question, areas));
  if (y === null) return [];
  const h = face.kind === "bracket" ? CELL.h : TEXT_HEIGHT;
  return wanted({ x: slot.rect.x + inset, y, w: LABEL.w, h });
}

const TIME_LOG = PRINT_RULES.timeLog;
const show = (rect: Rect) => at(rect);

/**
 * The time field of the first page of a day: on the line of the heading at the right of the content, "Time", a colon, "to"
 * and a colon in the time-log role, with the grey rule under them, and a capture whose fields stand round the colons with
 * their clear space. The places are the print rules' (`TIME_FIELD`). A back page has none, and a page has one at most. No
 * other ink stands in the clear space of a field: the time field prints exactly its texts and rule, no region may overlap
 * it (`checkPage`), and the image check holds each field blank but for its colon.
 */
export function timeLogProblems(page: PageModel): string[] {
  const problems: string[] = [];
  const regions = page.regions.filter((r) => r.role === "capture");
  if (page.side === "back" && (page.captures.length > 0 || regions.length > 0)) return ["a back page has no time log"];
  if (page.captures.length > 1) problems.push(`the page has ${page.captures.length} captures and may have one time log`);
  for (const region of regions) if (!page.captures.some((c) => c.id === region.id)) problems.push(`${region.id.slice(page.id.length + 1)} prints a capture that the page does not have`);
  const band = TIME_FIELD.rect;
  for (const capture of page.captures) {
    const tell = (problem: string) => problems.push(`the time log ${problem}`);
    if (!(CAPTURE_KINDS as readonly string[]).includes(capture.kind) || capture.kind !== "time-log") tell(`has the kind "${capture.kind}"`);
    if (capture.id !== `${page.id}/time-log`) tell(`is named "${capture.id}" and must be named "${page.id}/time-log"`);
    if (!same(capture.rect, band)) tell(`is at ${show(capture.rect)} and must be at ${show(band)}`);
    const names = capture.fields.map((f) => f.name);
    if (!sameList(names, TIME_LOG.fields)) tell(`has the fields ${names.join(", ") || "none"} and must have ${TIME_LOG.fields.join(", ")}, in this order`);
    TIME_FIELD.fields.forEach(({ name, box, reach }, i) => {
      const field = capture.fields[i];
      if (field && !same(field.rect, box)) tell(`has the field "${name}" at ${show(field.rect)} and it must be at ${show(box)}`);
      if (field && !same(field.reach, reach)) tell(`has the clear space of "${name}" at ${show(field.reach)} and it must be at ${show(reach)}`);
    });
    const region = regions.find((r) => r.id === capture.id);
    if (!region) {
      tell("has no rectangle that prints it");
      continue;
    }
    const prints: Print[] = [
      ...TIME_FIELD.texts.map((t) => ({ rect: t.rect, style: { role: ROLE.timeLog, align: t.align }, text: t.text })),
      { rect: TIME_FIELD.rule, style: null },
    ];
    problems.push(...regionProblems(region, { name: "the time log", rect: band, prints }));
    const rule = region.ink.find((i) => i.kind === "fill");
    if (rule && rule.kind === "fill" && rule.color !== "rule-grey") tell(`prints its rule in "${rule.color}", and the rule is grey ("rule-grey")`);
  }
  return problems;
}
