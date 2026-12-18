import { voidWorkbook } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/void">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => voidWorkbook(store, id, body, actor));
}
