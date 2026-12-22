import { setFreeMonth } from "@/lib/admin-free-month";
import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { findUnknownKeysDeep } from "@/lib/input-validation";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/parents/[id]/free-month">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const body: { on?: unknown } | null = await request.json().catch(() => null);
  const on = body?.on;
  if (typeof on !== "boolean" || findUnknownKeysDeep(body, { on: "primitive" }).length) return Response.json({ ok: false }, { status: 400 });
  try {
    const answer = await setFreeMonth(admin, id.toLowerCase(), on);
    if (answer === "not_found") return new Response("Not found", { status: 404 });
    if (answer !== "saved") return Response.json({ ok: false, error: answer }, { status: 409 });
    return Response.json({ ok: true, on });
  } catch (e) {
    console.error("[admin] free month failed", e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 503 });
  }
}
