import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export const WORK_BUCKET = "shown-work";
export const WORK_URL_SECONDS = 10 * 60;

export async function signWork(client: SupabaseClient<Database>, paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await client.storage.from(WORK_BUCKET).createSignedUrls(paths, WORK_URL_SECONDS);
  if (error) {
    console.error("[work] sign failed", error.message);
    return {};
  }
  const urls: Record<string, string> = {};
  for (const item of data) if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl;
  return urls;
}
