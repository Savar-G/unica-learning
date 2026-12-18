import type { adminClient } from "@/lib/supabase-admin";

export async function storeParentPhone(db: NonNullable<ReturnType<typeof adminClient>>, parentId: string, phone: string): Promise<boolean> {
  const { data, error } = await db.from("parents").update({ phone }).eq("id", parentId).is("deletion_requested_at", null).select("id").maybeSingle();
  return !error && data !== null;
}
