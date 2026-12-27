import { cleanFirstName, type ChildNameError, type ChildNameResult } from "@/lib/account";
import { isUuid } from "@/lib/assessment-store";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { STALE_SECONDS } from "@/lib/workbook-run-record";

const BODY_MAX = 1024;

const reply = (status: number, body: ChildNameResult) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: ChildNameError, status: number) => reply(status, { ok: false, error });

export async function PATCH(request: Request, { params }: RouteContext<"/api/account/children/[id]">) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return fail("forbidden", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  if (Number(request.headers.get("content-length") ?? 0) > BODY_MAX) return fail("too_large", 413);
  const parent = await parentId(await sessionClient());
  if (!parent) return fail("signed_out", 401);
  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  if (!(await planManagementAccess(parent, admin))) return fail("not_found", 404);

  const { id } = await params;
  if (!isUuid(id)) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > BODY_MAX) return fail("too_large", 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("bad_json", 400);
  }
  const firstName = cleanFirstName((body as { firstName?: unknown } | null)?.firstName);
  if (!firstName) return fail("invalid", 400);

  const { data, error } = await admin.rpc("rename_child", { p_parent: parent, p_child: id.toLowerCase(), p_first_name: firstName, p_stale_seconds: STALE_SECONDS });
  if (error) {
    if (error.code === "55000") return fail("unavailable", 409);
    console.error("[account] name change failed", error.code);
    return fail("store_failed", 502);
  }
  if (data === "saved") return reply(200, { ok: true });
  if (data === "not_found") return fail("not_found", 404);
  if (data === "book_in_progress") return fail("book_in_progress", 409);
  if (data === "too_many") return fail("too_many_names", 409);
  console.error("[account] name change: unknown answer");
  return fail("store_failed", 502);
}
