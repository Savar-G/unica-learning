import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { lowerWorkbookWords } from "@/lib/lower-book";
import { adminClient } from "@/lib/supabase-auth";
import { markWorkbook } from "@/lib/workbook-ship";
import { workbookShipStore } from "@/lib/workbook-ship-store";

// #314: mark a stored workbook printed (from approved) or shipped (from printed). Body { to }. Answers
// { ok: true, at, firstShipped } (the child's first shipped workbook: the page leads to "Workbook delivered: start plan")
// or { ok: false, reason } (409). Admins only: everyone else gets 404.
// UNI-383: shipping to a child placed lower since the draft answers { ok: false, confirmLevel: "Level 2" } (409) until the
// body carries those words as `placedLevel`.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/status">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as { to?: unknown; placedLevel?: unknown } | null;
  const to = body?.to;
  if (to !== "printed" && to !== "shipped") return Response.json({ ok: false, reason: "the new status is not printed or shipped" }, { status: 400 });
  const db = adminClient();
  if (!db) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  try {
    const confirmLevel = to === "shipped" ? await lowerWorkbookWords(db, id.toLowerCase(), body?.placedLevel) : null;
    if (confirmLevel) return Response.json({ ok: false, confirmLevel }, { status: 409 });
    const result = await markWorkbook(workbookShipStore(db), { workbookId: id.toLowerCase(), to, actor: { id: admin.userId, email: admin.email } });
    if (result.status === "not-found") return new Response("Not found", { status: 404 });
    if (result.status === "refused") return Response.json({ ok: false, reason: result.reason }, { status: 409 });
    return Response.json({ ok: true, at: result.at, firstShipped: result.firstShipped });
  } catch (e) {
    console.error("[workbook ship] mark failed", id, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
