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

/**
 * Whether the family is in public.test_accounts: a test family marked as one, not an admin's own (team) family, which
 * the admin pages' test reads also hold. The v2 group's test half (UNI-408 review round 3). Admin session or service key.
 */
export async function isTestAccount(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`test family read: ${error.message}`);
  return data !== null;
}

/** Rows per page of a family list (PostgREST answers at most 1,000), and the most pages one read takes. */
export const FAMILIES_PAGE = 1000;
export const FAMILY_PAGES_MAX = 100;

/** Every parent id of one family list, read in pages by parent id: the whole list, never a silent cut. */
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

/** The parent ids of the whole v2 group (public.is_v2_family): the test families and the v2 list, once each. Service key. */
export async function v2GroupParentIds(db: SupabaseClient<Database>): Promise<string[]> {
  const [tests, listed] = await Promise.all([allParentIds(db, "test_accounts"), allParentIds(db, V2_FAMILIES_TABLE)]);
  return [...new Set([...tests, ...listed])];
}

/** Whether the family is on the v2 group's own list. Read with the admin's session (an admin-only policy). */
export async function onV2List(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from(V2_FAMILIES_TABLE).select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`v2 family read: ${error.message}`);
  if (data !== null && String((data as { parent_id?: unknown }).parent_id).toLowerCase() !== parentId.toLowerCase()) throw new Error("v2 family read: unexpected row");
  return data !== null;
}

/** Why a listed family cannot be turned off yet (admin_set_v2_family's 'admin_v2_family_books_outstanding'). */
export const V2_BOOKS_OUTSTANDING = "This family has v2 workbooks that are not shipped yet. Ship them before turning v2 workbooks off, so no v1 workbook goes out ahead of them.";

export type SetV2Answer = { status: "set" } | { status: "refused"; reason: string };

/**
 * Adds the family to the v2 group's list, or removes it, with the admin's session (admin_set_v2_family). Turning off a
 * family with a v2 book that is not shipped yet is refused with why; any other error throws.
 */
export async function setV2List(db: SupabaseClient<Database>, parentId: string, on: boolean): Promise<SetV2Answer> {
  const { error } = await untyped(db).rpc("admin_set_v2_family", { p_parent: parentId, p_on: on });
  if (error?.message === "admin_v2_family_books_outstanding") return { status: "refused", reason: V2_BOOKS_OUTSTANDING };
  if (error) throw new Error(`[admin] v2 family: ${error.message}`);
  return { status: "set" };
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
