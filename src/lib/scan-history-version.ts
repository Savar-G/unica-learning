import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { markingCommand } from "@/lib/scan-marking-reader";

export interface HistoryQuestion { child: string; workbook?: string; status: string; after?: string; limit: number }

const ROW_CAP = 1000;
const STATE = `id,number,printed_revision,children!workbooks_child_fkey!inner(first_name),
  workbook_pages!workbook_pages_workbook_fkey(id,
    scan_photos!scan_page_family(id,state,created_at,expires_at,sent_at),
    scan_marking_jobs!scan_marking_jobs_page_id_workbook_id_parent_id_fkey(photo_id,state,blocked_reason),
    scan_marking_items!scan_marking_items_page_id_workbook_id_parent_id_fkey(result_version))` as const;

const by = <T>(key: (row: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

export async function scanHistoryVersion(db: SupabaseClient<Database>, parent: string, question: HistoryQuestion, now: number): Promise<{ version: string | null } | null> {
  const { child, workbook } = question;
  const shipped = db.from("workbooks").select(STATE).eq("parent_id", parent).eq("child_id", child).eq("status", "shipped");
  const [revision, { data: books, error }] = await Promise.all([
    markingCommand(db)("revision", parent, null, null, { child }),
    workbook ? shipped.eq("id", workbook) : shipped,
  ]);
  if (revision === null) return null;
  if (typeof revision !== "number") throw new Error("history_shape");
  if (error) {
    console.error("[scan history] change check failed", error.code);
    return { version: null };
  }
  let capped = books.length >= ROW_CAP;
  const whole = <T>(rows: T[]) => { if (rows.length >= ROW_CAP) capped = true; return rows; };
  const state = books.sort(by(b => b.id)).map(b => [b.id, b.number, b.printed_revision, b.children.first_name,
    whole(b.workbook_pages).sort(by(p => p.id)).map(p => [p.id,
      whole(p.scan_photos).sort(by(s => s.id)).map(s => [s.id, s.state, s.created_at, s.expires_at, s.sent_at, Date.parse(s.expires_at) > now]),
      whole(p.scan_marking_jobs).sort(by(j => j.photo_id)).map(j => [j.photo_id, j.state, j.blocked_reason]),
      whole(p.scan_marking_items).map(m => m.result_version).sort((a, b) => a - b),
    ])]);
  if (capped) return { version: null };
  const asked = [parent, child, workbook ?? null, question.status, question.after ?? null, question.limit];
  return { version: createHash("sha256").update(JSON.stringify([process.env.VERCEL_GIT_COMMIT_SHA ?? null, asked, revision, state])).digest("hex") };
}
