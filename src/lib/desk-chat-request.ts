import "server-only";
import { cookies } from "next/headers";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { parentId, sessionClient, adminClient } from "@/lib/supabase-auth";
import { familyZone } from "@/lib/family-time";
import { loadFamilyRegion } from "@/lib/family-time-server";
import { chatGate, type ChatContext } from "@/lib/maya-chat-server";

export async function deskChatContext(request: Request, options: { sameSite?: boolean } = {}): Promise<{ ok: true; ctx: ChatContext } | { ok: false; error: "forbidden" | "signed_out" | "unavailable"; status: number }> {
  // External (Fetch spec / Browsers): browsers omit Origin on same-origin GET requests, so check Sec-Fetch-Site instead.
  const fromSite = options.sameSite ? request.headers.get("sec-fetch-site") === "same-origin" : request.headers.get("origin") === new URL(request.url).origin;
  if (!fromSite) return { ok: false, error: "forbidden", status: 403 };
  const session = await sessionClient(), parent = await parentId(session);
  if (!parent) return { ok: false, error: "signed_out", status: 401 };
  const access = deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent);
  if (access.state !== "open") return { ok: false, error: "forbidden", status: 403 };
  const { lock } = access;
  const [{ data: child }, { data: family }, region] = await Promise.all([
    session.from("children").select("first_name, grade").eq("id", lock.childId).eq("parent_id", parent).maybeSingle(),
    session.from("parents").select("time_zone, postal").eq("id", parent).maybeSingle(), loadFamilyRegion(session, parent),
  ]);
  const db = adminClient();
  if (!child || !family || !db || await chatGate(db, parent, child.grade, lock.childId) !== "open") return { ok: false, error: "unavailable", status: 403 };
  return { ok: true, ctx: { db, parent, child: lock.childId, name: child.first_name, grade: child.grade, zone: familyZone({ timeZone: family.time_zone, postal: family.postal, ...region }) } };
}
