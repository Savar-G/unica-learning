import { progressSnapshot } from "@/lib/admin-progress";
import { adminSession, progressRows } from "@/lib/admin-store";

// External (HTTP / proxies): use POST instead of GET because up to 500 UUIDs exceed URL length limits.
export async function POST(request: Request) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const noStore = { "cache-control": "no-store" };
  let ids: unknown;
  try { ids = ((await request.json()) as { ids?: unknown } | null)?.ids; }
  catch { ids = null; }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x) => typeof x === "string")) return Response.json({ error: "ids_required" }, { status: 400, headers: noStore });
  try {
    const rows = await progressRows(admin, ids);
    return Response.json(progressSnapshot(rows, new Date()), { headers: noStore });
  } catch (e) {
    console.error("[admin] progress failed", e instanceof Error ? e.message : e);
    return Response.json({ error: "read_failed" }, { status: 503, headers: noStore });
  }
}
