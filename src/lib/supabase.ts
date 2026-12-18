import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase-public";

const URL = process.env.SUPABASE_URL ?? SUPABASE_URL;
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? SUPABASE_PUBLISHABLE_KEY;

let client: SupabaseClient<Database> | null = null;

export function supabase(): SupabaseClient<Database> {
  client ??= createClient<Database>(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}
