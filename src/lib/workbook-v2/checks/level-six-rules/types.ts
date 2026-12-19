export type Bounds = [left: number, top: number, right: number, bottom: number];

export interface PrintedLine { text: string; bounds: Bounds }
export interface PrintedEquals { x: number; baseline: number; advanceRight: number }
export interface PrintedOutline { bounds: Bounds; stroke: number }
export interface PrintedFace {
  page: number;
  lines: PrintedLine[];
  equals: PrintedEquals[];
  outlines: PrintedOutline[];
}
