import { notationText, type Notation } from "./notation";
import { rect, type Rect } from "./page-geometry";
import type { TypeRoleName } from "./type-roles";

export type { Notation } from "./notation";
export { pagePixels, type Rect } from "./page-geometry";

export const ENGINE_VERSION = "2.0.0-s32";

export type Side = "front" | "back";

export const ANSWER_KINDS = ["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "place-name", "signed-number", "simplified-expression", "solution-pair", "solution-kind", "quadratic-solutions", "complex-number", "linear-inequality", "radical", "simplest-radical", "square-and-roots"] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

export const LEVEL_9_PART_KINDS = [
  "proof-expression", "proof-equation", "proof-reason", "root-value", "finished-root", "quadratic-root-set", "finished-quadratic-root-set",
  "exact-range", "yes-no", "vertex-equation", "line-equation", "ordered-coordinates", "whole-number-set",
] as const;
export type AnswerPartKind = AnswerKind | (typeof LEVEL_9_PART_KINDS)[number];
export const AREA_PROOF_TEMPLATE = "mixed-area-proof-1x2";
export const PROOF_SHAPE = "geometry.area-proof";
export const ORDERED_ROOTS_SHAPE = "root.order-mixed";
const MIXED_ANSWER_PROFILES = ["proof-steps", "ordered-roots", "inequality-check", "line-responses", "parabola-details", "geometry-worksheet"] as const;
type MixedAnswerProfile = (typeof MIXED_ANSWER_PROFILES)[number];
export type AnswerProfile = AnswerPartKind | MixedAnswerProfile;
export const isMixedAnswerProfile = (value: unknown): value is MixedAnswerProfile => (MIXED_ANSWER_PROFILES as readonly unknown[]).includes(value);

export interface ChoiceOption { id: string; label: string }
export interface AnswerPart {
  name: string; kind: AnswerPartKind; value: string; unit?: string;
  options?: readonly ChoiceOption[];
  fractionQuantity?: true;
  decimalEquivalent?: true;
  decimalQuantity?: true;
  quantityFormat?: "exact-range" | "whole-number-set" | "affine-rule" | "finished-root" | "ordered-coordinates" | "compared-quantity" | "collected-polynomial";
}
export interface Answer { parts: AnswerPart[] }

const partValue = (part: AnswerPart): string => part.kind === "quantity" ? `${part.value} ${part.unit ?? ""}`
  : part.kind === "proof-reason" ? part.options?.find(option => option.id === part.value)?.label ?? part.value :
    part.kind === "square-and-roots" ? part.value.replace(/, ±(\d+)$/, ", -$1, $1") : part.value;
export const answerLine = ({ parts }: Answer): string => parts.map((p, i) => (i === 0 ? partValue(p) : p.name === "remainder" ? ` R${p.value}` : `, ${partValue(p)}`)).join("");

export { exactAmount, exactNumber, greatestCommonDivisor, writtenFraction, type WrittenFraction } from "./written-numbers";

export const FACE_KINDS = ["column", "equation", "sequence", "bracket", "fields", "figure", "story"] as const;
export interface ColumnFace { kind: "column"; top: string; sign: string; bottom: string }
export type FaceToken = { text: string } | { notation: Notation } | { blank: string };

export const faceTokenText = (token: Exclude<FaceToken, { blank: string }>): string =>
  "notation" in token ? notationText(token.notation) : token.text;
export interface EquationFace {
  kind: "equation";
  tokens: FaceToken[];
  numberLine?: { min: number; max: number };
}
export interface SequenceFace { kind: "sequence"; tokens: FaceToken[] }
export interface BracketFace { kind: "bracket"; above: FaceToken[]; outside: string; inside: string; workLines: number }
export const BRACKET_SIGN = ")";
export interface FieldsFace {
  kind: "fields"; prompt: string; rows: { label: string; blank: string }[];
  systemGuide?: readonly (readonly string[])[];
  mathPrompt?: FlowToken[];
  graphing?: boolean;
  labelledDiagram?: boolean;
  lineReading?: readonly [readonly [number, number], readonly [number, number]];
}
export interface BarModelFigure { kind: "bar-model"; parts: string[]; totalLabel: string }
export type FigureData = BarModelFigure;
export interface FigureFace { kind: "figure"; figure: FigureData; prompt: string; blank: string }
export interface StoryFace { kind: "story"; tokens: FlowToken[]; unit?: string; blank: string }
export type Face = ColumnFace | EquationFace | SequenceFace | BracketFace | FieldsFace | FigureFace | StoryFace;

export const STEP_MARKS = ["write", "carry", "cross-out", "borrow", "quotient", "product", "rest", "bring-down"] as const;
export type StepMark =
  | { mark: "write" | "carry"; place: number; digit: string }
  | { mark: "cross-out" | "borrow"; row: "top"; place: number; digit: string }
  | { mark: "quotient" | "product" | "rest" | "bring-down"; row: number; place: number; digit: string };

export interface Step { text: string; marks: StepMark[] }

export interface BookItem {
  id: string;
  sheetId: string;
  side: Side;
  rowId: string;
  number: number;
  shape: string;
  shapeVersion: number;
  question: unknown;
  face: Face;
  answer: Answer;
  steps: Step[];
  difficulty: number;
}

export const REGION_ROLES = ["heading", "instruction", "footer", "qr", "scan-mark", "slot", "label", "question", "answer", "reach", "work", "capture", "graph", "example", "note", "carry"] as const;
export type RegionRole = (typeof REGION_ROLES)[number];

export interface FlowToken { kind: "word" | "math"; pieces: string[]; notation?: Notation; role?: TypeRoleName; displayPieces?: string[]; displayNotation?: Notation; displayRole?: TypeRoleName }
export const wordToken = (word: string): FlowToken => ({ kind: "word", pieces: word.split(/(?<=-)/) });
export const mathToken = (math: string): FlowToken => ({ kind: "math", pieces: [math] });
export const notationToken = (notation: Notation): FlowToken => ({ kind: "math", pieces: [notationText(notation)], notation });
export const tokenText = ({ pieces }: FlowToken): string => pieces.join("");

export type Ink =
  | { kind: "fill"; rect: Rect; color: string; radius?: number }
  | { kind: "outline"; rect: Rect; color: string; width: number; radius?: number; dash?: readonly [number, number] }
  | { kind: "text"; rect: Rect; role: TypeRoleName; text: string; displayText?: string; displayNotation?: Notation; displayLines?: readonly string[]; displayInset?: number; displayRole?: TypeRoleName; displayAlign?: "left" | "center" | "right"; align: "left" | "center" | "right" }
  | { kind: "flow"; rect: Rect; role: TypeRoleName; tokens: FlowToken[]; middle?: true; mathLineEdges?: { rise: number; fall: number }; keepWithPrevious?: number[] }
  | { kind: "math"; rect: Rect; role: TypeRoleName; notation: Notation; displayInset?: number; displayAlign?: "left"; align: "left" | "center" | "right" };

export interface Region {
  id: string;
  role: RegionRole;
  rect: Rect;
  item: string | null;
  part: string | null;
  response?: "choice";
  ink: Ink[];
}

export const partRegionName = (role: RegionRole, number: number, part: string | null): string => `${role}-${number}${part === null || part === "answer" ? "" : `-${part}`}`;

export interface PageModel {
  printSymbols?: true;
  id: string;
  sheetId: string;
  attempt: number;
  side: Side;
  page: number;
  levelName: string;
  topicCode: string;
  topicTitle: string;
  instruction: string;
  template: string;
  rowFit?: "balanced";
  leftAnchored?: true;
  measuredExampleRowTop?: number;
  size: { w: number; h: number };
  qr: string;
  regions: Region[];
  captures: Capture[];
}

export const CAPTURE_KINDS = ["time-log"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
export interface CaptureField { name: string; rect: Rect; reach: Rect }
export interface Capture { id: string; kind: CaptureKind; rect: Rect; fields: CaptureField[] }

export interface Position { id: string; sheet: number; rect: Rect }

export interface DrawnText {
  sheet: number;
  x: number;
  y: number;
  text: string;
  font: string;
  size: number;
  weight: number;
  tracking: number;
  start: { x: number; y: number };
  end: { x: number; y: number };
  natural: { w: number; capitals: number; above: number; below: number };
  flow: { space: number; rise: number; fall: number } | null;
  notation?: Notation;
}

export const IMAGE_PIXELS_PER_INCH = 150;

export const PAPER = { w: 612, h: 792 } as const;
export const PRINT_RULES = {
  spineZone: 112,
  outerMargin: 30,
  content: { outer: 58, top: 34.5 },
  qrMin: 43.2,
  qrModuleMin: 1.2,
  reach: { left: 7.5, right: 18, top: 9.6, bottom: 9.6, stackTop: 4.5 },
  answer: { perCharacter: 14.4, extra: 14.4, minWidth: 72, minHeight: 40, outline: 1, radius: 3 },
  workLine: 18,
  stackWork: { w: 38, h: 120, besideQr: 24 },
  storyWork: { w: 220, h: 88 },
  cell: { w: 24, h: 28 },
  textHeight: 28,
  line: { height: 1, gap: 2 },
  equationGap: 2,
  bracket: { outside: 28, sign: 12 },
  frame: {
    gap: 8,
    heading: { top: 34.5, h: 22.5, baseline: 51, text: 20, title: { from: 35.25, gap: 8.25 } },
    instruction: { top: 63.5, h: 18 },
    footer: { top: 727.7, h: 15, w: 200 },
    qr: { size: 57.6, middle: { outer: 20, y: 732.75 } },
  },
  label: { w: 29.6 },
  figure: { width: 288, bar: 36, inset: 4, outline: 1, tick: 10, gap: 4, totalLabel: 40 },
  story: { top: 2, flow: { h: 91.9, lines: 5 }, label: 15, answer: { x: 282, top: 101.57, w: 83, h: 51, reach: 8, above: 9 }, unit: { gap: 9, drop: 2.5 }, gap: 6 },
  timeLog: {
    w: 176,
    rule: { y: 55.5, h: 1 },
    field: { w: 56, top: 38, h: 17.5 },
    reach: 2,
    text: { h: 12, size: 9.5 },
    fields: ["start", "finish"],
    texts: [{ text: "Time", at: 0, w: 23 }, { text: ":", at: 53.6, w: 9 }, { text: "to", at: 96.4, w: 12 }, { text: ":", at: 133.9, w: 9 }],
  },
  note: {
    h: 39, pad: 9.75, radius: 4.5, after: 28.25, shift: 14, lead: "Note:",
    pair: { h: 120.75, words: 16.5, caption: 36.75, top: 61.5, bottom: 81.75, rule: 87.75, result: 109.5, w: 60, sign: 4.5, ones: 7.2, between: 52.5 },
  },
  example: {
    bottomReserve: 4,
    top: 96, h: 130, radius: 2.25, outline: 1,
    caption: { text: "Solution", x: 16.25, baseline: 17.25 },
    step: { label: 35, top: 75, bottom: 96.75, rule: 100.5, result: 123, arrow: 90, left: 15, gap: 12, sign: 2, ones: 7.9, w: 54 },
    carry: { top: 38.25, w: 22.5, h: 18, outline: 1, dash: [4.5, 2.25] },
    lines: { gap: 17.75, first: 61.5, pitch: 21, lead: 12, wrap: 15.75, last: 8 },
    line: { question: 54, first: 82 },
  },
  carry: { size: 18, above: 45, outline: 1, gap: 7.5, label: "← carry", dash: [4.5, 2.25] },
  maxAnswerColumns: 2,
  maxInstructionCharacters: 80,
  maxTitleCharacters: 44,
} as const;

export const ROUND_CORNERS: Readonly<Partial<Record<RegionRole, number>>> = { note: PRINT_RULES.note.radius, example: PRINT_RULES.example.radius, answer: PRINT_RULES.answer.radius };

export const contentLeft = (side: Side): number => (side === "front" ? PRINT_RULES.spineZone : PRINT_RULES.content.outer);
export const CONTENT_WIDTH = PAPER.w - PRINT_RULES.spineZone - PRINT_RULES.content.outer;

export const OPEN_TEMPLATE_SUFFIX = "-open";
export const isOpenTemplate = (id: string): boolean => id.endsWith(OPEN_TEMPLATE_SUFFIX);
export const EXAMPLE_TEMPLATE_PREFIX = "example-";
export const isExampleTemplate = (id: string): boolean => id.startsWith(EXAMPLE_TEMPLATE_PREFIX);
export function templateFamily(id: string): string {
  const boxed = isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id;
  return (isExampleTemplate(boxed) ? boxed.slice(EXAMPLE_TEMPLATE_PREFIX.length) : boxed).replace(/-\d+x\d+(?:-wide-answer)?/, "");
}

export const supplementalPreviewId = (ownerId: string, faceId: string): string => `${ownerId}.supplemental.${faceId}`;

export const DIVISION_REVIEW = {
  template: "division-review-2x3", gap: 4, quotient: { w: 78, h: 48 }, remainder: { w: 42, h: 34 }, workLines: 3,
} as const;

export const MIXED_DIVISION_TEMPLATE = "book-mixed-division-4-4";
export const MIXED_REVIEW_TEMPLATES = {
  "book-mixed-division-6-4": { inline: 6, bracket: 4 },
  "book-mixed-division-10-2": { inline: 10, bracket: 2 },
} as const;
export const isMixedReview = (id: string): id is keyof typeof MIXED_REVIEW_TEMPLATES => Object.hasOwn(MIXED_REVIEW_TEMPLATES, id);
export const isMixedBookDivision = (id: string): boolean => id === MIXED_DIVISION_TEMPLATE || isMixedReview(id);
export const MIXED_DIVISION_REACH = { top: 7, bottom: 6.5 } as const;
export const pairedDivisionTemplate = (id: string): boolean => id === DIVISION_REVIEW.template || isMixedBookDivision(id);

export const PRACTICE_FACTS = { templates: ["facts-2x8", "example-facts-2x6"], label: 6 } as const;
export const WORKED_POLYNOMIALS = "worked-polynomials-1x4";
export const WORKED_LINEAR_EQUATIONS = "worked-linear-equations-1x4";
export const WORKED_STORY_PAIRS = "worked-story-pairs-1x2";
export const SYSTEM_VARIABLE_PAIRS: readonly string[] = ["xy", "ab", "mn", "pq"];
export const WORKED_SYSTEMS = "worked-systems-1x2";
export const SYSTEM_REVIEW = "worked-systems-1x3";
export const SYSTEM_EXAMPLE = "example-worked-systems-1x2";
export const isSystemTemplate = (id: string): boolean => id === WORKED_SYSTEMS || id === SYSTEM_REVIEW || id === SYSTEM_EXAMPLE;
export const FACTORING_GUIDE_TEMPLATE = "worked-factoring-guides-1x4";
export const FACTORING_GUIDE_EXAMPLE = "example-worked-factoring-guides-1x3";
export const isFactoringGuide = (id: string): boolean => id === FACTORING_GUIDE_TEMPLATE || id === FACTORING_GUIDE_EXAMPLE;
export const isStoryPairTemplate = (id: string): boolean => id === WORKED_STORY_PAIRS || isFactoringGuide(id);
export const ALGEBRA_BRACKETS_TEMPLATE = "algebra-brackets-1x4";
export const POLYNOMIAL_EXAMPLE = "example-worked-polynomials-1x3";
export const LINEAR_EQUATION_EXAMPLE = "example-worked-linear-equations-1x3";
export const isWorkedPolynomial = (id: string): boolean => id === WORKED_POLYNOMIALS || id === POLYNOMIAL_EXAMPLE || id === ALGEBRA_BRACKETS_TEMPLATE;
export const isWorkedLinearEquation = (id: string): boolean => id === WORKED_LINEAR_EQUATIONS || id === LINEAR_EQUATION_EXAMPLE;
export const FULL_WIDTH_MATH = "full-width-math-6";
export const WORKING_MATH = "working-math-6";
export const WORKING_MIXED = "working-mixed-6";
export const EXAMPLE_WORKING_MATH = "example-book-working-math-6";
export const EXAMPLE_WORKING_STORIES = "example-book-stories-1x3";
export const isWorkingMath = (id: string): boolean => id === WORKING_MATH || id === EXAMPLE_WORKING_MATH;
export const FULL_WIDTH_WIDE_ANSWER = "full-width-math-6-wide-answer";
export const isFullWidthMath = (id: string): boolean => id === FULL_WIDTH_MATH || id === FULL_WIDTH_WIDE_ANSWER;
export const FULL_WIDTH_MATH_PROMPT_HEIGHT = Math.ceil(PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom);

export const MIXED_REWRITE_TEMPLATE = "fraction-rewrite-review-2-plus-4";
export const isBookMathLine = (id: string): boolean =>
  id === "book-facts-2x8" || id === "book-lcm-1x8" || id === "example-book-facts-2x8" || id === "example-book-lcm-1x8"
  || id === MIXED_REWRITE_TEMPLATE || id === "facts-2x10-wide-answer" || isWorkingMath(id);

export const isPracticeFacts = (id: string): boolean => (PRACTICE_FACTS.templates as readonly string[]).includes(isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id);
export const labelInset = (id: string): number => (isPracticeFacts(id) ? PRACTICE_FACTS.label : 0);

export const V2_SCAN_LAYOUT_VERSION = 2;
export const V3_SCAN_LAYOUT_VERSION = 3;
export const SCAN_LAYOUT_VERSIONS = [V2_SCAN_LAYOUT_VERSION, V3_SCAN_LAYOUT_VERSION] as const;
export type ScanLayoutVersion = (typeof SCAN_LAYOUT_VERSIONS)[number];
export const SCAN_LAYOUT_VERSION: ScanLayoutVersion = V3_SCAN_LAYOUT_VERSION;
export const SCAN_QR_QUIET_MODULES = 4;

export interface TimeLogField { name: string; box: Rect; reach: Rect }
export interface TimeLogPlace { rect: Rect; fields: TimeLogField[] }

const V2_PRINT = {
  spineZone: 90, outerMargin: 36, gap: 8, mark: { size: 13.5, line: 2 }, qr: 57.6,
  timeLog: { top: 700, h: 36, label: { w: 40 }, box: { w: 72, h: 26 }, reach: 5, labelGap: 2, gap: 8, fields: ["start", "finish"], labels: ["Start", "Finish"] },
} as const;

function v2TimeLogAt(left: number) {
  const log = V2_PRINT.timeLog;
  const reach = { w: log.box.w + 2 * log.reach, h: log.box.h + 2 * log.reach };
  const pitch = log.label.w + log.labelGap + reach.w + log.gap;
  const fields = log.fields.map((name, i) => {
    const x = left + i * pitch;
    const around = rect(x + log.label.w + log.labelGap, log.top + (log.h - reach.h) / 2, reach.w, reach.h);
    return {
      name, label: log.labels[i], labelRect: rect(x, around.y + log.reach, log.label.w, log.box.h),
      box: rect(around.x + log.reach, around.y + log.reach, log.box.w, log.box.h), reach: around,
    };
  });
  return { rect: rect(left, log.top, log.fields.length * pitch - log.gap, log.h), fields };
}

function v2ScanLayout(side: Side) {
  const left = side === "front" ? V2_PRINT.spineZone : V2_PRINT.outerMargin;
  const right = PAPER.w - (side === "front" ? V2_PRINT.outerMargin : V2_PRINT.spineZone);
  const top = V2_PRINT.outerMargin, bottom = PAPER.h - top;
  const { gap, mark, qr: size } = V2_PRINT;
  return {
    paper: PAPER,
    content: { x: left, y: top, w: right - left, h: bottom - top },
    qr: { x: side === "front" ? right - mark.size - gap - size : left + mark.size + gap, y: bottom - size, w: size, h: size },
    marks: [
      { x: left, y: top, w: mark.size, h: mark.size },
      { x: right - mark.size, y: top, w: mark.size, h: mark.size },
      { x: right - mark.size, y: bottom - mark.size, w: mark.size, h: mark.size },
      { x: left, y: bottom - mark.size, w: mark.size, h: mark.size },
    ] as Rect[],
    markStroke: mark.line as number,
    timeLog: side === "front" ? v2TimeLogAt(left + mark.size + gap) : null,
    anchors: [] as ScanAnchorCorner[],
  };
}

function v3TimeLogAt(right: number) {
  const log = PRINT_RULES.timeLog;
  const left = right - log.w;
  const { baseline } = PRINT_RULES.frame.heading;
  const fields = log.fields.map((name, i) => {
    const middle = left + log.texts[1 + 2 * i].at;
    const box = rect(middle - log.field.w / 2, log.field.top, log.field.w, log.field.h);
    return { name, box, reach: rect(box.x - log.reach, box.y - log.reach, box.w + 2 * log.reach, box.h + 2 * log.reach) };
  });
  return {
    rect: rect(left, log.field.top - log.reach, log.w, Math.max(log.rule.y + log.rule.h, log.field.top + log.field.h + log.reach) - (log.field.top - log.reach)),
    fields,
    rule: rect(left, log.rule.y, log.w, log.rule.h),
    texts: log.texts.map(({ text, at, w }, i) => ({ text, align: i === 0 ? "left" as const : "center" as const, rect: rect(i === 0 ? left + at : left + at - w / 2, baseline - 0.355 * log.text.size - log.text.h / 2, w, log.text.h) })),
  };
}

export interface ScanAnchorCorner { corner: "top-left" | "top-right" | "bottom-left" | "bottom-right"; zones: Rect[] }

function v3Anchors(side: Side, left: number, right: number, timeLog: TimeLogPlace & { rule: Rect } | null): ScanAnchorCorner[] {
  const { heading, instruction, footer } = PRINT_RULES.frame;
  const part = CONTENT_WIDTH * 0.4;
  const band = (y: number, h: number, atLeft: boolean) => rect(atLeft ? left : right - part, y, part, h);
  const questions = (atTop: boolean, atLeft: boolean) => band(atTop ? instruction.top + instruction.h : footer.top - 150, 150, atLeft);
  const page = rect(side === "front" ? left : right - footer.w, footer.top, footer.w, footer.h);
  const top = (atLeft: boolean) => [band(heading.top, heading.h, atLeft), band(instruction.top, instruction.h, atLeft), questions(true, atLeft)];
  return [
    { corner: "top-left", zones: top(true) },
    { corner: "top-right", zones: [...(timeLog ? [rect(timeLog.rule.x, timeLog.rect.y, timeLog.rule.w, timeLog.rule.y + timeLog.rule.h - timeLog.rect.y)] : []), ...top(false)] },
    { corner: side === "front" ? "bottom-left" : "bottom-right", zones: [page, questions(false, side === "front")] },
  ];
}

function v3ScanLayout(side: Side) {
  const left = contentLeft(side), right = left + CONTENT_WIDTH;
  const { top } = PRINT_RULES.content;
  const { size, middle } = PRINT_RULES.frame.qr;
  const qr = rect((side === "front" ? right - middle.outer : left + middle.outer) - size / 2, middle.y - size / 2, size, size);
  const x = Math.min(left, qr.x), w = Math.max(right, qr.x + qr.w) - x;
  const timeLog = side === "front" ? v3TimeLogAt(right) : null;
  return {
    paper: PAPER,
    content: rect(x, top, w, qr.y + qr.h - top),
    qr,
    marks: [] as Rect[],
    markStroke: 0,
    timeLog,
    anchors: v3Anchors(side, left, right, timeLog),
  };
}

export const SCAN_LAYOUTS = {
  [V2_SCAN_LAYOUT_VERSION]: { front: v2ScanLayout("front"), back: v2ScanLayout("back") },
  [V3_SCAN_LAYOUT_VERSION]: { front: v3ScanLayout("front"), back: v3ScanLayout("back") },
} as const;

export const TIME_FIELD = v3TimeLogAt(contentLeft("front") + CONTENT_WIDTH);
export type TimeField = typeof TIME_FIELD;

export function timeLogCapture(place: TimeLogPlace, id: string): Capture {
  return { id, kind: "time-log", rect: place.rect, fields: place.fields.map(({ name, box, reach }) => ({ name, rect: box, reach })) };
}

export interface ScanLayoutId { version: ScanLayoutVersion; side: Side }

// External (Typst / bundled fonts): Typst silently renders missing glyphs as empty .notdef boxes with no warning, so allowlist printable characters.
const PRINTABLE = /^[ -~×÷·–‘’“”°½¼¾①②←→]*$/;
export const isPrintable = (text: string): boolean => PRINTABLE.test(text);
