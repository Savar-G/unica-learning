import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { scanChecksDecision, type Env } from "@/lib/scan-marking-access";
import { openMarksReadyNotice } from "@/lib/marks-ready-server";
import { scanObstacle } from "@/lib/scan-obstacle";

export const HOLD_SECONDS = 10;
export const MAX_HOLD_SECONDS = 600;

export type SendDecide = (parent: string, child: string) => Promise<{ open: boolean; reason: string }>;
const decideOf = (db: SupabaseClient<Database>, env: Env): SendDecide =>
  async (parent, child) => {
    try {
      const decision = await scanChecksDecision(db, parent, env, { child });
      if (decision.reason === "read_failed") monitorProduct("scan.recovery_failed", { step: "send" });
      return decision;
    } catch { monitorProduct("scan.recovery_failed", { step: "send" }); return { open: false, reason: "read_failed" }; }
  };

export interface ChildSend { child: string; sent: string[] }
export class ReportedScanSendError extends Error {
  constructor() { super("scan_send_failed"); }
}
export interface FamilySend {
  open: boolean;
  sent: string[];
  byChild: ChildSend[];
  closed: { child: string; ids: string[]; reason: string }[];
  failed: string[];
}

export async function photosByChild(db: SupabaseClient<Database>, parent: string, ids: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await db.from("scan_photos").select("id,child_id").eq("parent_id", parent).in("id", [...new Set(ids)]);
  if (rows.error) throw new Error("scan_send_read");
  const groups = new Map<string, string[]>();
  for (const r of rows.data ?? []) groups.set(r.child_id, [...(groups.get(r.child_id) ?? []), r.id]);
  return groups;
}

export async function sendGroups(db: SupabaseClient<Database>, parent: string, groups: ReadonlyMap<string, readonly string[]>, decide: SendDecide,
  send: "send_scan_photos" | "send_due_scan_photos" = "send_scan_photos"): Promise<FamilySend> {
  const out: FamilySend = { open: false, sent: [], byChild: [], closed: [], failed: [] };
  let failed = 0, tried = 0;
  for (const [child, ids] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const decision = await decide(parent, child);
    if (!decision.open) {
      scanObstacle(db, parent, child, "send_closed");
      out.closed.push({ child, ids: [...ids], reason: decision.reason });
      continue;
    }
    out.open = true; tried++;
    const args = { p_parent: parent, p_child: child, p_ids: [...new Set(ids)] };
    const { data, error } = send === "send_scan_photos"
      ? await db.rpc("send_scan_photos_receipt", args)
      : await db.rpc(send, args);
    if (error) { monitorProduct("scan.send_failed", { count: ids.length, photoId: ids[0] }); failed++; out.failed.push(...ids); continue; }
    const receipt = send === "send_scan_photos" && Array.isArray(data) && typeof data[0] === "object" ? data[0] : null;
    const sent = receipt ? receipt.sent : send === "send_due_scan_photos" && Array.isArray(data) ? data as string[] : [];
    const newlySent = receipt ? receipt.newly_sent : send === "send_due_scan_photos" ? sent : [];
    if (send === "send_scan_photos" && sent.length < args.p_ids.length) scanObstacle(db, parent, child, "send_refused");
    out.byChild.push({ child, sent });
    out.sent.push(...sent);
    if (newlySent.length) {
      monitorProduct("scan.send_accepted", { count: newlySent.length });
      await openMarksReadyNotice(db, parent, child, newlySent);
    }
  }
  if (tried && failed === tried) throw new ReportedScanSendError();
  out.sent.sort();
  return out;
}

export async function sendFamilyPhotos(db: SupabaseClient<Database>, parent: string, ids: readonly string[], env: Env = process.env, decide: SendDecide = decideOf(db, env)): Promise<FamilySend> {
  return sendGroups(db, parent, await photosByChild(db, parent, ids), decide);
}

const SETTLED_CLOSED = new Set(["not_test_family", "child_unknown", "no_plan", "ended"]);
export const DEFER_SECONDS = 3600;

export interface DueSend { parent: string; byChild: ChildSend[] }

export async function sendDuePhotos(db: SupabaseClient<Database>, o: { parent?: string; limit?: number; env?: Env; decide?: SendDecide } = {}): Promise<DueSend[]> {
  const env = o.env ?? process.env, decide = o.decide ?? decideOf(db, env);
  let rows: { id: string; parent_id: string; child_id: string }[];
  try {
    const due = await db.rpc("due_scan_sends", { p_parent: o.parent ?? null, p_limit: o.limit ?? 100 });
    if (due.error || !Array.isArray(due.data)) { monitorProduct("scan.recovery_failed", { step: "send" }); return []; }
    rows = due.data;
  } catch { monitorProduct("scan.recovery_failed", { step: "send" }); return []; }
  const families = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    const children = families.get(r.parent_id) ?? new Map<string, string[]>();
    children.set(r.child_id, [...(children.get(r.child_id) ?? []), r.id]);
    families.set(r.parent_id, children);
  }
  const out: DueSend[] = [];
  const defer = async (parent: string, ids: string[]) => {
    if (!ids.length) return;
    try {
      const result = await db.rpc("defer_scan_sends", { p_parent: parent, p_ids: ids, p_seconds: DEFER_SECONDS });
      if (result.error) monitorProduct("scan.recovery_failed", { step: "send" });
    } catch { monitorProduct("scan.recovery_failed", { step: "send" }); }
  };
  for (const [parent, groups] of families) {
    try {
      const result = await sendGroups(db, parent, groups, decide, "send_due_scan_photos");
      const settled = result.closed.filter((c) => SETTLED_CLOSED.has(c.reason)).flatMap((c) => c.ids);
      if (settled.length) {
        const released = await db.rpc("release_scan_holds", { p_parent: parent, p_ids: settled });
        if (released.error) monitorProduct("scan.recovery_failed", { step: "send" });
      }
      await defer(parent, [...result.closed.filter((c) => !SETTLED_CLOSED.has(c.reason)).flatMap((c) => c.ids), ...result.failed]);
      if (result.sent.length) out.push({ parent, byChild: result.byChild.filter((c) => c.sent.length) });
    } catch (error) {
      if (!(error instanceof ReportedScanSendError)) monitorProduct("scan.recovery_failed", { step: "send" });
      await defer(parent, [...groups.values()].flat());
    }
  }
  return out;
}
