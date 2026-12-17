import { makeLevelLive } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

// UNI-407: "Make this level live" on Workbooks > Bank check. Body { expected }: the level's last change time as the
// page read it. Makes a draft level live only when its newest frozen version is a full workbook freeze, through
// bank_write_level, with its audit entry in the same transaction. Answers { ok: true, already, line } or
// { ok: false, line } (400, 404, 409, 503). Admins only: everyone else gets 404.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/bank-levels/[id]/live">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => makeLevelLive(store, id, body, actor));
}
