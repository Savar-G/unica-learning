import type { adminClient } from "@/lib/supabase-admin";

/**
 * Keeps the number a parent just typed on the placement report card. It is its own write, after the report claim, because
 * claims take the parent row FOR SHARE ahead of the attempt and child locks. A failed write is retried by the idempotent
 * claim. A parent queued for deletion keeps no number. Returns whether the number is now saved.
 */
export async function storeParentPhone(db: NonNullable<ReturnType<typeof adminClient>>, parentId: string, phone: string): Promise<boolean> {
  const { data, error } = await db.from("parents").update({ phone }).eq("id", parentId).is("deletion_requested_at", null).select("id").maybeSingle();
  return !error && data !== null;
}
