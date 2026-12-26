import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { isStaleApproval } from "@/lib/workbook-v2-bank/reviews";
import { acceptedInputsOf, sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { displayCode, frontPage } from "@/lib/workbook-v2-bank/snapshot-items";
import type { LevelRows, ReviewDecision, ReviewRow, SheetRow } from "@/lib/workbook-v2-bank/types";
import type { SheetComment } from "./comments";

export type SheetState = ReviewDecision | "stale" | "not-reviewed";

export interface SheetHeader {
  levelId: string;
  levelName: string;
  sheetId: string;
  topicCode: string;
  topicTitle: string;
  number: number;
  firstPage: number;
  revision: number;
  retired: boolean;
  inputsHash: string | null;
}

export interface HistoryEntry { id: number; revision: number; decision: ReviewDecision; reviewer: string; note: string | null; at: string; current: boolean }
export type CommentEntry = SheetComment & { older: boolean };

export interface SheetReviewView {
  header: SheetHeader;
  state: SheetState;
  history: HistoryEntry[];
  comments: CommentEntry[];
  openComments: number;
}

const byPosition = <T extends { position: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.position - b.position);
const live = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((r) => r.status !== "retired");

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

const sheetReviews = (reviews: readonly ReviewRow[], sheetId: string): ReviewRow[] =>
  reviews.filter((r) => r.item_kind === "sheet" && r.item_key === sheetId).sort((a, b) => b.id - a.id);

export function sheetState(
  sheet: Pick<SheetRow, "sheet_id" | "revision">,
  reviews: readonly ReviewRow[],
  inputsOf: (sheetId: string) => string | null | readonly string[],
): SheetState {
  const latest = sheetReviews(reviews, sheet.sheet_id).find((r) => r.revision === sheet.revision);
  if (!latest) return "not-reviewed";
  if (latest.decision !== "approved" || latest.inputs_hash == null) return latest.decision;
  return isStaleApproval(latest, inputsOf(sheet.sheet_id)) ? "stale" : latest.decision;
}

export function sheetReviewView(rows: LevelRows, sheetId: string, reviews: readonly ReviewRow[], comments: readonly SheetComment[]): SheetReviewView | null {
  const header = sheetHeader(rows, sheetId);
  if (!header) return null;
  const history = sheetReviews(reviews, sheetId).map((r) => ({
    id: r.id, revision: r.revision, decision: r.decision, reviewer: r.reviewer, note: r.comment, at: r.created_at, current: r.revision === header.revision,
  }));
  const entries = comments.filter((c) => c.sheet_id === sheetId).map((c) => ({ ...c, older: c.revision !== header.revision }));
  const ordered = [...entries].sort((a, b) => Number(a.resolved !== null) - Number(b.resolved !== null) || b.id - a.id);
  return {
    header, state: sheetState({ sheet_id: sheetId, revision: header.revision }, reviews, acceptedInputsOf(rows)), history, comments: ordered,
    openComments: entries.filter((c) => c.resolved === null).length,
  };
}

export interface SheetListEntry { sheetId: string; topicCode: string; topicTitle: string; number: number; firstPage: number; revision: number; kind: string; state: SheetState; openComments: number }

export function sheetList(rows: LevelRows, reviews: readonly ReviewRow[], openCounts: ReadonlyMap<string, number>): SheetListEntry[] {
  if (!rows.level) return [];
  const name = rows.level.display_name;
  const inputsOf = acceptedInputsOf(rows);
  let place = 0;
  return byPosition(live(rows.topics)).flatMap((topic, t) => byPosition(live(rows.sheets).filter((s) => s.topic_id === topic.id)).map((sheet, i) => ({
    sheetId: sheet.sheet_id, topicCode: displayCode(name, t + 1), topicTitle: topic.title, number: i + 1, firstPage: frontPage(place++),
    revision: sheet.revision, kind: sheet.kind, state: sheetState(sheet, reviews, inputsOf), openComments: openCounts.get(sheet.sheet_id) ?? 0,
  })));
}

export const levelTitle = (name: string): string => levelLabel(name);

export const sheetReviewPath = (sheetId: string): string => `/admin/bank/sheets/${encodeURIComponent(sheetId)}`;
export const sheetListPath = (levelId?: string): string => (levelId ? `/admin/bank/sheets?level=${encodeURIComponent(levelId)}` : "/admin/bank/sheets");
