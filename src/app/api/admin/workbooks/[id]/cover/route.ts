import { homedir } from "node:os";
import { adminSession } from "@/lib/admin-store";
import { workbookCoverRow, workbookFile } from "@/lib/admin-workbook-cover";
import { isUuid } from "@/lib/assessment-store";
import { openCoverRenderer } from "@/lib/workbook-v2/render/cover";
import { projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { workbookCover } from "@/lib/workbook-v2-cover/server";

export const maxDuration = 60;

// UNI-252: the cover of a stored v2 book, for admins. GET renders its 4 pages (front cover, the plan of the days, the
// white inside back and back) as one PDF; ?print=1 gives the whole book in reading order instead: cover pages 1 and 2,
// every page of the stored interior PDF unchanged (checked against workbooks.pdf_sha256 first), then cover pages 3 and 4.
// A v1 book, or a book with no PDF or saved input, gets 409 with a plain reason. Everyone else gets 404. It writes nothing.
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
