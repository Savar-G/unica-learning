import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export async function markedFamily(parent: string, db: SupabaseClient<Database> | null, signal?: AbortSignal): Promise<boolean> {
  if (!db) return false;
  try {
    const test = db.from("test_accounts").select("parent_id").eq("parent_id", parent);
    const admin = db.from("admin_users").select("user_id").eq("user_id", parent);
    const [testRow, adminRow] = await Promise.all([
      (signal ? test.abortSignal(signal) : test).maybeSingle(),
      (signal ? admin.abortSignal(signal) : admin).maybeSingle(),
    ]);
    return (!testRow.error && testRow.data?.parent_id === parent) || (!adminRow.error && adminRow.data?.user_id === parent);
  } catch { return false; }
}
