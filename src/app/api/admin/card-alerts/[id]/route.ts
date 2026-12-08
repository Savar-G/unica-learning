import { adminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { resolveCardAlert } from "@/lib/card-alerts-server";

// An admin marks a card alert resolved (UNI-360) after following up with the family. Same-origin JSON POST only.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/card-alerts/[id]">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  try {
    if (await resolveCardAlert(admin, id.toLowerCase())) return Response.json({ ok: true });
    return Response.json({ ok: false, message: "This alert is already resolved. Refresh this page." }, { status: 409 });
  } catch {
    return Response.json({ ok: false, message: "This alert could not be marked resolved. Refresh this page before you try again." }, { status: 503 });
  }
}
