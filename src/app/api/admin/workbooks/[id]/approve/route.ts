import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { lowerWorkbookWords } from "@/lib/lower-book";
import { adminClient } from "@/lib/supabase-auth";
import { approveV2Draft } from "@/lib/workbook-ship";
import { workbookShipStore } from "@/lib/workbook-ship-store";

// UNI-408: "Approve" on a v2 book's draft. The v2 book job stores a v2 book as a draft with its PDF and no workbook run,
// so the run page's approval (/api/admin/workbooks/runs/[id]/approve) never reaches it. Moves the draft to approved with
// the same 'workbook-approved' audit entry; then the book is printed, shipped and delivered as any approved workbook
// (/api/admin/workbooks/[id]/status, /api/admin/workbooks/[id]/delivery). Refuses anything that is not a v2 draft with
// its PDF. Answers { ok: true, at } or { ok: false, reason } (409). Admins only: everyone else gets 404.
// UNI-383: a child placed lower since the draft: { ok: false, confirmLevel: "Level 2" } (409) until the body carries those
// words as `placedLevel`.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/approve">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const placedLevel = (await request.json().catch(() => null) as { placedLevel?: unknown } | null)?.placedLevel;
  const db = adminClient();
  if (!db) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  try {
    const confirmLevel = await lowerWorkbookWords(db, id.toLowerCase(), placedLevel);
    if (confirmLevel) return Response.json({ ok: false, confirmLevel }, { status: 409 });
    const result = await approveV2Draft(workbookShipStore(db), { workbookId: id.toLowerCase(), actor: { id: admin.userId, email: admin.email } });
    if (result.status === "not-found") return new Response("Not found", { status: 404 });
    if (result.status === "refused") return Response.json({ ok: false, reason: result.reason }, { status: 409 });
    return Response.json({ ok: true, at: result.at });
  } catch (e) {
    console.error("[workbook ship] v2 approve failed", id, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
