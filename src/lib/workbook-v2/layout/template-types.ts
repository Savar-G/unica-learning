import type { Face, Rect, Side, TimeField } from "../contract";
import type { RewritePlace } from "./fraction-rewrite-place";
import type { GuidedFractionPlace } from "./guided-fraction";
import type { Needs } from "./template-needs";

export interface PageFrame {
  heading: Rect;
  instruction: Rect;
  footer: Rect;
  qr: Rect;
  timeLog: TimeField | null;
}

export interface AnswerArea { answer: Rect; reach: Rect }

export interface PlaceFrame { slot: Rect; label: Rect; question: Rect }

export interface PartialProductGuide { guide: Rect; lines: readonly [Rect, Rect]; shown: boolean }

export interface ColumnPlace extends PlaceFrame, AnswerArea {
  partialProducts?: PartialProductGuide;
  topCells: Rect[];
  bottomCells: Rect[];
  sign: Rect;
  rule: Rect;
  work: Rect;
}

export interface TokenCell { text: Rect | null; area: AnswerArea | null; align?: "left" | "right" }

export interface TokenPlace extends PlaceFrame {
  forms: TokenCell[][]; from: "first" | "last"; rule: Rect | null; work?: Rect; linearWork?: true | "expression";
  stackedWorking?: Readonly<Pick<Rect, "w" | "h">>;
  workBesideAnswer?: true; sourceLayout?: true; longPrompt?: TokenPlace; columnVariant?: ColumnPlace; fixedMathCells?: true; leftAnchored?: true; run?: true | "book" | "book-work";
}
export interface GraphPlace extends TokenPlace { graph: Rect }

export interface BracketPlace extends PlaceFrame { above: TokenCell[]; outside: Rect; sign: Rect; inside: Rect[]; line: Rect; work: Rect | null; alignedQuotient?: true; mono?: true }

export interface FieldsPlace extends PlaceFrame { prompt: Rect; fields: { label: Rect; area: AnswerArea }[]; rule: Rect | null; storyPair?: { work: Rect }; system?: { lines: Rect[]; work: Rect; compact: boolean } }

export interface FigurePlace extends PlaceFrame, AnswerArea { frame: Rect; bracket: Rect; totalLabel: Rect; prompt: Rect }

export interface StoryPlace extends PlaceFrame, AnswerArea { flow: Rect; work: Rect; unit: Rect }

export type ItemPlace = ColumnPlace | TokenPlace | GraphPlace | BracketPlace | FieldsPlace | FigurePlace | StoryPlace | RewritePlace | GuidedFractionPlace;

export interface TemplateSide<P extends ItemPlace = ItemPlace> { frame: PageFrame; places: P[]; example?: Rect; noteSpan?: { x: number; w: number } }

export interface PageTemplate<P extends ItemPlace = ItemPlace> {
  id: string;
  faces: readonly Face["kind"][];
  holds: Needs;
  sides: Record<Side, TemplateSide<P>>;
  open?: true;
  endBlankLayout?: EndBlankLayout;
  fractionLayout?: true;
  equalWorkingGaps?: true;
  singleColumnMixed?: true;
  partialProducts?: "started" | "independent";
  mathItalicX?: true;
  preserveTitleGap?: true;
  stackedWorking?: Readonly<Pick<Rect, "w" | "h">>;
  leftAnchored?: true;
  sourceLayout?: true;
}

export interface EndBlankLayout {
  columns: 1 | 2;
  texts: readonly number[];
  gap: number;
  width: number;
  rows?: { top: number; pitch: number; count: number };
  area?: { w: number; h: number; x: number };
  label?: number;
  run?: true | "book" | "book-work";
}
