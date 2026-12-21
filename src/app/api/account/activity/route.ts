import { observeAssessmentOutcome } from "@/lib/assessment-acquisition-server";
import { cookies } from "next/headers";
import { parentId, sessionClient, adminClient } from "@/lib/supabase-auth";
import { activityInput, ACTIVITY_CONSENT_COOKIE, telemetryRequestAllowed } from "@/lib/customer-activity";
import { activityJson, ActivityBodyError } from "@/lib/customer-activity-body";

export async function POST(request: Request) {
  const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!telemetryRequestAllowed(request, (await cookies()).get(ACTIVITY_CONSENT_COOKIE)?.value)) return reply(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415);
  const parent = await parentId(await sessionClient());
  if (!parent) return reply(401);
  let input;
  try { input = activityInput(await activityJson(request, 1000)); }
  catch (e) { return reply(e instanceof ActivityBodyError ? e.status : 400); }
  if (!input) return reply(400);
  const db = adminClient(AbortSignal.timeout(4000), { retry: false });
  if (!db) return reply(503);
  try {
    const { data, error } = await db.rpc("record_customer_activity", { p_parent: parent, p_child: input.child, p_book: input.book,
      p_request: input.request, p_event: input.event, p_page: input.page, p_actor: parent, p_note: null });
    if (error) return reply(503);
    if (data === "saved" && input.event === "page_visit") observeAssessmentOutcome(request, { event: "subscriptions", parent });
    return reply(data === "saved" || data === "duplicate" ? 204 : data === "rate_limited" ? 429 : 403);
  } catch { return reply(503); }
}
