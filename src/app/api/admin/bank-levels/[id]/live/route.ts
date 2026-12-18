import { makeLevelLive } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/bank-levels/[id]/live">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => makeLevelLive(store, id, body, actor));
}
