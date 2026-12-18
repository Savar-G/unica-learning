import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export const V2_FAMILIES_TABLE = "workbook_v2_families";

type Untyped = SupabaseClient;
const untyped = (db: SupabaseClient<Database>): Untyped => db as unknown as Untyped;

export async function isV2Family(db: SupabaseClient<Database>, parentId: string, signal?: AbortSignal): Promise<boolean> {
  const call = untyped(db).rpc("is_v2_family", { p: parentId }, { get: true });
  const { data, error } = await (signal ? call.abortSignal(signal) : call);
  if (error) throw new Error(`v2 family check: ${error.message}`);
  if (typeof data !== "boolean") throw new Error("v2 family check: unexpected answer");
  return data;
}

export async function isTestAccount(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`test family read: ${error.message}`);
  return data !== null;
}

// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
export const FAMILIES_PAGE = 1000;
export const FAMILY_PAGES_MAX = 100;

async function allParentIds(db: SupabaseClient<Database>, table: "test_accounts" | typeof V2_FAMILIES_TABLE): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 0, after: string | null = null; ; page++) {
    if (page >= FAMILY_PAGES_MAX) throw new Error("v2 families read: more families than the read takes");
    let query = untyped(db).from(table).select("parent_id");
    if (after !== null) query = query.gt("parent_id", after);
    const { data, error } = await query.order("parent_id").limit(FAMILIES_PAGE);
    if (error || !Array.isArray(data)) throw new Error("v2 families read");
    for (const row of data as unknown[]) {
      const id = (row as { parent_id?: unknown } | null)?.parent_id;
      if (typeof id !== "string") throw new Error("v2 families read: unexpected row");
      ids.push(id);
    }
    if (data.length < FAMILIES_PAGE) return ids;
    after = ids[ids.length - 1];
  }
}

export async function v2GroupParentIds(db: SupabaseClient<Database>): Promise<string[]> {
  const [tests, listed] = await Promise.all([allParentIds(db, "test_accounts"), allParentIds(db, V2_FAMILIES_TABLE)]);
  return [...new Set([...tests, ...listed])];
}

export async function onV2List(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from(V2_FAMILIES_TABLE).select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`v2 family read: ${error.message}`);
  if (data !== null && String((data as { parent_id?: unknown }).parent_id).toLowerCase() !== parentId.toLowerCase()) throw new Error("v2 family read: unexpected row");
  return data !== null;
}

export const V2_BOOKS_OUTSTANDING = "This family has v2 workbooks that are not shipped yet. Ship them before turning v2 workbooks off, so no v1 workbook goes out ahead of them.";

export type SetV2Answer = { status: "set" } | { status: "refused"; reason: string };

export async function setV2List(db: SupabaseClient<Database>, parentId: string, on: boolean): Promise<SetV2Answer> {
  const { error } = await untyped(db).rpc("admin_set_v2_family", { p_parent: parentId, p_on: on });
  if (error?.message === "admin_v2_family_books_outstanding") return { status: "refused", reason: V2_BOOKS_OUTSTANDING };
  if (error) throw new Error(`[admin] v2 family: ${error.message}`);
  return { status: "set" };
}

export type ApproveV2Answer = { status: "approved"; workbookId: string; at: string } | { status: "refused"; reason: string };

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
