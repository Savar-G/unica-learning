import { isUuid } from "@/lib/assessment-store";
import { cleanRegion, regionColumns } from "@/lib/assessment-v2-attempt/regions";
import type { ChildRegionError, ChildRegionResult } from "@/lib/child-region";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

/** A country and a subdivision code: this leaves room for the JSON around them, and no more. */
const BODY_MAX = 512;

const reply = (status: number, body: ChildRegionResult) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: ChildRegionError, status: number) => reply(status, { ok: false, error });

// A parent sets where one child lives (UNI-346): the country and the province, territory or state, from the regions list
// (src/lib/assessment-v2-attempt/regions.ts). A child added before Add child asked for it has no country, so its v2
// report has no purchase step until this is set. JSON and the site's origin only; the desk lock (423) is in src/proxy.ts.
// The parent comes from the session; the body gives only the region. The server's key writes children.country,
// children.subdivision and children.province from that one region (regionColumns, as Add child and the v2 claim do), so
// the v1 province that v1 tests, reports and workbooks read follows the correction: a BC child moved to Ontario is ON, to
// Quebec or a US state "other". It writes filtered on this parent, so another family's child is not found. The family
// write fence on public.children refuses a family being deleted in the race (409); a family already queued for deletion
// gets 410 from src/proxy.ts before this runs. It answers the region the row holds after the write.
export async function POST(request: Request, { params }: RouteContext<"/api/account/children/[id]/region">) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return fail("forbidden", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  if (Number(request.headers.get("content-length") ?? 0) > BODY_MAX) return fail("too_large", 413);
  const parent = await parentId(await sessionClient());
  if (!parent) return fail("signed_out", 401);

  const { id } = await params;
  if (!isUuid(id)) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > BODY_MAX) return fail("too_large", 413);
  let region;
  try {
    region = cleanRegion(JSON.parse(raw));
  } catch {
    return fail("bad_json", 400);
  }
  if (!region) return fail("invalid", 400);

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const cols = regionColumns(region);
  const { data, error } = await admin.rpc("update_child_region", {
    p_parent_id: parent,
    p_child_id: id.toLowerCase(),
    p_province: cols.province,
    p_country: cols.country,
    p_subdivision: cols.subdivision,
  });
  if (error) {
    if (error.code === "55000") return fail("unavailable", 409);
    console.error("[account] region change failed", error.code);
    return fail("store_failed", 502);
  }
  const result = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (result?.status === "unavailable") return fail("unavailable", 409);
  if (result?.status === "not_found") return fail("not_found", 404);
  if (result?.status !== "updated") return fail("store_failed", 502);
  // The region the row now holds: the form shows it as saved, not the page's data from before the save.
  const saved = cleanRegion({ country: result.country, subdivision: result.subdivision });
  if (!saved) return fail("store_failed", 502);
  return reply(200, { ok: true, region: saved });
}
