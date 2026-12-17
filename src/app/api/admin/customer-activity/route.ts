import { cookies } from "next/headers";
import { adminSession } from "@/lib/admin-store";
import { adminClient } from "@/lib/supabase-auth";
import { sameOrigin } from "@/lib/desk-server";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { contactInput } from "@/lib/customer-activity";
import { activityJson, ActivityBodyError } from "@/lib/customer-activity-body";
import { checkLevelFollowUp } from "@/lib/admin-placed-lower-server";
import { FOLLOW_UP_MAX, followUpNote, readLevelFollowUp, reopenNote } from "@/lib/admin-placed-lower";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import { isUuid } from "@/lib/workbook-content";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";

function noteInput(value: unknown) {
  if (!isRecord(value) || !("followUp" in value)) {
    const plain = contactInput(value);
    return plain && !readLevelFollowUp(plain.note) ? { ...plain, followUp: null } : null;
  }

  const { followUp, ...contact } = value;
  const input = contactInput(contact);
  if (!input?.child || input.note.length > FOLLOW_UP_MAX || readLevelFollowUp(input.note) || !isRecord(followUp)
    || findUnknownKeysDeep(followUp, { resultId: "primitive", reopenId: "primitive" }).length
    || !isUuid(followUp.resultId) || (followUp.reopenId !== undefined && !isUuid(followUp.reopenId))) return null;
  const resultId = followUp.resultId.toLowerCase();
  const reopenId = followUp.reopenId?.toLowerCase();
  const request = input.request.toLowerCase();
  const note = reopenId ? reopenNote(resultId, reopenId, request, input.note) : followUpNote(resultId, input.note);
  return { ...input, child: input.child, request, note, followUp: { resultId, reopenId } };
}


export async function POST(request: Request) {
  const reply = (status: number) => Response.json({ ok: status === 200 }, { status, headers: { "Cache-Control": "no-store" } });
  const admin = await adminSession();
  if (!admin) return reply(404);
  if (!sameOrigin(request)) return reply(403);
  if (deskAccess((await cookies()).get(DESK_COOKIE)?.value, admin.userId).state === "open") return reply(423);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415);
  let input;
  try { input = noteInput(await activityJson(request, 14000)); }
  catch (e) { return reply(e instanceof ActivityBodyError ? e.status : 400); }
  if (!input) return reply(400);
  const db = adminClient(AbortSignal.timeout(5000), { retry: false });
  if (!db) return reply(503);
  try {
    if (input.followUp && input.child) {
      const check = await checkLevelFollowUp(admin, db, { parent: input.parent, child: input.child, request: input.request, ...input.followUp });
      if (check === "stale") return reply(409);
      if (check === "already") return reply(200);
      if (check === "unread") return reply(503);
    }
    const { data, error } = await db.rpc("record_customer_activity", { p_parent: input.parent, p_child: input.child, p_book: null,
      p_request: input.request, p_event: "contact_note", p_page: null, p_actor: admin.userId, p_note: input.note });
    return reply(error ? 503 : data === "saved" || data === "duplicate" ? 200 : data === "rate_limited" ? 429 : 403);
  } catch { return reply(503); }
}
