import { adminSession } from "@/lib/admin-store";
import { setV2Family } from "@/lib/admin-v2-family";
import { isUuid } from "@/lib/assessment-store";

// UNI-408: puts a family on the v2 workbook list, or takes it off (public.workbook_v2_families). A family on the list
// gets v2 workbooks and stays a real family everywhere else (shown, counted). Body { on }. Same checks as the test
// family switch: a live admin (everyone else gets 404), the site's own origin, and JSON. The database function records
// who added the family and when. Turning off a family with a v2 book that is not shipped yet is a 409 with why in
// `error`, which the switch shows.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/parents/[id]/v2">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  let on: unknown;
  try { on = (await request.json()).on; }
  catch { return Response.json({ ok: false }, { status: 400 }); }
  if (typeof on !== "boolean") return Response.json({ ok: false }, { status: 400 });
  try {
    const answer = await setV2Family(admin, id.toLowerCase(), on);
    if (answer.status === "refused") return Response.json({ ok: false, error: answer.reason }, { status: 409 });
    return Response.json({ ok: true, on });
  } catch (e) {
    console.error("[admin] v2 family failed", e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 503 });
  }
}
