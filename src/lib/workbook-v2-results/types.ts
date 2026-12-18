import type { QueueReason } from "@/lib/workbook-v2/assemble/position";
import type { FirstTry, SheetResultKind } from "@/lib/workbook-v2/results/sheet-results";

export const LEVEL_TEST_STATES = ["not-due", "due", "issued", "passed", "failed"] as const;
export type LevelTestState = (typeof LEVEL_TEST_STATES)[number];
export const PAGES_REQUESTS = ["fewer", "same", "more"] as const;
export type PagesRequest = (typeof PAGES_REQUESTS)[number];

export interface BookRow {
  workbookId: string;
  parentId: string;
  number: number;
  printedRevision: string | null;
  levels: number[];
  levelName?: string;
  publication?: { snapshotId: string; snapshotHash: string; inputHash: string | null; inputPath: string | null };
}

export interface IssuedSheetRow { workbookId: string; sheetId: string; attempt: number; frontPage: number; backPage: number; reason: QueueReason | null }

export interface BookItemRow { workbookId: string; printedRevision: string; pageId: string; itemId: string; sheetId: string; attempt: number; shape: string }

export interface ReceiptRow { workbookId: string; pageNumber: number }

export interface SheetResultWrite {
  workbookId: string;
  printedRevision: string;
  sheetId: string;
  attempt: number;
  itemsTotal: number;
  itemsScored: number;
  mistakes: number;
  result: SheetResultKind;
}

export interface StoredSheetResult extends SheetResultWrite { marksVersion: number }

export type WriteResultsOutcome = { status: "written"; written: number; stale: number; marksVersion: number | null } | { status: "refused"; reason: string };

export interface ChildBankState {
  childId: string;
  levelId: string;
  startSheetId: string | null;
  levelTestState: LevelTestState;
  pagesRequest: PagesRequest;
}

export interface ComposedHistory { issued: IssuedSheetRow[]; results: SheetResultWrite[] }

export interface LevelTestBankTransition {
  childId: string;
  levelId: string;
  outcome: "pass" | "fail";
  nextLevel?: { levelId: string; startSheetId: string } | null;
}

export type LevelTestBankOutcome = "applied" | "already-passed" | "missing";

export interface BookStore {
  composedHistory?(childId: string, book: BookRow, physical: readonly IssuedSheetRow[]): Promise<ComposedHistory>;
  books(childId: string): Promise<BookRow[]>;
  issuedSheets(childId: string, scope?: readonly BookRow[]): Promise<IssuedSheetRow[]>;
  bookItems(childId: string, scope?: readonly BookRow[]): Promise<BookItemRow[]>;
  receipts(childId: string): Promise<ReceiptRow[]>;
  sheetResults(childId: string, scope?: readonly BookRow[]): Promise<StoredSheetResult[]>;
  writeSheetResults(childId: string, marksVersion: number, rows: SheetResultWrite[]): Promise<WriteResultsOutcome>;
  recordResultsRevision(childId: string, marksVersion: number): Promise<void>;
  childState(childId: string, levelId: string): Promise<ChildBankState | null>;
  saveChildState(state: ChildBankState): Promise<void>;
  applyLevelTestState(transition: LevelTestBankTransition): Promise<LevelTestBankOutcome>;
}

export interface ChildMark { workbookId: string; printedRevision: string; itemId: string; firstTry: FirstTry; pageId?: string; teaching?: { sheetId: string; attempt: number } }

export interface MarkSource {
  version(parentId: string, childId: string): Promise<number>;
  marks(parentId: string, childId: string): Promise<ChildMark[]>;
}
