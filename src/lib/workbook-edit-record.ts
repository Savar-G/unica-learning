import type { Database } from "./database";
import type { Json } from "./database.types";
import type { DraftRendering, StoredWorkbook } from "./stored-workbook";
import type { CommentRoute } from "./workbook-comment-route";
import type { RunActor, RunRunner, RunSolve } from "./workbook-run-record";

export interface ReviewComment {
  route?: CommentRoute;
  resultNote?: string | null;
  requestKey?: string;
  id: string; draftId: string; revision: number; page: number; question: number | null;
  x: number; y: number; note: string; item: unknown; actor: RunActor; createdAt: string;
  status: "pending" | "sent" | "done" | "failed" | "stale"; error: string | null;
  batchId: string | null; before: unknown; after: unknown;
}

export const EDIT_LEASE_MS = 6 * 60_000;

export interface WorkbookEdit {
  id: string; draftId: string; revision: number; runner: RunRunner;
  status: "queued" | "running" | "done" | "failed"; error: string | null; createdAt: string; lease: string | null; expiresAt?: string | null; stalled?: boolean;
}

export interface EditCheckpoint { number: number; responses?: Json[]; page?: StoredWorkbook["pages"][number]; image?: DraftRendering["pages"][number]; error?: string; pending?: boolean; solves?: RunSolve[] }

type Row = Database["public"]["Tables"]["workbook_edits"]["Row"];
export const editFromRow = (r: Row): WorkbookEdit => ({ id: r.id, draftId: r.draft_id, revision: r.base_revision,
  runner: r.runner as WorkbookEdit["runner"], status: r.status as WorkbookEdit["status"],
  error: r.error, createdAt: r.created_at, lease: r.lease, stalled: Date.parse(r.heartbeat_at) + EDIT_LEASE_MS <= Date.now(), expiresAt: new Date(Date.parse(r.heartbeat_at) + EDIT_LEASE_MS).toISOString() });
export const commentFromRow = (r: Database["public"]["Tables"]["workbook_comments"]["Row"]): ReviewComment => ({
  id: r.id, draftId: r.draft_id, revision: r.revision, page: r.page_number, question: r.question_number,
  x: r.x, y: r.y, note: r.note, item: r.item, actor: { id: r.actor_id, email: r.actor_email }, createdAt: r.created_at,
  status: r.status as ReviewComment["status"], error: r.error, batchId: r.batch_id, before: r.before_value, after: r.after_value,
  route: r.route, resultNote: r.result_note,
});
