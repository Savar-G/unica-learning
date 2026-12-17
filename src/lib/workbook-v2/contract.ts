// The contract of the workbook engine: types and print facts only. The engine fills it, and later the scan code reads
// it, so it imports only the notation types, the names of the type roles and the readers of written numbers, from modules that import nothing. All
// lengths are points (72 to the inch) from the top left corner of the page.
import { notationText, type Notation } from "./notation";
import { rect, type Rect } from "./page-geometry";
import type { TypeRoleName } from "./type-roles";

export type { Notation } from "./notation";
export { pagePixels, type Rect } from "./page-geometry";

/** Changes when the same input can give other bytes. A book records it, so a replay can tell which part differs. */
export const ENGINE_VERSION = "2.0.0-s32";

export type Side = "front" | "back";

/**
 * The answer kinds that marking can read. A shape may use only one of these. A "digit" is one digit, 0 to 9: the digit of
 * one place of a number. A "quantity" has a printed unit and uses whole numbers by default; exact fraction and decimal stories opt into their format.
 * A "fraction" is a value in its simplest form: a whole number, a proper fraction in lowest terms, or a mixed number whose
 * fraction is proper and in lowest terms (3, -3/4, 2 1/3). An "improper-fraction" is a fraction in lowest terms whose top is
 * more than its bottom (11/4): the answer of a question that teaches that form. A "signed-number" is a whole number that
 * may be below 0, stored with a hyphen-minus and no plus sign (-7, 0, 7).
 */
export const ANSWER_KINDS = ["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "place-name", "signed-number", "simplified-expression", "solution-pair", "solution-kind", "quadratic-solutions", "complex-number", "linear-inequality", "radical", "simplest-radical", "square-and-roots"] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** What one answer area must hold. The name is unique in its question: "answer", "blank-1", "quotient", "remainder". Only a quantity has a unit. */
export interface AnswerPart {
  name: string; kind: AnswerKind; value: string; unit?: string;
  /** A quantity that uses exact fractional values and the Level 5 form feedback, even when the result happens to be whole. */
  fractionQuantity?: true;
  /** A quantity whose written number is an exact decimal. */
  decimalQuantity?: true;
}
/** The parts of an answer in reading order, each with an answer area of its own. A question with one area has one part. */
export interface Answer { parts: AnswerPart[] }

/** The value of a part, with its unit when it is a quantity: 24 muffins. */
const partValue = (part: AnswerPart): string => (part.kind === "quantity" ? `${part.value} ${part.unit ?? ""}` : part.value);
/** The line that ends the worked steps: the value of each part (20, 30). A remainder says that it is one: 9 R1. */
export const answerLine = ({ parts }: Answer): string => parts.map((p, i) => (i === 0 ? partValue(p) : p.name === "remainder" ? ` R${p.value}` : `, ${partValue(p)}`)).join("");

export { exactAmount, exactNumber, greatestCommonDivisor, writtenFraction, type WrittenFraction } from "./written-numbers";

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
export interface FieldsFace {
  kind: "fields"; prompt: string; rows: { label: string; blank: string }[];
  /** Printed working lines, with an unscored box between each pair of text segments. */
  systemGuide?: readonly (readonly string[])[];
}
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
 * `note` is the grey panel of a note that a side of the bank has: it belongs to no question and is never marked. `carry`
 * holds the carry places above the first row of stacks below a worked example that carries (Carry-final): it belongs to no
 * question and is never marked. A page of scan layout 3 has no `scan-mark`; the role stays so that a page of an older book
 * can still be read.
 */
export const REGION_ROLES = ["heading", "instruction", "footer", "qr", "scan-mark", "slot", "label", "question", "answer", "reach", "work", "capture", "graph", "example", "note", "carry"] as const;
export type RegionRole = (typeof REGION_ROLES)[number];

/**
 * A token of flow text. A line may end between two pieces of a word and between two tokens, and nowhere else. Math is one
 * piece. Math with `notation` is drawn as notation from those nodes, and its piece is their text; math without it prints its
 * piece as plain text. A token with a `role` prints in that role and not in the role of its flow: the bold "Note:" that starts
 * a note. Its role has the line height of the flow.
 */
export interface FlowToken { kind: "word" | "math"; pieces: string[]; notation?: Notation; role?: TypeRoleName }
/** A word may be split after each hyphen. */
export const wordToken = (word: string): FlowToken => ({ kind: "word", pieces: word.split(/(?<=-)/) });
export const mathToken = (math: string): FlowToken => ({ kind: "math", pieces: [math] });
export const notationToken = (notation: Notation): FlowToken => ({ kind: "math", pieces: [notationText(notation)], notation });
export const tokenText = ({ pieces }: FlowToken): string => pieces.join("");

/**
 * What the typesetter draws. A text is one line in the middle of the height of its rectangle; a flow is lines from its top.
 * A text has its font, size, line height and ink from its role in the type table (type-roles.ts), and from nothing else.
 * Fills and outlines have a colour of the page model (INK_GREYS). Only a note panel, a worked example box and its carry
 * boxes, and an answer box have round corners (`radius`, ROUND_CORNERS); only the carry box of step 1 and the carry places
 * have dashed outlines (`dash`: each dash and gap). Each rectangle is on the page, not inside its region.
 */
export type Ink =
  | { kind: "fill"; rect: Rect; color: string; radius?: number }
  | { kind: "outline"; rect: Rect; color: string; width: number; radius?: number; dash?: readonly [number, number] }
  | { kind: "text"; rect: Rect; role: TypeRoleName; text: string; align: "left" | "center" | "right" }
  /** `middle` puts the lines in the middle of the height of the rectangle, and not at its top. */
  | { kind: "flow"; rect: Rect; role: TypeRoleName; tokens: FlowToken[]; middle?: true }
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
  /** The printed page number, from the level in legacy books or from the cover. */
  page: number;
  levelName: string;
  topicCode: string;
  topicTitle: string;
  instruction: string;
  template: string;
  rowFit?: "balanced";
  leftAnchored?: true;
  /** A page of a book on the source content rules. A page without it is checked by the positions of the books issued before them. */
  sourceLayout?: true;
  /** The first row’s measured top below a worked example, saved before moving rows. */
  measuredExampleRowTop?: number;
  solutionPanel?: "fraction" | "dense-fraction";
  /** Forms demonstrated by the worked question placed in this panel. */
  workedSolutionForms?: readonly string[];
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
  /** Clear space next to the binding edge: the content of a page starts here (FigJam section 09, 2026-12-01). */
  spineZone: 112,
  /** Clear space at each other edge of the paper. Only the quiet zone of the QR code comes nearer than the content edges. */
  outerMargin: 30,
  /** The content edges of a page: from the edge away from the binding, and from the top of the paper. */
  content: { outer: 58, top: 34.5 },
  /** The smallest QR code, with its quiet zone, and the smallest square in it. */
  qrMin: 43.2,
  qrModuleMin: 1.2,
  /**
   * Clear space around an answer area. A reach may cross the content edge into the spine zone or the margin, which are
   * clear too, but never comes nearer to the edge of the paper than `outerMargin`. The rule of a stack stands 6 points above
   * its answer box (Intro-final), so the reach of a stack ends `stackTop` above the box, below the rule.
   */
  reach: { left: 7.5, right: 18, top: 9.6, bottom: 9.6, stackTop: 4.5 },
  /**
   * The smallest answer area: a width for each character, plus room, and never less than the minimum. Its outline is a line
   * with round corners of `radius` (the approved sheets draw 4 pixels of 816).
   */
  answer: { perCharacter: 14.4, extra: 14.4, minWidth: 72, minHeight: 40, outline: 1, radius: 3 },
  /**
   * The smallest height of a line of work that a child writes, the smallest work area beside a stack (narrower where it
   * stops at the QR code), and below a word problem: the room that a story of five lines leaves in its slot (Word-final).
   */
  workLine: 18,
  stackWork: { w: 38, h: 120, besideQr: 24 },
  storyWork: { w: 220, h: 88 },
  /** The place of one digit inside a bracket, and the height of a text that stands in a line. */
  cell: { w: 24, h: 28 },
  textHeight: 28,
  /** A line of a question, and its distance to the digits that it belongs to. */
  line: { height: 1, gap: 2 },
  /** The most space between the texts of an equation and the reach of the area after them. */
  equationGap: 2,
  /** The widths of the number outside a bracket and of its sign. */
  bracket: { outside: 28, sign: 12 },
  /**
   * The frame of a page. The title starts `title.from` right of the code, or `title.gap` after a longer code. A day-start
   * title that needs two lines starts above the ordinary content top so the code and Time keep their positions. The footer says the page; the QR code
   * stands in the outer bottom corner with its middle `qr.middle.outer` inside the outer content edge.
   */
  frame: {
    gap: 8,
    heading: { top: 34.5, h: 22.5, baseline: 51, text: 20, title: { from: 35.25, gap: 8.25 } },
    instruction: { top: 63.5, h: 18 },
    footer: { top: 727.7, h: 15, w: 200 },
    qr: { size: 57.6, middle: { outer: 20, y: 732.75 } },
  },
  /** The number of a question, "(16)", at the left end of its slot. */
  label: { w: 29.6 },
  /**
   * A bar model: the frame of its bars, their height, the room between a bar and its text, and their outline; below them
   * the bracket of the total (a line with a tick at each end, `gap` below the bars), and the width of the label of the total.
   */
  figure: { width: 288, bar: 36, inset: 4, outline: 1, tick: 10, gap: 4, totalLabel: 40 },
  /**
   * A word problem: its flow text starts `top` below the top of its slot and is `flow.h` high; its number stands at the left
   * of the first line, on the same line that the letters stand on. The flow holds `flow.lines` lines of the story role
   * (Body large, 13 points: four line heights of 18.75 and a line box of 16.9, 91.9 points): the approved page is narrower
   * than the page of engine s28, so a long story of a frozen bank takes a fifth line. The answer area is `answer.x` right of
   * the slot and `answer.top` below the flow, with a reach of `answer.reach` on its right and `answer.above` above it, which
   * ends below a fifth line of the story; the unit stands `unit.gap` right of the area with its letters `unit.drop` lower
   * than its middle, always: a unit wider than the room to the content edge moves the area left (story-unit.ts). The work
   * area starts `gap` below the text.
   */
  story: { top: 2, flow: { h: 91.9, lines: 5 }, label: 15, answer: { x: 282, top: 101.57, w: 83, h: 51, reach: 8, above: 9 }, unit: { gap: 9, drop: 2.5 }, gap: 6 },
  /**
   * The time field of the first page of a day: right of the heading on its line, `w` wide at the right content edge, with a
   * rule under it. The child writes each time in a field round a printed colon. `texts` are the printed words and colons, at
   * a distance from the left end of the field (`at`); a text that is not "Time" has its middle there.
   */
  timeLog: {
    w: 176,
    rule: { y: 55.5, h: 1 },
    field: { w: 56, top: 38, h: 17.5 },
    reach: 2,
    /** The texts are in the time-log role, a font whose every letter has the advance of 0.6 of its size: each is as wide as its letters. */
    text: { h: 12, size: 9.5 },
    fields: ["start", "finish"],
    texts: [{ text: "Time", at: 0, w: 23 }, { text: ":", at: 53.6, w: 9 }, { text: "to", at: 96.4, w: 12 }, { text: ":", at: 133.9, w: 9 }],
  },
  /**
   * A note: a grey panel `h` high with round corners and its text `pad` inside its sides, two lines at most. It stands across
   * the answer areas of a page of stacks or the content width. After the last row it stands in the middle between the last
   * answer area and the QR code; after another row it starts `after` below that row's answer areas, and the rows below it
   * move down by its height and `shift`.
   */
  note: {
    h: 39, pad: 9.75, radius: 4.5, after: 28.25, shift: 14, lead: "Note:",
    /** A note with a worked pair (Intro-final): its words on one line, then two stacks `w` wide with "=" between them and a caption above each. Baselines and rules from the top of the panel. */
    pair: { h: 120.75, words: 16.5, caption: 36.75, top: 61.5, bottom: 81.75, rule: 87.75, result: 109.5, w: 60, sign: 4.5, ones: 7.2, between: 52.5 },
  },
  /**
   * The box of a worked example below the instruction, across the content width, with round corners. Its caption is the
   * method of its side, or "Solution"; each step of the working stands in a column with its label above it, and its lines
   * of text on the right. A stack that makes a carry shows it in a white box with a dashed border (`carry`) above its place;
   * a stack that adds a carry shows it as "+4" in a solid grey box. A line starts with its number and its place in bold
   * ("1. Ones:"); a line that a step breaks goes on under its words (`wrap`); the last line ends `last` above the bottom.
   */
  example: {
    top: 96, h: 130, radius: 2.25, outline: 1,
    caption: { text: "Solution", x: 16.25, baseline: 17.25 },
    step: { label: 35, top: 75, bottom: 96.75, rule: 100.5, result: 123, arrow: 90, left: 15, gap: 12, sign: 2, ones: 7.9, w: 54 },
    carry: { top: 38.25, w: 22.5, h: 18, outline: 1, dash: [4.5, 2.25] },
    lines: { gap: 17.75, first: 61.5, pitch: 21, lead: 12, wrap: 15.75, last: 8 },
    line: { question: 54, first: 82 },
  },
  /**
   * The carry places above the first row of stacks below a worked example that carries (Carry-final): a square of `size`
   * over the tens of each stack, dashed grey, its top `above` its top line, then the label `gap` right of the first one.
   */
  carry: { size: 18, above: 45, outline: 1, gap: 7.5, label: "← carry", dash: [4.5, 2.25] },
  maxAnswerColumns: 2,
  /** The longest instruction that the reader takes before it measures it: it must also fit on one line of the content. */
  maxInstructionCharacters: 80,
  maxTitleCharacters: 44,
} as const;

/** The round corners that a page may print, by the role of the region that has them. Every other rectangle is square. */
export const ROUND_CORNERS: Readonly<Partial<Record<RegionRole, number>>> = { note: PRINT_RULES.note.radius, example: PRINT_RULES.example.radius, answer: PRINT_RULES.answer.radius };

/** The left content edge of a side, and its width. */
export const contentLeft = (side: Side): number => (side === "front" ? PRINT_RULES.spineZone : PRINT_RULES.content.outer);
export const CONTENT_WIDTH = PAPER.w - PRINT_RULES.spineZone - PRINT_RULES.content.outer;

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
  return (isExampleTemplate(boxed) ? boxed.slice(EXAMPLE_TEMPLATE_PREFIX.length) : boxed).replace(/-\d+x\d+(?:-wide-answer)?/, "");
}

/**
 * The practice facts of the approved sheets (Practice-final): a template of 16 places and its example sheet, which set the
 * number of a question `label` points into its slot, and print each fact in one line (layout/text-run.ts).
 */
/** Paired short-divisor long division has room for one written remainder digit. */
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
export const isMixedBookDivision = (id: string): boolean => id === MIXED_DIVISION_TEMPLATE || isMixedReview(practiceTemplate(id));
export const MIXED_DIVISION_REACH = { top: 7, bottom: 6.5 } as const;
export const pairedDivisionTemplate = (id: string): boolean => practiceTemplate(id) === DIVISION_REVIEW.template || isMixedBookDivision(id);

export const PRACTICE_FACTS = { templates: ["facts-2x8", "example-facts-2x6"], label: 6 } as const;
/** A full-width equation row reserves a separate area for written working. */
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
export const isBookLcm = (id: string): boolean => id === "book-lcm-1x8" || id === "example-book-lcm-1x8";
/**
 * A Level 5 practice page that is the first page of its topic in a book prints a Solution panel above the same questions.
 * Each such page has its own template id, and follows the print rules of the practice page it comes from.
 */
export const LEVEL_FIVE_OPENERS = {
  "example-book-division-review-2x3": { practice: "division-review-2x3", panel: "fact" },
  "example-book-rewrite-singles-2x6": { practice: "fraction-rewrite-singles-2x6", panel: "fraction" },
  "example-book-rewrite-pairs-1x8": { practice: "book-rewrite-pairs-1x8", panel: "fraction" },
  "example-book-mixed-division-6-4": { practice: "book-mixed-division-6-4", panel: "dense-fraction" },
  "example-book-repeated-stories-1x3": { practice: "book-stories-1x3", panel: "story" },
  "example-book-repeated-fraction-stories-1x3": { practice: "book-fraction-stories-1x3", panel: "story" },
} as const;
/** The opener whose long divisions give up writing space for the Solution. */
export const MIXED_DIVISION_OPENER = "example-book-mixed-division-6-4" satisfies keyof typeof LEVEL_FIVE_OPENERS;
export type LevelFiveOpener = keyof typeof LEVEL_FIVE_OPENERS;
export const isLevelFiveOpener = (id: string): id is LevelFiveOpener => Object.hasOwn(LEVEL_FIVE_OPENERS, id);
/** The practice page whose print rules a template follows: its own id, except for a page under an added Solution. */
export const practiceTemplate = (id: string): string => isLevelFiveOpener(id) ? LEVEL_FIVE_OPENERS[id].practice : id;

export const isBookMathLine = (id: string): boolean =>
  id === "book-facts-2x8" || id === "example-book-facts-2x8" || isBookLcm(id)
  || id === MIXED_REWRITE_TEMPLATE || id === "facts-2x10-wide-answer" || isWorkingMath(id);

export const isPracticeFacts = (id: string): boolean => (PRACTICE_FACTS.templates as readonly string[]).includes(isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id);
export const labelInset = (id: string): number => (isPracticeFacts(id) ? PRACTICE_FACTS.label : 0);

/** The scan layout of the books printed before engine s29: four L marks in the corners and a time log above the footer. */
export const V2_SCAN_LAYOUT_VERSION = 2;
/** The scan layout of engine s29 on (FigJam section 09): no marks; the QR code and the printed ink place the page. */
export const V3_SCAN_LAYOUT_VERSION = 3;
export const SCAN_LAYOUT_VERSIONS = [V2_SCAN_LAYOUT_VERSION, V3_SCAN_LAYOUT_VERSION] as const;
export type ScanLayoutVersion = (typeof SCAN_LAYOUT_VERSIONS)[number];
/** The layout that the engine prints now. */
export const SCAN_LAYOUT_VERSION: ScanLayoutVersion = V3_SCAN_LAYOUT_VERSION;
export const SCAN_QR_QUIET_MODULES = 4;

/** One field of a time log: the box that a child writes the time in, and the clear space round it. */
export interface TimeLogField { name: string; box: Rect; reach: Rect }
export interface TimeLogPlace { rect: Rect; fields: TimeLogField[] }

/**
 * The print of layout 2, frozen: the books printed with it are still scanned with these numbers, whatever the print rules
 * of the engine say now. Its time log is a band above the footer with a label and a box for each field.
 */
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

/** The print geometry of layout 2, shared by the scanner and the books printed with it. Lengths are points. The QR box includes its quiet zone. */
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
    // (Its four marks place it: no far anchors.)
    anchors: [] as ScanAnchorCorner[],
  };
}

/** The time field of layout 3 at the right content edge `right`: its fields, its rule and its printed texts. */
function v3TimeLogAt(right: number) {
  const log = PRINT_RULES.timeLog;
  const left = right - log.w;
  const { baseline } = PRINT_RULES.frame.heading;
  const fields = log.fields.map((name, i) => {
    // The fields stand round the two colons, the second and the fourth text.
    const middle = left + log.texts[1 + 2 * i].at;
    const box = rect(middle - log.field.w / 2, log.field.top, log.field.w, log.field.h);
    return { name, box, reach: rect(box.x - log.reach, box.y - log.reach, box.w + 2 * log.reach, box.h + 2 * log.reach) };
  });
  return {
    // The band holds the clear space of each field, which reaches past the foot of the rule.
    rect: rect(left, log.field.top - log.reach, log.w, Math.max(log.rule.y + log.rule.h, log.field.top + log.field.h + log.reach) - (log.field.top - log.reach)),
    fields,
    rule: rect(left, log.rule.y, log.w, log.rule.h),
    /** Each text with its letters on the baseline of the heading, in the middle of the height of a rectangle `text.h` high. */
    texts: log.texts.map(({ text, at, w }, i) => ({ text, align: i === 0 ? "left" as const : "center" as const, rect: rect(i === 0 ? left + at : left + at - w / 2, baseline - 0.355 * log.text.size - log.text.h / 2, w, log.text.h) })),
  };
}

/**
 * Where a layout 3 page prints the far anchors that place it with its QR code: one corner of the page each, the three
 * corners that the code is not in. Each corner lists the places to look, in order: the first with enough print is used.
 * A front page has its unit code at the top left, its Time field (on the first page of a day) at the top right and
 * "Page N" at the bottom left; a back page has the unit code at the top left and "Page N" at the bottom right. Where a page
 * does not print its first place (the Time field, a short title), the heading, the instruction, then the first questions
 * near that corner stand in. Lengths are points.
 */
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

/** The print geometry of layout 3. The content box holds the content edges and the QR code with its quiet zone. */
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

/** The time field that the engine prints now, on a front page. */
export const TIME_FIELD = v3TimeLogAt(contentLeft("front") + CONTENT_WIDTH);
export type TimeField = typeof TIME_FIELD;

export function timeLogCapture(place: TimeLogPlace, id: string): Capture {
  return { id, kind: "time-log", rect: place.rect, fields: place.fields.map(({ name, box, reach }) => ({ name, rect: box, reach })) };
}

export interface ScanLayoutId { version: ScanLayoutVersion; side: Side }

/** The characters that every bundled font holds. The typesetter prints an empty box, with no warning, for any other. */
const PRINTABLE = /^[ -~×÷·–‘’“”°½¼¾①②←→]*$/;
export const isPrintable = (text: string): boolean => PRINTABLE.test(text);
