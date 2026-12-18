import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { newMarksView } from "@/lib/next-book-refresh";
import { draftNewMarksOnServer } from "@/lib/next-book-refresh-server";
import { nextBookWiring } from "@/lib/next-book-planner";
import { adminClient } from "@/lib/supabase-auth";

export async function GET(_request: Request, ctx: RouteContext<"/api/admin/workbooks/runs/[id]/new-marks">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const db = adminClient();
  const ready = nextBookWiring() !== null;
  if (!db) return Response.json({ state: "unavailable", ready });
  const run = await db.from("workbook_runs").select("draft_id, snapshot_id").eq("id", id.toLowerCase()).maybeSingle();
  if (run.error) return Response.json({ state: "unavailable", ready });
  if (!run.data?.draft_id) return new Response("Not found", { status: 404 });
  if (!run.data.snapshot_id) return Response.json({ state: "none" });
  const marks = await draftNewMarksOnServer(db, run.data.draft_id);
  return Response.json(marks.kind === "none" ? { state: "unavailable", ready } : newMarksView(marks, ready), { headers: { "cache-control": "no-store" } });
}
