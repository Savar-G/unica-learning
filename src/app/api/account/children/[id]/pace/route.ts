import { isUuid } from "@/lib/assessment-store";
import { cleanPaceBody, PACE_BODY_MAX, paceChoiceOpen } from "@/lib/child-pace";
import { savePaceChoice } from "@/lib/child-pace-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

type PaceError = "forbidden" | "bad_json" | "too_large" | "signed_out" | "not_found" | "invalid" | "stale" | "store_failed";
const reply = (status: number, body: { ok: boolean; error?: PaceError; book?: number; pagesPerDay?: number }) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: PaceError, status: number) => reply(status, { ok: false, error });

// A parent saves the choice of more pages, fewer pages or keep as is for one child's next workbook (UNI-225). JSON and
// the site's origin only. The desk lock (423) is in src/proxy.ts. The release switch is closed until Cedric approves the
// wording (PACE_CHOICE_ENABLED): closed, the route does not exist (404). The parent comes from the session; the child must
// be one the parent's session can read. The server's key writes the row (parents have no write right on public.children).
export async function POST(request: Request, { params }: RouteContext<"/api/account/children/[id]/pace">) {
  if (!paceChoiceOpen()) return fail("not_found", 404);
  if (request.headers.get("origin") !== new URL(request.url).origin) return fail("forbidden", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  if (Number(request.headers.get("content-length") ?? 0) > PACE_BODY_MAX) return fail("too_large", 413);
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) return fail("signed_out", 401);

  const { id } = await params;
  if (!isUuid(id)) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > PACE_BODY_MAX) return fail("too_large", 413);
  let body;
  try {
    body = cleanPaceBody(JSON.parse(raw));
  } catch {
    return fail("bad_json", 400);
  }
  if (!body) return fail("invalid", 400);

  // The parent filter keeps an admin's own account to their own children.
  const { data: child, error } = await db.from("children").select("id").eq("id", id).eq("parent_id", parent).maybeSingle();
  if (error) return fail("store_failed", 502);
  if (!child) return fail("not_found", 404);

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const saved = await savePaceChoice(admin, parent, id, body.choice, body.book);
  if (saved.ok) return reply(200, { ok: true, book: saved.state.book, pagesPerDay: saved.state.options[body.choice].pagesPerDay });
  return saved.error === "unavailable" ? fail("not_found", 404) : saved.error === "stale" ? fail("stale", 409) : fail("store_failed", 502);
}
