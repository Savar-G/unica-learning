import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readStoredReplayBundle, type StoredReplayBundle } from "@/lib/workbook-v2-publish/stored-replay";

export async function storedReplayBundle(id: string): Promise<StoredReplayBundle> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY.");
  return readStoredReplayBundle(createClient<Database>(url, key, { auth: { persistSession: false } }), id);
}
