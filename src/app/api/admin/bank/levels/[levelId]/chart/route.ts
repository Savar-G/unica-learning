import { chartFileName, chartSvg, readChart } from "@/lib/admin-bank-chart";
import { adminBankDeps } from "@/lib/admin-bank-server";
import { adminSession } from "@/lib/admin-store";

// UNI-272: the ladder chart of one level as an SVG image, from the working copy or, with ?snapshot=<id>, from one of the
// level's snapshots. ?download=1 saves it as a file. 404 for everyone who is not an admin, for a level that is not in
// the bank, and for a snapshot of another level; 503 without the database. The bank tables are service-role only, so
// they are read with the secret key after the admin check.

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(request: Request, ctx: RouteContext<"/api/admin/bank/levels/[levelId]/chart">) {
  if (!(await adminSession())) return notFound();
  const { levelId } = await ctx.params;
  const query = new URL(request.url).searchParams;
  const deps = adminBankDeps();
  if (!deps) return new Response("The bank is not available right now.", { status: 503 });
  try {
    const chart = await readChart(deps.bank, levelId, query.get("snapshot") || null);
    if (chart === "not-found") return notFound();
    const headers: Record<string, string> = { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
    if (query.get("download") === "1") headers["content-disposition"] = `attachment; filename="${chartFileName(chart)}"`;
    return new Response(chartSvg(chart), { headers });
  } catch (e) {
    console.error("[admin bank] chart failed", e instanceof Error ? e.message : String(e));
    return new Response("The chart could not be drawn right now.", { status: 503 });
  }
}
