// The shapes of the page templates: a template, its sides and the places of its questions, in points (templates.ts).
import type { Face, Rect, Side, TimeField } from "../contract";
import type { RewritePlace } from "./fraction-rewrite-place";
import type { GuidedFractionPlace } from "./guided-fraction";
import type { Needs } from "./template-needs";

export interface PageFrame {
  /** The line of the heading: the unit code and the title stand in it (`headingTexts`). */
  heading: Rect;
  instruction: Rect;
  footer: Rect;
  qr: Rect;
  /** Only a front page has a place for it: the first page of a day is a front page. */
  timeLog: TimeField | null;
}

/** The area that an answer is written in, and the clear space around it. */
export interface AnswerArea { answer: Rect; reach: Rect }

export interface PlaceFrame { slot: Rect; label: Rect; question: Rect }

/**
 * A place for one column stack. `topCells` and `bottomCells` are the digit places of its two numbers, left to right, each
 * as wide as the pitch of a digit; `sign` is the place of its sign, at the left of the stack, in the line of the lower number.
 */
export interface ColumnPlace extends PlaceFrame, AnswerArea {
  topCells: Rect[];
  bottomCells: Rect[];
  sign: Rect;
  rule: Rect;
  work: Rect;
}

/** A place for one token: what can stand there is not null. */
export interface TokenCell { text: Rect | null; area: AnswerArea | null; align?: "left" | "right" }

/**
 * A place for tokens, optionally with a work area. `forms` are the fixed cells of each form of a question, in reading order: one
 * form for each place of a blank. A question with fewer tokens than cells takes the first cells, or the last ones so
 * that all answer areas are in one column.
 * A `rule` is a line above a question that stands below another one. `longPrompt` is the full-width alternative.
 */
/** `run`: the texts stand in one line from the first text cell, a space apart (text-run.ts), and not each in its cell. */
export interface TokenPlace extends PlaceFrame {
  forms: TokenCell[][]; from: "first" | "last"; rule: Rect | null; work?: Rect; linearWork?: true | "expression";
  workBesideAnswer?: true; sourceLayout?: true; longPrompt?: TokenPlace; columnVariant?: ColumnPlace; fixedMathCells?: true; leftAnchored?: true; run?: true | "book" | "book-work";
}
export interface GraphPlace extends TokenPlace { graph: Rect }

/**
 * A place for one bracket. `above` are the cells over it, which a question must have exactly: the first area stands over
 * `inside`, a cell for each character of the number in the bracket, from the sign on. `line` is the line of the bracket.
 */
export interface BracketPlace extends PlaceFrame { above: TokenCell[]; outside: Rect; sign: Rect; inside: Rect[]; line: Rect; work: Rect | null; alignedQuotient?: true; mono?: true }

/**
 * A place for a prompt and its rows, one below the other: in each row a label, then an answer area. A question with fewer
 * rows than the place takes the first ones. A `rule` is a line above a question that stands below another one.
 */
export interface FieldsPlace extends PlaceFrame { prompt: Rect; fields: { label: Rect; area: AnswerArea }[]; rule: Rect | null; storyPair?: { work: Rect }; system?: { lines: Rect[]; work: Rect; compact: boolean } }

/**
 * A place for one drawn figure, with no work area. `frame` is the outer frame of the bars, which share its width; below it
 * stand the bracket of the total in `bracket`, the label of the total in `totalLabel`, and the prompt in `prompt`, right
 * before the reach of the answer area.
 */
export interface FigurePlace extends PlaceFrame, AnswerArea { frame: Rect; bracket: Rect; totalLabel: Rect; prompt: Rect }

/**
 * A place for one word problem: the flow text across the top, the work area below it on the left, and the answer area on
 * the right of the work area. `unit` is the place of the unit, right of the answer area to the content edge; a wider unit
 * moves the answer area left (story-unit.ts). The question holds them all; only the text and the unit ink it.
 */
export interface StoryPlace extends PlaceFrame, AnswerArea { flow: Rect; work: Rect; unit: Rect }

export type ItemPlace = ColumnPlace | TokenPlace | GraphPlace | BracketPlace | FieldsPlace | FigurePlace | StoryPlace | RewritePlace | GuidedFractionPlace;

/**
 * One side of a template. `example` is the box of a worked example above the questions, on a template that has one.
 * `noteSpan` is where a note of the side stands across the page: the answer areas of a page of stacks, else the content width.
 */
export interface TemplateSide<P extends ItemPlace = ItemPlace> { frame: PageFrame; places: P[]; example?: Rect; noteSpan?: { x: number; w: number } }

export interface PageTemplate<P extends ItemPlace = ItemPlace> {
  id: string;
  faces: readonly Face["kind"][];
  /** The largest question that each place holds, under the names that `needsOf` uses. */
  holds: Needs;
  sides: Record<Side, TemplateSide<P>>;
  /**
   * The answer areas print with no box: the same rectangles, reaches and marking, with nothing drawn. Only the variants of
   * the answer-box test have it (product spec 8.4; UNI-145 decides, and then the other variant goes).
   */
  open?: true;
  /** Layout for a side with fewer questions than a template of equations ending in a blank can hold. */
  endBlankLayout?: EndBlankLayout;
  /** Partial fraction sides keep both columns spread over the available rows. */
  fractionLayout?: true;
  leftAnchored?: true;
  /** Only a book on the source content rules has it (source-layout.ts). Without it every position is the one of the books issued before them. */
  sourceLayout?: true;
}

/** The rows of a side of equations that end in a blank, when it holds fewer questions than its template. */
export interface EndBlankLayout {
  columns: 1 | 2;
  texts: readonly number[];
  gap: number;
  width: number;
  /** The rows of a side, their pitch and the top of the first, when they are not those of the grid of lines. */
  rows?: { top: number; pitch: number; count: number };
  /** The answer area, when it is not the smallest one, and where the cells of the texts start in the slot. */
  area?: { w: number; h: number; x: number };
  label?: number;
  /** The texts stand in one line, a space apart (text-run.ts). */
  run?: true | "book" | "book-work";
}
