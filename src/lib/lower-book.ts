import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { lowerPlacement, LOWEST_SOLD_LEVEL } from "@/lib/lower-placement";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";

const isLowerBook = (levels: readonly number[]) => levels.length > 0 && levels.every((level) => level < LOWEST_SOLD_LEVEL);

export async function lowerBookWords(db: SupabaseClient<Database>, book: { childId: string; levels: readonly number[] }, typed: unknown): Promise<string | null> {
  if (isLowerBook(book.levels)) return null;
  const lower = await lowerPlacement(db, book.childId);
  if (!lower) return null;
  const words = levelLabel(lower.levelName);
  return typeof typed === "string" && typed.trim().toLowerCase() === words.toLowerCase() ? null : words;
}

export async function lowerWorkbookWords(db: SupabaseClient<Database>, workbookId: string, typed: unknown): Promise<string | null> {
  const { data, error } = await db.from("workbooks").select("child_id, levels").eq("id", workbookId).maybeSingle();
  if (error) throw new Error("lower book: workbook read");
  return data ? lowerBookWords(db, { childId: data.child_id, levels: data.levels }, typed) : null;
}

export async function lowerRunWords(db: SupabaseClient<Database>, runId: string, typed: unknown): Promise<string | null> {
  const { data, error } = await db.from("workbook_runs").select("child_id").eq("id", runId).maybeSingle();
  if (error) throw new Error("lower book: run read");
  return data ? lowerBookWords(db, { childId: data.child_id, levels: [] }, typed) : null;
}
