import { adminSession, workbookPdfUrl } from "@/lib/admin-store";

export async function GET(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/pdf">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const url = await workbookPdfUrl(admin, (await ctx.params).id, { download });
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 307, headers: { location: url, "cache-control": "no-store" } });
}
