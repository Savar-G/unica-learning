// The v2 workbook group (UNI-408, migration 20261208183257_workbook_v2_families): the families that may get v2 workbooks,
// v2 marking and a next v2 book. A test family (public.test_accounts) is in it, as before, and so is a real family an
// admin added on the family's admin page (public.workbook_v2_families). Such a family stays a real family everywhere
// else: shown with "Show test families" off, counted, in the team marking queue and in retention.
//
// The generated types (npm run db:types) gain the new table and functions only after the migration is applied, so these
// few calls go through a client without the generated types, and every answer is checked here before it is used.
// Once database.types.ts has them, the calls can use the typed client directly.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export const V2_FAMILIES_TABLE = "workbook_v2_families";

type Untyped = SupabaseClient;
const untyped = (db: SupabaseClient<Database>): Untyped => db as unknown as Untyped;

/** Whether the family may get v2 workbooks (public.is_v2_family: a test family, or one in the v2 group). Service key. */
export async function isV2Family(db: SupabaseClient<Database>, parentId: string, signal?: AbortSignal): Promise<boolean> {
  // A read: a GET, so a check before any write stays a read (is_v2_family is stable and takes no lock).
  const call = untyped(db).rpc("is_v2_family", { p: parentId }, { get: true });
  const { data, error } = await (signal ? call.abortSignal(signal) : call);
  if (error) throw new Error(`v2 family check: ${error.message}`);
  if (typeof data !== "boolean") throw new Error("v2 family check: unexpected answer");
  return data;
}

/** The parent ids in the v2 group's own list (not the test families), at most `max`; more than `max` is a fault. */
export async function listedV2Families(db: SupabaseClient<Database>, max: number): Promise<string[]> {
  const { data, error, count } = await untyped(db).from(V2_FAMILIES_TABLE).select("parent_id", { count: "exact" }).order("parent_id").limit(max);
  if (error || !Array.isArray(data)) throw new Error("v2 families read");
  if ((count ?? 0) > data.length) throw new Error("v2 families read: more families than one read takes");
  return data.map((row: unknown) => {
    const id = (row as { parent_id?: unknown } | null)?.parent_id;
    if (typeof id !== "string") throw new Error("v2 families read: unexpected row");
    return id;
  });
}

/** Whether the family is on the v2 group's own list. Read with the admin's session (an admin-only policy). */
export async function onV2List(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from(V2_FAMILIES_TABLE).select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`v2 family read: ${error.message}`);
  if (data !== null && (data as { parent_id?: unknown }).parent_id !== parentId) throw new Error("v2 family read: unexpected row");
  return data !== null;
}

/** Adds the family to the v2 group's list, or removes it, with the admin's session (admin_set_v2_family). */
export async function setV2List(db: SupabaseClient<Database>, parentId: string, on: boolean): Promise<void> {
  const { error } = await untyped(db).rpc("admin_set_v2_family", { p_parent: parentId, p_on: on });
  if (error) throw new Error(`[admin] v2 family: ${error.message}`);
}

export type ApproveV2Answer = { status: "approved"; workbookId: string; at: string } | { status: "refused"; reason: string };

/** approve_v2_workbook, service key: a v2 draft becomes approved, with its 'workbook-approved' audit entry. */
export async function approveV2Workbook(db: SupabaseClient<Database>, o: { workbookId: string; actor: { id: string; email: string } }): Promise<ApproveV2Answer> {
  const { data, error } = await untyped(db).rpc("approve_v2_workbook", { p_workbook: o.workbookId, p_by: o.actor.id, p_by_email: o.actor.email });
  if (error) throw new Error(`v2 workbook approve: ${error.message}`);
  const a = data as { status?: unknown; workbookId?: unknown; at?: unknown; reason?: unknown } | null;
  if (a?.status === "approved" && a.workbookId === o.workbookId && typeof a.at === "string" && !Number.isNaN(Date.parse(a.at))) {
    return { status: "approved", workbookId: o.workbookId, at: new Date(a.at).toISOString() };
  }
  if (a?.status === "refused" && typeof a.reason === "string") return { status: "refused", reason: a.reason };
  throw new Error("v2 workbook approve: unexpected answer");
}
