import type { DayPlan, Volume } from "../assemble/physical-schedule";
import type { Snapshot, SnapshotSheet } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import type { HeldQuestions } from "../build/held-questions";
import type { BookItem, PageModel } from "../contract";
import type { Rendering } from "../renderer";
import type { ShapeLibrary } from "../shapes";
import type { WORKBOOK_CONTENT_RULES } from "./content-rules";
import type { EarlierSheetRepeat } from "./earlier-sheet-repeats";

export interface CheckedSheet { sheet: SnapshotSheet; attempt: number; startsDay: boolean; practice?: boolean }

interface RepeatCheckOptions {
  earlierSheetRepeats?: readonly EarlierSheetRepeat[];
  strictEarlierSheetRepeats?: true;
}
export type BookCheckOptions = ({ book: "whole"; pagesPerDay: number; volume?: Volume } | { book: "part" }) & RepeatCheckOptions;

export const wholeBook = (pagesPerDay: number, volume?: Volume): BookCheckOptions => ({ book: "whole", pagesPerDay, ...(volume && { volume }) });
export const PART_OF_BOOK: BookCheckOptions = { book: "part" };

export const pagesPerDayOf = (options: BookCheckOptions): number | undefined => (options.book === "whole" ? options.pagesPerDay : undefined);

export interface BookCheckData extends RepeatCheckOptions {
  snapshot: Snapshot;
  sheets: readonly CheckedSheet[];
  dayPlan?: DayPlan;
  history: BookHistory | null;
  contentRules?: typeof WORKBOOK_CONTENT_RULES;
  held?: HeldQuestions;
  items: readonly BookItem[];
  pages: readonly PageModel[];
  drawn: Rendering;
  compactAnswerClearance?: true;
  shapes: ShapeLibrary;
}

export type BookCheckInput = BookCheckData & BookCheckOptions;
