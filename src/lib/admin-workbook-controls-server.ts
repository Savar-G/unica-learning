import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { adminSession } from "@/lib/admin-store";
import type { ControlActor, ControlResult, WorkbookControlsStore } from "@/lib/admin-workbook-controls";
import { adminClient } from "@/lib/supabase-auth";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { workbookStartStore } from "@/lib/workbook-v2-publish/make-book-server";

// UNI-407: the database side of the three audited admin actions (src/lib/admin-workbook-controls.ts), with the service
// role after the admin check. Each call is one function of migration 20261213203436_admin_workbook_controls, which
// writes its change and its audit entry together; a failed call throws, so the action answers unavailable.

/**
 * The three functions are new, so the generated database types do not list them until the migration is applied and
 * the types are generated again (npm run db:types). This one narrow signature calls them meanwhile.
 */
type ControlRpc = (fn: "admin_void_workbook" | "admin_make_bank_level_live" | "admin_set_child_start_sheet", args: Record<string, unknown>)
  => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export function workbookControlsStore(db: SupabaseClient<Database>): WorkbookControlsStore {
  const client = db as unknown as { rpc: ControlRpc };
  const call = async (fn: Parameters<ControlRpc>[0], args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  return {
    voidWorkbook: (workbookId, reason, actor) =>
      call("admin_void_workbook", { p_workbook: workbookId, p_reason: reason, p_by: actor.id, p_by_email: actor.email || null }),
    makeLevelLive: (levelId, read, actor) => call("admin_make_bank_level_live", {
      p_level: levelId, p_expected: read.expected, p_snapshot: read.snapshotId, p_snapshot_version: read.snapshotVersion,
      p_by: actor.id, p_by_email: actor.email || null,
    }),
    setStartSheet: (w, actor) => call("admin_set_child_start_sheet", {
      p_child: w.childId, p_level: w.levelId, p_topic: w.topicId, p_start_sheet: w.sheetId, p_snapshot_hash: w.snapshotHash,
      p_by: actor.id, p_by_email: actor.email || null,
    }),
    liveSnapshot: (levelId) => workbookStartStore(db).liveSnapshot(levelId),
  };
}

const MOST_BODY_CHARS = 4096;

/**
 * One admin control route: admins only (404 for everyone else), the site's own origin (403), a JSON body of at most
 * 4 KB, then the action with the service role. Answers { ok: true, already, line } (200) or { ok: false, line } with
 * the action's status.
 */
export async function controlRoute(
  request: Request,
  run: (store: WorkbookControlsStore, body: unknown, actor: ControlActor) => Promise<ControlResult>,
): Promise<Response> {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const text = await request.text().catch(() => "");
  let body: unknown = null;
  try { body = text.length <= MOST_BODY_CHARS ? JSON.parse(text) : null; } catch { body = null; }
  const db = adminClient();
  if (!db) return Response.json({ ok: false, line: "The database is unavailable. Nothing was changed. Try again later." }, { status: 503 });
  const result = await run(workbookControlsStore(db), body, { id: admin.userId, email: admin.email });
  return result.ok ? Response.json(result) : Response.json({ ok: false, line: result.line }, { status: result.status });
}

export interface StartSheetForm {
  /** The child's start in the bank, if it has one: the form then shows it instead. */
  start: { levelId: string; sheetId: string | null } | null;
  /** The live bank levels, by position: the levels a start sheet can be set in. */
  levels: { id: string; name: string }[];
}

/**
 * UNI-407: what "Set start sheet" shows on a test family's child page, read with the service role (the bank tables are
 * service-role only) after the admin check. Null when it cannot be read: the page then shows a note, not the form.
 */
export async function loadStartSheetForm(childId: string): Promise<StartSheetForm | null> {
  const db = adminClient();
  if (!db) return null;
  const [state, levels] = await Promise.all([
    db.from("child_bank_state").select("level_id,start_sheet_id").eq("child_id", childId).order("created_at", { ascending: false }).limit(1),
    db.from("bank_levels").select("id,display_name").eq("status", "live").order("position").order("id"),
  ]);
  if (state.error || levels.error) {
    console.error("[admin controls] start sheet form read failed", state.error?.message ?? levels.error?.message);
    return null;
  }
  const row = state.data[0];
  return {
    start: row ? { levelId: row.level_id, sheetId: row.start_sheet_id } : null,
    levels: levels.data.map((l) => ({ id: l.id, name: levelLabel(l.display_name) })),
  };
}
