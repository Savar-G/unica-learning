import { adminClient } from "@/lib/supabase-auth";

/** A placement collect never overwrites an Account edit or a number saved in another tab. */
export async function storeParentMobile(db: NonNullable<ReturnType<typeof adminClient>>, parent: string, mobile: string, onlyIfMissing: boolean) {
  let write = db.from("parents").update({ phone: mobile }).eq("id", parent).is("deletion_requested_at", null);
  if (onlyIfMissing) write = write.is("phone", null);
  const { data, error } = await write.select("phone").maybeSingle();
  if (error) return null;
  if (data?.phone) return data.phone;
  if (!onlyIfMissing) return null;
  const existing = await db.from("parents").select("phone").eq("id", parent).is("deletion_requested_at", null).maybeSingle();
  return existing.error ? null : existing.data?.phone ?? null;
}
