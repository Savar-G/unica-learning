// The board core's vocabulary (#315, spec #297): the commands the model may send, the named targets they point at, and
// the stroke paths the core returns. The model never gives coordinates: it names objects and their parts, and the core
// decides where everything goes. Each representation (columns, division, models; fractions and number lines later) is
// a create command with its own target parts; the common commands below stay the same.
import type { ModelSpec } from "@/lib/board/model";

/** Pen colours. The renderer maps them to the palette. */
export const INKS = ["blue", "red", "green", "yellow", "black"] as const;
export type Ink = (typeof INKS)[number];

/** Place names, smallest first. Decimal places come with decimal columns, later. */
export const PLACE_NAMES = ["ones", "tens", "hundreds", "thousands", "ten_thousands", "hundred_thousands", "millions"] as const;
export type PlaceName = (typeof PLACE_NAMES)[number];
/** Decimal places, tenths first. Only the place chart has decimal columns (design: maya-place-value-design.md). */
export const DECIMAL_PLACE_NAMES = ["tenths", "hundredths", "thousandths"] as const;
export type DecimalPlaceName = (typeof DECIMAL_PLACE_NAMES)[number];
/** A column of the place chart: a whole-number place or a decimal place. */
export type ChartPlace = PlaceName | DecimalPlaceName;

/** A named part of an object on the board. Each part has its own exact selector; words use indices, not text. */
export type Target =
  | { objectId: string; part: "whole" }
  | { objectId: string; part: "column"; column: ChartPlace }
  | { objectId: string; part: "row"; rowId: string }
  | { objectId: string; part: "cell"; rowId: string; column: ChartPlace }
  | { objectId: string; part: "word"; index: number }
  | { objectId: string; part: FractionPart }
  /** A value on a number line, by its exact value: "1/3", "-2", "0.5". The core keeps it in lowest terms ("2/6" is "1/3"). */
  | { objectId: string; part: "value"; value: string }
  /** A named part of a math model ("ten-3", "row-2", "side-AB"): the core returns the names, the model never makes them up. */
  | { objectId: string; part: "piece"; piece: string };

/**
 * Where a new object goes: the main area, below or right of an object, or next to a named target (an anchor). Only the
 * core turns this into grid positions.
 */
export type Place = { region: "main" } | { below: string } | { rightOf: string } | { near: Target; side: "right" | "below" };

/** `cancel` (UNI-392): the cancellation slash, a long slash through a factor or a fraction part that cancels. */
export const MARK_STYLES = ["highlight", "circle", "underline", "strike", "check", "cancel"] as const;
export type MarkStyle = (typeof MARK_STYLES)[number];
export const CLEAR_SCOPES = ["maya_annotations", "maya_objects"] as const;
export type ClearScope = (typeof CLEAR_SCOPES)[number];
export const OPERATIONS = ["add", "subtract", "multiply"] as const;
export type Operation = (typeof OPERATIONS)[number];
export const REGROUP_KINDS = ["carry", "borrow"] as const;
export type RegroupKind = (typeof REGROUP_KINDS)[number];

export interface ColumnsCommand {
  op: "columns";
  id: string;
  operation: Operation;
  operands: { id: string; value: string }[];
  place: Place;
}

/** Long division with the bracket. The core works out every step; the model reveals them one by one with `put`. */
export interface DivisionCommand {
  op: "division";
  id: string;
  dividend: string;
  divisor: string;
  place: Place;
}

export interface WriteCommand {
  op: "write";
  id: string;
  text: string;
  place: Place;
  ink?: Ink;
}

/** Carry or borrow one unit between adjacent places. The core computes the values; the model only names the step. */
export interface RegroupCommand {
  op: "regroup";
  id: string;
  objectId: string;
  rowId: string;
  kind: RegroupKind;
  from: PlaceName;
  to: PlaceName;
  ink?: Ink;
}

/** A math model (#318): one closed kind with bounded fields. The core computes every count, position and named part. */
export interface ModelCommand {
  op: "model";
  id: string;
  model: ModelSpec;
  place: Place;
  ink?: Ink;
}

/**
 * A place-value chart. Two forms: `number` ("48461"): the number written digit by digit in its columns. `parts`
 * ("6 wholes and 4 tenths": the given digits and their places): the chart shows the parts and leaves the digit row empty
 * for `put`; the command never holds the number the child is asked to make.
 */
export interface PlaceChartCommand {
  op: "place_chart";
  id: string;
  number?: string;
  parts?: { place: ChartPlace; digit: number }[];
  /** With `number`: draw the columns and names but not the digits; a checked `put` writes a digit (a "which digit" question). */
  blank?: true;
  place: Place;
}

/**
 * Lines of working (UNI-392): each equation written under the one before, with the equals signs in one column. `text`
 * is the first line; `put` on row "line2", "line3"... writes each next line, in order. `rows` lines are reserved (2 to
 * 8, 4 when absent), so the work never moves. The core checks each line's form (one "="), not its math.
 */
export interface WorkingCommand {
  op: "working";
  id: string;
  text: string;
  rows?: number;
  place: Place;
  ink?: Ink;
}

/** Commands that create a new math object with its own layout. Later representations join this union. */
export type CreateCommand = ColumnsCommand | DivisionCommand | WriteCommand | ModelCommand | FractionCommand | NumberLineCommand | PlaceChartCommand | WorkingCommand;

export type Command =
  | CreateCommand
  /** Reveals a value. Division may leave the value out: the core writes the one it works out. Given, it is checked. */
  | { op: "put"; target: Target; value?: string; ink?: Ink }
  | RegroupCommand
  | JumpCommand
  | { op: "mark"; id: string; target: Target; style: MarkStyle; ink?: Ink }
  | { op: "arrow"; id: string; from: Target; to: Target; ink?: Ink }
  | { op: "remove"; objectId: string }
  | { op: "undo"; transactionId: string }
  | { op: "clear"; page?: number; scope: ClearScope }
  | { op: "focus"; target: Target };

// ---------- fractions and number lines (#317) ----------
// Numbers are exact text, never coordinates: "3", "-0.5", "2/6", "1 1/2". The core reads them as exact fractions.

/** The parts of a fraction or mixed number; "whole_number" is the 2 of 2 1/3 ("whole" is the whole object). */
export const FRACTION_PARTS = ["numerator", "denominator", "bar", "whole_number"] as const;
export type FractionPart = (typeof FRACTION_PARTS)[number];
/** How a number line writes values that are not whole: 3/2, 1 1/2 or 1.5. */
export const NUMBER_FORMS = ["fraction", "mixed", "decimal"] as const;
export type NumberForm = (typeof NUMBER_FORMS)[number];
/** Which ticks a number line labels when it is drawn; `put` labels the others later. */
export const LINE_LABELS = ["all", "wholes", "ends", "none"] as const;
export type LineLabels = (typeof LINE_LABELS)[number];

/** A fraction (3/4) or a mixed number (2 1/3): whole numbers as digits. */
export interface FractionCommand {
  op: "fraction";
  id: string;
  numerator: string;
  denominator: string;
  whole?: string;
  place: Place;
  ink?: Ink;
}

/** A line from `min` to `max` with a tick every `tick`. */
export interface NumberLineCommand {
  op: "number_line";
  id: string;
  min: string;
  max: string;
  tick: string;
  labels?: LineLabels;
  form?: NumberForm;
  place: Place;
}

/** An arc over a number line from one value to another, in a free lane. A label must be the jump's size ("+1/3"). */
export interface JumpCommand {
  op: "jump";
  id: string;
  lineId: string;
  fromValue: string;
  toValue: string;
  label?: string;
  ink?: Ink;
}

/** One group of commands, applied all or none. Undo names a transaction. */
export interface Batch {
  transactionId: string;
  /** Untrusted model output: every command is checked before the scene changes. */
  commands: readonly unknown[];
  /**
   * B2: the batches this one builds on (a digit after the trade of the same message). The core ignores it; the desk
   * skips this batch when it skipped or cancelled one of them, and the server's board drops it too.
   */
  after?: readonly string[];
}

/** Why the core refused a batch. `valid` lists the targets the model may use instead, when that helps. */
export interface Refusal {
  /** The index of the refused command in the batch, or -1 for the batch itself. */
  index: number;
  code:
    | "invalid_command"
    | "duplicate_id"
    | "unknown_target"
    | "not_writable"
    | "already_written"
    | "wrong_value"
    | "not_allowed"
    | "protected_ink"
    | "unsafe_undo"
    | "no_room"
    | "unsupported";
  reason: string;
  valid?: TargetInfo[];
}

/** What a target is and holds: the semantic summary the model reads before it sends more commands. */
export interface TargetInfo {
  target: Target;
  label: string;
  page: number;
  /** True when `put` can write here now. */
  writable: boolean;
  /** What is shown there now, or null when it is still empty. */
  value: string | null;
  /** Values shown and crossed out before the current one (a borrow), oldest first. */
  crossedOut?: string[];
}

/** A board page in grid cells. A digit fills one cell. */
export interface PageSize {
  cols: number;
  rows: number;
}

/** A rectangle in grid cells. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PathKind = "glyph" | "rule" | "strike" | "arrow" | "highlight" | "circle" | "underline" | "check" | "slash";

/**
 * One pen stroke of Maya's, for any renderer: an open polyline drawn from its first point to its last. Points are in
 * board widths from the page's top-left corner (x and y both, as the test whiteboard keeps them), so the drawing keeps
 * its shape when the board changes size. `width` is in board widths too.
 */
export interface BoardPath {
  /** Stable across replays: the renderer can key on it. */
  id: string;
  owner: "maya";
  /** The board object or annotation this stroke belongs to. */
  objectId: string;
  /** The named target this stroke draws, when it draws one. */
  target: Target | null;
  kind: PathKind;
  /** The character this stroke is part of, for glyph strokes. */
  glyph?: string;
  page: number;
  /** behind: under the math (highlights); math: digits and rules; annotation: carries, marks and arrows. */
  layer: "behind" | "math" | "annotation";
  ink: Ink;
  opacity: number;
  width: number;
  pts: [number, number][];
  /** The polyline's length in board widths. */
  length: number;
  durationMs: number;
  /**
   * Where the stroke is painted among Maya's strokes in its layer (lower first): the command that revealed it, then its
   * place among that command's strokes. Stable: a stroke an undo brings back keeps it.
   */
  order: number;
}

/** A newly drawn stroke, with when it starts, in ms from the start of the batch. */
export type TimedPath = BoardPath & { startMs: number };

/** What the board shows now: the page in view and the focused target. The application decides the camera. */
export interface View {
  page: number;
  target: Target | null;
}

/** A thing the caller should know about an applied batch. */
export type Notice = { kind: "new_page"; objectId: string; page: number };
