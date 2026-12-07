// The contract of the workbook engine: types and print facts only. The engine fills it, and later the scan code reads
// it, so it imports only the notation types and the names of the type roles, from modules that import nothing. All
// lengths are points (72 to the inch) from the top left corner of the page.
import { notationText, type Notation } from "./notation";
import type { TypeRoleName } from "./type-roles";

export type { Notation } from "./notation";

/** Changes when the same input can give other bytes. A book records it, so a replay can tell which part differs. */
export const ENGINE_VERSION = "2.0.0-s28";

export interface Rect { x: number; y: number; w: number; h: number }

export type Side = "front" | "back";

/**
 * The answer kinds that marking can read. A shape may use only one of these. A "digit" is one digit, 0 to 9: the digit of
 * one place of a number. A "quantity" is a whole number with the unit that prints below its answer area (24 muffins).
 * A "fraction" is a value in its simplest form: a whole number, a proper fraction in lowest terms, or a mixed number whose
 * fraction is proper and in lowest terms (3, -3/4, 2 1/3). An "improper-fraction" is a fraction in lowest terms whose top is
 * more than its bottom (11/4): the answer of a question that teaches that form. A "signed-number" is a whole number that
 * may be below 0, stored with a hyphen-minus and no plus sign (-7, 0, 7).
 */
export const ANSWER_KINDS = ["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "place-name", "signed-number", "simplified-expression", "solution-pair", "solution-kind", "quadratic-solutions", "complex-number", "linear-inequality", "radical", "simplest-radical", "square-and-roots"] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** What one answer area must hold. The name is unique in its question: "answer", "blank-1", "quotient", "remainder". Only a quantity has a unit. */
export interface AnswerPart { name: string; kind: AnswerKind; value: string; unit?: string }
/** The parts of an answer in reading order, each with an answer area of its own. A question with one area has one part. */
export interface Answer { parts: AnswerPart[] }

/** The value of a part, with its unit when it is a quantity: 24 muffins. */
const partValue = (part: AnswerPart): string => (part.kind === "quantity" ? `${part.value} ${part.unit ?? ""}` : part.value);
/** The line that ends the worked steps: the value of each part (20, 30). A remainder says that it is one: 9 R1. */
export const answerLine = ({ parts }: Answer): string => parts.map((p, i) => (i === 0 ? partValue(p) : p.name === "remainder" ? ` R${p.value}` : `, ${partValue(p)}`)).join("");

/**
 * Thousands groups (scan edge sweep, 2026-11-14): "2,520", "2 520" and "12,345,678" are one whole number. The first group
 * has 1 to 3 digits with no leading zero, every later group exactly 3, and one kind of separator (one comma or one
 * space) throughout. A decimal point never mixes with groups, so "1,5", "1,234.5", "12 13", "1,23" and "12 or 13" stay
 * unread and go to our team.
 */
const GROUPED = /^([+-]?)([1-9]\d{0,2})((?:,\d{3})+|(?: \d{3})+)$/;

/**
 * The one reader of a written number, for v1 marking and every v2 answer kind. Never let floating-point rounding turn a
 * different written number into the key: a number past the safe integer limit, or one whose digits do not survive, is null.
 * The caller keeps the raw text.
 */
export function exactNumber(text: string, wholeOnly: boolean): number | null {
  const grouped = text.match(GROUPED);
  if (grouped && wholeOnly && grouped[1]) return null;
  if (grouped) text = `${grouped[1]}${grouped[2]}${grouped[3].replace(/[, ]/g, "")}`;
  if (!(wholeOnly ? /^\d+$/ : /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/).test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return null;
  const normalize = (raw: string) => {
    const [integer, fraction = ""] = raw.replace(/^[+-]/, "").split(".");
    const digits = `${(integer || "0").replace(/^0+(?=\d)/, "")}${fraction.replace(/0+$/, "") ? `.${fraction.replace(/0+$/, "")}` : ""}`;
    return `${raw.startsWith("-") && digits !== "0" ? "-" : ""}${digits}`;
  };
  return normalize(text) === normalize(String(value)) ? value : null;
}

/**
 * A written amount: a whole number with the printed unit, or with no unit (24 muffins, 24muffins, 24 Muffins, 24). A valid
 * bare number is read first, so a unit is never cut out of a number. The case of the unit does not count, and one space or
 * none stands before it. Any other word, or a second space, is null.
 */
export function exactAmount(text: string, unit: string): number | null {
  const bare = exactNumber(text, true);
  if (bare !== null) return bare;
  const tail = text.slice(text.length - unit.length);
  if (!unit || text.length <= unit.length || tail.toLowerCase() !== unit.toLowerCase()) return null;
  const number = text.slice(0, text.length - unit.length);
  return exactNumber(number.endsWith(" ") ? number.slice(0, -1) : number, true);
}

/** A fraction as a child writes it: a whole number, a fraction, or a whole number and a fraction. Its value is `top/bottom` of the whole. */
export interface WrittenFraction {
  /** The written form with one space after the whole number, and none around the bar: 2 3/4, 6/8, 3. */
  text: string;
  whole: number | null;
  fraction: { top: number; bottom: number } | null;
  /** The value in lowest terms, with a bottom of 1 or more. */
  value: { top: number; bottom: number };
}

const WRITTEN_FRACTION = /^(?:(0|[1-9]\d*)|(?:([1-9]\d*) )?(0|[1-9]\d*)\/([1-9]\d*))$/;

/**
 * The one reader of a written fraction or mixed number. A slash, the fraction slash of print (⁄) and the division slash
 * (∕) are one bar; spaces around the bar do not count, and the whole number stands one or more spaces before the fraction.
 * A sign, a decimal point, a leading zero, a bottom of 0, a whole number of 0 before a fraction and any other word are
 * null, as is a number past the safe integer limit. The fraction may be improper or not in lowest terms: the answer kind
 * decides whether that form is right.
 */
export function writtenFraction(raw: string): WrittenFraction | null {
  const text = raw.trim().replace(/[⁄∕]/g, "/").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
  const found = WRITTEN_FRACTION.exec(text);
  if (!found) return null;
  const [, alone, before, top, bottom] = found;
  const numbers = [alone, before, top, bottom].map((n) => (n === undefined ? null : Number(n)));
  if (numbers.some((n) => n !== null && !Number.isSafeInteger(n))) return null;
  const [whole, , t, b] = numbers;
  if (whole !== null) return { text, whole, fraction: null, value: { top: whole, bottom: 1 } };
  const [w, fractionTop, fractionBottom] = [numbers[1] ?? 0, t!, b!];
  const valueTop = w * fractionBottom + fractionTop;
  if (!Number.isSafeInteger(valueTop)) return null;
  const common = greatestCommonDivisor(valueTop, fractionBottom);
  return { text, whole: numbers[1], fraction: { top: fractionTop, bottom: fractionBottom }, value: { top: valueTop / common, bottom: fractionBottom / common } };
}

/** The greatest common divisor of two whole numbers that are not both 0. */
export function greatestCommonDivisor(a: number, b: number): number {
  let [x, y] = [Math.abs(a), Math.abs(b)];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** What a question looks like, with no knowledge of its math: the layout draws it, and nothing else reads it. */
export const FACE_KINDS = ["column", "equation", "sequence", "bracket", "fields", "figure", "story"] as const;
export interface ColumnFace { kind: "column"; top: string; sign: string; bottom: string }
/** A printed text, or a blank: the answer area of the part with that name. */
export type FaceToken = { text: string } | { notation: Notation } | { blank: string };

/** The text used by answer readers and question copies for a printed token. */
export const faceTokenText = (token: Exclude<FaceToken, { blank: string }>): string =>
  "notation" in token ? notationText(token.notation) : token.text;
/** Tokens on one line, such as 5 × 7 = and a blank. */
export interface EquationFace { kind: "equation"; tokens: FaceToken[] }
/** Terms one after the other, down the page. */
export interface SequenceFace { kind: "sequence"; tokens: FaceToken[] }
/**
 * A number inside a bracket, one outside it, and tokens that stand above it: the first one over the number inside.
 * `workLines` is how many lines of writing the work below it needs, and 0 for a question that is worked in the head.
 */
export interface BracketFace { kind: "bracket"; above: FaceToken[]; outside: string; inside: string; workLines: number }
/** How the bracket prints between its two numbers. */
export const BRACKET_SIGN = ")";
/** A prompt, and below it one row for each blank: a label and the answer area of the part with the name `blank`. */
export interface FieldsFace { kind: "fields"; prompt: string; rows: { label: string; blank: string }[] }
/** A bar model: one outlined bar for each part, side by side, and below them a bracket over all of them with the label of the total. */
export interface BarModelFigure { kind: "bar-model"; parts: string[]; totalLabel: string }
/** What a drawn figure shows, as data. The layout draws it from rectangles, lines and texts; it knows no math in it. */
export type FigureData = BarModelFigure;
/** A drawn figure, and below it a prompt and the answer area of the part with the name `blank`. */
export interface FigureFace { kind: "figure"; figure: FigureData; prompt: string; blank: string }
/** A word problem with flow text, a work area, and an answer box with a unit caption when the answer has a unit. */
export interface StoryFace { kind: "story"; tokens: FlowToken[]; unit?: string; blank: string }
export type Face = ColumnFace | EquationFace | SequenceFace | BracketFace | FieldsFace | FigureFace | StoryFace;

/**
 * What a step puts on the paper. "write" is a digit of the answer; "carry" is the small digit above the next column.
 * "cross-out" strikes the number that a place of a printed row shows now, and "borrow" writes the new one above it: 3
 * above the 4 tens that gave 1, then 12 above the 2 ones that got it. A division writes one digit a mark: of the quotient,
 * of a product, of what is left, and the digit of the dividend that comes down next to it.
 */
export const STEP_MARKS = ["write", "carry", "cross-out", "borrow", "quotient", "product", "rest", "bring-down"] as const;
/** One mark of the working. Place 0 is the ones, place 1 the tens, and so on. A digit has two figures only from 10 to 18. */
export type StepMark =
  | { mark: "write" | "carry"; place: number; digit: string }
  | { mark: "cross-out" | "borrow"; row: "top"; place: number; digit: string }
  /** Row 0 is the line above the dividend, with the quotient only; the rows of the work below it count from 1. The places are those of the dividend. */
  | { mark: "quotient" | "product" | "rest" | "bring-down"; row: number; place: number; digit: string };

/** One worked step: the line that a parent reads, and what it draws. The last step is the answer, with no marks. */
export interface Step { text: string; marks: StepMark[] }

/** One printed question of one child. */
export interface BookItem {
  id: string;
  sheetId: string;
  side: Side;
  rowId: string;
  /** The number printed beside the question, from 1 on each side. */
  number: number;
  shape: string;
  shapeVersion: number;
  question: unknown;
  face: Face;
  answer: Answer;
  steps: Step[];
  difficulty: number;
}

/**
 * Every role a printed rectangle can have. `slot` holds the other rectangles of one item; `reach` holds one of its answers.
 * `example` is the panel of the worked example on the first page of a topic: it belongs to no question and is never marked.
 */
export const REGION_ROLES = ["heading", "instruction", "footer", "qr", "scan-mark", "slot", "label", "question", "answer", "reach", "work", "capture", "graph", "example"] as const;
export type RegionRole = (typeof REGION_ROLES)[number];

/**
 * A token of flow text. A line may end between two pieces of a word and between two tokens, and nowhere else. Math is one
 * piece. Math with `notation` is drawn as notation from those nodes, and its piece is their text; math without it prints its
 * piece as plain text.
 */
export interface FlowToken { kind: "word" | "math"; pieces: string[]; notation?: Notation }
/** A word may be split after each hyphen. */
export const wordToken = (word: string): FlowToken => ({ kind: "word", pieces: word.split(/(?<=-)/) });
export const mathToken = (math: string): FlowToken => ({ kind: "math", pieces: [math] });
export const notationToken = (notation: Notation): FlowToken => ({ kind: "math", pieces: [notationText(notation)], notation });
export const tokenText = ({ pieces }: FlowToken): string => pieces.join("");

/**
 * What the typesetter draws. A text is one line in the middle of the height of its rectangle; a flow is lines from its top.
 * A text has its font, size, line height and ink from its role in the type table (type-roles.ts), and from nothing else.
 * Fills and outlines have a colour of the page model (INK_GREYS: black, or the grey of a graph). Each rectangle is on the page, not inside its region.
 */
export type Ink =
  | { kind: "fill"; rect: Rect; color: string }
  | { kind: "outline"; rect: Rect; color: string; width: number }
  | { kind: "text"; rect: Rect; role: TypeRoleName; text: string; align: "left" | "center" | "right" }
  | { kind: "flow"; rect: Rect; role: TypeRoleName; tokens: FlowToken[] }
  /** Notation on one line, drawn as large as for display, in the middle of the height of its rectangle, in the size and ink of its role. */
  | { kind: "math"; rect: Rect; role: TypeRoleName; notation: Notation; align: "left" | "center" | "right" };

export interface Region {
  id: string;
  role: RegionRole;
  rect: Rect;
  /** The item that a slot, label, question, answer, reach or work rectangle belongs to. */
  item: string | null;
  /** The answer part that an answer or reach rectangle belongs to. */
  part: string | null;
  ink: Ink[];
}

/** The last part of the id of a rectangle of a question. The part of a question with one answer area is "answer", and needs no other name. */
export const partRegionName = (role: RegionRole, number: number, part: string | null): string => `${role}-${number}${part === null || part === "answer" ? "" : `-${part}`}`;

export interface PageModel {
  id: string;
  sheetId: string;
  attempt: number;
  side: Side;
  /** The running page number in the level. */
  page: number;
  levelName: string;
  topicCode: string;
  topicTitle: string;
  instruction: string;
  template: string;
  size: { w: number; h: number };
  /** The text that the QR code of this page holds. */
  qr: string;
  regions: Region[];
  /** What a child writes on the page that is not an answer: never scored and never in the answers of a book. */
  captures: Capture[];
}

/** The kinds of writing that a page captures beside its answers. A time log is the start and the finish time of a day. */
export const CAPTURE_KINDS = ["time-log"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
/** One box of a capture, with the clear space around it. */
export interface CaptureField { name: string; rect: Rect; reach: Rect }
/** A capture prints in the region with its id and the role "capture"; its fields are in reading order. */
export interface Capture { id: string; kind: CaptureKind; rect: Rect; fields: CaptureField[] }

/** Where the typesetter says that it put a region. `sheet` counts the pages of the file from 1. */
export interface Position { id: string; sheet: number; rect: Rect }

/** A text that the typesetter says that it drew. */
export interface DrawnText {
  sheet: number;
  /** The top left corner of the rectangle that it drew a text in. A piece of flow text has no rectangle of its own. */
  x: number;
  y: number;
  text: string;
  /** The family of its font, as the typesetter names it, its size and its weight. */
  font: string;
  size: number;
  weight: number;
  /** The tracking that the typesetter applied, in points. */
  tracking: number;
  /** Where the text starts and ends, on the line that its letters stand on. */
  start: { x: number; y: number };
  end: { x: number; y: number };
  /** Its size with all the room it wants: its width, the height of a capital, and how far its ink goes above and below its line. */
  natural: { w: number; capitals: number; above: number; below: number };
  /** For a piece of a flow: the width of a space, and the parts of a line above and below the line that its letters stand on. */
  flow: { space: number; rise: number; fall: number } | null;
  /** For notation: what was drawn. Its `natural` size is its whole box, and its height of a capital is 0. */
  notation?: Notation;
}

/** How fine a page image is. A page image is the paper at this size, so a point of the model has one place in it. */
export const IMAGE_PIXELS_PER_INCH = 150;

/** The paper and the space rules of every v2 page (product rules; a template must obey them). */
export const PAPER = { w: 612, h: 792 } as const;
export const PRINT_RULES = {
  /** Clear space next to the binding edge. */
  spineZone: 90,
  /** Clear space at each other edge. */
  outerMargin: 36,
  /** The smallest QR code, with its quiet zone, and the smallest square in it. */
  qrMin: 43.2,
  qrModuleMin: 1.2,
  /** Clear space around an answer area. */
  reach: { left: 19.2, right: 28.8, top: 9.6, bottom: 9.6 },
  /** The smallest answer area: a width for each character, plus room, and never less than the minimum. Its outline is a line. */
  answer: { perCharacter: 14.4, extra: 14.4, minWidth: 72, minHeight: 42, outline: 0.75 },
  /** The smallest height of a line of work that a child writes, the smallest work area beside a stack, and below a word problem. */
  workLine: 18,
  stackWork: { w: 38, h: 140 },
  storyWork: { w: 220, h: 104 },
  /** The place of one digit of a stack or inside a bracket, and the height of a text that stands in a line. */
  cell: { w: 24, h: 28 },
  textHeight: 28,
  /** A line of a question, and its distance to the digits that it belongs to. */
  line: { height: 1.2, gap: 2 },
  /** The most space between the texts of an equation and the reach of the area after them. */
  equationGap: 2,
  /** The widths of the number outside a bracket and of its sign. */
  bracket: { outside: 28, sign: 12 },
  /** The frame of a page: the space beside its scan marks and its QR code, the marks and their lines, and its texts. */
  frame: {
    gap: 8,
    mark: { size: 13.5, line: 2 },
    heading: { h: 20 },
    instruction: { top: 26, h: 18 },
    footer: { h: 16 },
  },
  /** The number of a question, at the left end of its slot. The one of a stack has the width of a digit place. */
  label: { w: 20 },
  /**
   * A bar model: the frame of its bars, their height, the room between a bar and its text, and their outline; below them
   * the bracket of the total (a line with a tick at each end, `gap` below the bars), and the width of the label of the total.
   */
  figure: { width: 288, bar: 36, inset: 4, outline: 1, tick: 10, gap: 4, totalLabel: 40 },
  /**
   * The time log on the first page of a day: a band above the footer, beside the QR code, from the left end of the footer.
   * Each field is a label, `labelGap`, and a box with `reach` of clear space round it; `gap` is the room between the fields.
   */
  /**
   * A word problem: its flow text starts `top` below the top of its question and is `flow.h` high; its number stands at
   * the left of the first line in a box of `label` points; the unit stands right of the reach of the answer area, in the
   * middle of its height; the work area starts `gap` below the text. The flow holds `flow.lines` lines of the story role
   * (Body large, 13 points: three line heights of 18.75 and a line box of 16.9, 73.15 points), so that it holds more than
   * the three lines of 12 points of engine s24, which a frozen bank was checked with. It ends 76 points below the top of
   * its question, as in s24, so the work area, the answer area and its reach stay in their places.
   */
  story: { top: 2, flow: { h: 74, lines: 4 }, label: 15, answerOffset: 267.2, unit: { top: 146 }, gap: 6 },
  timeLog: { top: 700, h: 36, label: { w: 40 }, box: { w: 72, h: 26, outline: 0.75 }, reach: 5, labelGap: 2, gap: 8, fields: ["start", "finish"], labels: ["Start", "Finish"] },
  /**
   * The panel of a worked example: as high as a row of stacks, across the live width, above the questions of its side. Its
   * label stands `inset` inside its top left corner. The look is a stand-in until the page design is chosen.
   */
  example: { h: 140, inset: 6, label: { text: "Solution", h: 18 }, outline: 0.75 },
  maxAnswerColumns: 2,
  maxInstructionCharacters: 60,
  maxTitleCharacters: 44,
} as const;

/** A template whose answer areas print with no box ends in this, so that the page rules know it from the page model alone. */
export const OPEN_TEMPLATE_SUFFIX = "-open";
export const isOpenTemplate = (id: string): boolean => id.endsWith(OPEN_TEMPLATE_SUFFIX);
/** A template with the panel of a worked example starts with this, so that the page rules know it from the page model alone. */
export const EXAMPLE_TEMPLATE_PREFIX = "example-";
export const isExampleTemplate = (id: string): boolean => id.startsWith(EXAMPLE_TEMPLATE_PREFIX);
/**
 * The way of laying out questions that a template belongs to: its id with no example prefix, no open suffix and no grid
 * size. So "facts-2x10", "facts-2x10-open", "example-facts-2x7" and "example-facts-2x7-open" are all "facts".
 */
export function templateFamily(id: string): string {
  const boxed = isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id;
  return (isExampleTemplate(boxed) ? boxed.slice(EXAMPLE_TEMPLATE_PREFIX.length) : boxed).replace(/-\d+x\d+/, "");
}

export const V2_SCAN_LAYOUT_VERSION = 2;
export const SCAN_QR_QUIET_MODULES = 4;

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

function timeLogAt(left: number) {
  const log = PRINT_RULES.timeLog;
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

export type TimeLogPlace = ReturnType<typeof timeLogAt>;

export function timeLogCapture(place: TimeLogPlace, id: string): Capture {
  return { id, kind: "time-log", rect: place.rect, fields: place.fields.map(({ name, box, reach }) => ({ name, rect: box, reach })) };
}

/** The print geometry shared by the engine and the scanner. Lengths are points. The QR box includes its quiet zone. */
function scanLayout(side: Side) {
  const left = side === "front" ? PRINT_RULES.spineZone : PRINT_RULES.outerMargin;
  const right = PAPER.w - (side === "front" ? PRINT_RULES.outerMargin : PRINT_RULES.spineZone);
  const top = PRINT_RULES.outerMargin, bottom = PAPER.h - top;
  const { gap, mark } = PRINT_RULES.frame;
  const size = 57.6;
  return {
    paper: PAPER,
    content: { x: left, y: top, w: right - left, h: bottom - top },
    qr: { x: side === "front" ? right - mark.size - gap - size : left + mark.size + gap, y: bottom - size, w: size, h: size },
    marks: {
      tl: { x: left, y: top, w: mark.size, h: mark.size },
      tr: { x: right - mark.size, y: top, w: mark.size, h: mark.size },
      br: { x: right - mark.size, y: bottom - mark.size, w: mark.size, h: mark.size },
      bl: { x: left, y: bottom - mark.size, w: mark.size, h: mark.size },
    },
    markStroke: mark.line,
    timeLog: side === "front" ? timeLogAt(left + mark.size + gap) : null,
  };
}

export const SCAN_LAYOUTS = {
  [V2_SCAN_LAYOUT_VERSION]: { front: scanLayout("front"), back: scanLayout("back") },
} as const;

export interface ScanLayoutId { version: typeof V2_SCAN_LAYOUT_VERSION; side: Side }

export function pagePixels(rect: Rect, paper: { w: number; h: number }, image: { width: number; height: number }) {
  const x = image.width / paper.w, y = image.height / paper.h;
  return { x: rect.x * x, y: rect.y * y, width: rect.w * x, height: rect.h * y };
}

/** The characters that every bundled font holds. The typesetter prints an empty box, with no warning, for any other. */
const PRINTABLE = /^[ -~×÷·–‘’“”°½¼¾①②]*$/;
export const isPrintable = (text: string): boolean => PRINTABLE.test(text);
