import { homedir } from "node:os";
import { adminSession } from "@/lib/admin-store";
import { workbookCoverRow, workbookFile } from "@/lib/admin-workbook-cover";
import { isUuid } from "@/lib/assessment-store";
import { openCoverRenderer } from "@/lib/workbook-v2/render/cover";
import { projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { workbookCover } from "@/lib/workbook-v2-cover/server";

export const maxDuration = 60;

export async function GET(request: Request, ctx: RouteContext<"/api/admin/workbooks/[id]/cover">) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const print = new URL(request.url).searchParams.get("print") === "1";
  try {
    const result = await workbookCover({
      row: (bookId) => workbookCoverRow(admin, bookId),
      file: (path) => workbookFile(admin, path),
      renderer: () => openCoverRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch)),
    }, id.toLowerCase(), print);
    if (result.status === "not-found") return new Response("Not found", { status: 404 });
    if (result.status === "refused") return Response.json({ ok: false, reason: result.reason }, { status: 409 });
    return new Response(Buffer.from(result.pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `${print ? "attachment" : "inline"}; filename="${result.fileName}"`, "cache-control": "no-store" },
    });
  } catch (e) {
    console.error("[workbook cover] failed", id, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
