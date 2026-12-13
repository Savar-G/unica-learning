// What a question must print: each text and each line of its face, at its place and in its role of the type table. The places follow from the
// answer areas of the question and the print rules, never from a template, so a template that leaves a part out fails.
// The image check looks for all that the model prints, so a part of a face is on the paper too.
import { isFittedInlineFact } from "../layout/stacked-operand-rails";
import { COMPACT_STORY_FLOW, storyUnitRect } from "../layout/story-place";
import { BRACKET_SIGN, faceTokenText, PRINT_RULES, tokenText, type BracketFace, type ColumnFace, type Face, type FaceToken, type FieldsFace, type FigureFace, type FlowToken, type Ink, type Notation, type Rect, type Region, type StoryFace } from "../contract";
import { canonicalJson } from "../hash";
import { DIVISION_REVIEW } from "../layout/division-continuations";
import type { TokenCell } from "../layout/templates";
import { columnSignInset, columnTrailingPlaces } from "../layout/decimal-stack-positions";
import { notationText } from "../notation";
import { PRINTED_ROLES as ROLE, STACK_DIGIT_PITCH, tokenRole, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { bottom, EPSILON, near, right } from "./rects";
import { roleTextWidth } from "../layout/text-width";
import { worksheetAnswerGap, worksheetMathWidth } from "../layout/worksheet-math-ink";

const { cell: CELL, line: LINE, textHeight: TEXT_HEIGHT, bracket: BRACKET } = PRINT_RULES;

/** The tokens of a face: of its line, of its sequence, of what stands above its bracket, or its prompt and each label with its blank. A stack has none. */
export function faceTokens(face: Face): readonly FaceToken[] {
  if (face.kind === "story") return [{ text: face.tokens.map(tokenText).join(" ") }, ...(face.unit === undefined ? [] : [{ text: face.unit }]), { blank: face.blank }];
  if (face.kind === "figure") return [...face.figure.parts.map((text) => ({ text })), { text: face.figure.totalLabel }, { text: face.prompt }, { blank: face.blank }];
  if (face.kind === "fields") return [{ text: face.prompt }, ...face.rows.flatMap((row): FaceToken[] => [{ text: row.label }, { blank: row.blank }])];
  return face.kind === "column" ? [] : face.kind === "bracket" ? face.above : face.tokens;
}

/** The text of a question with no spaces. */
export function faceText(face: Face): string {
  if (face.kind === "column") return face.top + face.sign + face.bottom;
  const texts = faceTokens(face).map((t) => ("blank" in t ? "" : faceTokenText(t))).join("");
  return face.kind === "bracket" ? `${texts}${face.outside}${BRACKET_SIGN}${face.inside}` : texts;
}

/** The parts that the blanks of a face name. A stack has no blanks. */
export function faceTextProblem(face: Face, printed: string, compact: boolean, workingMath: boolean): string | null {
  const wanted = faceText(face);
  const comparable = (value: string) => {
    const fractionText = workingMath ? value.replaceAll("⁄", "/") : value;
    return compact ? fractionText.replaceAll(" ", "") : fractionText;
  };
  return comparable(printed) === comparable(wanted) ? null : `prints "${printed}" and must print "${wanted}"`;
}

export const faceBlanks = (face: Face): string[] | null => (face.kind === "column" ? null : faceTokens(face).flatMap((t) => ("blank" in t ? [t.blank] : [])));

/** One part of a face on the page. A line has no text, an outline is a line round its rectangle with this width, and a flow has tokens. A text, a flow and notation have a role. */
interface Print { text: string | null; role?: TypeRoleName; rect: Rect; align?: "left" | "center" | "right"; outline?: number; flow?: readonly FlowToken[]; notation?: Notation }
export interface Area { answer: Rect; reach: Rect }
/** `line`: a page of practice facts, which prints each fact in one line (linePrint). */
export interface EquationRoom { height: number; align: "center" | "right" | "left"; line?: boolean; opticalGap?: boolean; divisionReview?: boolean; fractionStory?: boolean; compactStory?: boolean; measuredStory?: boolean; guidedCells?: readonly TokenCell[]; monoBracket?: boolean }

const middle = (r: Rect): number => r.y + r.h / 2;
const text = (value: string, role: TypeRoleName, x: number, y: number, w: number, h: number, align?: Print["align"]): Print => ({ text: value, role, rect: { x, y, w, h }, align });
const line = (x: number, y: number, w: number): Print => ({ text: null, rect: { x, y, w, h: LINE.height } });
/** A filled rectangle of any shape, such as the tick of a bracket. */
const filled = (rect: Rect): Print => ({ text: null, rect });
/** A text of one line that stands in the line of an area. */
const beside = (value: string, role: TypeRoleName, x: number, w: number, area: Rect, align?: Print["align"]): Print => text(value, role, x, middle(area) - TEXT_HEIGHT / 2, w, TEXT_HEIGHT, align);
/** A token of a line: a text in the role of its words, or notation in the middle of its place in the role of the tokens. */
const tokenBeside = (token: Exclude<FaceToken, { blank: string }>, x: number, w: number, area: Rect): Print => {
  const value = faceTokenText(token);
  if (!("notation" in token)) return beside(value, tokenRole(value), x, w, area);
  return { ...beside(value, ROLE.tokens, x, w, area), notation: token.notation, align: "center" };
};

/**
 * A stack of the approved sheets (Intro-final): ones under ones `ones` left of the right end of the question, the two numbers
 * with their letters `top` and `bottom` above the top of the answer box, the sign at the left of the lower number, set in by
 * `signInset`, and the rule under it all, `rule` above the box. The question ends at the foot of the rule.
 */
export const STACK = { top: 38, bottom: 11.75, rule: 6, digitH: 24, ones: 14.6, signInset: 6 };

function columnPrint(face: ColumnFace, question: Rect): Print[] {
  const { top, sign, bottom: low } = face;
  const [topTrailing, bottomTrailing] = columnTrailingPlaces(face);
  const boxTop = bottom(question) - LINE.height + STACK.rule;
  const ones = right(question) - STACK.ones;
  const size = TYPE_ROLES[ROLE.stack].size;
  const cellTop = (baseline: number) => baseline - 0.355 * size - STACK.digitH / 2;
  const row = (digits: string, baseline: number, trailing: number) => [...digits].map((digit, i) =>
    text(digit, ROLE.stack, ones - (digits.length + trailing - i - 0.5) * STACK_DIGIT_PITCH, cellTop(baseline), STACK_DIGIT_PITCH, STACK.digitH));
  const lower = boxTop - STACK.bottom;
  return [
    ...row(top, boxTop - STACK.top, topTrailing),
    { ...text(sign, ROLE.stack, question.x + columnSignInset(face, STACK.signInset), cellTop(lower), STACK_DIGIT_PITCH, STACK.digitH), align: "left" },
    ...row(low, lower, bottomTrailing),
    line(question.x, boxTop - STACK.rule, question.w),
  ];
}

/** The number inside starts at the left end of its area, below its reach; the bar is over the sign and the whole area. */
function bracketPrint({ above, outside, inside }: BracketFace, areas: ReadonlyMap<string, Area>, divisionReview: boolean, mono = false): Print[] {
  const row = above.map((t) => ("blank" in t ? areas.get(t.blank) : undefined));
  const [first] = row;
  if (!first) return [];
  const { answer, reach } = first;
  const bar = bottom(reach);
  const digits = bar + LINE.height + LINE.gap;
  const divisorWidth = divisionReview ? DIVISION_REVIEW.divisorWidth : BRACKET.outside;
  const digitWidth = divisionReview ? answer.w / inside.length : CELL.w;
  const texts = above.flatMap((t, i): Print[] => {
    const [left, next] = [row[i - 1], row[i + 1]];
    return !("blank" in t) && left && next ? [tokenBeside(t, right(left.reach), next.reach.x - right(left.reach), answer)] : [];
  });
  return [
    ...texts,
    text(outside, mono ? ROLE.tokens : ROLE.bracketNumber, answer.x - BRACKET.sign - divisorWidth, digits, divisorWidth, CELL.h),
    text(BRACKET_SIGN, mono ? ROLE.tokens : ROLE.bracketSign, answer.x - BRACKET.sign, bar + LINE.height, BRACKET.sign, LINE.gap + CELL.h),
    ...[...inside].map((digit, i) => text(digit, mono ? ROLE.tokens : ROLE.bracketNumber, answer.x + i * digitWidth, digits, digitWidth, CELL.h)),
    line(answer.x - BRACKET.sign, bar, BRACKET.sign + answer.w),
  ];
}

/**
 * The tokens stand side by side, an area with its reach, and the texts before the first area may stand a little before it.
 * Every second token is a sign and the others are numbers: the signs have one width, and so do the numbers.
 */
function equationPrint(tokens: readonly FaceToken[], areas: ReadonlyMap<string, Area>, question: Region, room: EquationRoom): Print[] {
  const printed = question.ink.filter((i) => i.kind === "text" || i.kind === "math");
  const isText = tokens.map((t) => !("blank" in t));
  const widths = [0, 1].map((odd) => Math.max(...tokens.flatMap((_, i) => (isText[i] && i % 2 === odd ? [printed[isText.slice(0, i).filter(Boolean).length]?.rect.w ?? 0] : [0]))));
  const areaOf = (t: FaceToken) => ("blank" in t ? areas.get(t.blank) : undefined);
  const widthOf = (t: FaceToken, i: number) => areaOf(t)?.reach.w ?? widths[i % 2];
  const at = tokens.findIndex((t) => areaOf(t) !== undefined);
  const anchor = at < 0 ? undefined : areaOf(tokens[at]);
  if (!anchor) return [];
  const before = printed[isText.slice(0, at).filter(Boolean).length - 1];
  const space = before ? anchor.reach.x - right(before.rect) : 0;
  const gap = space >= 0 && space <= PRINT_RULES.equationGap + EPSILON ? space : 0;
  const widthFrom = (from: number, to: number) => tokens.slice(from, to).reduce((sum, t, i) => sum + widthOf(t, from + i), 0);
  const beforeAnswer = room.opticalGap && before?.kind === "text" && before.text === "=";
  if (beforeAnswer) widths[(at - 1) % 2] = worksheetMathWidth("=");
  const rightEdge = beforeAnswer ? anchor.answer.x - worksheetAnswerGap("=") : anchor.reach.x - gap;
  const leftOf = (i: number) => (i < at ? rightEdge - widthFrom(i, at) : anchor.reach.x + widthFrom(at, i));
  return tokens.flatMap((t, i): Print[] => {
    if ("blank" in t) return [];
    const print = tokenBeside(t, leftOf(i), widths[i % 2], anchor.answer);
    if (!("notation" in t)) return beforeAnswer && i === at - 1 ? [{ ...print, align: "left" }] : [print];
    const { height: h, align } = room;
    return [{ ...print, rect: { ...print.rect, y: middle(anchor.answer) - h / 2, h }, align }];
  });
}

/** A whole space of the line of a practice fact: the advance of a digit of the tokens. */
const SPACE = 0.6 * TYPE_ROLES[ROLE.tokens].size + TYPE_ROLES[ROLE.tokens].tracking;

/**
 * A practice fact in one line (layout/text-run.ts): its texts stand left-aligned one after the other from the left end of
 * the question, where the first text cell of its place starts. Each character is as wide as a digit of the tokens, with one
 * space between each two texts. The space is a whole digit wide, or narrower but at least half of that when the line with
 * whole spaces would come within the equation gap of the reach of its area. The line ends before that reach. A line has
 * no notation.
 */
function linePrint(tokens: readonly FaceToken[], areas: ReadonlyMap<string, Area>, question: Region): Print[] {
  const printed = question.ink.filter((i) => i.kind === "text" || i.kind === "math");
  const anchor = tokens.flatMap((t) => ("blank" in t ? [areas.get(t.blank)] : [])).find((a) => a !== undefined);
  const texts = tokens.flatMap((t) => ("text" in t ? [t.text] : []));
  const [first, second] = printed;
  if (!anchor || !first || texts.length !== tokens.filter((t) => !("blank" in t)).length) return [];
  const advance = (value: string) => [...value].length * SPACE;
  const width = texts.slice(0, -1).reduce((sum, value) => sum + advance(value), 0) + roleTextWidth(texts[texts.length - 1], tokenRole(texts[texts.length - 1]));
  const start = question.rect.x;
  if (isFittedInlineFact(question.ink)) {
    // The rail is fitted across multiple questions. Validate each face token, its baseline and its role within its cell.
    return texts.map((value, index) => {
      const role = tokenRole(value);
      const naturalWidth = roleTextWidth(value, role);
      const cell = printed[index]?.rect;
      const operand = index === 0 || index === 2;
      return beside(value, role, cell?.x ?? start, operand ? Math.max(cell?.w ?? 0, naturalWidth) : naturalWidth,
        anchor.answer, operand ? "right" : "left");
    });
  }
  const room = anchor.reach.x - start;
  const found = second ? second.rect.x - start - advance(texts[0]) : SPACE;
  const narrow = width + (texts.length - 1) * SPACE > room - PRINT_RULES.equationGap;
  const space = found >= SPACE / 2 - EPSILON && found < SPACE - EPSILON && narrow && width + (texts.length - 1) * found <= room ? found : SPACE;
  let x = start;
  return texts.map((value) => {
    const print = beside(value, tokenRole(value), x, roleTextWidth(value, tokenRole(value)), anchor.answer, "left");
    x += advance(value) + space;
    return print;
  });
}

/** The terms go down the page in the places of areas. A sequence below another one has a line at its top. */
function sequencePrint(tokens: readonly FaceToken[], areas: ReadonlyMap<string, Area>, question: Rect, isBelow: boolean): Print[] {
  const at = tokens.findIndex((t) => "blank" in t && areas.has(t.blank));
  const token = tokens.at(at);
  const anchor = at >= 0 && token && "blank" in token ? areas.get(token.blank) : undefined;
  if (!anchor) return [];
  const { answer, reach } = anchor;
  const terms = tokens.flatMap((t, i): Print[] => ("blank" in t ? [] : [tokenBeside(t, answer.x, answer.w, { ...answer, y: answer.y + (i - at) * reach.h })]));
  return isBelow ? [...terms, line(reach.x, question.y, reach.w)] : terms;
}

/**
 * The prompt stands across the question, directly above the reach of the first area. Each label stands in the line of its
 * area, from the left end of the question to the reach. A question below another one has a line at its top.
 */
function fieldsPrint({ prompt, rows }: FieldsFace, areas: ReadonlyMap<string, Area>, question: Rect, isBelow: boolean): Print[] {
  const first = areas.get(rows[0]?.blank ?? "");
  if (!first) return [];
  const labels = rows.flatMap(({ label, blank }): Print[] => {
    const area = areas.get(blank);
    return area ? [beside(label, ROLE.fieldsLabel, question.x, area.reach.x - question.x, area.answer, "right")] : [];
  });
  return [...(isBelow ? [line(question.x, question.y, question.w)] : []), text(prompt, ROLE.fieldsPrompt, question.x, first.reach.y - TEXT_HEIGHT, question.w, TEXT_HEIGHT, "left"), ...labels];
}

const FIGURE = PRINT_RULES.figure;

/**
 * A bar model stands above its answer area, from the left end of the question: the bars share the width of the frame, each
 * outlined with its part in the middle and away from its border. The bracket of the total is below them: a tick at each end
 * and a line between. In the line of the area: the label of the total under the middle of the bars, then the prompt at the
 * right, up to the reach.
 */
function figurePrint({ figure: { parts, totalLabel }, prompt, blank }: FigureFace, areas: ReadonlyMap<string, Area>, question: Rect): Print[] {
  const area = areas.get(blank);
  if (!area || parts.length === 0) return [];
  const { answer, reach } = area;
  const tickTop = answer.y - FIGURE.gap - FIGURE.tick;
  const barTop = tickTop - FIGURE.gap - FIGURE.bar;
  const [left, width] = [question.x, FIGURE.width / parts.length];
  const bars = parts.flatMap((part, i): Print[] => {
    const x = left + i * width;
    return [{ text: null, rect: { x, y: barTop, w: width, h: FIGURE.bar }, outline: FIGURE.outline }, text(part, ROLE.figure, x + FIGURE.inset, barTop + (FIGURE.bar - TEXT_HEIGHT) / 2, width - 2 * FIGURE.inset, TEXT_HEIGHT, "center")];
  });
  const labelLeft = left + (FIGURE.width - FIGURE.totalLabel) / 2;
  return [
    ...bars,
    filled({ x: left, y: tickTop, w: LINE.height, h: FIGURE.tick }),
    filled({ x: left + FIGURE.width - LINE.height, y: tickTop, w: LINE.height, h: FIGURE.tick }),
    line(left, tickTop + FIGURE.tick - LINE.height, FIGURE.width),
    beside(totalLabel, ROLE.figure, labelLeft, FIGURE.totalLabel, answer, "center"),
    beside(prompt, ROLE.figure, labelLeft + FIGURE.totalLabel, reach.x - labelLeft - FIGURE.totalLabel, answer, "right"),
  ];
}

const STORY = PRINT_RULES.story;

/**
 * The flow text across the top of the question, and the unit `unit.gap` right of the answer box, `unit.drop` below its
 * middle (Word-final), whatever its length: a wide unit moves the box left (story-unit.ts).
 */
function storyPrint({ tokens, unit, blank }: StoryFace, areas: ReadonlyMap<string, Area>, question: Rect, room: EquationRoom): Print[] {
  const area = areas.get(blank);
  if (!area) return [];
  const { answer } = area;
  const unitPrint = (value: string): Print => {
    return { text: value, role: ROLE.unit, rect: storyUnitRect(question, answer, room.fractionStory === true), align: "left" };
  };
  const top = question.y + STORY.top;
  const height = room.measuredStory
    ? Math.min(STORY.flow.h, COMPACT_STORY_FLOW + Math.max(0, answer.y - top - STORY.answer.top))
    : room.compactStory ? COMPACT_STORY_FLOW : STORY.flow.h;
  return [
    { text: null, role: ROLE.story, rect: { x: question.x, y: top, w: question.w, h: height }, flow: tokens },
    ...(unit === undefined ? [] : [unitPrint(unit)]),
  ];
}

function facePrint(face: Face, question: Region, areas: ReadonlyMap<string, Area>, isBelow: boolean, room: EquationRoom): Print[] {
  if (face.kind === "story") return storyPrint(face, areas, question.rect, room);
  if (face.kind === "column") return columnPrint(face, question.rect);
  if (face.kind === "fields") return fieldsPrint(face, areas, question.rect, isBelow);
  if (face.kind === "bracket") return bracketPrint(face, areas, room.divisionReview === true, room.monoBracket);
  if (face.kind === "figure") return figurePrint(face, areas, question.rect);
  if (face.kind === "equation" && room.guidedCells) {
    const cells = room.guidedCells;
    return face.tokens.flatMap((token, i): Print[] => {
      const cell = cells[i];
      if ("blank" in token || !cell?.text) return [];
      const value = faceTokenText(token);
      const print: Print = { text: value, rect: cell.text, align: cell.align ?? "center" };
      return ["notation" in token ? { ...print, role: ROLE.tokens, notation: token.notation } : { ...print, role: tokenRole(value) }];
    });
  }
  if (face.kind === "equation") return room.line ? linePrint(face.tokens, areas, question) : equationPrint(face.tokens, areas, question, room);
  return sequencePrint(face.tokens, areas, question.rect, isBelow);
}

const sameTokens = (a: readonly FlowToken[], b: readonly FlowToken[]): boolean => JSON.stringify(a.map((t) => [t.kind, t.pieces])) === JSON.stringify(b.map((t) => [t.kind, t.pieces]));
const isFlow = (wanted: readonly FlowToken[], role: TypeRoleName | undefined, ink: Ink): boolean => ink.kind === "flow" && ink.role === role && sameTokens(wanted, ink.tokens);

const isPrint = ({ text: wanted, role, rect, align, outline, flow, notation }: Print, ink: Ink): boolean => {
  if (!(near(ink.rect.x, rect.x) && near(ink.rect.y, rect.y) && near(ink.rect.w, rect.w) && near(ink.rect.h, rect.h))) return false;
  if (flow) return isFlow(flow, role, ink);
  if (notation) return ink.kind === "math" && ink.role === role && ink.align === align && canonicalJson(ink.notation) === canonicalJson(notation);
  const isLine = outline === undefined ? ink.kind === "fill" : ink.kind === "outline" && near(ink.width, outline);
  return wanted === null ? isLine : ink.kind === "text" && ink.text === wanted && ink.role === role && (align === undefined || ink.align === align);
};
const round = (n: number) => Math.round(n * 100) / 100;

/** What a question does not print of its face, and what it prints more. `areas` are its answer areas by their parts. */
export function printProblems(face: Face, question: Region, areas: ReadonlyMap<string, Area>, isBelow: boolean, room: EquationRoom): string[] {
  const left = [...question.ink];
  const missing = facePrint(face, question, areas, isBelow, room).flatMap((wanted) => {
    const found = left.findIndex((ink) => isPrint(wanted, ink));
    if (found >= 0) left.splice(found, 1);
    const { x, y, w, h } = wanted.rect;
    const what = wanted.flow ? "its flow text" : wanted.text !== null ? `"${wanted.text}"` : wanted.outline === undefined ? "a line" : "an outline";
    return found >= 0 ? [] : [`must print ${what} at (${[x, y].map(round).join(", ")}, ${round(w)} by ${round(h)})`];
  });
  return [...missing, ...left.map((ink) => `prints ${ink.kind === "text" ? `"${ink.text}"` : ink.kind === "math" ? `notation "${notationText(ink.notation)}"` : ink.kind === "flow" ? "flow text" : ink.kind === "outline" ? "an outline" : "a line"} that its face does not have there`)];
}
