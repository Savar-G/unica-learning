import { FOUNDER_NAME, STALE_REASON, founderFromAdminName, isFounderAction, isStale, parseCurriculumAction, signoffWrites } from "@/lib/admin-curriculum";
import { curriculumLevel } from "@/lib/admin-curriculum-levels";
import { supabaseCurriculumStore } from "@/lib/admin-curriculum-store";
import { adminSession } from "@/lib/admin-store";
import { adminClient } from "@/lib/supabase-auth";

// UNI-284: a change on the Curriculum page. Body { action, level, ... } (parseCurriculumAction). A founder's sign-off is
// recorded only for the founder whose admin_users name the signed-in admin has: the browser's word is never trusted.
// Any admin marks a missing opening sheet sent. A sign-off sends the updated_at the page saw (expectedUpdatedAt); when
// the founder's stored rows changed since (another tab), the write is refused with 409, so "Approve all" never writes
// over a later withdrawal. Answers { ok: true } or { ok: false, error } (400, 403, 503), { ok: false, reason } (409);
// 404 for everyone who is not an admin.
export async function POST(request: Request) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const text = await request.text();
  let body: unknown = null;
  try { body = text.length <= 2048 ? JSON.parse(text) : null; } catch { body = null; }
  const parsed = parseCurriculumAction(body, curriculumLevel);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  const action = parsed.action;
  const data = curriculumLevel(action.level)!;
  const db = adminClient();
  if (!db) return Response.json({ ok: false, error: "Saving is not available right now. Try again soon." }, { status: 503 });
  const store = supabaseCurriculumStore(db);
  const actor = { id: admin.userId, email: admin.email };
  const at = new Date().toISOString();
  try {
    if (!isFounderAction(action)) {
      await store.saveSheet(action.level, action.sheetCode, action.sent ? "sent" : "needed", actor, at);
      return Response.json({ ok: true, sheetCode: action.sheetCode, status: action.sent ? "sent" : "needed" });
    }
    const founder = founderFromAdminName(await store.adminName(admin.userId));
    if (!founder || (action.founder && action.founder !== founder)) {
      return Response.json({ ok: false, error: "Only Savar or Cedric can record founder approval." }, { status: 403 });
    }
    if (isStale(action, await store.signoffStamps(action.level, founder))) {
      return Response.json({ ok: false, reason: STALE_REASON, error: STALE_REASON }, { status: 409 });
    }
    const rows = signoffWrites(action, founder, data);
    await store.saveSignoffs(action.level, rows, actor, at);
    return Response.json({ ok: true, founder, name: FOUNDER_NAME[founder], saved: rows.length });
  } catch (e) {
    console.error("[curriculum] save failed", action.action, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "Could not save. Try again." }, { status: 503 });
  }
}
