// What the sheet review page shows (UNI-268), from the working-copy rows, the reviews of the level and the comments of
// the sheet. Pure, so the page and its tests read the same view. A decision belongs to one exact revision of the sheet
// (bank_reviews); the latest review of the current revision is the sheet's state, and the history lists every review of
// the sheet, newest first. Comments of every revision stay: open ones first, each with the revision it was written on.
// An approval made on pages that have changed since (its inputs hash is not the current one) is "stale": the rule of the
// freeze (isStaleApproval), so the page never shows as approved a sheet that the freeze would refuse.
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { isStaleApproval } from "@/lib/workbook-v2-bank/reviews";
import { acceptedInputsOf, sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { displayCode, frontPage } from "@/lib/workbook-v2-bank/snapshot-items";
import type { LevelRows, ReviewDecision, ReviewRow, SheetRow } from "@/lib/workbook-v2-bank/types";
import type { SheetComment } from "./comments";

/** "stale": approved on pages that have changed since, so it needs a new review. */
export type SheetState = ReviewDecision | "stale" | "not-reviewed";

export interface SheetHeader {
  levelId: string;
  levelName: string;
  sheetId: string;
  topicCode: string;
  topicTitle: string;
  /** The sheet's place in its topic, from 1. */
  number: number;
  firstPage: number;
  revision: number;
  retired: boolean;
  /** The hash of the inputs of the pages shown (sheet-inputs.ts), which a decision names; null for a sheet with no pages. */
  inputsHash: string | null;
}

export interface HistoryEntry { id: number; revision: number; decision: ReviewDecision; reviewer: string; note: string | null; at: string; current: boolean }
export interface CommentEntry extends SheetComment { older: boolean }

export interface SheetReviewView {
  header: SheetHeader;
  state: SheetState;
  history: HistoryEntry[];
  comments: CommentEntry[];
  openComments: number;
}

const byPosition = <T extends { position: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.position - b.position);
const live = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((r) => r.status !== "retired");

/** The header of a sheet with its display code and page as the freeze gives them, or null when the level has no such sheet. */
export function sheetHeader(rows: LevelRows, sheetId: string): SheetHeader | null {
  const sheet = rows.sheets.find((s) => s.sheet_id === sheetId);
  if (!rows.level || !sheet) return null;
  const topics = byPosition(live(rows.topics));
  const topicIndex = topics.findIndex((t) => t.id === sheet.topic_id);
  const order = topics.flatMap((t) => byPosition(live(rows.sheets).filter((s) => s.topic_id === t.id)));
  const place = order.findIndex((s) => s.sheet_id === sheetId);
  const inTopic = byPosition(live(rows.sheets).filter((s) => s.topic_id === sheet.topic_id)).findIndex((s) => s.sheet_id === sheetId);
  const topic = rows.topics.find((t) => t.id === sheet.topic_id);
  return {
    levelId: rows.level.id, levelName: rows.level.display_name, sheetId,
    topicCode: topicIndex >= 0 ? displayCode(rows.level.display_name, topicIndex + 1) : (topic?.code ?? ""),
    topicTitle: topic?.title ?? "", number: inTopic + 1, firstPage: place >= 0 ? frontPage(place) : sheet.first_page,
    revision: sheet.revision, retired: sheet.status === "retired", inputsHash: sheetInputsOf(rows)(sheetId),
  };
}

/** The reviews of one sheet, the latest first. */
const sheetReviews = (reviews: readonly ReviewRow[], sheetId: string): ReviewRow[] =>
  reviews.filter((r) => r.item_kind === "sheet" && r.item_key === sheetId).sort((a, b) => b.id - a.id);

/** The state of a sheet: the latest review of its current revision, checked against the hashes of its current inputs (acceptedInputsOf). */
export function sheetState(sheet: Pick<SheetRow, "sheet_id" | "revision">, reviews: readonly ReviewRow[], inputsHashes: string | null | readonly string[]): SheetState {
  const latest = sheetReviews(reviews, sheet.sheet_id).find((r) => r.revision === sheet.revision);
  if (!latest) return "not-reviewed";
  return isStaleApproval(latest, inputsHashes) ? "stale" : latest.decision;
}

export function sheetReviewView(rows: LevelRows, sheetId: string, reviews: readonly ReviewRow[], comments: readonly SheetComment[]): SheetReviewView | null {
  const header = sheetHeader(rows, sheetId);
  if (!header) return null;
  const history = sheetReviews(reviews, sheetId).map((r) => ({
    id: r.id, revision: r.revision, decision: r.decision, reviewer: r.reviewer, note: r.comment, at: r.created_at, current: r.revision === header.revision,
  }));
  const entries = comments.filter((c) => c.sheet_id === sheetId).map((c) => ({ ...c, older: c.revision !== header.revision }));
  // Open first, then resolved; each newest first.
  const ordered = [...entries].sort((a, b) => Number(a.resolved !== null) - Number(b.resolved !== null) || b.id - a.id);
  return {
    header, state: sheetState({ sheet_id: sheetId, revision: header.revision }, reviews, acceptedInputsOf(rows)(sheetId)), history, comments: ordered,
    openComments: entries.filter((c) => c.resolved === null).length,
  };
}

/** One sheet in the list of a level. */
export interface SheetListEntry { sheetId: string; topicCode: string; topicTitle: string; number: number; firstPage: number; revision: number; kind: string; state: SheetState; openComments: number }

/** The live sheets of a level in book order, with their state and open comments. */
export function sheetList(rows: LevelRows, reviews: readonly ReviewRow[], openCounts: ReadonlyMap<string, number>): SheetListEntry[] {
  if (!rows.level) return [];
  const name = rows.level.display_name;
  const inputsOf = acceptedInputsOf(rows);
  let place = 0;
  return byPosition(live(rows.topics)).flatMap((topic, t) => byPosition(live(rows.sheets).filter((s) => s.topic_id === topic.id)).map((sheet, i) => ({
    sheetId: sheet.sheet_id, topicCode: displayCode(name, t + 1), topicTitle: topic.title, number: i + 1, firstPage: frontPage(place++),
    revision: sheet.revision, kind: sheet.kind, state: sheetState(sheet, reviews, inputsOf(sheet.sheet_id)), openComments: openCounts.get(sheet.sheet_id) ?? 0,
  })));
}

/** "Level 3" or "Calc 1". */
export const levelTitle = (name: string): string => levelLabel(name);

/** The admin address of a sheet's review. */
export const sheetReviewPath = (sheetId: string): string => `/admin/bank/sheets/${encodeURIComponent(sheetId)}`;
/** The admin address of the sheet list of a level. */
export const sheetListPath = (levelId?: string): string => (levelId ? `/admin/bank/sheets?level=${encodeURIComponent(levelId)}` : "/admin/bank/sheets");
