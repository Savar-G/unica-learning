import { cookies } from "next/headers";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { sameOrigin } from "@/lib/desk-server";
import { findUnknownKeysDeep, isPlainObject } from "@/lib/input-validation";
import { MEMORY_VERSION, memoryAvailable, isPreference } from "@/lib/maya-memory-settings";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";

const refused = (status: number) => Response.json({ ok: false }, { status });

export async function POST(request: Request) {
  if (!memoryAvailable(process.env.MAYA_MEMORY)) return refused(404);
  if (!sameOrigin(request)) return refused(403);
  const parent = await parentId(await sessionClient());
  if (!parent) return refused(401);
  if (deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent).state === "open") return refused(423);
  const body: unknown = await request.json().catch(() => null);
  if (!isPlainObject(body) || findUnknownKeysDeep(body, {
    child: "primitive", action: "primitive", version: "primitive", revision: "primitive", preference: "primitive",
  }).length) return refused(400);
  const { child, action, version, revision, preference } = body;
  if (!isUuid(child) || version !== MEMORY_VERSION || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
      typeof action !== "string" || !["enable", "disable", "clear", "preference"].includes(action) ||
      !isPreference(preference) || (action !== "preference" && preference !== "auto")) return refused(400);
  const db = adminClient();
  if (!db) return refused(503);
  const { data, error } = await db.rpc("save_maya_memory", {
    p_parent: parent, p_child: child, p_notice: MAYA_NOTICE_VERSION, p_version: MEMORY_VERSION,
    p_revision: revision, p_action: action, p_preference: preference,
  });
  if (error || !Number.isSafeInteger(data)) return refused(503);
  return data > revision ? Response.json({ ok: true, revision: data }) : refused(409);
}
