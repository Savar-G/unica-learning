import type { ModelSpec } from "@/lib/board/model";

export const INKS = ["blue", "red", "green", "yellow", "black"] as const;
export type Ink = (typeof INKS)[number];

export const PLACE_NAMES = ["ones", "tens", "hundreds", "thousands", "ten_thousands", "hundred_thousands", "millions"] as const;
export type PlaceName = (typeof PLACE_NAMES)[number];
export const DECIMAL_PLACE_NAMES = ["tenths", "hundredths", "thousandths"] as const;
export type DecimalPlaceName = (typeof DECIMAL_PLACE_NAMES)[number];
export type ChartPlace = PlaceName | DecimalPlaceName;

export type Target =
  | { objectId: string; part: "whole" }
  | { objectId: string; part: "column"; column: ChartPlace }
  | { objectId: string; part: "row"; rowId: string }
  | { objectId: string; part: "cell"; rowId: string; column: ChartPlace }
  | { objectId: string; part: "word"; index: number }
  | { objectId: string; part: FractionPart }
  | { objectId: string; part: "value"; value: string }
  | { objectId: string; part: "piece"; piece: string };

export type Place = { region: "main" } | { below: string } | { rightOf: string } | { near: Target; side: "right" | "below" };

export const MARK_STYLES = ["highlight", "circle", "underline", "strike", "check"] as const;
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

export interface ModelCommand {
  op: "model";
  id: string;
  model: ModelSpec;
  place: Place;
  ink?: Ink;
}

export interface PlaceChartCommand {
  op: "place_chart";
  id: string;
  number?: string;
  parts?: { place: ChartPlace; digit: number }[];
  blank?: true;
  place: Place;
}

export type CreateCommand = ColumnsCommand | DivisionCommand | WriteCommand | ModelCommand | FractionCommand | NumberLineCommand | PlaceChartCommand;

export type Command =
  | CreateCommand
  | { op: "put"; target: Target; value?: string; ink?: Ink }
  | RegroupCommand
  | JumpCommand
  | { op: "mark"; id: string; target: Target; style: MarkStyle; ink?: Ink }
  | { op: "arrow"; id: string; from: Target; to: Target; ink?: Ink }
  | { op: "remove"; objectId: string }
  | { op: "undo"; transactionId: string }
  | { op: "clear"; page?: number; scope: ClearScope }
  | { op: "focus"; target: Target };

export const FRACTION_PARTS = ["numerator", "denominator", "bar", "whole_number"] as const;
export type FractionPart = (typeof FRACTION_PARTS)[number];
export const NUMBER_FORMS = ["fraction", "mixed", "decimal"] as const;
export type NumberForm = (typeof NUMBER_FORMS)[number];
export const LINE_LABELS = ["all", "wholes", "ends", "none"] as const;
export type LineLabels = (typeof LINE_LABELS)[number];

export interface FractionCommand {
  op: "fraction";
  id: string;
  numerator: string;
  denominator: string;
  whole?: string;
  place: Place;
  ink?: Ink;
}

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

export interface JumpCommand {
  op: "jump";
  id: string;
  lineId: string;
  fromValue: string;
  toValue: string;
  label?: string;
  ink?: Ink;
}

export interface Batch {
  transactionId: string;
  commands: readonly unknown[];
  after?: readonly string[];
}

export interface Refusal {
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

export interface TargetInfo {
  target: Target;
  label: string;
  page: number;
  writable: boolean;
  value: string | null;
  crossedOut?: string[];
}

export interface PageSize {
  cols: number;
  rows: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PathKind = "glyph" | "rule" | "strike" | "arrow" | "highlight" | "circle" | "underline" | "check";

export interface BoardPath {
  id: string;
  owner: "maya";
  objectId: string;
  target: Target | null;
  kind: PathKind;
  glyph?: string;
  page: number;
  layer: "behind" | "math" | "annotation";
  ink: Ink;
  opacity: number;
  width: number;
  pts: [number, number][];
  length: number;
  durationMs: number;
  order: number;
}

export type TimedPath = BoardPath & { startMs: number };

export interface View {
  page: number;
  target: Target | null;
}

export type Notice = { kind: "new_page"; objectId: string; page: number };
