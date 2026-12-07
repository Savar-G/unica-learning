import { createHash } from "node:crypto";
import { MAX_CHILDREN, cleanAddedChild, fail, type AccountResult, type AddedChild } from "@/lib/account";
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

/** Whether a body with no region (a page opened before UNI-346) is the child the creation id stored. */
function sameAsStored(row: { first_name: string; grade: number; province: string; interests: string[] | null }, child: AddedChild) {
  const interests = (list: readonly string[] | null | undefined) => JSON.stringify([...(list ?? [])].sort());
  return row.first_name === child.firstName && row.grade === child.grade && row.province === child.province && interests(row.interests) === interests(child.interests);
}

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
  const added = child;

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  // Serialized in Postgres under parents FOR SHARE + the per-parent child-cap advisory lock: idempotent retries
  // return `existing`, and concurrent requests at MAX_CHILDREN can never race past the cap.
  const cols = added.region ? regionColumns(added.region) : { province: added.province, country: null, subdivision: null };
  const { data, error } = await admin.rpc("add_family_child", {
    p_parent_id: id,
    p_child_id: creationId ?? null,
    p_first_name: added.firstName,
    p_grade: added.grade,
    p_province: cols.province,
    p_country: cols.country,
    p_subdivision: cols.subdivision,
    p_interests: added.interests ?? null,
    p_max_children: MAX_CHILDREN,
  });
  if (error) {
    console.error("[account] add child failed", error.message);
    return fail("store_failed", 502);
  }
  const result = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (result?.status === "created") return Response.json({ ok: true } satisfies AccountResult);
  if (result?.status === "existing") {
    const stored = result.child && typeof result.child === "object" && !Array.isArray(result.child)
      ? (result.child as { first_name: string; grade: number; province: string; interests: string[] | null })
      : null;
    if (!added.region && (!stored || !sameAsStored(stored, added))) return fail("already_added", 409);
    return Response.json({ ok: true, existing: true } satisfies AccountResult);
  }
  if (result?.status === "too_many") return fail("too_many", 409);
  if (result?.status === "unavailable" || result?.status === "invalid") return fail("invalid", 409);
  return fail("store_failed", 502);
}
