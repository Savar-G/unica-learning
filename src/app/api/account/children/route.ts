import { createHash } from "node:crypto";
import { MAX_CHILDREN, cleanAddedChild, fail, type AccountResult } from "@/lib/account";
import { isUuid } from "@/lib/assessment-store";
import { regionColumns } from "@/lib/assessment-v2-attempt/regions";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

// UUIDv5: each parent has a separate namespace for client-generated retry keys.
function childCreationId(parent: string, key: string): string {
  const namespace = Buffer.from(parent.replaceAll("-", ""), "hex");
  const bytes = createHash("sha1").update(namespace).update(key.toLowerCase()).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// Adds a child to the signed-in parent. The parent comes from the session cookie, never from the request body. The form
// sends the region (UNI-346): country, subdivision and the v1 province of that region go on the child (regionColumns).
// The form's creation id makes a retry safe: the child's id comes from it, so a second send of the same form finds the
// child the first one made.
export async function POST(request: Request) {
  const id = await parentId(await sessionClient());
  if (!id) return fail("signed_out", 401);

  let child;
  let creationId: string | undefined;
  try {
    const raw = await request.json();
    child = cleanAddedChild(raw);
    if (raw?.creationId !== undefined && !isUuid(raw.creationId)) return fail("invalid", 400);
    creationId = raw?.creationId && childCreationId(id, raw.creationId);
  } catch {
    return fail("bad_json", 400);
  }
  if (!child) return fail("invalid", 400);

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  // A retry of a create that succeeded answers done, with `existing`, and changes nothing. The child's id is the creation
  // id, kept for this parent alone, so finding it is the proof. Its fields are not compared here: the parent may have
  // changed the child since. The form knows whether it sent different fields under this id, and then says so.
  const existingResponse = async () => {
    if (!creationId) return null;
    const { data, error } = await admin.from("children").select("id").eq("parent_id", id).eq("id", creationId).maybeSingle();
    if (error) return fail("store_failed", 502);
    return data ? Response.json({ ok: true, existing: true } satisfies AccountResult) : null;
  };
  const success = () => Response.json({ ok: true } satisfies AccountResult);
  // Two requests at the same moment can pass this check together; the cap only has to stop a runaway script.
  const { count, error: countError } = await admin.from("children").select("id", { count: "exact", head: true }).eq("parent_id", id);
  if (countError) {
    console.error("[account] count failed", countError.message);
    return fail("store_failed", 502);
  }
  if ((count ?? 0) >= MAX_CHILDREN) return await existingResponse() ?? fail("too_many", 409);

  const { error } = await admin.from("children").insert({ ...(creationId && { id: creationId }), parent_id: id, first_name: child.firstName, grade: child.grade, ...(child.region ? regionColumns(child.region) : { province: child.province }), ...(child.interests && { interests: child.interests }) });
  if (error) {
    if (error.code === "23505") return await existingResponse() ?? fail("invalid", 409);
    console.error("[account] add child failed", error.message);
    return fail("store_failed", 502);
  }
  return success();
}
