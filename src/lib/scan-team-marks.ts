import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { isUuid } from "@/lib/workbook-content";
import { publishMarkChange } from "@/lib/scan-marking-server";
import { monitorProduct } from "@/lib/product-monitoring";

export interface TeamMarkChoice { item: string; version: number; result: "right" | "wrong" | "blank" }
export function teamMarkChoice(value: unknown): TeamMarkChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some((key) => !["item", "version", "result"].includes(key)) || typeof v.item !== "string" || !isUuid(v.item)
    || typeof v.version !== "number" || !Number.isSafeInteger(v.version) || v.version < 1 || v.version > 999_999_999
    || (v.result !== "right" && v.result !== "wrong" && v.result !== "blank")) return null;
  return { item: v.item, version: v.version, result: v.result };
}

export const teamMarkNeedsPhoto = (a: { eligible: boolean; hasEvent: boolean; photo: string | null }) => a.eligible && !a.hasEvent && !a.photo;

export type TeamMarkResult =
  | { status: "saved"; version: number; recoveryPending: boolean }
  | { status: "conflict" | "not_waiting" | "no_photo"; version: number }
  | { status: "refused" };
export async function setScanTeamMark(adminDb: SupabaseClient<Database>, serviceDb: SupabaseClient<Database>, choice: TeamMarkChoice): Promise<TeamMarkResult> {
  const failure = (code: string) => { monitorProduct("scan.team_mark_failed"); return new Error(code); };
  let r;
  try { r = await adminDb.rpc("admin_set_scan_mark", { p_item: choice.item, p_version: choice.version, p_result: choice.result }); }
  catch { throw failure("team_mark_store"); }
  if (r.error) throw failure("team_mark_store");
  const v = r.data;
  if (v === "refused") return { status: "refused" };
  if (!v || typeof v !== "object" || Array.isArray(v) || typeof v.version !== "number") throw failure("team_mark_shape");
  if (v.status === "conflict" || v.status === "not_waiting" || v.status === "no_photo") return { status: v.status, version: v.version };
  if (v.status !== "saved" || typeof v.parent !== "string" || typeof v.child !== "string") throw failure("team_mark_shape");
  monitorProduct("scan.team_mark_saved", { count: 1 });
  const recoveryPending = await publishMarkChange(serviceDb, v.parent, v.child);
  if (recoveryPending) monitorProduct("scan.recovery_failed", { step: "profile" });
  return { status: "saved", version: v.version, recoveryPending };
}

export interface TeamQueueItem {
  item: string; parent: string; child: string; childName: string; book: number; page: number; question: number;
  photo: string | null; issue: string | null; read: string | null; since: string; testFamily: boolean;
}
const text = (v: unknown) => (typeof v === "string" ? v : null);
export async function readScanTeamQueue(adminDb: SupabaseClient<Database>, limit = 100, { withTests = false } = {}): Promise<{ items: TeamQueueItem[]; total: number; realTotal: number }> {
  if (!withTests) return readQueueOnce(adminDb, limit, false);
  const [real, all] = await Promise.all([readQueueOnce(adminDb, limit, false), readQueueOnce(adminDb, limit, true)]);
  const items = [...real.items, ...all.items.filter((i) => i.testFamily)].slice(0, limit);
  return { items, total: all.total, realTotal: real.realTotal };
}

async function readQueueOnce(adminDb: SupabaseClient<Database>, limit: number, withTests: boolean): Promise<{ items: TeamQueueItem[]; total: number; realTotal: number }> {
  const r = await adminDb.rpc("admin_scan_team_queue_v2", { p_limit: limit, p_with_tests: withTests });
  if (r.error || !Array.isArray(r.data)) throw new Error("team_queue_store");
  const items = r.data.map((row: Record<string, unknown>) => {
    if (typeof row.item_id !== "string" || typeof row.parent_id !== "string" || typeof row.child_id !== "string"
      || typeof row.question_number !== "number" || typeof row.page_number !== "number" || typeof row.book !== "number"
      || typeof row.waiting_since !== "string") throw new Error("team_queue_shape");
    return { item: row.item_id, parent: row.parent_id, child: row.child_id, childName: text(row.child_name) ?? "", book: row.book,
      page: row.page_number, question: row.question_number, photo: text(row.photo_id), issue: text(row.issue), read: text(row.read_text),
      since: row.waiting_since, testFamily: row.test_family === true };
  });
  const first = r.data[0] as { total?: unknown; real_total?: unknown } | undefined;
  const total = first ? Number(first.total) : 0, realTotal = first ? Number(first.real_total) : 0;
  if (!Number.isSafeInteger(total) || total < items.length || !Number.isSafeInteger(realTotal) || realTotal < 0
    || realTotal < items.filter((i) => !i.testFamily).length || (!withTests && (realTotal !== total || items.some((i) => i.testFamily)))) throw new Error("team_queue_shape");
  return { items, total, realTotal };
}
