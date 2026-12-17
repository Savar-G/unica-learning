// What the three checks of each book read: the snapshot of the child's level, the sheets of the book in printed order, the
// child's history, the items and page models, and what the typesetter drew. All of it is data; nothing is read again.
import type { DayPlan, Volume } from "../assemble/physical-schedule";
import type { Snapshot, SnapshotSheet } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import type { HeldQuestions } from "../build/held-questions";
import type { BookItem, PageModel } from "../contract";
import type { Rendering } from "../renderer";
import type { ShapeLibrary } from "../shapes";
import type { WORKBOOK_CONTENT_RULES } from "./content-rules";
import type { EarlierSheetRepeat } from "./earlier-sheet-repeats";

/** A sheet of the book: the rows that made its questions (word problems bound to the book's theme), its attempt, and whether it starts a day. */
/** `practice` marks the practice-only last sheet of a book that ends its level (UNI-328). */
export interface CheckedSheet { sheet: SnapshotSheet; attempt: number; startsDay: boolean; practice?: boolean }

/**
 * What a book is. A whole planned book (the normal case, and the only one that is published) has the pages a day set for
 * it (product spec 7.2), and the rules of a whole book run too: its pages and the 4 pages of its cover are a multiple of 4
 * and at most 120, its sheets are in level order with repeats first, and each day has this many pages. A part of a book
 * (a fixture or a test of some sheets) says so: it skips only those rules.
 */
interface RepeatCheckOptions {
  earlierSheetRepeats?: readonly EarlierSheetRepeat[];
  /** A new book lists every earlier-sheet repeat, including one that the source row would otherwise force. */
  strictEarlierSheetRepeats?: true;
}
export type BookCheckOptions = ({ book: "whole"; pagesPerDay: number; volume?: Volume } | { book: "part" }) & RepeatCheckOptions;

/** A whole planned book with this many pages a day. */
export const wholeBook = (pagesPerDay: number, volume?: Volume): BookCheckOptions => ({ book: "whole", pagesPerDay, ...(volume && { volume }) });
/** Some sheets that are not a whole book: a fixture or a test. */
export const PART_OF_BOOK: BookCheckOptions = { book: "part" };

/** The pages a day of a whole book, or undefined for a part of a book. */
export const pagesPerDayOf = (options: BookCheckOptions): number | undefined => (options.book === "whole" ? options.pagesPerDay : undefined);

export interface BookCheckData extends RepeatCheckOptions {
  snapshot: Snapshot;
  sheets: readonly CheckedSheet[];
  dayPlan?: DayPlan;
  history: BookHistory | null;
  /** On a book planned under the content rules of new books. The repeat check then compares only the questions they allow. */
  contentRules?: typeof WORKBOOK_CONTENT_RULES;
  /** The questions that the plan kept for each row that had run out. */
  held?: readonly HeldQuestions[];
  items: readonly BookItem[];
  pages: readonly PageModel[];
  drawn: Rendering;
  shapes: ShapeLibrary;
}

export type BookCheckInput = BookCheckData & BookCheckOptions;
