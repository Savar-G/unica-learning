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
  const alreadyCreated = async () => {
    if (!creationId) return false;
    const { data } = await admin.from("children").select("id").eq("parent_id", id).eq("id", creationId).maybeSingle();
    return !!data;
  };
  const success = () => Response.json({ ok: true } satisfies AccountResult);
  // Two requests at the same moment can pass this check together; the cap only has to stop a runaway script.
  const { count, error: countError } = await admin.from("children").select("id", { count: "exact", head: true }).eq("parent_id", id);
  if (countError) {
    console.error("[account] count failed", countError.message);
    return fail("store_failed", 502);
  }
  if ((count ?? 0) >= MAX_CHILDREN) return await alreadyCreated() ? success() : fail("too_many", 409);

  const { error } = await admin.from("children").insert({ ...(creationId && { id: creationId }), parent_id: id, first_name: child.firstName, grade: child.grade, province: child.province, ...(child.interests && { interests: child.interests }) });
  if (error) {
    if (error.code === "23505" && await alreadyCreated()) return success();
    console.error("[account] add child failed", error.message);
    return fail("store_failed", 502);
  }
  return success();
}
