import { voidWorkbook } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

// UNI-407: "Void this workbook" on the admin workbook page. Body { reason }. Voids an unshipped v1 workbook (a draft or
// approved book) with its audit entry, in one database transaction; the book stays as history and no longer holds back
// the child's v2 start, next book number or v2 publish. Answers { ok: true, already, line } or { ok: false, line }
// (400, 404, 409, 503). Admins only: everyone else gets 404.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/void">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => voidWorkbook(store, id, body, actor));
}
