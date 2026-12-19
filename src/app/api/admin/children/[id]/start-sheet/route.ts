import { setStartSheet } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/children/[id]/start-sheet">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => setStartSheet(store, id, body, actor));
}
