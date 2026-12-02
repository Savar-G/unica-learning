import { MAX_CHILDREN, cleanChild, fail, type AccountResult } from "@/lib/account";
import { isUuid } from "@/lib/assessment-store";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

// Adds a child to the signed-in parent. The parent comes from the session cookie, never from the request body.
export async function POST(request: Request) {
  const id = await parentId(await sessionClient());
  if (!id) return fail("signed_out", 401);

  let child;
  let creationId: string | undefined;
  try {
    const raw = await request.json();
    child = cleanChild(raw);
    if (raw?.creationId !== undefined && !isUuid(raw.creationId)) return fail("invalid", 400);
    creationId = raw?.creationId;
  } catch {
    return fail("bad_json", 400);
  }
  if (!child) return fail("invalid", 400);

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const existingResponse = async () => {
    if (!creationId) return null;
    const { data, error } = await admin.from("children").select("first_name,grade,province,interests").eq("parent_id", id).eq("id", creationId).maybeSingle();
    if (error) return fail("store_failed", 502);
    if (!data) return null;
    const picks = child.interests ?? [];
    const same = data.first_name === child.firstName && data.grade === child.grade && data.province === child.province
      && (data.interests?.length ?? 0) === picks.length && picks.every(pick => data.interests?.includes(pick));
    return same ? success() : fail("invalid", 409);
  };
  const success = () => Response.json({ ok: true } satisfies AccountResult);
  // Two requests at the same moment can pass this check together; the cap only has to stop a runaway script.
  const { count, error: countError } = await admin.from("children").select("id", { count: "exact", head: true }).eq("parent_id", id);
  if (countError) {
    console.error("[account] count failed", countError.message);
    return fail("store_failed", 502);
  }
  if ((count ?? 0) >= MAX_CHILDREN) return await existingResponse() ?? fail("too_many", 409);

  const { error } = await admin.from("children").insert({ ...(creationId && { id: creationId }), parent_id: id, first_name: child.firstName, grade: child.grade, province: child.province, ...(child.interests && { interests: child.interests }) });
  if (error) {
    if (error.code === "23505") return await existingResponse() ?? fail("invalid", 409);
    console.error("[account] add child failed", error.message);
    return fail("store_failed", 502);
  }
  return success();
}
