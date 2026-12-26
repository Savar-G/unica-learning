import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import { PROBLEM_ACTIONS } from "@/lib/problems";
import { updateProblem } from "@/lib/problems-server";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/problems/[id]">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as { action?: unknown } | null;
  const action = PROBLEM_ACTIONS.find((a) => a === body?.action);
  if (!action || findUnknownKeysDeep(body, { action: "primitive" }).length) return Response.json({ ok: false, message: "That did not work. Refresh this page and try again." }, { status: 400 });
  try {
    if (await updateProblem(admin, id.toLowerCase(), action)) return Response.json({ ok: true });
    return Response.json({ ok: false, message: "Somebody already changed this problem. Refresh this page to see it." }, { status: 409 });
  } catch {
    return Response.json({ ok: false, message: "That did not save. Refresh this page before you try again." }, { status: 503 });
  }
}
