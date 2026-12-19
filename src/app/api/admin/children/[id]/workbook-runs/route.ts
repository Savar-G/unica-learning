import { after } from "next/server";
import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { lowerPlacement, lowerPlacementProblem } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { workbookRunner } from "@/lib/workbook-ai";
import { startWorkbookRun } from "@/lib/workbook-job";
import { routeWorkbookRun, workbookRunStore } from "@/lib/workbook-job-store";
import { runWorkbookJobNow } from "@/lib/workbook-job-server";
import { makeBookAnswer, v2NextBookEnabled } from "@/lib/workbook-v2-publish/make-book";

export const maxDuration = 300;

export async function POST(request: Request, ctx: RouteContext<"/api/admin/children/[id]/workbook-runs">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const db = adminClient();
  if (!db) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  try {
    const v2 = v2NextBookEnabled({ WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK }) ? (await import("@/lib/workbook-v2-publish/make-book-server")).v2NextBookServer() : null;
    if (v2 && await v2.handles(id.toLowerCase())) {
      const answer = makeBookAnswer(await v2.make(id.toLowerCase()));
      if (answer) return Response.json(answer.body, { status: answer.status });
    }
    const lower = await lowerPlacement(db, id.toLowerCase());
    if (lower) return Response.json({ ok: false, reason: "placed-lower", error: lowerPlacementProblem(lower) }, { status: 409 });
    const start = await startWorkbookRun(workbookRunStore(db), id.toLowerCase(), { id: admin.userId, email: admin.email });
    if (start.status === "refused") return Response.json({ ok: false, error: start.reason }, { status: 409 });
    if (start.status === "busy") return Response.json({ ok: false, error: "busy", runId: start.runId }, { status: 409 });
    const runner = workbookRunner();
    if (runner === "mac") {
      await routeWorkbookRun(db, start.runId, "mac");
      return Response.json({ ok: true, runId: start.runId, runner });
    }
    await routeWorkbookRun(db, start.runId, "server");
    const origin = new URL(request.url).origin;
    after(() => runWorkbookJobNow(start.runId, { origin, resume: start.status === "stalled" }));
    return Response.json({ ok: true, runId: start.runId, runner });
  } catch (e) {
    console.error("[workbook job] start failed", id, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
